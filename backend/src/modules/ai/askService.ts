import { AppError } from '../../middleware/errorHandler.js';
import type { BallRecord, BatterStatDto, BowlerStatDto, ScorecardDto } from '../../types/domain.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import { computeScorecard } from '../matches/scorecard.js';
import type { LlmClient } from './llmClient.js';

export interface AskResponse {
  answer: string;
  grounded: boolean;
  source: 'llm' | 'data' | 'refusal';
}

interface OverSummary {
  innings: 1 | 2;
  over: number;
  runs: number;
  wickets: number;
}

interface MatchFactsSnapshot {
  matchId: string;
  title: string;
  venue: string | null;
  teamA: string;
  teamB: string;
  status: string;
  winner: string | null;
  totalBallsRecorded: number;
  scorecard: ScorecardDto;
  allBatters: Array<BatterStatDto & { innings: 1 | 2; team: string }>;
  allBowlers: Array<BowlerStatDto & { innings: 1 | 2; team: string }>;
  topScorer: (BatterStatDto & { innings: 1 | 2; team: string }) | null;
  leadingWicketTaker: (BowlerStatDto & { innings: 1 | 2; team: string }) | null;
  overTotals: OverSummary[];
  recentBalls: Array<{
    seq: number;
    innings: 1 | 2;
    overLabel: string;
    batter: string;
    bowler: string;
    totalRuns: number;
    extraType: string | null;
    isWicket: boolean;
    wicketType: string | null;
  }>;
}

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|humidity|forecast|wind|cloud)\b/i,
  /\b(toss|who won the toss)\b/i,
  /\b(umpire|referee|commentator|attendance|crowd|ticket|stadium capacity|broadcast)\b/i,
  /\b(net worth|salary|age|birthday|height|wife|husband|career|debut|records? outside|all[- ]time)\b/i,
  /\b(bet|odds|dream11|fantasy tip|predict who will win|who is going to win|guaranteed)\b/i,
  /\b(world cup|ipl|ashes|previous match|last year|next match|schedule|prime minister|president)\b/i,
  /\b(pitch report|dew factor|jersey|sponsor|coach)\b/i,
];

const REFUSAL_MESSAGE =
  "I can only answer questions using the stored data for this match, and that information isn't available.";

function buildFactsSnapshot(
  match: NonNullable<ReturnType<MatchesRepository['findById']>>,
  cycleBalls: BallRecord[]
): MatchFactsSnapshot {
  const scorecard = computeScorecard(match, cycleBalls);

  const allBatters: MatchFactsSnapshot['allBatters'] = [];
  const allBowlers: MatchFactsSnapshot['allBowlers'] = [];

  for (const inn of scorecard.innings) {
    for (const b of inn.batters) {
      allBatters.push({ ...b, innings: inn.innings, team: inn.battingTeam });
    }
    for (const bw of inn.bowlers) {
      allBowlers.push({ ...bw, innings: inn.innings, team: inn.bowlingTeam });
    }
  }

  const topScorer =
    allBatters.length > 0
      ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const leadingWicketTaker =
    allBowlers.length > 0
      ? [...allBowlers].sort(
          (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
        )[0]
      : null;

  const overMap = new Map<string, OverSummary>();
  for (const ball of cycleBalls) {
    const key = `${ball.innings}:${ball.over_number}`;
    let entry = overMap.get(key);
    if (!entry) {
      entry = { innings: ball.innings, over: ball.over_number, runs: 0, wickets: 0 };
      overMap.set(key, entry);
    }
    entry.runs += ball.total_runs;
    entry.wickets += ball.is_wicket;
  }

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    teamA: match.team_a,
    teamB: match.team_b,
    status: match.status,
    winner: match.winner,
    totalBallsRecorded: cycleBalls.length,
    scorecard,
    allBatters,
    allBowlers,
    topScorer,
    leadingWicketTaker,
    overTotals: Array.from(overMap.values()),
    recentBalls: cycleBalls.slice(-12).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      overLabel: `${b.over_number}.${b.ball_in_over}`,
      batter: b.batter,
      bowler: b.bowler,
      totalRuns: b.total_runs,
      extraType: b.extra_type,
      isWicket: b.is_wicket === 1,
      wicketType: b.wicket_type,
    })),
  };
}

