import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { hashPassword } from '../../lib/crypto.js';
import { InMemoryRateLimiter } from '../../lib/rate-limit.js';
import type { SmsProvider, SmsSendResult } from '../../lib/sms.js';

loadDotEnvIfPresent();

class CapturingSmsProvider implements SmsProvider {
  public sentOtps: Array<{ phone: string; code: string }> = [];

  async sendOtp(phone: string, code: string, _ttlMinutes: number): Promise<SmsSendResult> {
    this.sentOtps.push({ phone, code });
    return { provider: 'console', messageId: `test-${this.sentOtps.length}` };
  }

  async sendTransactional(_phone: string, _body: string): Promise<SmsSendResult> {
    return { provider: 'console', messageId: 'test-tx' };
  }
}

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  name: string,
): string | undefined {
  if (!setCookieHeader) return undefined;
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  for (const raw of cookies) {
    const first = raw.split(';')[0] ?? '';
    const idx = first.indexOf('=');
    if (idx > 0 && first.slice(0, idx) === name) {
      return decodeURIComponent(first.slice(idx + 1));
    }
  }
  return undefined;
}

describe('Phase 1 Auth, RBAC, Audit & Multi-Tenancy Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let sms: CapturingSmsProvider;
  let app: FastifyInstance;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    });
    const conn = createDb(env.DATABASE_URL);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);
  });

  beforeEach(async () => {
    await pool.query(
      'TRUNCATE TABLE audit_log, device_tokens, refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE',
    );
    nowMs = Date.UTC(2026, 11, 16, 10, 0, 0);
    sms = new CapturingSmsProvider();
    const rateLimiter = new InMemoryRateLimiter(() => nowMs);
    app = buildApp({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      smsProvider: sms,
      rateLimiter,
      nowFn: () => new Date(nowMs),
    });
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('OTP flow: hashes OTP at rest, enforces cooldown/hourly/attempt limits & expiry, issues customer session', async () => {
    const phone = '+919876543210';

    const req1 = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone },
    });
    expect(req1.statusCode).toBe(200);
    const otp1 = sms.sentOtps[0]?.code;
    expect(otp1).toMatch(/^\d{6}$/);

    // Verify raw OTP is NOT stored in DB
    const dbOtpRow = await db
      .selectFrom('otp_requests')
      .select(['code_hash'])
      .where('phone', '=', phone)
      .executeTakeFirstOrThrow();
    expect(dbOtpRow.code_hash).not.toContain(otp1);

    // Resend within cooldown (60s) -> rejected
    nowMs += 10_000;
    const reqCooldown = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone },
    });
    expect(reqCooldown.statusCode).toBe(429);
    expect(reqCooldown.json<{ error: { code: string } }>().error.code).toBe('OTP_COOLDOWN');

    // Wrong OTP 5 times -> locks
    for (let i = 0; i < 4; i++) {
      const bad = await app.inject({
        method: 'POST',
        url: '/auth/otp/verify',
        payload: { phone, code: '000000' },
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json<{ error: { code: string } }>().error.code).toBe('OTP_INVALID');
    }
    const fifth = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone, code: '000000' },
    });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json<{ error: { code: string } }>().error.code).toBe('OTP_LOCKED');

    // Advance past cooldown -> request a fresh OTP, let it expire, verify rejected
    nowMs += 65_000;
    const req2 = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone },
    });
    expect(req2.statusCode).toBe(200);
    const otp2 = sms.sentOtps[1]?.code ?? '';

    nowMs += 6 * 60 * 1000; // past 5-minute TTL
    const expiredRes = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone, code: otp2 },
    });
    expect(expiredRes.statusCode).toBe(400);
    expect(expiredRes.json<{ error: { code: string } }>().error.code).toBe('OTP_EXPIRED');

    // Hourly cap (max 5/hr): 2 already requested, 3 more allowed, 6th rejected
    for (let i = 0; i < 3; i++) {
      nowMs += 65_000;
      const r = await app.inject({
        method: 'POST',
        url: '/auth/otp/request',
        payload: { phone },
      });
      expect(r.statusCode).toBe(200);
    }
    nowMs += 65_000;
    const req6 = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone },
    });
    expect(req6.statusCode).toBe(429);
    expect(req6.json<{ error: { code: string } }>().error.code).toBe('RATE_LIMITED');

    // Verify latest valid OTP -> succeeds and sets httpOnly cookie
    const latestOtp = sms.sentOtps[sms.sentOtps.length - 1]?.code ?? '';
    const verifyOk = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone, code: latestOtp, name: 'Asha' },
    });
    expect(verifyOk.statusCode).toBe(200);
    const verifyBody = verifyOk.json<{
      accessToken: string;
      user: { role: string; phone: string; name: string };
    }>();
    expect(verifyBody.user).toMatchObject({ role: 'customer', phone, name: 'Asha' });
    expect(verifyOk.headers['set-cookie']).toContain('HttpOnly');

    const meRes = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${verifyBody.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);

    // Per-IP OTP request rate limit (20 requests per 15 min window; 7 requests already consumed above)
    for (let i = 0; i < 13; i++) {
      const r = await app.inject({
        method: 'POST',
        url: '/auth/otp/request',
        payload: { phone: `+9198765000${String(i).padStart(2, '0')}` },
      });
      expect(r.statusCode).toBe(200);
    }
    const ipLimited = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone: '+919876500099' },
    });
    expect(ipLimited.statusCode).toBe(429);
    expect(ipLimited.json<{ error: { code: string } }>().error.code).toBe('RATE_LIMITED');
  });

  it('Staff login, refresh rotation, reuse detection (family revocation), and logout', async () => {
    const password = 'SuperSecretPassword123';
    const passwordHash = await hashPassword(password);
    const superAdmin = await db
      .insertInto('users')
      .values({
        phone: '+919000000001',
        name: 'Root Admin',
        password_hash: passwordHash,
        role: 'super_admin',
        operator_id: null,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    // Ensure password is not plaintext in DB
    const storedUser = await db
      .selectFrom('users')
      .select(['password_hash'])
      .where('id', '=', superAdmin.id)
      .executeTakeFirstOrThrow();
    expect(storedUser.password_hash).not.toContain(password);
    expect(storedUser.password_hash?.startsWith('scrypt$')).toBe(true);

    // Bad password rejected
    const badLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000001', password: 'WrongPassword123' },
    });
    expect(badLogin.statusCode).toBe(401);

    // Valid login sets refresh cookie
    const okLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000001', password },
    });
    expect(okLogin.statusCode).toBe(200);
    const refresh1 = extractCookieValue(okLogin.headers['set-cookie'], 'bb_refresh_token');
    expect(refresh1).toBeTruthy();

    // Rotate refresh token once
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `bb_refresh_token=${refresh1}` },
    });
    expect(refreshRes.statusCode).toBe(200);
    const refresh2 = extractCookieValue(refreshRes.headers['set-cookie'], 'bb_refresh_token');
    expect(refresh2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);

    // Replay old refresh1 -> REFRESH_TOKEN_REUSED and revokes family!
    const replayRes = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `bb_refresh_token=${refresh1}` },
    });
    expect(replayRes.statusCode).toBe(401);
    expect(replayRes.json<{ error: { code: string } }>().error.code).toBe('REFRESH_TOKEN_REUSED');

    // Now even the newer refresh2 from that family must be rejected!
    const familyRevokedRes = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `bb_refresh_token=${refresh2}` },
    });
    expect(familyRevokedRes.statusCode).toBe(401);

    // Fresh login + logout revokes token
    const login2 = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000001', password },
    });
    const refresh3 = extractCookieValue(login2.headers['set-cookie'], 'bb_refresh_token');
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { cookie: `bb_refresh_token=${refresh3}` },
    });
    expect(logoutRes.statusCode).toBe(200);

    const postLogoutRefresh = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `bb_refresh_token=${refresh3}` },
    });
    expect(postLogoutRefresh.statusCode).toBe(401);
  });

  it('Table-driven RBAC matrix across every role and every protected route + cross-operator isolation', async () => {
    const staffPassword = 'OperatorPassword123';
    const staffHash = await hashPassword(staffPassword);

    await db
      .insertInto('users')
      .values({
        phone: '+919000000001',
        name: 'Super Admin',
        password_hash: staffHash,
        role: 'super_admin',
        operator_id: null,
      })
      .execute();

    const superLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000001', password: staffPassword },
    });
    const superToken = superLogin.json<{ accessToken: string }>().accessToken;

    // Create Operator A via super_admin endpoint
    const opARes = await app.inject({
      method: 'POST',
      url: '/admin/operators',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        name: 'Kaveri Travels',
        slug: 'kaveri-travels',
        admin: {
          name: 'Kaveri Admin',
          phone: '+919000000010',
          password: staffPassword,
        },
      },
    });
    expect(opARes.statusCode).toBe(201);
    const opA = opARes.json<{
      operator: {
        id: string;
        commissionBps: number;
        minFarePaise: number;
        gatewayFeeBearer: string;
      };
    }>().operator;
    expect(opA.commissionBps).toBe(1000);
    expect(opA.minFarePaise).toBe(10000);
    expect(opA.gatewayFeeBearer).toBe('platform');

    // Create Operator B via super_admin endpoint
    const opBRes = await app.inject({
      method: 'POST',
      url: '/admin/operators',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        name: 'Malabar Bus',
        slug: 'malabar-bus',
        admin: {
          name: 'Malabar Admin',
          phone: '+919000000020',
          password: staffPassword,
        },
      },
    });
    expect(opBRes.statusCode).toBe(201);
    const opB = opBRes.json<{ operator: { id: string } }>().operator;

    // Insert a driver for Operator A
    await db
      .insertInto('users')
      .values({
        phone: '+919000000011',
        name: 'Driver One',
        password_hash: staffHash,
        role: 'driver',
        operator_id: opA.id,
      })
      .execute();

    // Create customer via OTP
    await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone: '+919888888888' },
    });
    const custOtp = sms.sentOtps[0]?.code ?? '';
    const custRes = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone: '+919888888888', code: custOtp },
    });
    const customerToken = custRes.json<{ accessToken: string }>().accessToken;

    const opAdminLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000010', password: staffPassword },
    });
    const opAdminToken = opAdminLogin.json<{ accessToken: string }>().accessToken;

    const driverLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000011', password: staffPassword },
    });
    const driverToken = driverLogin.json<{ accessToken: string }>().accessToken;

    const tokens: Record<
      'anon' | 'customer' | 'driver' | 'operator_admin' | 'super_admin',
      string | null
    > = {
      anon: null,
      customer: customerToken,
      driver: driverToken,
      operator_admin: opAdminToken,
      super_admin: superToken,
    };

    const matrix: Array<{
      method: 'GET' | 'POST';
      url: string;
      payload?: Record<string, unknown>;
      expected: Record<keyof typeof tokens, number>;
    }> = [
      {
        method: 'GET',
        url: '/auth/me',
        expected: { anon: 401, customer: 200, driver: 200, operator_admin: 200, super_admin: 200 },
      },
      {
        method: 'GET',
        url: '/admin/operators',
        expected: { anon: 401, customer: 403, driver: 403, operator_admin: 403, super_admin: 200 },
      },
      {
        method: 'POST',
        url: '/admin/operators',
        payload: {
          name: 'Third Bus',
          slug: 'third-bus',
          admin: { name: 'Third Admin', phone: '+919000000030', password: staffPassword },
        },
        expected: { anon: 401, customer: 403, driver: 403, operator_admin: 403, super_admin: 201 },
      },
      {
        method: 'GET',
        url: '/admin/audit-log',
        expected: { anon: 401, customer: 403, driver: 403, operator_admin: 403, super_admin: 200 },
      },
      {
        method: 'GET',
        url: '/operator/me',
        expected: { anon: 401, customer: 403, driver: 200, operator_admin: 200, super_admin: 403 },
      },
    ];

    for (const testCase of matrix) {
      for (const [role, expectedStatus] of Object.entries(testCase.expected) as Array<
        [keyof typeof tokens, number]
      >) {
        const token = tokens[role];
        const res = await app.inject({
          method: testCase.method,
          url: testCase.url,
          headers: token ? { authorization: `Bearer ${token}` } : undefined,
          payload: testCase.payload,
        });
        expect(
          res.statusCode,
          `${testCase.method} ${testCase.url} for role=${role} expected ${expectedStatus}, got ${res.statusCode}`,
        ).toBe(expectedStatus);
      }
    }

    // Cross-operator isolation: Operator A admin passing Operator B's ID in query/header still only gets Operator A
    const isolationRes = await app.inject({
      method: 'GET',
      url: `/operator/me?operatorId=${opB.id}`,
      headers: {
        authorization: `Bearer ${opAdminToken}`,
        'x-operator-id': opB.id,
      },
    });
    expect(isolationRes.statusCode).toBe(200);
    expect(isolationRes.json<{ operator: { id: string } }>().operator.id).toBe(opA.id);

    // Audit log recorded operator creation
    const auditRes = await app.inject({
      method: 'GET',
      url: '/admin/audit-log',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json<{ total: number }>().total).toBe(3);

    // Validation error returns structured error without stack traces
    const invalidRes = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone: 'bad' },
    });
    expect(invalidRes.statusCode).toBe(400);
    expect(invalidRes.json<{ error: { code: string } }>().error.code).toBe('VALIDATION_ERROR');
  });
});
