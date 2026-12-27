import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';
import { matchIdParamSchema } from '../matches/matches.schema.js';
import type { ChatService } from './chat.service.js';

const postChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Message text cannot be empty')
    .max(500, 'Message must be at most 500 characters'),
});

const listChatQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function createChatRouter(
  chatService: ChatService,
  authenticate: RequestHandler
): Router {
  const router = Router();

  router.get(
    '/:id/chat',
    validate({ params: matchIdParamSchema, query: listChatQuerySchema }),
    (req, res, next) => {
      try {
        const { limit } = req.query as unknown as { limit: number };
        const messages = chatService.getMessages(req.params.id, limit);
        res.status(200).json({ matchId: req.params.id, messages });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    '/:id/chat',
    authenticate,
    validate({ params: matchIdParamSchema, body: postChatSchema }),
    async (req, res, next) => {
      try {
        const { text } = req.body as { text: string };
        const { message } = await chatService.postMessage(req.params.id, req.user!, text);
        res.status(201).json({ message });
      } catch (error) {
        if (
          error instanceof AppError &&
          error.code === 'RATE_LIMITED' &&
          error.details &&
          typeof error.details === 'object' &&
          'retryAfterSeconds' in error.details
        ) {
          res.setHeader(
            'Retry-After',
            String((error.details as { retryAfterSeconds: number }).retryAfterSeconds)
          );
        }
        next(error);
      }
    }
  );

  return router;
}
