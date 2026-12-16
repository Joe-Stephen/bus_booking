import { describe, expect, it } from 'vitest';
import {
  APP_TIMEZONE,
  DEFAULT_COMMISSION_BPS,
  DEFAULT_HOLD_MINUTES,
  DEFAULT_MIN_FARE_PAISE,
  MAX_RECURRING_DATES,
  gatewayFeeBearerSchema,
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
});
