import { describe, expect, it } from 'vitest';
import {
  APP_TIMEZONE,
  DEFAULT_COMMISSION_BPS,
  DEFAULT_HOLD_MINUTES,
  DEFAULT_MIN_FARE_PAISE,
  MAX_RECURRING_DATES,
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
});
