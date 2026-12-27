import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAppWithContext } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createDatabase, type Database } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';
import type { LlmClient } from '../src/modules/ai/llmClient.js';
import type { BallSimulator } from '../src/modules/matches/simulator.js';
import { WebSocketHub } from '../src/modules/realtime/wsHub.js';

export const TEST_ADMIN = {
  email: 'admin@krikbuzz.test',
  password: 'StrongAdminPassword123!',
  name: 'Test Admin',
};

export interface TestContext {
  db: Database;
  server: http.Server;
  baseUrl: string;
  wsUrl: string;
  config: AppConfig;
  simulator: BallSimulator;
  wsHub: WebSocketHub;
  close: () => Promise<void>;
}

export async function createTestContext(options?: {
  llmClient?: LlmClient;
  chatRateLimitMax?: number;
  chatRateLimitWindowMs?: number;
}): Promise<TestContext> {
  const db = createDatabase(':memory:');
  runMigrations(db);
  seedDatabase(db, {
    adminEmail: TEST_ADMIN.email,
    adminPassword: TEST_ADMIN.password,
    adminName: TEST_ADMIN.name,
    bcryptRounds: 4,
  });

  const config: AppConfig = {
    nodeEnv: 'test',
    port: 0,
    corsOrigins: ['http://localhost:3000'],
    databasePath: ':memory:',
    jwtSecret: 'test-only-jwt-secret-key-at-least-32-chars-long',
    jwtExpiresIn: '1h',
    bcryptRounds: 4,
    adminEmail: TEST_ADMIN.email,
    adminPassword: TEST_ADMIN.password,
    adminName: TEST_ADMIN.name,
    simulatorEnabled: false,
    simulatorIntervalMs: 3000,
    wsHeartbeatMs: 30000,
    chatRateLimitMax: options?.chatRateLimitMax ?? 5,
    chatRateLimitWindowMs: options?.chatRateLimitWindowMs ?? 10000,
    ai: {
      provider: 'mock',
      timeoutMs: 3000,
      geminiModel: 'gemini-2.0-flash',
      groqModel: 'llama-3.1-8b-instant',
      openrouterModel: 'meta-llama/llama-3.1-8b-instruct:free',
      openaiModel: 'gpt-4o-mini',
    },
  };

  const {
    app,
    eventBus,
    simulator,
    matchesRepository,
    predictionsService,
    chatService,
    commentaryService,
    summaryService,
  } = createAppWithContext({
    db,
    config,
    enableRequestLogging: false,
    llmClient: options?.llmClient,
  });

  const server = http.createServer(app);
  const wsHub = new WebSocketHub(server, matchesRepository, {
    heartbeatMs: config.wsHeartbeatMs,
    path: '/ws',
  });

  chatService.setBroadcaster((message) => {
    wsHub.broadcastRaw(message.matchId, { type: 'chat', matchId: message.matchId, message });
  });
  commentaryService.setBroadcaster((update) => {
    wsHub.broadcastRaw(update.matchId, {
      type: 'commentary',
      matchId: update.matchId,
      seq: update.seq,
      commentary: update.commentary,
      source: update.source,
    });
  });
  summaryService.setBroadcaster((summary) => {
    wsHub.broadcastRaw(summary.matchId, {
      type: 'innings_summary',
      matchId: summary.matchId,
      summary,
    });
  });

  const unsub = eventBus.onBall((event) => {
    const result = predictionsService.handleBallRecorded(event);
    wsHub.broadcastBall(event);
    if (result.locked) {
      wsHub.broadcastPredictionLocked(result.locked);
    }
    if (result.scored) {
      wsHub.broadcastLeaderboard(
        result.scored.matchId,
        result.scored.leaderboard,
        result.scored
      );
    }
    commentaryService.queueBallCommentary(event);
    summaryService.queueInningsSummary(event);
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsUrl = `ws://127.0.0.1:${address.port}/ws`;

  return {
    db,
    server,
    baseUrl,
    wsUrl,
    config,
    simulator,
    wsHub,
    close: async () => {
      simulator.stop();
      unsub();
      await wsHub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}
