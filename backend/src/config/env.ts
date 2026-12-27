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
  AI_PROVIDER: z
    .enum(['auto', 'gemini', 'groq', 'openrouter', 'openai', 'mock'])
    .default('auto'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.0-flash'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('llama-3.1-8b-instant'),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().default('meta-llama/llama-3.1-8b-instruct:free'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100).default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  STATIC_DIR: z.string().optional(),
});

export interface AiConfig {
  provider: 'auto' | 'gemini' | 'groq' | 'openrouter' | 'openai' | 'mock';
  timeoutMs: number;
  geminiApiKey?: string;
  geminiModel: string;
  groqApiKey?: string;
  groqModel: string;
  openrouterApiKey?: string;
  openrouterModel: string;
  openaiApiKey?: string;
  openaiModel: string;
}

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
  chatRateLimitMax: number;
  chatRateLimitWindowMs: number;
  staticDir?: string;
  ai: AiConfig;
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
    chatRateLimitMax: parsed.CHAT_RATE_LIMIT_MAX,
    chatRateLimitWindowMs: parsed.CHAT_RATE_LIMIT_WINDOW_MS,
    staticDir: parsed.STATIC_DIR?.trim() || undefined,
    ai: {
      provider: parsed.AI_PROVIDER,
      timeoutMs: parsed.AI_TIMEOUT_MS,
      geminiApiKey: parsed.GEMINI_API_KEY?.trim() || undefined,
      geminiModel: parsed.GEMINI_MODEL.trim() || 'gemini-2.0-flash',
      groqApiKey: parsed.GROQ_API_KEY?.trim() || undefined,
      groqModel: parsed.GROQ_MODEL.trim() || 'llama-3.1-8b-instant',
      openrouterApiKey: parsed.OPENROUTER_API_KEY?.trim() || undefined,
      openrouterModel:
        parsed.OPENROUTER_MODEL.trim() || 'meta-llama/llama-3.1-8b-instruct:free',
      openaiApiKey: parsed.OPENAI_API_KEY?.trim() || undefined,
      openaiModel: parsed.OPENAI_MODEL.trim() || 'gpt-4o-mini',
    },
  };
}

export const config = loadConfig();
