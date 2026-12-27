import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.js';
import type { Database } from './db/connection.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { createAiRouter } from './modules/ai/ai.routes.js';
import { AskService } from './modules/ai/askService.js';
import { CommentaryService } from './modules/ai/commentaryService.js';
import { InningsSummaryService } from './modules/ai/inningsSummaryService.js';
import { createLlmClient, type LlmClient } from './modules/ai/llmClient.js';
import { ModerationService } from './modules/ai/moderationService.js';
import { AuthRepository } from './modules/auth/auth.repository.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { ChatRepository } from './modules/chat/chat.repository.js';
import { createChatRouter } from './modules/chat/chat.routes.js';
import { ChatService } from './modules/chat/chat.service.js';
import { SlidingWindowRateLimiter } from './modules/chat/rateLimiter.js';
import { createHealthRouter } from './modules/health/health.routes.js';
import { MatchEventBus } from './modules/matches/events.js';
import { MatchesRepository } from './modules/matches/matches.repository.js';
import { createMatchesRouter } from './modules/matches/matches.routes.js';
import { BallSimulator } from './modules/matches/simulator.js';
import { PredictionsRepository } from './modules/predictions/predictions.repository.js';
import { createPredictionsRouter } from './modules/predictions/predictions.routes.js';
import { PredictionsService } from './modules/predictions/predictions.service.js';
import { createAdminRouter } from './modules/users/users.routes.js';

export interface AppDependencies {
  db: Database;
  config: AppConfig;
  enableRequestLogging?: boolean;
  eventBus?: MatchEventBus;
  simulator?: BallSimulator;
  llmClient?: LlmClient;
}

export interface AppBundle {
  app: Express;
  eventBus: MatchEventBus;
  simulator: BallSimulator;
  matchesRepository: MatchesRepository;
  predictionsService: PredictionsService;
  chatService: ChatService;
  commentaryService: CommentaryService;
  askService: AskService;
  summaryService: InningsSummaryService;
}

export function createAppWithContext({
  db,
  config,
  enableRequestLogging = config.nodeEnv !== 'test',
  eventBus: providedEventBus,
  simulator: providedSimulator,
  llmClient: providedLlmClient,
}: AppDependencies): AppBundle {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
        },
      },
    })
  );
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
  const predictionsRepository = new PredictionsRepository(db);
  const predictionsService = new PredictionsService(
    db,
    matchesRepository,
    predictionsRepository
  );
  const llmClient = providedLlmClient ?? createLlmClient(config.ai);
  const moderationService = new ModerationService(llmClient);
  const chatRepository = new ChatRepository(db);
  const chatRateLimiter = new SlidingWindowRateLimiter(
    config.chatRateLimitMax,
    config.chatRateLimitWindowMs
  );
  const chatService = new ChatService(
    matchesRepository,
    chatRepository,
    chatRateLimiter,
    moderationService
  );
  const commentaryService = new CommentaryService(db, llmClient);
  const askService = new AskService(matchesRepository, llmClient);
  const summaryService = new InningsSummaryService(db, matchesRepository, llmClient);

  const eventBus = providedEventBus ?? new MatchEventBus();
  const simulator =
    providedSimulator ??
    new BallSimulator(matchesRepository, eventBus, {
      matchId: 'demo',
      intervalMs: config.simulatorIntervalMs,
    });

  const { authenticate, requireRole } = createAuthMiddleware(authService);

  // API routes
  app.use('/api/health', createHealthRouter());
  app.use('/api/auth', createAuthRouter(authService, authenticate));
  app.use(
    '/api/matches',
    createMatchesRouter(matchesRepository, simulator, authenticate, requireRole)
  );
  app.use('/api/matches', createPredictionsRouter(predictionsService, authenticate));
  app.use('/api/matches', createChatRouter(chatService, authenticate));
  app.use('/api/matches', createAiRouter(askService, summaryService, matchesRepository));
  app.use('/api/admin', createAdminRouter(authService, authenticate, requireRole));

  // Optional same-origin static frontend hosting (used by single-service Render/Docker deploys).
  if (config.staticDir) {
    const resolvedStaticDir = path.resolve(config.staticDir);
    if (fs.existsSync(resolvedStaticDir)) {
      app.use(express.static(resolvedStaticDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path === '/api' || req.path.startsWith('/ws')) {
          next();
          return;
        }
        res.sendFile(path.join(resolvedStaticDir, 'index.html'));
      });
    }
  }

  // Error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    eventBus,
    simulator,
    matchesRepository,
    predictionsService,
    chatService,
    commentaryService,
    askService,
    summaryService,
  };
}

export function createApp(deps: AppDependencies): Express {
  return createAppWithContext(deps).app;
}
