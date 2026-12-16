import { z } from 'zod';

export const APP_TIMEZONE = 'Asia/Kolkata' as const;
export const DEFAULT_HOLD_MINUTES = 5;
export const DEFAULT_COMMISSION_BPS = 1000;
export const DEFAULT_MIN_FARE_PAISE = 10_000;
export const MAX_RECURRING_DATES = 31;

export const userRoleSchema = z.enum(['super_admin', 'operator_admin', 'driver', 'customer']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const gatewayFeeBearerSchema = z.enum(['operator', 'customer', 'platform']);
export type GatewayFeeBearer = z.infer<typeof gatewayFeeBearerSchema>;

export const payoutFrequencySchema = z.enum(['weekly', 'biweekly', 'monthly']);
export type PayoutFrequency = z.infer<typeof payoutFrequencySchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  db: z.enum(['up', 'down']),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
