import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const DEV_FALLBACK_SECRET = 'krikbuzz-dev-only-jwt-secret-change-in-production-32chars';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATABASE_PATH: z.string().default('./data/krikbuzz.db'),
  JWT_SECRET: z.string().optional(),
  JWT_EXPIRES_IN: z.string().default('7d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(14).default(10),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_NAME: z.string().default('Match Admin'),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(3000),
  REDIS_URL: z.string().optional(),
  WS_HEARTBEAT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  corsOrigins: string[];
  databasePath: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptRounds: number;
  adminEmail?: string;
  adminPassword?: string;
  adminName: string;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  redisUrl?: string;
  wsHeartbeatMs: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(source);

  let jwtSecret = parsed.JWT_SECRET?.trim();
  if (parsed.NODE_ENV === 'production') {
    if (!jwtSecret || jwtSecret.length < 32) {
      throw new Error(
        'JWT_SECRET environment variable is required in production and must be at least 32 characters.'
      );
    }
  } else if (!jwtSecret) {
    jwtSecret = DEV_FALLBACK_SECRET;
  }

  const corsOrigins = parsed.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    corsOrigins: corsOrigins.length > 0 ? corsOrigins : ['http://localhost:3000'],
    databasePath: parsed.DATABASE_PATH,
    jwtSecret,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN,
    bcryptRounds: parsed.BCRYPT_ROUNDS,
    adminEmail: parsed.ADMIN_EMAIL?.trim() || undefined,
    adminPassword: parsed.ADMIN_PASSWORD || undefined,
    adminName: parsed.ADMIN_NAME.trim() || 'Match Admin',
    simulatorEnabled: parsed.SIMULATOR_ENABLED ?? parsed.NODE_ENV !== 'test',
    simulatorIntervalMs: parsed.SIMULATOR_INTERVAL_MS,
    redisUrl: parsed.REDIS_URL?.trim() || undefined,
    wsHeartbeatMs: parsed.WS_HEARTBEAT_MS,
  };
}

export const config = loadConfig();
