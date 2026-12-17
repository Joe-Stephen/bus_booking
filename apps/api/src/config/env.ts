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

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    TZ: z.string().min(1).default(APP_TIMEZONE),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    APP_BASE_URL: z.string().url().default('http://localhost:5173'),
    DATABASE_URL: z
      .string()
      .min(1)
      .refine((val) => val.startsWith('postgres://') || val.startsWith('postgresql://'), {
        message: 'DATABASE_URL must start with postgres:// or postgresql://',
      }),
    DATABASE_URL_POOLED: z
      .string()
      .optional()
      .default('')
      .refine((val) => !val || val.startsWith('postgres://') || val.startsWith('postgresql://'), {
        message: 'DATABASE_URL_POOLED must start with postgres:// or postgresql://',
      }),
    TEST_DATABASE_URL: z.string().optional().default(''),
    DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(10),
    ERROR_TRACKING_WEBHOOK_URL: z.string().optional().default(''),
    BOOKING_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(5000).default(120),
    CANCEL_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(1000).default(60),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(15).default(5),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
    OTP_MAX_PER_HOUR: z.coerce.number().int().min(1).max(20).default(5),
    HOLD_MINUTES: z.coerce.number().int().min(1).max(60).default(DEFAULT_HOLD_MINUTES),
    MAX_ACTIVE_HOLDS_PER_USER: z.coerce.number().int().min(1).max(100).default(3),
    MAX_ACTIVE_HOLDS_PER_IP: z.coerce.number().int().min(1).max(500).default(5),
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
    EMAIL_PROVIDER: z.enum(['console', 'webhook']).default('console'),
    EMAIL_WEBHOOK_URL: z.string().optional().default(''),
    FCM_CREDENTIALS: z.string().optional().default(''),
    VAPID_PUBLIC_KEY: z.string().optional().default(''),
    VAPID_PRIVATE_KEY: z.string().optional().default(''),
    VAPID_SUBJECT: z.string().default('mailto:support@busbooking.local'),
    TRIP_REMINDER_HOURS_BEFORE: z.coerce.number().int().min(1).max(24).default(2),
    RAZORPAY_KEY_ID: z.string().optional().default(''),
    RAZORPAY_KEY_SECRET: z.string().optional().default(''),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
    MAP_TILE_STYLE_URL: z.string().url().default('https://tiles.openfreemap.org/styles/liberty'),
    ROUTING_BASE_URL: z.string().url().default('https://api.openrouteservice.org'),
    ROUTING_API_KEY: z.string().optional().default(''),
    LOCATION_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    SEED_SUPER_ADMIN_PHONE: z.string().optional().default(''),
    SEED_SUPER_ADMIN_NAME: z.string().optional().default('Platform Super Admin'),
    SEED_SUPER_ADMIN_PASSWORD: z.string().optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.SMS_PROVIDER === 'twilio') {
      if (!data.TWILIO_ACCOUNT_SID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TWILIO_ACCOUNT_SID'],
          message: 'TWILIO_ACCOUNT_SID is required when SMS_PROVIDER=twilio',
        });
      }
      if (!data.TWILIO_AUTH_TOKEN) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TWILIO_AUTH_TOKEN'],
          message: 'TWILIO_AUTH_TOKEN is required when SMS_PROVIDER=twilio',
        });
      }
      if (!data.TWILIO_FROM_NUMBER) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TWILIO_FROM_NUMBER'],
          message: 'TWILIO_FROM_NUMBER is required when SMS_PROVIDER=twilio',
        });
      }
    }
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
