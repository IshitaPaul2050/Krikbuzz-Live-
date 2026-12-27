import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import type { AppConfig } from '../src/config/env.js';
import { createDatabase, type Database } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';

export const TEST_ADMIN = {
  email: 'admin@krikbuzz.test',
  password: 'StrongAdminPassword123!',
  name: 'Test Admin',
};

export interface TestContext {
  db: Database;
  server: http.Server;
  baseUrl: string;
  config: AppConfig;
  close: () => Promise<void>;
}

export async function createTestContext(): Promise<TestContext> {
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
  };

  const app = createApp({ db, config, enableRequestLogging: false });
  const server = http.createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    db,
    server,
    baseUrl,
    config,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}
