import { Router, type RequestHandler } from 'express';
import type { UserRole } from '../../types/domain.js';
import type { AuthService } from '../auth/auth.service.js';

export function createAdminRouter(
  authService: AuthService,
  authenticate: RequestHandler,
  requireRole: (...roles: UserRole[]) => RequestHandler
): Router {
  const router = Router();

  router.use(authenticate, requireRole('admin'));

  router.get('/users', (_req, res) => {
    const users = authService.listUsers();
    res.status(200).json({ users });
  });

  return router;
}
