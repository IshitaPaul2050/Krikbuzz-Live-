import { withTransaction, type Database } from '../../db/connection.js';
import type { BallRecord, ExtraType, MatchRecord, MatchStatus } from '../../types/domain.js';

export interface InsertBallParams {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  overNumber: number;
  ballInOver: number;
  isLegal: boolean;
  batter: string;
  bowler: string;
  nonStriker: string | null;
  runsBat: number;
  runsExtras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  scoreRuns: number;
  scoreWickets: number;
  scoreLegalBalls: number;
  nextMatchState: {
    status: MatchStatus;
    currentInnings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    targetRuns: number | null;
    loopCount: number;
    winner: string | null;
  };
}

export interface RecordBallResult {
  ball: BallRecord;
  match: MatchRecord;
}

export class MatchesRepository {
  constructor(private readonly db: Database) {}

  listMatches(): MatchRecord[] {
    return this.db
      .prepare('SELECT * FROM matches ORDER BY created_at DESC, id ASC')
      .all() as unknown as MatchRecord[];
  }

  findById(matchId: string): MatchRecord | undefined {
    return this.db
      .prepare('SELECT * FROM matches WHERE id = ?')
      .get(matchId) as MatchRecord | undefined;
  }

  getBallsSince(matchId: string, sinceSeq: number, limit?: number): BallRecord[] {
    if (limit !== undefined) {
      return this.db
        .prepare(
          'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?'
        )
        .all(matchId, sinceSeq, limit) as unknown as BallRecord[];
    }
    return this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, sinceSeq) as unknown as BallRecord[];
  }

  getBallsForCycle(matchId: string, cycle: number): BallRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC'
      )
      .all(matchId, cycle) as unknown as BallRecord[];
  }

  getLastBallForCycle(matchId: string, cycle: number): BallRecord | undefined {
    return this.db
      .prepare(
        'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq DESC LIMIT 1'
      )
      .get(matchId, cycle) as BallRecord | undefined;
  }

  getBallsForInnings(matchId: string, cycle: number, innings: 1 | 2): BallRecord[] {
    return this.db
      .prepare(
        'SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? ORDER BY seq ASC'
      )
      .all(matchId, cycle, innings) as unknown as BallRecord[];
  }

  /**
   * Atomically assigns next monotonically increasing seq = last_seq + 1,
   * inserts the ball, and advances match state inside one SQLite write transaction.
   */
  recordBallAtomic(params: InsertBallParams): RecordBallResult {
    return withTransaction(this.db, () => {
      const current = this.findById(params.matchId);
      if (!current) {
        throw new Error(`Match '${params.matchId}' not found`);
      }

      const nextSeq = current.last_seq + 1;

      this.db
        .prepare(
          `INSERT INTO balls (
            match_id, cycle, seq, innings, over_number, ball_in_over, is_legal,
            batter, bowler, non_striker,
            runs_bat, runs_extras, extra_type, total_runs,
            is_wicket, wicket_type, dismissed_batter,
            score_runs, score_wickets, score_legal_balls
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          params.matchId,
          params.cycle,
          nextSeq,
          params.innings,
          params.overNumber,
          params.ballInOver,
          params.isLegal ? 1 : 0,
          params.batter,
          params.bowler,
          params.nonStriker,
          params.runsBat,
          params.runsExtras,
          params.extraType,
          params.totalRuns,
          params.isWicket ? 1 : 0,
          params.wicketType,
          params.dismissedBatter,
          params.scoreRuns,
          params.scoreWickets,
          params.scoreLegalBalls
        );

      const { nextMatchState } = params;
      this.db
        .prepare(
          `UPDATE matches
             SET last_seq = ?,
                 status = ?,
                 current_innings = ?,
                 batting_team = ?,
                 bowling_team = ?,
                 target_runs = ?,
                 loop_count = ?,
                 winner = ?,
                 updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          nextSeq,
          nextMatchState.status,
          nextMatchState.currentInnings,
          nextMatchState.battingTeam,
          nextMatchState.bowlingTeam,
          nextMatchState.targetRuns,
          nextMatchState.loopCount,
          nextMatchState.winner,
          params.matchId
        );

      const ball = this.db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?')
        .get(params.matchId, nextSeq) as unknown as BallRecord;
      const match = this.findById(params.matchId) as MatchRecord;

      return { ball, match };
    });
  }
}
