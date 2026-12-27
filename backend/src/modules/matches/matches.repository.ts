import type { Database } from '../../db/connection.js';
import type { BallRecord, MatchRecord } from '../../types/domain.js';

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

  getBallsSince(matchId: string, sinceSeq: number): BallRecord[] {
    return this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, sinceSeq) as unknown as BallRecord[];
  }
}
