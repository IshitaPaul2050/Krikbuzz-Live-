import http from 'node:http';
import { createAppWithContext } from './app.js';
import { config } from './config/env.js';
import { createDatabase } from './db/connection.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from './db/seed.js';

function bootstrap(): void {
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

  const { app, simulator } = createAppWithContext({ db, config });
  const server = http.createServer(app);

  server.listen(config.port, () => {
    console.log(`[server] Krikbuzz Live API listening on http://localhost:${config.port}`);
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
    server.close(() => {
      db.close();
      console.log('[server] Closed HTTP server and database.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap();