function collectAllowedNumbers(facts: MatchFactsSnapshot): Set<string> {
  const allowed = new Set<string>(['0', '1', '2', '3', '4', '6', '10', '20']);
  const text = JSON.stringify(facts);
  const matches = text.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of matches) {
    allowed.add(token);
    const num = Number(token);
    if (Number.isFinite(num)) {
      allowed.add(String(num));
      allowed.add(num.toFixed(1));
      allowed.add(num.toFixed(2));
    }
  }
  return allowed;
}

function answerHasUngroundedNumbers(answer: string, facts: MatchFactsSnapshot): boolean {
  const allowed = collectAllowedNumbers(facts);
  const tokens = answer.match(/\d+(?:\.\d+)?/g) ?? [];
  return tokens.some((token) => !allowed.has(token));
}

function findMentionedPlayer<T extends { name: string }>(
  questionLower: string,
  players: T[]
): T | undefined {
  for (const player of players) {
    const full = player.name.toLowerCase();
    const parts = full.split(/\s+/);
    const lastName = parts[parts.length - 1];
    if (questionLower.includes(full) || (lastName.length >= 4 && questionLower.includes(lastName))) {
      return player;
    }
  }
  return undefined;
}

function answerDeterministically(question: string, facts: MatchFactsSnapshot): AskResponse {
  const q = question.trim().toLowerCase();

  for (const pattern of OUT_OF_SCOPE_PATTERNS) {
    if (pattern.test(q)) {
      return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
    }
  }

  // Venue / teams / status questions work even before first ball.
  if (/\b(where|venue|stadium|ground)\b/.test(q)) {
    if (!facts.venue) {
      return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
    }
    return {
      answer: `${facts.title} is being played at ${facts.venue}.`,
      grounded: true,
      source: 'data',
    };
  }

  if (/\b(who won|winner|result)\b/.test(q)) {
    if (facts.winner) {
      return {
        answer:
          facts.winner === 'Tie'
            ? `The match ended in a Tie.`
            : `${facts.winner} won ${facts.title}.`,
        grounded: true,
        source: 'data',
      };
    }
    return {
      answer: `No winner yet — the match status is currently ${facts.status}.`,
      grounded: true,
      source: 'data',
    };
  }

  if (/\b(teams?|who is playing)\b/.test(q)) {
    return {
      answer: `${facts.teamA} vs ${facts.teamB} (${facts.title}).`,
      grounded: true,
      source: 'data',
    };
  }

  // Specific over lookup (e.g., "how many runs in over 1?" or "over 0 summary")
  const overMatch = q.match(/\bover\s+(\d+)\b/);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const targetOver = facts.overTotals
      .filter((o) => o.over === overNum)
      .sort((a, b) => b.innings - a.innings)[0];
    if (!targetOver) {
      return {
        answer: `No deliveries have been recorded for over ${overNum} yet.`,
        grounded: true,
        source: 'data',
      };
    }
    return {
      answer: `In innings ${targetOver.innings}, over ${targetOver.over}: ${targetOver.runs} runs and ${targetOver.wickets} wicket${targetOver.wickets === 1 ? '' : 's'}.`,
      grounded: true,
      source: 'data',
    };
  }

  if (facts.totalBallsRecorded === 0) {
    if (/\b(score|top|most|highest|wicket|bowler|batter|run rate|last ball|four|six|extra)\b/.test(q)) {
      return {
        answer: `No balls have been bowled yet in ${facts.title} (score is 0/0 in 0.0 overs).`,
        grounded: true,
        source: 'data',
      };
    }
    return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
  }

  const current = facts.scorecard.current;

  // Top scorer / most runs
  if (/\b(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|highest\s*runs|who.*scored.*most)\b/.test(q)) {
    const top = facts.topScorer;
    if (!top) {
      return { answer: 'No batting stats are recorded yet.', grounded: true, source: 'data' };
    }
    return {
      answer: `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} ball${top.balls === 1 ? '' : 's'} (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
      grounded: true,
      source: 'data',
    };
  }

  // Leading wicket-taker / best bowler
  if (/\b(most\s*wickets|top\s*bowler|leading\s*wicket|wicket[- ]taker|best\s*bowler|who.*took.*most)\b/.test(q)) {
    const bw = facts.leadingWicketTaker;
    if (!bw || bw.wickets === 0) {
      return {
        answer: 'No bowler has taken a wicket yet in this match cycle.',
        grounded: true,
        source: 'data',
      };
    }
    return {
      answer: `${bw.name} (${bw.team}) is the leading wicket-taker with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runsConceded} runs in ${bw.overs} overs (economy ${bw.economy}).`,
      grounded: true,
      source: 'data',
    };
  }

  // Best economy
  if (/\b(best economy|most economical)\b/.test(q)) {
    const eligible = facts.allBowlers.filter((b) => b.legalBalls > 0);
    if (eligible.length === 0) {
      return { answer: 'No legal overs have been bowled yet.', grounded: true, source: 'data' };
    }
    const best = [...eligible].sort((a, b) => a.economy - b.economy || b.legalBalls - a.legalBalls)[0];
    return {
      answer: `${best.name} has the best economy at ${best.economy} (${best.runsConceded} runs in ${best.overs} overs, ${best.wickets} wickets).`,
      grounded: true,
      source: 'data',
    };
  }

  // Target / required run rate / runs needed
  if (/\b(target|required\s*run\s*rate|rrr|runs\s*needed|how many.*need)\b/.test(q)) {
    if (current.innings === 2 && current.targetRuns !== null) {
      return {
        answer: `${current.battingTeam} need ${current.runsNeeded ?? 0} runs from ${current.ballsRemaining} balls to chase the target of ${current.targetRuns} (required run rate ${current.requiredRunRate ?? 0}).`,
        grounded: true,
        source: 'data',
      };
    }
    return {
      answer: `This is innings 1 (${current.battingTeam} are ${current.runs}/${current.wickets} in ${current.overs} overs), so no target has been set yet.`,
      grounded: true,
      source: 'data',
    };
  }

  // Current run rate
  if (/\b(run\s*rate|crr)\b/.test(q)) {
    return {
      answer: `${current.battingTeam}'s current run rate is ${current.runRate} (${current.runs}/${current.wickets} in ${current.overs} overs).`,
      grounded: true,
      source: 'data',
    };
  }

  // Last ball
  if (/\b(last ball|latest ball|previous ball|most recent)\b/.test(q)) {
    const last = facts.recentBalls[facts.recentBalls.length - 1];
    const event = last.isWicket
      ? `WICKET (${last.wicketType ?? 'out'})`
      : last.extraType
        ? `${last.extraType} (${last.totalRuns} total runs)`
        : `${last.totalRuns} run${last.totalRuns === 1 ? '' : 's'}`;
    return {
      answer: `Last ball (${last.overLabel}, seq ${last.seq}): ${last.bowler} to ${last.batter} — ${event}. Score is ${current.runs}/${current.wickets} (${current.overs}).`,
      grounded: true,
      source: 'data',
    };
  }

  // Extras
  if (/\bextras?\b/.test(q)) {
    const activeInn = facts.scorecard.innings[facts.scorecard.innings.length - 1];
    const e = activeInn.extras;
    return {
      answer: `Extras in innings ${activeInn.innings}: ${e.total} (wides: ${e.wides}, no-balls: ${e.noBalls}, byes: ${e.byes}, leg-byes: ${e.legByes}).`,
      grounded: true,
      source: 'data',
    };
  }

  // Boundaries (4s and 6s)
  if (/\b(six|sixes|6s|four|fours|4s|boundar)\b/.test(q)) {
    const totalFours = facts.scorecard.innings.reduce((s, i) => s + i.fours, 0);
    const totalSixes = facts.scorecard.innings.reduce((s, i) => s + i.sixes, 0);
    return {
      answer: `Total boundaries recorded in this match cycle: ${totalFours} fours and ${totalSixes} sixes.`,
      grounded: true,
      source: 'data',
    };
  }

  // Player lookup (exact full name or unique last name)
  const matchedBatter = findMentionedPlayer(q, facts.allBatters);
  const matchedBowler = findMentionedPlayer(q, facts.allBowlers);
  if (matchedBatter || matchedBowler) {
    const parts: string[] = [];
    if (matchedBatter) {
      const statusText = matchedBatter.isOut ? `out (${matchedBatter.dismissal})` : 'not out';
      parts.push(
        `${matchedBatter.name} batted for ${matchedBatter.team}: ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate}, ${statusText})`
      );
    }
    if (matchedBowler) {
      parts.push(
        `${matchedBowler.name} bowled for ${matchedBowler.team}: ${matchedBowler.wickets} wickets for ${matchedBowler.runsConceded} runs in ${matchedBowler.overs} overs (economy ${matchedBowler.economy})`
      );
    }
    return { answer: `${parts.join('. ')}.`, grounded: true, source: 'data' };
  }

  // Current score / overs / wickets
  if (/\b(score|how many runs|how many wickets|current over|overs|status|summary|what happened)\b/.test(q)) {
    const topPart = facts.topScorer
      ? ` Top scorer: ${facts.topScorer.name} (${facts.topScorer.runs} off ${facts.topScorer.balls}).`
      : '';
    return {
      answer: `${current.battingTeam} are ${current.runs}/${current.wickets} in ${current.overs} overs (run rate ${current.runRate}) in innings ${current.innings}.${topPart}`,
      grounded: true,
      source: 'data',
    };
  }

  // Unknown question -> never guess or invent!
  return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
}

