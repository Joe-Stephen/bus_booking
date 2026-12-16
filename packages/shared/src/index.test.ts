import { describe, expect, it } from 'vitest';
import {
  APP_TIMEZONE,
  DEFAULT_COMMISSION_BPS,
  DEFAULT_HOLD_MINUTES,
  DEFAULT_MIN_FARE_PAISE,
  MAX_RECURRING_DATES,
  calculateRefund,
  computePayoutSummary,
  formatPaiseToInr,
  gatewayFeeBearerSchema,
  indianPhoneSchema,
  refundRulesSchema,
  userRoleSchema,
} from './index.js';

describe('@bus-booking/shared constants and schemas', () => {
  it('exports CP0-aligned platform defaults', () => {
    expect(APP_TIMEZONE).toBe('Asia/Kolkata');
    expect(DEFAULT_HOLD_MINUTES).toBe(5);
    expect(DEFAULT_COMMISSION_BPS).toBe(1000);
    expect(DEFAULT_MIN_FARE_PAISE).toBe(10_000);
    expect(MAX_RECURRING_DATES).toBe(31);
  });

  it('validates user roles and gateway fee bearers', () => {
    expect(userRoleSchema.parse('operator_admin')).toBe('operator_admin');
    expect(gatewayFeeBearerSchema.parse('platform')).toBe('platform');
    expect(() => userRoleSchema.parse('unknown')).toThrow();
  });

  it('normalizes valid Indian phone numbers and rejects invalid ones', () => {
    expect(indianPhoneSchema.parse('9876543210')).toBe('+919876543210');
    expect(indianPhoneSchema.parse('09876543210')).toBe('+919876543210');
    expect(indianPhoneSchema.parse('+91 98765-43210')).toBe('+919876543210');
    expect(() => indianPhoneSchema.parse('12345')).toThrow();
    expect(() => indianPhoneSchema.parse('+14155552671')).toThrow();
  });

  it('validates refund policy tiers and formats paise to INR', () => {
    expect(
      refundRulesSchema.parse([
        { minHoursBefore: 24, refundPercent: 90 },
        { minHoursBefore: 6, refundPercent: 50 },
        { minHoursBefore: 0, refundPercent: 0 },
      ]),
    ).toHaveLength(3);

    // Missing 0-hour tier
    expect(() => refundRulesSchema.parse([{ minHoursBefore: 6, refundPercent: 50 }])).toThrow();

    // Unsorted thresholds
    expect(() =>
      refundRulesSchema.parse([
        { minHoursBefore: 6, refundPercent: 50 },
        { minHoursBefore: 24, refundPercent: 90 },
        { minHoursBefore: 0, refundPercent: 0 },
      ]),
    ).toThrow();

    // Increasing refund percent near departure
    expect(() =>
      refundRulesSchema.parse([
        { minHoursBefore: 24, refundPercent: 50 },
        { minHoursBefore: 0, refundPercent: 90 },
      ]),
    ).toThrow();

    expect(formatPaiseToInr(10000)).toBe('₹100');
    expect(formatPaiseToInr(12550)).toBe('₹125.50');
  });

  it('calculates refunds accurately across every cutoff boundary and floors odd paise', () => {
    const departsAt = new Date('2026-12-25T10:00:00Z');
    const rules = [
      { minHoursBefore: 24, refundPercent: 90 },
      { minHoursBefore: 6, refundPercent: 50 },
      { minHoursBefore: 0, refundPercent: 0 },
    ];

    const cases: Array<{
      offsetMs: number;
      amount: number;
      expectedPct: number;
      expectedRefund: number;
    }> = [
      { offsetMs: 48 * 3_600_000, amount: 10000, expectedPct: 90, expectedRefund: 9000 },
      // Exact 24h boundary -> higher tier (90%)
      { offsetMs: 24 * 3_600_000, amount: 10000, expectedPct: 90, expectedRefund: 9000 },
      // 1 ms after 24h cutoff (23h 59m 59.999s before departure) -> 50%
      { offsetMs: 24 * 3_600_000 - 1, amount: 10000, expectedPct: 50, expectedRefund: 5000 },
      // Exact 6h boundary -> higher tier (50%)
      { offsetMs: 6 * 3_600_000, amount: 10000, expectedPct: 50, expectedRefund: 5000 },
      // 1 ms inside 6h -> 0%
      { offsetMs: 6 * 3_600_000 - 1, amount: 10000, expectedPct: 0, expectedRefund: 0 },
      // Odd paise floor rounding: 10001 * 90 / 100 = 9000.9 -> 9000
      { offsetMs: 25 * 3_600_000, amount: 10001, expectedPct: 90, expectedRefund: 9000 },
      // 100% policy
      { offsetMs: 1_000, amount: 12345, expectedPct: 0, expectedRefund: 0 },
      // After departure -> 0
      { offsetMs: -1_000, amount: 10000, expectedPct: 0, expectedRefund: 0 },
    ];

    for (const tc of cases) {
      const now = new Date(departsAt.getTime() - tc.offsetMs);
      const res = calculateRefund(rules, departsAt, now, tc.amount);
      expect(res.percentApplied).toBe(tc.expectedPct);
      expect(res.refundPaise).toBe(tc.expectedRefund);
    }

    // 100% refund tier
    const full = calculateRefund(
      [{ minHoursBefore: 0, refundPercent: 100 }],
      departsAt,
      new Date(departsAt.getTime() - 1000),
      15777,
    );
    expect(full.refundPaise).toBe(15777);
  });

  it('computes operator payout summary across platform vs operator fee modes, refunds & negative carry-forward', () => {
    // Mode 1: platform fee bearer -> gateway_fee = 0
    const platformSummary = computePayoutSummary([
      { entryType: 'booking_revenue', amountPaise: 100_000 },
      { entryType: 'platform_commission', amountPaise: -10_000 },
      { entryType: 'gateway_fee', amountPaise: 0 },
      { entryType: 'booking_revenue', amountPaise: 50_000 },
      { entryType: 'platform_commission', amountPaise: -5_000 },
      { entryType: 'gateway_fee', amountPaise: 0 },
      // 90% cancellation on 50,000 booking -> -45,000 refund + +4,500 commission reversal
      { entryType: 'refund', amountPaise: -45_000 },
      { entryType: 'platform_commission', amountPaise: 4_500 },
    ]);
    expect(platformSummary).toEqual({
      grossPaise: 150_000,
      refundsPaise: 45_000,
      commissionPaise: 10_500,
      gatewayFeePaise: 0,
      carryForwardInPaise: 0,
      netPaise: 94_500,
    });

    // Mode 2: operator fee bearer with post-payout refund producing negative carry-forward
    const negativeSummary = computePayoutSummary(
      [
        { entryType: 'booking_revenue', amountPaise: 20_000 },
        { entryType: 'platform_commission', amountPaise: -2_000 },
        { entryType: 'gateway_fee', amountPaise: -472 },
        { entryType: 'refund', amountPaise: -30_000 },
        { entryType: 'platform_commission', amountPaise: 3_000 },
      ],
      1_500, // carryForwardInPaise
    );
    expect(negativeSummary).toEqual({
      grossPaise: 20_000,
      refundsPaise: 30_000,
      commissionPaise: -1_000,
      gatewayFeePaise: 472,
      carryForwardInPaise: 1_500,
      netPaise: -10_972,
    });
  });
});
