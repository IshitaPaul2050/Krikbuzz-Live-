import { Router, type RequestHandler } from 'express';
import { validate } from '../../middleware/validate.js';
import type { AuthService } from './auth.service.js';
import { createAuthController } from './auth.controller.js';
import { loginSchema, signupSchema } from './auth.schema.js';

export function createAuthRouter(authService: AuthService, authenticate: RequestHandler): Router {
  const router = Router();
  const controller = createAuthController(authService);

  router.post('/signup', validate({ body: signupSchema }), controller.signup);
  router.post('/login', validate({ body: loginSchema }), controller.login);
  router.get('/me', authenticate, controller.me);

  return router;
}
