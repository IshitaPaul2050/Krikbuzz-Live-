import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.js';
import type { Database } from './db/connection.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { MatchesRepository } from './modules/matches/matches.repository.js';
import { createMatchesRouter } from './modules/matches/matches.routes.js';
import { createAdminRouter } from './modules/users/users.routes.js';

export interface AppDependencies {
  db: Database;
  config: AppConfig;
  enableRequestLogging?: boolean;
}

export function createApp({
  db,
  config,
  enableRequestLogging = config.nodeEnv !== 'test',
}: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  if (enableRequestLogging) {
    app.use(requestLogger);
  }

  // Wire repositories and services
  const authRepository = new AuthRepository(db);
  const authService = new AuthService(authRepository, {
    jwtSecret: config.jwtSecret,
    jwtExpiresIn: config.jwtExpiresIn,
    bcryptRounds: config.bcryptRounds,
  });
  const matchesRepository = new MatchesRepository(db);

  const { authenticate, requireRole } = createAuthMiddleware(authService);

  // API routes
  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter(authService, authenticate));
  app.use('/api/matches', createMatchesRouter(matchesRepository, authenticate, requireRole));
  app.use('/api/admin', createAdminRouter(authService, authenticate, requireRole));

  // Error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
