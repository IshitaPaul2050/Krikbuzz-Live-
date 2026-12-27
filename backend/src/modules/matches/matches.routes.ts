import { Router, type RequestHandler } from 'express';
import { AppError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';
import { toBallDto, toMatchDto, type UserRole } from '../../types/domain.js';
import type { MatchesRepository } from './matches.repository.js';
import {
  ballsQuerySchema,
  matchIdParamSchema,
  simulateBodySchema,
  type BallsQuery,
  type SimulateBody,
} from './matches.schema.js';
import { computeScorecard } from './scorecard.js';
import type { BallSimulator } from './simulator.js';

export function createMatchesRouter(
  matchesRepository: MatchesRepository,
  simulator: BallSimulator,
  authenticate: RequestHandler,
  requireRole: (...roles: UserRole[]) => RequestHandler
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const matches = matchesRepository.listMatches().map((m) => {
      const cycle = m.loop_count + 1;
      const cycleBalls = matchesRepository.getBallsForCycle(m.id, cycle);
      const scorecard = computeScorecard(m, cycleBalls);
      return {
        ...toMatchDto(m),
        score: scorecard.current,
      };
    });
    res.status(200).json({ matches });
  });

  router.get('/:id', validate({ params: matchIdParamSchema }), (req, res, next) => {
    const match = matchesRepository.findById(req.params.id);
    if (!match) {
      next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
      return;
    }

    const cycle = match.loop_count + 1;
    const cycleBalls = matchesRepository.getBallsForCycle(match.id, cycle);
    const scorecard = computeScorecard(match, cycleBalls);
    const recentBalls = cycleBalls.slice(-12).reverse().map(toBallDto);

    res.status(200).json({
      match: {
        ...toMatchDto(match),
        score: scorecard.current,
        innings: scorecard.innings,
        recentBalls,
      },
      scorecard,
    });
  });

  router.get('/:id/scorecard', validate({ params: matchIdParamSchema }), (req, res, next) => {
    const match = matchesRepository.findById(req.params.id);
    if (!match) {
      next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
      return;
    }

    const cycle = match.loop_count + 1;
    const cycleBalls = matchesRepository.getBallsForCycle(match.id, cycle);
    const scorecard = computeScorecard(match, cycleBalls);

    res.status(200).json({ scorecard });
  });

  router.get(
    '/:id/balls',
    validate({ params: matchIdParamSchema, query: ballsQuerySchema }),
    (req, res, next) => {
      const match = matchesRepository.findById(req.params.id);
      if (!match) {
        next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
        return;
      }

      const { since, limit } = req.query as unknown as BallsQuery;
      const rows = matchesRepository.getBallsSince(match.id, since, limit);
      const balls = rows.map(toBallDto);
      const lastReturnedSeq = balls.length > 0 ? balls[balls.length - 1].seq : since;
      const hasMore = lastReturnedSeq < match.last_seq;

      res.status(200).json({
        balls,
        lastSeq: match.last_seq,
        hasMore,
      });
    }
  );

  // Admin-only endpoint: manually step N balls or start/stop the demo auto-simulator.
  router.post(
    '/:id/simulate',
    authenticate,
    requireRole('admin'),
    validate({ params: matchIdParamSchema, body: simulateBodySchema }),
    (req, res, next) => {
      const match = matchesRepository.findById(req.params.id);
      if (!match) {
        next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
        return;
      }

      const body = req.body as SimulateBody;

      if (body.action === 'start') {
        simulator.start();
        res.status(200).json({
          matchId: match.id,
          running: simulator.isRunning(),
          lastSeq: match.last_seq,
        });
        return;
      }

      if (body.action === 'stop') {
        simulator.stop();
        res.status(200).json({
          matchId: match.id,
          running: simulator.isRunning(),
          lastSeq: match.last_seq,
        });
        return;
      }

      const events = simulator.simulateBalls(match.id, body.count);
      const latest = events[events.length - 1];

      res.status(200).json({
        matchId: match.id,
        generated: events.length,
        balls: events.map((e) => e.ball),
        match: latest.match,
        scorecard: latest.scorecard,
        lastSeq: latest.match.lastSeq,
      });
    }
  );

  return router;
}
