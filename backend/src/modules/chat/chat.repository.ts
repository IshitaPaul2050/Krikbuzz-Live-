import type { Database } from '../../db/connection.js';
import type { ModerationStatus } from '../../types/domain.js';

export interface ChatMessageRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  moderation_status: ModerationStatus;
  moderation_reason: string | null;
  created_at: string;
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface CreateChatMessageParams {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  moderationStatus: ModerationStatus;
  moderationReason: string | null;
}

export class ChatRepository {
  constructor(private readonly db: Database) {}

  create(params: CreateChatMessageParams): ChatMessageDto {
    this.db
      .prepare(
        `INSERT INTO chat_messages (
          id, match_id, user_id, text, moderation_status, moderation_reason
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.matchId,
        params.userId,
        params.text,
        params.moderationStatus,
        params.moderationReason
      );

    const row = this.db
      .prepare(
        `SELECT cm.id, cm.match_id, cm.user_id, u.name AS user_name,
                cm.text, cm.moderation_status, cm.moderation_reason, cm.created_at
           FROM chat_messages cm
           INNER JOIN users u ON u.id = cm.user_id
          WHERE cm.id = ?`
      )
      .get(params.id) as unknown as ChatMessageRow;

    return toChatMessageDto(row);
  }

  listApproved(matchId: string, limit = 50): ChatMessageDto[] {
    const rows = this.db
      .prepare(
        `SELECT cm.id, cm.match_id, cm.user_id, u.name AS user_name,
                cm.text, cm.moderation_status, cm.moderation_reason, cm.created_at
           FROM chat_messages cm
           INNER JOIN users u ON u.id = cm.user_id
          WHERE cm.match_id = ? AND cm.moderation_status = 'approved'
          ORDER BY cm.created_at DESC, cm.rowid DESC
          LIMIT ?`
      )
      .all(matchId, limit) as unknown as ChatMessageRow[];

    return rows.reverse().map(toChatMessageDto);
  }
}

function toChatMessageDto(row: ChatMessageRow): ChatMessageDto {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt: row.created_at,
  };
}
