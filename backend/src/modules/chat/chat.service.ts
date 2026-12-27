import crypto from 'node:crypto';
import { AppError } from '../../middleware/errorHandler.js';
import type { PublicUser } from '../../types/domain.js';
import type { ModerationService } from '../ai/moderationService.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import type { ChatMessageDto, ChatRepository } from './chat.repository.js';
import type { SlidingWindowRateLimiter } from './rateLimiter.js';

export type ChatBroadcastFn = (message: ChatMessageDto) => void;

export class ChatService {
  private onBroadcast: ChatBroadcastFn | null = null;

  constructor(
    private readonly matchesRepository: MatchesRepository,
    private readonly chatRepository: ChatRepository,
    private readonly rateLimiter: SlidingWindowRateLimiter,
    private readonly moderationService: ModerationService
  ) {}

  setBroadcaster(fn: ChatBroadcastFn): void {
    this.onBroadcast = fn;
  }

  getMessages(matchId: string, limit = 50): ChatMessageDto[] {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }
    return this.chatRepository.listApproved(matchId, limit);
  }

  async postMessage(
    matchId: string,
    user: PublicUser,
    text: string
  ): Promise<{ message: ChatMessageDto; retryAfterSeconds?: number }> {
    const match = this.matchesRepository.findById(matchId);
    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', `Match '${matchId}' not found`);
    }

    // Check rate limit BEFORE moderation so spammers cannot burn LLM quota.
    const rate = this.rateLimiter.consume(user.id);
    if (!rate.allowed) {
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Rate limit exceeded. Try again in ${rate.retryAfterSeconds}s.`,
        { retryAfterSeconds: rate.retryAfterSeconds }
      );
    }

    const trimmed = text.trim();
    const verdict = await this.moderationService.moderate(trimmed);

    if (!verdict.allowed) {
      // Audit blocked message in DB without broadcasting or exposing it publicly.
      this.chatRepository.create({
        id: crypto.randomUUID(),
        matchId,
        userId: user.id,
        text: trimmed,
        moderationStatus: 'blocked',
        moderationReason: verdict.reason,
      });

      throw new AppError(
        422,
        'MODERATION_BLOCKED',
        verdict.reason ?? 'Message blocked by AI moderation',
        { source: verdict.source, reason: verdict.reason }
      );
    }

    const message = this.chatRepository.create({
      id: crypto.randomUUID(),
      matchId,
      userId: user.id,
      text: trimmed,
      moderationStatus: 'approved',
      moderationReason: null,
    });

    this.onBroadcast?.(message);
    return { message };
  }
}
