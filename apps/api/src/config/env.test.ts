import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const validBaseEnv: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgres://bus_booking:bus_booking@localhost:5432/bus_booking_test',
  JWT_SECRET: '0123456789abcdef0123456789abcdef',
};

describe('parseEnv', () => {
  it('parses valid env and applies CP0 defaults', () => {
    const env = parseEnv(validBaseEnv);
    expect(env.PORT).toBe(3000);
    expect(env.TZ).toBe('Asia/Kolkata');
    expect(env.HOLD_MINUTES).toBe(5);
    expect(env.PLATFORM_DEFAULT_COMMISSION_BPS).toBe(1000);
    expect(env.DEFAULT_GATEWAY_FEE_BEARER).toBe('platform');
    expect(env.DEFAULT_MIN_FARE_PAISE).toBe(10000);
    expect(env.SMS_PROVIDER).toBe('console');
  });

  it('fails fast when DATABASE_URL is missing', () => {
    expect(() =>
      parseEnv({
        JWT_SECRET: validBaseEnv.JWT_SECRET,
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('fails fast when JWT_SECRET is missing or too short', () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: validBaseEnv.DATABASE_URL,
      }),
    ).toThrow(/JWT_SECRET/);

    expect(() =>
      parseEnv({
        DATABASE_URL: validBaseEnv.DATABASE_URL,
        JWT_SECRET: 'too-short',
      }),
    ).toThrow(/JWT_SECRET/);
  });

  it('fails fast when DATABASE_URL is not a postgres connection string', () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: 'mysql://localhost/db',
        JWT_SECRET: validBaseEnv.JWT_SECRET,
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('fails fast when SMS_PROVIDER=twilio without Twilio credentials', () => {
    expect(() =>
      parseEnv({
        ...validBaseEnv,
        SMS_PROVIDER: 'twilio',
      }),
    ).toThrow(/TWILIO_ACCOUNT_SID/);
  });

  it('accepts optional DATABASE_URL_POOLED when valid and rejects invalid scheme', () => {
    const valid = parseEnv({
      ...validBaseEnv,
      DATABASE_URL_POOLED:
        'postgresql://user:pass@ep-demo-pooler.aws.neon.tech/neondb?sslmode=require',
    });
    expect(valid.DATABASE_URL_POOLED).toContain('pooler');

    expect(() =>
      parseEnv({
        ...validBaseEnv,
        DATABASE_URL_POOLED: 'mysql://localhost/db',
      }),
    ).toThrow(/DATABASE_URL_POOLED/);
  });
});
