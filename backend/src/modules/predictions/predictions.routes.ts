import { Router, type RequestHandler } from 'express';
import { validate } from '../../middleware/validate.js';
import { matchIdParamSchema } from '../matches/matches.schema.js';
import { createPredictionSchema, type CreatePredictionInput } from './predictions.schema.js';
import type { PredictionsService } from './predictions.service.js';

export function createPredictionsRouter(
  predictionsService: PredictionsService,
  authenticate: RequestHandler
): Router {
  const router = Router();

  router.post(
    '/:id/predictions',
    authenticate,
    validate({ params: matchIdParamSchema, body: createPredictionSchema }),
    (req, res, next) => {
      try {
        const userId = req.user!.id;
        const input = req.body as CreatePredictionInput;
        const prediction = predictionsService.placePrediction(req.params.id, userId, input);
        res.status(201).json({ prediction });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    '/:id/predictions/me',
    authenticate,
    validate({ params: matchIdParamSchema }),
    (req, res, next) => {
      try {
        const predictions = predictionsService.getMyPredictions(req.params.id, req.user!.id);
        res.status(200).json({ predictions });
      } catch (error) {
        next(error);
      }
    }
  );

  router.get(
    '/:id/leaderboard',
    validate({ params: matchIdParamSchema }),
    (req, res, next) => {
      try {
        const leaderboard = predictionsService.getLeaderboard(req.params.id);
        res.status(200).json({
          matchId: req.params.id,
          leaderboard,
        });
      } catch (error) {
        next(error);
      }
    }
  );

  return router;
}
