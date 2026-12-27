import type { RequestHandler } from 'express';
import type { UserRole } from '../types/domain.js';
import type { AuthService } from '../modules/auth/auth.service.js';
import { AppError } from './errorHandler.js';

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const [scheme, token] = authorizationHeader.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null;
  }
  return token.trim();
}

export function createAuthMiddleware(authService: AuthService) {
  const authenticate: RequestHandler = (req, _res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Bearer token'));
      return;
    }

    try {
      const user = authService.verifyTokenAndLoadUser(token);
      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };

  const optionalAuth: RequestHandler = (req, _res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next();
      return;
    }
    try {
      req.user = authService.verifyTokenAndLoadUser(token);
    } catch {
      // Ignore invalid token on optional routes
    }
    next();
  };

  const requireRole = (...allowedRoles: UserRole[]): RequestHandler => {
    return (req, _res, next) => {
      if (!req.user) {
        next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
        return;
      }
      if (!allowedRoles.includes(req.user.role)) {
        next(
          new AppError(
            403,
            'FORBIDDEN',
            `This action requires role: ${allowedRoles.join(' or ')}`
          )
        );
        return;
      }
      next();
    };
  };

  return { authenticate, optionalAuth, requireRole };
}
