import {
  toBallDto,
  toMatchDto,
  type ExtraType,
  type MatchRecord,
  type MatchStatus,
} from '../../types/domain.js';
import type { BallRecordedEvent, MatchEventBus } from './events.js';
import type { MatchesRepository } from './matches.repository.js';
import { computeScorecard } from './scorecard.js';

const TEAM_ROSTERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  India: {
    batters: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Axar Patel',
      'Kuldeep Yadav',
      'Ravindra Jadeja',
    ],
  },
  Australia: {
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'David Warner',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Josh Hazlewood',
      'Pat Cummins',
      'Glenn Maxwell',
      'Adam Zampa',
      'Marcus Stoinis',
    ],
  },
};

const DEFAULT_ROSTER = {
  batters: [
    'Batter 1',
    'Batter 2',
    'Batter 3',
    'Batter 4',
    'Batter 5',
    'Batter 6',
    'Batter 7',
    'Batter 8',
    'Batter 9',
    'Batter 10',
    'Batter 11',
  ],
  bowlers: ['Bowler 1', 'Bowler 2', 'Bowler 3', 'Bowler 4', 'Bowler 5'],
};

interface InningsRuntimeState {
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  bowler: string;
  lastOverBowler: string | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  currentOverBalls: number; // legal + illegal deliveries in active over (for display)
}

interface DeliveryOutcome {
  isLegal: boolean;
  runsBat: number;
  runsExtras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
}

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'run out', 'stumped'] as const;

function getRoster(team: string) {
  return TEAM_ROSTERS[team] ?? DEFAULT_ROSTER;
}

function rollDelivery(random: () => number): DeliveryOutcome {
  const r = random();

  if (r < 0.28) {
    return { isLegal: true, runsBat: 0, runsExtras: 0, extraType: null, totalRuns: 0, isWicket: false, wicketType: null };
  }
  if (r < 0.56) {
    return { isLegal: true, runsBat: 1, runsExtras: 0, extraType: null, totalRuns: 1, isWicket: false, wicketType: null };
  }
  if (r < 0.67) {
    return { isLegal: true, runsBat: 2, runsExtras: 0, extraType: null, totalRuns: 2, isWicket: false, wicketType: null };
  }
  if (r < 0.69) {
    return { isLegal: true, runsBat: 3, runsExtras: 0, extraType: null, totalRuns: 3, isWicket: false, wicketType: null };
  }
  if (r < 0.81) {
    return { isLegal: true, runsBat: 4, runsExtras: 0, extraType: null, totalRuns: 4, isWicket: false, wicketType: null };
  }
  if (r < 0.88) {
    return { isLegal: true, runsBat: 6, runsExtras: 0, extraType: null, totalRuns: 6, isWicket: false, wicketType: null };
  }
  if (r < 0.93) {
    const wt = WICKET_TYPES[Math.floor(random() * WICKET_TYPES.length)];
    const runsBat = wt === 'run out' && random() < 0.35 ? 1 : 0;
    return { isLegal: true, runsBat, runsExtras: 0, extraType: null, totalRuns: runsBat, isWicket: true, wicketType: wt };
  }
  if (r < 0.96) {
    const extraRuns = random() < 0.15 ? 2 : 1;
    return { isLegal: false, runsBat: 0, runsExtras: extraRuns, extraType: 'wide', totalRuns: extraRuns, isWicket: false, wicketType: null };
  }
  if (r < 0.98) {
    const batOnNoBall = random() < 0.3 ? 4 : random() < 0.5 ? 1 : 0;
    return { isLegal: false, runsBat: batOnNoBall, runsExtras: 1, extraType: 'noball', totalRuns: batOnNoBall + 1, isWicket: false, wicketType: null };
  }
  if (r < 0.99) {
    const legByeRuns = random() < 0.25 ? 4 : 1;
    return { isLegal: true, runsBat: 0, runsExtras: legByeRuns, extraType: 'legbye', totalRuns: legByeRuns, isWicket: false, wicketType: null };
  }
  return { isLegal: true, runsBat: 0, runsExtras: 1, extraType: 'bye', totalRuns: 1, isWicket: false, wicketType: null };
}

export interface BallSimulatorOptions {
  matchId?: string;
  intervalMs?: number;
  random?: () => number;
}

export class BallSimulator {
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly random: () => number;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stateByMatch = new Map<string, InningsRuntimeState>();

  constructor(
    private readonly repository: MatchesRepository,
    private readonly eventBus: MatchEventBus,
    options: BallSimulatorOptions = {}
  ) {
    this.matchId = options.matchId ?? 'demo';
    this.intervalMs = Math.max(100, options.intervalMs ?? 3000);
    this.random = options.random ?? Math.random;
  }

  isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.scheduleNextTick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNextTick(): void {
    if (!this.running) {
      return;
    }
    this.timer = setTimeout(() => {
      try {
        this.simulateNextBall(this.matchId);
      } catch (error) {
        console.error(`[simulator] Error generating ball for match '${this.matchId}':`, error);
      } finally {
        this.scheduleNextTick();
      }
    }, this.intervalMs);
    this.timer.unref();
  }

