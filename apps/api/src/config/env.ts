import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_TIMEZONE,
  DEFAULT_COMMISSION_BPS,
  DEFAULT_HOLD_MINUTES,
  DEFAULT_MIN_FARE_PAISE,
  gatewayFeeBearerSchema,
} from '@bus-booking/shared';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  TZ: z.string().min(1).default(APP_TIMEZONE),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .min(1)
    .refine((val) => val.startsWith('postgres://') || val.startsWith('postgresql://'), {
      message: 'DATABASE_URL must start with postgres:// or postgresql://',
    }),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  HOLD_MINUTES: z.coerce.number().int().min(1).max(60).default(DEFAULT_HOLD_MINUTES),
  PLATFORM_DEFAULT_COMMISSION_BPS: z.coerce
    .number()
    .int()
    .min(0)
    .max(10000)
    .default(DEFAULT_COMMISSION_BPS),
  DEFAULT_GATEWAY_FEE_BEARER: gatewayFeeBearerSchema.default('platform'),
  DEFAULT_MIN_FARE_PAISE: z.coerce.number().int().min(0).default(DEFAULT_MIN_FARE_PAISE),
  SMS_PROVIDER: z.enum(['console', 'twilio']).default('console'),
  TWILIO_ACCOUNT_SID: z.string().optional().default(''),
  TWILIO_AUTH_TOKEN: z.string().optional().default(''),
  TWILIO_FROM_NUMBER: z.string().optional().default(''),
  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
  MAP_TILE_STYLE_URL: z.string().url().default('https://tiles.openfreemap.org/styles/liberty'),
  ROUTING_BASE_URL: z.string().url().default('https://api.openrouteservice.org'),
  ROUTING_API_KEY: z.string().optional().default(''),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: NodeJS.ProcessEnv): AppEnv {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}

export function loadDotEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '..', '..', '..', '..', '.env'),
  ];
  for (const envPath of candidates) {
    try {
      process.loadEnvFile(envPath);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

export function loadEnv(): AppEnv {
  loadDotEnvIfPresent();
  return parseEnv(process.env);
}
