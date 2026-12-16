import { z } from 'zod';

export const APP_TIMEZONE = 'Asia/Kolkata' as const;
export const DEFAULT_HOLD_MINUTES = 5;
export const DEFAULT_COMMISSION_BPS = 1000;
export const DEFAULT_MIN_FARE_PAISE = 10_000;
export const MAX_RECURRING_DATES = 31;
export const TRIP_GENERATION_WINDOW_DAYS = 30;

export const userRoleSchema = z.enum(['super_admin', 'operator_admin', 'driver', 'customer']);
export type UserRole = z.infer<typeof userRoleSchema>;

export const userStatusSchema = z.enum(['active', 'disabled']);
export type UserStatus = z.infer<typeof userStatusSchema>;

export const operatorStatusSchema = z.enum(['active', 'suspended', 'inactive']);
export type OperatorStatus = z.infer<typeof operatorStatusSchema>;

export const gatewayFeeBearerSchema = z.enum(['operator', 'customer', 'platform']);
export type GatewayFeeBearer = z.infer<typeof gatewayFeeBearerSchema>;

export const payoutFrequencySchema = z.enum(['weekly', 'biweekly', 'monthly']);
export type PayoutFrequency = z.infer<typeof payoutFrequencySchema>;

export const routeStatusSchema = z.enum(['active', 'inactive']);
export type RouteStatus = z.infer<typeof routeStatusSchema>;

export const busStatusSchema = z.enum(['active', 'inactive']);
export type BusStatus = z.infer<typeof busStatusSchema>;

export const scheduleStatusSchema = z.enum(['active', 'paused', 'archived']);
export type ScheduleStatus = z.infer<typeof scheduleStatusSchema>;

export const tripStatusSchema = z.enum(['scheduled', 'in_progress', 'completed', 'cancelled']);
export type TripStatus = z.infer<typeof tripStatusSchema>;

export const bookingGroupKindSchema = z.enum(['single', 'recurring']);
export type BookingGroupKind = z.infer<typeof bookingGroupKindSchema>;

export const bookingGroupStatusSchema = z.enum([
  'held',
  'pending_payment',
  'confirmed',
  'partially_cancelled',
  'expired',
  'failed',
  'cancelled',
]);
export type BookingGroupStatus = z.infer<typeof bookingGroupStatusSchema>;

export const bookingStatusSchema = z.enum([
  'held',
  'pending_payment',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'expired',
  'failed',
]);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const paymentStatusSchema = z.enum([
  'created',
  'captured',
  'failed',
  'refunded_partial',
  'refunded_full',
]);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;

export const ledgerEntryTypeSchema = z.enum([
  'booking_revenue',
  'gateway_fee',
  'platform_commission',
  'refund',
  'refund_fee_adjustment',
  'payout',
]);
export type LedgerEntryType = z.infer<typeof ledgerEntryTypeSchema>;

export const DEFAULT_REFUND_POLICY_RULES = [{ minHoursBefore: 0, refundPercent: 0 }] as const;

export const refundStatusSchema = z.enum(['pending', 'processed', 'failed']);
export type RefundStatus = z.infer<typeof refundStatusSchema>;

export interface RefundCalculationResult {
  refundPaise: number;
  percentApplied: number;
  hoursBefore: number;
}

const MS_PER_HOUR = 3_600_000;

/**
 * Pure refund calculation using exact integer-millisecond cutoff boundaries
 * (exact threshold counts for the higher tier) and floor-to-paisa rounding.
 */
export function calculateRefund(
  snapshot: ReadonlyArray<RefundRule>,
  departsAt: Date,
  now: Date,
  amountPaise: number,
): RefundCalculationResult {
  const diffMs = departsAt.getTime() - now.getTime();
  const hoursBefore = diffMs / MS_PER_HOUR;

  if (diffMs <= 0 || amountPaise <= 0) {
    return { refundPaise: 0, percentApplied: 0, hoursBefore };
  }

  const sorted = [...snapshot].sort((a, b) => b.minHoursBefore - a.minHoursBefore);
  const matched = sorted.find((rule) => diffMs >= rule.minHoursBefore * MS_PER_HOUR);
  const percentApplied = matched ? matched.refundPercent : 0;
  const refundPaise = Math.floor((amountPaise * percentApplied) / 100);

  return { refundPaise, percentApplied, hoursBefore };
}