  simulateBalls(matchId: string, count: number): BallRecordedEvent[] {
    const events: BallRecordedEvent[] = [];
    for (let i = 0; i < count; i += 1) {
      events.push(this.simulateNextBall(matchId));
    }
    return events;
  }

  simulateNextBall(matchId: string = this.matchId): BallRecordedEvent {
    const match = this.repository.findById(matchId);
    if (!match) {
      throw new Error(`Match '${matchId}' not found`);
    }

    let currentMatch: MatchRecord = match;
    let matchReset = false;

    // If the previous game in the infinite demo loop finished, transition seamlessly
    // into a fresh game cycle while keeping seq strictly increasing forever.
    let activeCycle = currentMatch.loop_count + 1;
    let activeInnings: 1 | 2 = currentMatch.current_innings;
    let battingTeam = currentMatch.batting_team;
    let bowlingTeam = currentMatch.bowling_team;
    let targetRuns = currentMatch.target_runs;
    let loopCount = currentMatch.loop_count;
    let winner = currentMatch.winner;

    if (currentMatch.status === 'completed') {
      matchReset = true;
      loopCount = currentMatch.loop_count + 1;
      activeCycle = loopCount + 1;
      activeInnings = 1;
      battingTeam = currentMatch.team_a;
      bowlingTeam = currentMatch.team_b;
      targetRuns = null;
      winner = null;
      this.stateByMatch.delete(matchId);
    }

    const runtime = this.ensureRuntimeState(
      matchId,
      activeCycle,
      activeInnings,
      battingTeam,
      bowlingTeam
    );

    const outcome = rollDelivery(this.random);
    const overNumber = Math.floor(runtime.legalBalls / 6);
    const nextLegalBalls = runtime.legalBalls + (outcome.isLegal ? 1 : 0);
    // Display ball_in_over counts legal deliveries 1..6 (or stays at current legal slot for extras).
    const ballInOver = outcome.isLegal
      ? (runtime.legalBalls % 6) + 1
      : Math.min(6, (runtime.legalBalls % 6) + 1);

    const nextRuns = runtime.runs + outcome.totalRuns;
    const nextWickets = runtime.wickets + (outcome.isWicket ? 1 : 0);
    const batter = runtime.striker;
    const nonStriker = runtime.nonStriker;
    const bowler = runtime.bowler;
    const dismissedBatter = outcome.isWicket ? batter : null;

    const totalBallsLimit = currentMatch.overs_limit * 6;
    const inningsAllOut = nextWickets >= 10;
    const inningsOversDone = nextLegalBalls >= totalBallsLimit;
    const targetChased =
      activeInnings === 2 && targetRuns !== null && nextRuns >= targetRuns;
    const inningsEnded = inningsAllOut || inningsOversDone || targetChased;

    let nextStatus: MatchStatus = currentMatch.status === 'completed' ? 'live' : currentMatch.status;
    let nextInnings: 1 | 2 = activeInnings;
    let nextBattingTeam = battingTeam;
    let nextBowlingTeam = bowlingTeam;
    let nextTargetRuns = targetRuns;
    let nextWinner = winner;

    if (nextStatus === 'scheduled' || nextStatus === 'innings_break') {
      nextStatus = 'live';
    }

    if (inningsEnded && activeInnings === 1) {
      nextStatus = 'live';
      nextInnings = 2;
      nextBattingTeam = bowlingTeam;
      nextBowlingTeam = battingTeam;
      nextTargetRuns = nextRuns + 1;
      nextWinner = null;
    } else if (inningsEnded && activeInnings === 2) {
      nextStatus = 'completed';
      if (targetRuns !== null && nextRuns >= targetRuns) {
        nextWinner = battingTeam;
      } else if (targetRuns !== null && nextRuns === targetRuns - 1) {
        nextWinner = 'Tie';
      } else {
        nextWinner = bowlingTeam;
      }
    }

    const { ball, match: updatedMatch } = this.repository.recordBallAtomic({
      matchId,
      cycle: activeCycle,
      innings: activeInnings,
      overNumber,
      ballInOver,
      isLegal: outcome.isLegal,
      batter,
      bowler,
      nonStriker,
      runsBat: outcome.runsBat,
      runsExtras: outcome.runsExtras,
      extraType: outcome.extraType,
      totalRuns: outcome.totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter,
      scoreRuns: nextRuns,
      scoreWickets: nextWickets,
      scoreLegalBalls: nextLegalBalls,
      nextMatchState: {
        status: nextStatus,
        currentInnings: nextInnings,
        battingTeam: nextBattingTeam,
        bowlingTeam: nextBowlingTeam,
        targetRuns: nextTargetRuns,
        loopCount,
        winner: nextWinner,
      },
    });

    // Advance in-memory striker/bowler state for the next ball.
    if (inningsEnded) {
      this.stateByMatch.delete(matchId);
    } else {
      runtime.runs = nextRuns;
      runtime.wickets = nextWickets;
      runtime.legalBalls = nextLegalBalls;
      runtime.currentOverBalls += 1;

      const batRoster = getRoster(battingTeam).batters;
      if (outcome.isWicket && runtime.nextBatterIndex < batRoster.length) {
        runtime.striker = batRoster[runtime.nextBatterIndex];
        runtime.nextBatterIndex += 1;
      }

      // Rotate strike on odd runs completed by batters (or bye/legbye odd runs).
      const swapRuns =
        outcome.extraType === 'wide'
          ? outcome.runsExtras - 1
          : outcome.extraType === 'noball'
            ? outcome.runsBat
            : outcome.totalRuns;
      if (swapRuns % 2 === 1) {
        const temp = runtime.striker;
        runtime.striker = runtime.nonStriker;
        runtime.nonStriker = temp;
      }

      // End of over: swap strike and rotate bowler (never bowling back-to-back overs).
      if (outcome.isLegal && nextLegalBalls % 6 === 0) {
        const temp = runtime.striker;
        runtime.striker = runtime.nonStriker;
        runtime.nonStriker = temp;

        runtime.lastOverBowler = runtime.bowler;
        runtime.bowler = this.pickNextBowler(bowlingTeam, runtime.lastOverBowler);
        runtime.currentOverBalls = 0;
      }
    }

    const cycleBalls = this.repository.getBallsForCycle(matchId, updatedMatch.loop_count + 1);
    const scorecard = computeScorecard(updatedMatch, cycleBalls);
    const event: BallRecordedEvent = {
      matchId,
      ball: toBallDto(ball),
      match: toMatchDto(updatedMatch),
      scorecard,
      inningsEnded,
      matchReset,
    };

    this.eventBus.emitBall(event);
    return event;
  }