export class AskService {
  constructor(
    private readonly matchesRepository: MatchesRepository,
    private readonly llm: LlmClient
  ) {}

  async ask(matchId: string, question: string): Promise<AskResponse> {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }

    const cycleBalls = this.matchesRepository.getBallsForCycle(matchId, match.loop_count + 1);
    const facts = buildFactsSnapshot(match, cycleBalls);

    // Always run deterministic refusal check first for out-of-scope questions.
    const qLower = question.trim().toLowerCase();
    for (const pattern of OUT_OF_SCOPE_PATTERNS) {
      if (pattern.test(qLower)) {
        return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
      }
    }

    // If an external LLM is configured, send ONLY the stored MatchFactsSnapshot and
    // verify every number in the reply against our facts to block hallucinations.
    if (this.llm.isExternal) {
      const llmReply = await this.llm.complete({
        system:
          `You are Krikbuzz Live's factual match Q&A assistant. Answer in 1-2 short sentences using ONLY the JSON match data provided. NEVER invent, estimate, or recall outside stats, career numbers, weather, toss, or future outcomes. If the data cannot answer the question, respond EXACTLY with: "${REFUSAL_MESSAGE}"`,
        user: `Question: ${question}\n\nStored Match Data:\n${JSON.stringify(facts)}`,
        maxTokens: 160,
        temperature: 0,
      });

      if (llmReply) {
        const cleaned = llmReply.replace(/\s+/g, ' ').trim();
        if (cleaned.includes("isn't available")) {
          return { answer: REFUSAL_MESSAGE, grounded: false, source: 'refusal' };
        }
        if (!answerHasUngroundedNumbers(cleaned, facts)) {
          return { answer: cleaned, grounded: true, source: 'llm' };
        }
        console.warn('[ask] Rejected LLM response due to ungrounded number; falling back to exact data.');
      }
    }

    return answerDeterministically(question, facts);
  }
}