export const refundRuleSchema = z.object({
  minHoursBefore: z
    .number()
    .int()
    .min(0)
    .max(24 * 365),
  refundPercent: z.number().int().min(0).max(100),
});
export type RefundRule = z.infer<typeof refundRuleSchema>;

export const refundRulesSchema = z
  .array(refundRuleSchema)
  .min(1, 'At least one refund tier is required')
  .max(20)
  .superRefine((rules, ctx) => {
    const seenHours = new Set<number>();
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule) continue;
      if (seenHours.has(rule.minHoursBefore)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, 'minHoursBefore'],
          message: 'Duplicate minHoursBefore threshold',
        });
      }
      seenHours.add(rule.minHoursBefore);

      if (i > 0) {
        const prev = rules[i - 1];
        if (prev && rule.minHoursBefore >= prev.minHoursBefore) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, 'minHoursBefore'],
            message: 'Thresholds must be sorted in strictly descending order of minHoursBefore',
          });
        }
        if (prev && rule.refundPercent > prev.refundPercent) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, 'refundPercent'],
            message: 'Refund percent cannot increase as departure approaches',
          });
        }
      }
    }
    if (!seenHours.has(0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [rules.length - 1, 'minHoursBefore'],
        message: 'Refund policy must include a 0-hour fallback tier (minHoursBefore: 0)',
      });
    }
  });

export function normalizeIndianPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s-]/g, '');
  if (/^\+91\d{10}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^91\d{10}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^0\d{10}$/.test(cleaned)) {
    return `+91${cleaned.slice(1)}`;
  }
  if (/^\d{10}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  throw new Error('Invalid Indian phone number');
}

export const indianPhoneSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      try {
        normalizeIndianPhone(val);
        return true;
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid 10-digit Indian phone number (with or without +91)' },
  )
  .transform((val) => normalizeIndianPhone(val));

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const authUserSchema = z.object({
  id: z.string().uuid(),
  phone: z.string(),
  name: z.string().nullable(),
  email: z.string().email().nullable(),
  role: userRoleSchema,
  operatorId: z.string().uuid().nullable(),
  status: userStatusSchema,
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  db: z.enum(['up', 'down']),
  timestamp: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export function formatPaiseToInr(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees}` : `₹${rupees.toFixed(2)}`;
}

export const payoutStatusSchema = z.enum(['draft', 'approved', 'paid', 'failed']);
export type PayoutStatus = z.infer<typeof payoutStatusSchema>;

export interface PayoutLedgerItemInput {
  entryType: LedgerEntryType;
  amountPaise: number;
}

export interface PayoutSummary {
  grossPaise: number;
  refundsPaise: number;
  commissionPaise: number;
  gatewayFeePaise: number;
  carryForwardInPaise: number;
  netPaise: number;
}

/**
 * Computes integer-paise operator payout totals from ledger entries.
 * All intermediate and final values remain integer paise (pre-tax; see TODO(human)).
 */
export function computePayoutSummary(
  entries: ReadonlyArray<PayoutLedgerItemInput>,
  carryForwardInPaise = 0,
): PayoutSummary {
  let grossPaise = 0;
  let refundsPaise = 0;
  let commissionPaise = 0;
  let gatewayFeePaise = 0;

  for (const e of entries) {
    const amt = Math.trunc(e.amountPaise);
    if (e.entryType === 'booking_revenue') {
      grossPaise += amt;
    } else if (e.entryType === 'refund') {
      refundsPaise += -amt;
    } else if (e.entryType === 'platform_commission') {
      commissionPaise += -amt;
    } else if (e.entryType === 'gateway_fee' || e.entryType === 'refund_fee_adjustment') {
      gatewayFeePaise += -amt;
    }
  }

  const carryIn = Math.max(0, Math.trunc(carryForwardInPaise));
  const netPaise = grossPaise - refundsPaise - commissionPaise - gatewayFeePaise - carryIn;

  return {
    grossPaise,
    refundsPaise,
    commissionPaise,
    gatewayFeePaise,
    carryForwardInPaise: carryIn,
    netPaise,
  };
}