  private ensureRuntimeState(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    battingTeam: string,
    bowlingTeam: string
  ): InningsRuntimeState {
    const existing = this.stateByMatch.get(matchId);
    if (existing) {
      return existing;
    }

    const batRoster = getRoster(battingTeam).batters;
    const bowlRoster = getRoster(bowlingTeam).bowlers;
    const inningsBalls = this.repository.getBallsForInnings(matchId, cycle, innings);

    if (inningsBalls.length === 0) {
      const fresh: InningsRuntimeState = {
        striker: batRoster[0],
        nonStriker: batRoster[1],
        nextBatterIndex: 2,
        bowler: bowlRoster[0],
        lastOverBowler: null,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        currentOverBalls: 0,
      };
      this.stateByMatch.set(matchId, fresh);
      return fresh;
    }

    // Reconstruct state cleanly from persisted balls after a server restart.
    const last = inningsBalls[inningsBalls.length - 1];
    const usedBatters = new Set<string>();
    for (const b of inningsBalls) {
      usedBatters.add(b.batter);
      if (b.non_striker) {
        usedBatters.add(b.non_striker);
      }
    }

    const nextBatterIndex = Math.max(2, usedBatters.size);
    const dismissedLast = last.is_wicket === 1;
    let striker = dismissedLast
      ? batRoster[Math.min(nextBatterIndex, batRoster.length - 1)]
      : last.batter;
    let nonStriker = last.non_striker ?? batRoster[1];

    // Apply odd-run strike rotation from the last persisted delivery.
    const lastSwapRuns =
      last.extra_type === 'wide'
        ? last.runs_extras - 1
        : last.extra_type === 'noball'
          ? last.runs_bat
          : last.total_runs;
    if (lastSwapRuns % 2 === 1) {
      const temp = striker;
      striker = nonStriker;
      nonStriker = temp;
    }

    const completedOver = last.is_legal === 1 && last.score_legal_balls % 6 === 0;
    let bowler = last.bowler;
    let lastOverBowler: string | null = null;
    if (completedOver) {
      const temp = striker;
      striker = nonStriker;
      nonStriker = temp;
      lastOverBowler = last.bowler;
      bowler = this.pickNextBowler(bowlingTeam, lastOverBowler);
    }

    const restored: InningsRuntimeState = {
      striker,
      nonStriker,
      nextBatterIndex: dismissedLast ? nextBatterIndex + 1 : nextBatterIndex,
      bowler,
      lastOverBowler,
      runs: last.score_runs,
      wickets: last.score_wickets,
      legalBalls: last.score_legal_balls,
      currentOverBalls: completedOver ? 0 : last.score_legal_balls % 6,
    };
    this.stateByMatch.set(matchId, restored);
    return restored;
  }

  private pickNextBowler(bowlingTeam: string, previousBowler: string | null): string {
    const bowlers = getRoster(bowlingTeam).bowlers;
    const candidates = bowlers.filter((b) => b !== previousBowler);
    if (candidates.length === 0) {
      return bowlers[0];
    }
    return candidates[Math.floor(this.random() * candidates.length)];
  }
}
