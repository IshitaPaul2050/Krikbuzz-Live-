import http from 'node:http';
import { createAppWithContext } from './app.js';
import { config } from './config/env.js';
import { createDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';
import { createPubSub } from './modules/realtime/pubsub.js';
import { WebSocketHub } from './modules/realtime/wsHub.js';

async function bootstrap(): Promise<void> {
  const db = createDatabase(config.databasePath);
  const appliedMigrations = runMigrations(db);
  const seedResult = seedDatabase(db, {
    adminEmail: config.adminEmail,
    adminPassword: config.adminPassword,
    adminName: config.adminName,
    bcryptRounds: config.bcryptRounds,
  });

  if (appliedMigrations.length > 0) {
    console.log(`[db] Applied migrations: ${appliedMigrations.join(', ')}`);
  }
  if (seedResult.demoMatchSeeded) {
    console.log('[db] Seeded demo match (id="demo").');
  }
  if (seedResult.adminSeeded) {
    console.log(`[db] Seeded admin account: ${config.adminEmail}`);
  }
  if (config.nodeEnv !== 'production' && !process.env.JWT_SECRET) {
    console.warn('[auth] JWT_SECRET not set — using development fallback secret.');
  }

  const pubsub = await createPubSub(config.redisUrl);
  const {
    app,
    eventBus,
    simulator,
    matchesRepository,
    predictionsService,
    chatService,
    commentaryService,
    summaryService,
  } = createAppWithContext({ db, config });
  const server = http.createServer(app);
  const wsHub = new WebSocketHub(server, matchesRepository, {
    heartbeatMs: config.wsHeartbeatMs,
    pubsub,
    path: '/ws',
  });

  // Connect live chat, async commentary, and innings summaries to the WebSocket hub.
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

  // Wire match ball events: broadcast ball IMMEDIATELY, then run async commentary & summary.
  const unsubscribeBall = eventBus.onBall((event) => {
    const predictionResult = predictionsService.handleBallRecorded(event);
    wsHub.broadcastBall(event);
    if (predictionResult.locked) {
      wsHub.broadcastPredictionLocked(predictionResult.locked);
    }
    if (predictionResult.scored) {
      wsHub.broadcastLeaderboard(
        predictionResult.scored.matchId,
        predictionResult.scored.leaderboard,
        predictionResult.scored
      );
    }
    // Non-blocking background AI jobs (never delay live delivery)
    commentaryService.queueBallCommentary(event);
    summaryService.queueInningsSummary(event);
  });

  server.listen(config.port, () => {
    console.log(
      `[server] Krikbuzz Live API listening on http://localhost:${config.port} (ws: /ws, pubsub: ${wsHub.getPubSubMode()})`
    );
    if (config.simulatorEnabled) {
      simulator.start();
      console.log(
        `[simulator] Started auto-simulation for 'demo' match every ${config.simulatorIntervalMs}ms.`
      );
    }
  });

  const shutdown = (signal: string) => {
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    simulator.stop();
    unsubscribeBall();
    void wsHub.close().finally(() => {
      server.close(() => {
        db.close();
        console.log('[server] Closed HTTP server, WebSocket hub, and database.');
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void bootstrap();
