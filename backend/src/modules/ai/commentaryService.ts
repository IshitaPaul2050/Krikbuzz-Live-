import type { Database } from '../../db/connection.js';
import type { BallDto } from '../../types/domain.js';
import type { BallRecordedEvent } from '../matches/events.js';
import type { LlmClient } from './llmClient.js';

export interface CommentaryUpdate {
  matchId: string;
  seq: number;
  commentary: string;
  source: 'llm' | 'fallback';
}

export type CommentaryBroadcastFn = (update: CommentaryUpdate) => void;

/**
 * Generates strictly data-grounded one-line cricket commentary directly from the ball payload.
 */
export function buildGroundedCommentaryFallback(ball: BallDto): string {
  const prefix = `${ball.overLabel}: ${ball.bowler} to ${ball.batter},`;

  if (ball.isWicket) {
    const wt = ball.wicketType ?? 'out';
    const extraRun = ball.totalRuns > 0 ? ` (${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} taken)` : '';
    return `${prefix} WICKET! ${ball.dismissedBatter ?? ball.batter} is ${wt}${extraRun} — score moves to ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.extraType === 'wide') {
    return `${prefix} wide ball for ${ball.totalRuns} extra run${ball.totalRuns === 1 ? '' : 's'} — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.extraType === 'noball') {
    const batNote = ball.runsBat > 0 ? ` plus ${ball.runsBat} off the bat` : '';
    return `${prefix} no ball (${ball.totalRuns} total${batNote}) — free hit next, ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    return `${prefix} ${ball.runsExtras} ${label}${ball.runsExtras === 1 ? '' : 's'} — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.runsBat === 6) {
    return `${prefix} SIX! Clean strike for 6 runs — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.runsBat === 4) {
    return `${prefix} FOUR! Driven away for 4 runs — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  if (ball.runsBat === 0) {
    return `${prefix} dot ball, no run — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
  }

  return `${prefix} ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} — ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs}).`;
}

export class CommentaryService {
  private onBroadcast: CommentaryBroadcastFn | null = null;
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly db: Database,
    private readonly llm: LlmClient
  ) {}

  setBroadcaster(fn: CommentaryBroadcastFn): void {
    this.onBroadcast = fn;
  }

  /**
   * Fire-and-forget async hook so commentary NEVER blocks ball delivery or WebSocket broadcast.
   */
  queueBallCommentary(event: BallRecordedEvent): void {
    const key = `${event.matchId}:${event.ball.seq}`;
    if (this.inFlight.has(key)) {
      return;
    }
    this.inFlight.add(key);

    void this.generateAndSave(event)
      .catch((error) => {
        console.warn(`[commentary] Failed for ${key}:`, error instanceof Error ? error.message : error);
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
  }

  async generateAndSave(event: BallRecordedEvent): Promise<CommentaryUpdate> {
    const { matchId, ball } = event;
    let commentary: string | null = null;
    let source: 'llm' | 'fallback' = 'fallback';

    if (this.llm.isExternal) {
      const ballFacts = {
        innings: ball.innings,
        over: ball.overLabel,
        batter: ball.batter,
        bowler: ball.bowler,
        runsBat: ball.runsBat,
        runsExtras: ball.runsExtras,
        extraType: ball.extraType,
        totalRuns: ball.totalRuns,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
        dismissedBatter: ball.dismissedBatter,
        score: `${ball.score.runs}/${ball.score.wickets}`,
        overs: ball.score.overs,
        runRate: ball.score.runRate,
      };

      const raw = await this.llm.complete({
        system:
          'You are a concise cricket commentator. Write EXACTLY ONE lively sentence (max 24 words) describing ONLY the ball data provided. Never invent shot types, crowd reactions, weather, fielding positions, or any number not in the JSON.',
        user: JSON.stringify(ballFacts),
        maxTokens: 60,
        temperature: 0.3,
      });

      if (raw) {
        commentary = raw.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
        source = 'llm';
      }
    }

    if (!commentary) {
      commentary = buildGroundedCommentaryFallback(ball);
      source = 'fallback';
    }

    this.db
      .prepare(
        `UPDATE balls
            SET commentary = ?, commentary_status = 'ready'
          WHERE match_id = ? AND seq = ?`
      )
      .run(commentary, matchId, ball.seq);

    const update: CommentaryUpdate = {
      matchId,
      seq: ball.seq,
      commentary,
      source,
    };
    this.onBroadcast?.(update);
    return update;
  }
}
