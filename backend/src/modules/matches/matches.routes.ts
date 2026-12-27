import { Router, type RequestHandler } from 'express';
import { AppError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';
import type { UserRole } from '../../types/domain.js';
import type { MatchesRepository } from './matches.repository.js';
import { ballsQuerySchema, matchIdParamSchema, type BallsQuery } from './matches.schema.js';

export function createMatchesRouter(
  matchesRepository: MatchesRepository,
  authenticate: RequestHandler,
  requireRole: (...roles: UserRole[]) => RequestHandler
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const matches = matchesRepository.listMatches().map((m) => ({
      id: m.id,
      title: m.title,
      teamA: m.team_a,
      teamB: m.team_b,
      teamAShort: m.team_a_short,
      teamBShort: m.team_b_short,
      venue: m.venue,
      format: m.format,
      oversLimit: m.overs_limit,
      status: m.status,
      currentInnings: m.current_innings,
      battingTeam: m.batting_team,
      bowlingTeam: m.bowling_team,
      targetRuns: m.target_runs,
      lastSeq: m.last_seq,
      winner: m.winner,
    }));
    res.status(200).json({ matches });
  });

  router.get('/:id', validate({ params: matchIdParamSchema }), (req, res, next) => {
    const match = matchesRepository.findById(req.params.id);
    if (!match) {
      next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
      return;
    }
    res.status(200).json({
      match: {
        id: match.id,
        title: match.title,
        teamA: match.team_a,
        teamB: match.team_b,
        teamAShort: match.team_a_short,
        teamBShort: match.team_b_short,
        venue: match.venue,
        format: match.format,
        oversLimit: match.overs_limit,
        status: match.status,
        currentInnings: match.current_innings,
        battingTeam: match.batting_team,
        bowlingTeam: match.bowling_team,
        targetRuns: match.target_runs,
        lastSeq: match.last_seq,
        winner: match.winner,
      },
    });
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

      const { since } = req.query as unknown as BallsQuery;
      const balls = matchesRepository.getBallsSince(match.id, since);
      res.status(200).json({ balls });
    }
  );

  // Admin-only endpoint; simulator trigger implementation lands in Phase 2.
  router.post(
    '/:id/simulate',
    authenticate,
    requireRole('admin'),
    validate({ params: matchIdParamSchema }),
    (req, res, next) => {
      const match = matchesRepository.findById(req.params.id);
      if (!match) {
        next(new AppError(404, 'MATCH_NOT_FOUND', `Match '${req.params.id}' not found`));
        return;
      }
      res.status(501).json({
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'Ball simulator trigger will be implemented in Phase 2',
        },
      });
    }
  );

  return router;
}
