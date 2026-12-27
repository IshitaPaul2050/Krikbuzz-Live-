import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';
import type { MatchesRepository } from '../matches/matches.repository.js';
import { matchIdParamSchema } from '../matches/matches.schema.js';
import type { AskService } from './askService.js';
import type { InningsSummaryService } from './inningsSummaryService.js';

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Question cannot be empty')
    .max(300, 'Question must be at most 300 characters'),
});

export function createAiRouter(
  askService: AskService,
  summaryService: InningsSummaryService,
  matchesRepository: MatchesRepository
): Router {
  const router = Router();

  router.post(
    '/:id/ask',
    validate({ params: matchIdParamSchema, body: askBodySchema }),
    async (req, res, next) => {
      try {
        const { question } = req.body as { question: string };
        const result = await askService.ask(req.params.id, question);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  router.get('/:id/summaries', validate({ params: matchIdParamSchema }), (req, res, next) => {
    const match = matchesRepository.findById(req.params.id);
    if (!match) {
      next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
      return;
    }
    const summaries = summaryService.listSummaries(match.id);
    res.status(200).json({ matchId: match.id, summaries });
  });

  return router;
}
