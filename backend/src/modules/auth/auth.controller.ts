import type { RequestHandler } from 'express';
import type { AuthService } from './auth.service.js';
import type { LoginInput, SignupInput } from './auth.schema.js';

export function createAuthController(authService: AuthService) {
  const signup: RequestHandler = async (req, res, next) => {
    try {
      const result = await authService.signup(req.body as SignupInput);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  const login: RequestHandler = async (req, res, next) => {
    try {
      const result = await authService.login(req.body as LoginInput);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  const me: RequestHandler = (req, res) => {
    res.status(200).json({ user: req.user });
  };

  return { signup, login, me };
}
