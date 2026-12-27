import type { Database } from '../../db/connection.js';
import type {
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionRecord,
} from '../../types/domain.js';

export interface CreatePredictionParams {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  innings: 1 | 2;
  overNumber: number;
  bucket: PredictionBucket;
}

export class PredictionsRepository {
  constructor(private readonly db: Database) {}

  create(params: CreatePredictionParams): PredictionRecord {
    this.db
      .prepare(
        `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_number, bucket, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(
        params.id,
        params.matchId,
        params.cycle,
        params.userId,
        params.innings,
        params.overNumber,
        params.bucket
      );

    return this.db
      .prepare('SELECT * FROM predictions WHERE id = ?')
      .get(params.id) as unknown as PredictionRecord;
  }

  findByUserForMatch(matchId: string, userId: string, cycle?: number): PredictionRecord[] {
    if (cycle !== undefined) {
      return this.db
        .prepare(
          `SELECT * FROM predictions
            WHERE match_id = ? AND user_id = ? AND cycle = ?
            ORDER BY innings ASC, over_number ASC`
        )
        .all(matchId, userId, cycle) as unknown as PredictionRecord[];
    }
    return this.db
      .prepare(
        `SELECT * FROM predictions
          WHERE match_id = ? AND user_id = ?
          ORDER BY cycle DESC, innings ASC, over_number ASC`
      )
      .all(matchId, userId) as unknown as PredictionRecord[];
  }

  hasAnyBallInOver(matchId: string, cycle: number, innings: 1 | 2, overNumber: number): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM balls
          WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?
          LIMIT 1`
      )
      .get(matchId, cycle, innings, overNumber) as { found: number } | undefined;
    return row !== undefined;
  }

  sumOverRuns(matchId: string, cycle: number, innings: 1 | 2, overNumber: number): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(total_runs), 0) AS total
           FROM balls
          WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?`
      )
      .get(matchId, cycle, innings, overNumber) as { total: number };
    return Number(row.total);
  }

  lockPendingForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    overNumber: number
  ): number {
    const res = this.db
      .prepare(
        `UPDATE predictions
            SET status = 'locked'
          WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?
            AND status = 'pending'`
      )
      .run(matchId, cycle, innings, overNumber);
    return Number(res.changes);
  }

  findUnscoredForOver(
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    overNumber: number
  ): PredictionRecord[] {
    return this.db
      .prepare(
        `SELECT * FROM predictions
          WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ?
            AND status IN ('pending', 'locked')`
      )
      .all(matchId, cycle, innings, overNumber) as unknown as PredictionRecord[];
  }

  markScored(
    id: string,
    actualRuns: number,
    actualBucket: PredictionBucket,
    pointsAwarded: number
  ): void {
    this.db
      .prepare(
        `UPDATE predictions
            SET status = 'scored',
                actual_runs = ?,
                actual_bucket = ?,
                points_awarded = ?,
                scored_at = datetime('now')
          WHERE id = ?`
      )
      .run(actualRuns, actualBucket, pointsAwarded, id);
  }

  getLeaderboard(matchId: string): LeaderboardEntryDto[] {
    const rows = this.db
      .prepare(
        `SELECT
            u.id AS user_id,
            u.name AS name,
            COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points_awarded ELSE 0 END), 0) AS points,
            SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS scored_count,
            SUM(CASE WHEN p.status = 'scored' AND p.points_awarded = 10 THEN 1 ELSE 0 END) AS exact_hits,
            SUM(CASE WHEN p.status = 'scored' AND p.points_awarded = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
            SUM(CASE WHEN p.status IN ('pending', 'locked') THEN 1 ELSE 0 END) AS pending_count
          FROM predictions p
          INNER JOIN users u ON u.id = p.user_id
          WHERE p.match_id = ?
          GROUP BY u.id, u.name
          ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`
      )
      .all(matchId) as Array<{
      user_id: string;
      name: string;
      points: number;
      scored_count: number;
      exact_hits: number;
      adjacent_hits: number;
      pending_count: number;
    }>;

    return rows.map((row, idx) => ({
      rank: idx + 1,
      userId: row.user_id,
      name: row.name,
      points: Number(row.points),
      scoredCount: Number(row.scored_count),
      exactHits: Number(row.exact_hits),
      adjacentHits: Number(row.adjacent_hits),
      pendingCount: Number(row.pending_count),
    }));
  }
}
