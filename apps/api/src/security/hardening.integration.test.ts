import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../config/env.js';
import { createDb, type Database } from '../db/database.js';
import { signAccessToken } from '../lib/crypto.js';
import { InMemoryRateLimiter } from '../lib/rate-limit.js';
import type { RazorpayClient } from '../lib/razorpay.js';

loadDotEnvIfPresent();

type RouteAccessPolicy =
  | {
      kind: 'public';
      sampleUrl?: string;
      samplePayload?: unknown;
      sampleHeaders?: Record<string, string>;
    }
  | {
      kind: 'auth_any';
      sampleUrl?: string;
      samplePayload?: unknown;
    }
  | {
      kind: 'ticket_or_auth';
      sampleUrl?: string;
    }
  | {
      kind: 'roles';
      roles: Array<'super_admin' | 'operator_admin' | 'driver' | 'customer'>;
      sampleUrl?: string;
      samplePayload?: unknown;
    };

const DUMMY_UUID = '00000000-0000-4000-8000-000000000001';

// Every single route registered in Fastify MUST appear here so any unprotected route fails CI.
const EXPECTED_ROUTE_POLICIES: Record<string, RouteAccessPolicy> = {
  'GET /health': { kind: 'public' },
  'GET /ready': { kind: 'public' },
  'POST /auth/otp/request': { kind: 'public', samplePayload: { phone: '+919999999999' } },
  'POST /auth/otp/verify': {
    kind: 'public',
    samplePayload: { phone: '+919999999999', code: '000000' },
  },
  'POST /auth/login': { kind: 'public', samplePayload: {} },
  'POST /auth/refresh': { kind: 'public', samplePayload: {} },
  'POST /auth/logout': { kind: 'public', samplePayload: {} },
  'GET /auth/me': { kind: 'auth_any' },

  'POST /admin/operators': { kind: 'roles', roles: ['super_admin'], samplePayload: {} },
  'GET /admin/operators': { kind: 'roles', roles: ['super_admin'] },
  'GET /admin/audit-log': { kind: 'roles', roles: ['super_admin'] },
  'GET /admin/payouts': { kind: 'roles', roles: ['super_admin'] },
  'POST /admin/payouts/generate': { kind: 'roles', roles: ['super_admin'], samplePayload: {} },
  'GET /admin/payouts/:id': {
    kind: 'roles',
    roles: ['super_admin'],
    sampleUrl: `/admin/payouts/${DUMMY_UUID}`,
  },
  'GET /admin/payouts/:id/statement.csv': {
    kind: 'roles',
    roles: ['super_admin'],
    sampleUrl: `/admin/payouts/${DUMMY_UUID}/statement.csv`,
  },
  'POST /admin/payouts/:id/approve': {
    kind: 'roles',
    roles: ['super_admin'],
    sampleUrl: `/admin/payouts/${DUMMY_UUID}/approve`,
  },
  'POST /admin/payouts/:id/mark-paid': {
    kind: 'roles',
    roles: ['super_admin'],
    sampleUrl: `/admin/payouts/${DUMMY_UUID}/mark-paid`,
    samplePayload: {},
  },
  'POST /admin/payouts/:id/mark-failed': {
    kind: 'roles',
    roles: ['super_admin'],
    sampleUrl: `/admin/payouts/${DUMMY_UUID}/mark-failed`,
    samplePayload: {},
  },
  'GET /admin/reconciliation': { kind: 'roles', roles: ['super_admin'] },
  'GET /admin/metrics': { kind: 'roles', roles: ['super_admin'] },
  'GET /admin/integrity': { kind: 'roles', roles: ['super_admin'] },

  'GET /operator/me': { kind: 'roles', roles: ['operator_admin', 'driver'] },
  'GET /operator/refund-policy': { kind: 'roles', roles: ['operator_admin'] },
  'POST /operator/refund-policy': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'PATCH /operator/refund-policy/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/refund-policy/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/stops': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/stops': { kind: 'roles', roles: ['operator_admin'] },
  'PATCH /operator/stops/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/stops/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/routes': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/routes': { kind: 'roles', roles: ['operator_admin'] },
  'GET /operator/routes/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/routes/${DUMMY_UUID}`,
  },
  'PATCH /operator/routes/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/routes/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/buses': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/buses': { kind: 'roles', roles: ['operator_admin'] },
  'PATCH /operator/buses/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/buses/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/drivers': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/drivers': { kind: 'roles', roles: ['operator_admin'] },
  'PATCH /operator/drivers/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/drivers/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/driver-assignments': {
    kind: 'roles',
    roles: ['operator_admin'],
    samplePayload: {},
  },
  'GET /operator/driver-assignments': { kind: 'roles', roles: ['operator_admin'] },
  'POST /operator/schedules': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/schedules': { kind: 'roles', roles: ['operator_admin'] },
  'PATCH /operator/schedules/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/schedules/${DUMMY_UUID}`,
    samplePayload: {},
  },
  'POST /operator/trips/generate': { kind: 'roles', roles: ['operator_admin'], samplePayload: {} },
  'GET /operator/trips': { kind: 'roles', roles: ['operator_admin'] },
  'GET /operator/bookings': { kind: 'roles', roles: ['operator_admin'] },
  'POST /operator/trips/:id/cancel': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/trips/${DUMMY_UUID}/cancel`,
    samplePayload: {},
  },
  'GET /operator/qr-tokens': { kind: 'roles', roles: ['operator_admin'] },
  'POST /operator/buses/:id/qr/rotate': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/buses/${DUMMY_UUID}/qr/rotate`,
  },
  'POST /operator/routes/:id/qr/rotate': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/routes/${DUMMY_UUID}/qr/rotate`,
  },
  'GET /operator/tickets/verify': { kind: 'roles', roles: ['operator_admin', 'driver'] },
  'GET /operator/tracking/active': { kind: 'roles', roles: ['operator_admin'] },
  'GET /operator/payouts': { kind: 'roles', roles: ['operator_admin'] },
  'GET /operator/payouts/:id': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/payouts/${DUMMY_UUID}`,
  },
  'GET /operator/payouts/:id/statement.csv': {
    kind: 'roles',
    roles: ['operator_admin'],
    sampleUrl: `/operator/payouts/${DUMMY_UUID}/statement.csv`,
  },

  'GET /trips': { kind: 'public' },
  'GET /trips/:id': { kind: 'public', sampleUrl: `/trips/${DUMMY_UUID}` },

  'POST /bookings/recurring/preview': { kind: 'public', samplePayload: {} },
  'POST /bookings/recurring': { kind: 'auth_any', samplePayload: {} },
  'GET /booking-groups/:id': {
    kind: 'auth_any',
    sampleUrl: `/booking-groups/${DUMMY_UUID}`,
  },
  'POST /booking-groups/:id/sync-payment': {
    kind: 'auth_any',
    sampleUrl: `/booking-groups/${DUMMY_UUID}/sync-payment`,
  },
  'POST /bookings': { kind: 'auth_any', samplePayload: {} },
  'GET /bookings/:id': { kind: 'auth_any', sampleUrl: `/bookings/${DUMMY_UUID}` },
  'POST /bookings/:id/sync-payment': {
    kind: 'auth_any',
    sampleUrl: `/bookings/${DUMMY_UUID}/sync-payment`,
  },
  'GET /me/bookings': { kind: 'auth_any' },

  'GET /bookings/:id/refund-preview': {
    kind: 'ticket_or_auth',
    sampleUrl: `/bookings/${DUMMY_UUID}/refund-preview`,
  },
  'POST /bookings/:id/cancel': {
    kind: 'ticket_or_auth',
    sampleUrl: `/bookings/${DUMMY_UUID}/cancel`,
  },

  'GET /q/:qrToken': { kind: 'public', sampleUrl: '/q/invalid.token' },
  'GET /t/:ticketToken': { kind: 'public', sampleUrl: '/t/invalid_token_1234567890' },

  'POST /payments/webhook/razorpay': { kind: 'public', samplePayload: {} },

  'GET /notifications/vapid-public-key': { kind: 'public' },
  'POST /devices': { kind: 'auth_any', samplePayload: {} },
  'GET /me/notification-preferences': { kind: 'auth_any' },
  'PUT /me/notification-preferences': { kind: 'auth_any', samplePayload: {} },
  'GET /me/notifications': { kind: 'auth_any' },

  'GET /driver/trips/today': { kind: 'roles', roles: ['driver'] },
  'POST /driver/trips/:id/start': {
    kind: 'roles',
    roles: ['driver'],
    sampleUrl: `/driver/trips/${DUMMY_UUID}/start`,
  },
  'POST /driver/trips/:id/end': {
    kind: 'roles',
    roles: ['driver'],
    sampleUrl: `/driver/trips/${DUMMY_UUID}/end`,
  },
  'POST /driver/location': { kind: 'roles', roles: ['driver'], samplePayload: {} },

  'GET /tracking/trips/:id': {
    kind: 'ticket_or_auth',
    sampleUrl: `/tracking/trips/${DUMMY_UUID}`,
  },
};

describe('Phase 10 Security Review: Route-by-Role Matrix, Headers, CORS, CSRF & Rate Limits', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;
  let registeredRoutes: Array<{ method: string; url: string }>;
  let tokens: Record<'super_admin' | 'operator_admin' | 'driver' | 'customer', string>;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      APP_BASE_URL: 'https://book.example.in',
      BOOKING_RATE_LIMIT_MAX: '5',
      CANCEL_RATE_LIMIT_MAX: '5',
    });
    const conn = createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);

    const mockRazorpay: RazorpayClient = {
      async createOrder({ amountPaise, currency, receipt }) {
        return {
          id: `order_${receipt}`,
          amount: amountPaise,
          currency,
          receipt,
          status: 'created',
        };
      },
      async createRefund(paymentId, { amountPaise }) {
        return {
          id: `rfnd_${Date.now()}`,
          payment_id: paymentId,
          amount: amountPaise ?? 10000,
          currency: 'INR',
          status: 'processed',
        };
      },
      async fetchPayment(paymentId) {
        return {
          id: paymentId,
          order_id: null,
          amount: 10000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          fee: 200,
          tax: 36,
          captured: true,
        };
      },
      async fetchOrderPayments() {
        return [];
      },
    };

    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: async () => true,
      razorpayClient: mockRazorpay,
      rateLimiter: new InMemoryRateLimiter(),
    });
    app = runtime.app;
    registeredRoutes = runtime.registeredRoutes;
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE TABLE payout_ledger_links, payouts, location_samples, notifications,
       notification_preferences, qr_tokens, refunds, ledger_entries, webhook_events, payments,
       bookings, booking_groups, trips, schedules, driver_assignments, buses, route_stop_fares,
       route_stops, routes, stops, refund_policies, audit_log, refresh_tokens, otp_requests, users,
       operators CASCADE`,
    );

    const op = await db
      .insertInto('operators')
      .values({ name: 'Sec Travels', slug: 'sec-travels', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();

    const sa = await db
      .insertInto('users')
      .values({ phone: '+919000000010', role: 'super_admin', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const oa = await db
      .insertInto('users')
      .values({
        operator_id: op.id,
        phone: '+919100000010',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const drv = await db
      .insertInto('users')
      .values({ operator_id: op.id, phone: '+919200000010', role: 'driver', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const cust = await db
      .insertInto('users')
      .values({ phone: '+919800000010', role: 'customer', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();

    tokens = {
      super_admin: signAccessToken(
        { sub: sa.id, role: 'super_admin', operatorId: null },
        env.JWT_SECRET,
        3600,
      ),
      operator_admin: signAccessToken(
        { sub: oa.id, role: 'operator_admin', operatorId: op.id },
        env.JWT_SECRET,
        3600,
      ),
      driver: signAccessToken(
        { sub: drv.id, role: 'driver', operatorId: op.id },
        env.JWT_SECRET,
        3600,
      ),
      customer: signAccessToken(
        { sub: cust.id, role: 'customer', operatorId: null },
        env.JWT_SECRET,
        3600,
      ),
    };
  });

  it('covers 100% of registered Fastify routes in a fail-closed route-by-role matrix', async () => {
    const actualKeys = registeredRoutes.map((r) => `${r.method} ${r.url}`).sort();
    const expectedKeys = Object.keys(EXPECTED_ROUTE_POLICIES).sort();
    expect(actualKeys).toEqual(expectedKeys);

    const roleList = ['super_admin', 'operator_admin', 'driver', 'customer'] as const;

    for (const routeKey of actualKeys) {
      const [method, rawUrl] = routeKey.split(' ') as ['GET' | 'POST' | 'PATCH' | 'PUT', string];
      const policy = EXPECTED_ROUTE_POLICIES[routeKey]!;
      const url =
        policy.kind !== 'public' && policy.sampleUrl
          ? policy.sampleUrl
          : 'sampleUrl' in policy && policy.sampleUrl
            ? policy.sampleUrl
            : rawUrl.replace(':id', DUMMY_UUID);
      const payload =
        'samplePayload' in policy ? (policy.samplePayload as Record<string, unknown>) : undefined;

      // 1. Anonymous caller check
      const anonRes = await app.inject({
        method,
        url,
        ...(payload !== undefined ? { payload } : {}),
      });
      if (policy.kind === 'auth_any' || policy.kind === 'roles') {
        expect(anonRes.statusCode, `Anonymous ${routeKey} must be 401`).toBe(401);
      } else if (policy.kind === 'ticket_or_auth') {
        expect([401, 403, 404]).toContain(anonRes.statusCode);
      }

      // 2. Role matrix check
      if (policy.kind === 'roles') {
        for (const role of roleList) {
          if (!policy.roles.includes(role)) {
            const deniedRes = await app.inject({
              method,
              url,
              headers: { authorization: `Bearer ${tokens[role]}` },
              ...(payload !== undefined ? { payload } : {}),
            });
            expect(deniedRes.statusCode, `${role} on ${routeKey} must be 403`).toBe(403);
          }
        }
      }
    }
  });

  it('sets security headers, locks CORS to APP_BASE_URL, blocks cross-origin CSRF refresh, and enforces booking/cancel rate limits', async () => {
    // 1. Security headers + Readiness + Metrics RBAC
    const readyRes = await app.inject({
      method: 'GET',
      url: '/ready',
      headers: { origin: 'https://book.example.in' },
    });
    expect(readyRes.statusCode).toBe(200);
    expect(readyRes.headers['x-content-type-options']).toBe('nosniff');
    expect(readyRes.headers['x-frame-options']).toBe('DENY');
    expect(readyRes.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(readyRes.headers['permissions-policy']).toBe('geolocation=(self)');
    expect(readyRes.headers['access-control-allow-origin']).toBe('https://book.example.in');
    expect(readyRes.headers['access-control-allow-credentials']).toBe('true');

    // 2. Disallowed CORS origin gets zero Access-Control-Allow-Origin
    const evilOriginRes = await app.inject({
      method: 'GET',
      url: '/ready',
      headers: { origin: 'https://evil-attacker.test' },
    });
    expect(evilOriginRes.headers['access-control-allow-origin']).toBeUndefined();

    // 3. CSRF origin rejection on cookie-backed /auth/refresh
    const csrfRes = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: {
        cookie: 'bb_refresh_token=dummy_cookie_token',
        origin: 'https://evil-attacker.test',
      },
      payload: {},
    });
    expect(csrfRes.statusCode).toBe(403);

    // 4. Rate limit on POST /bookings & POST /bookings/:id/cancel (configured max=5)
    for (let i = 0; i < 5; i += 1) {
      await app.inject({
        method: 'POST',
        url: '/bookings',
        headers: { authorization: `Bearer ${tokens.customer}` },
        payload: {},
      });
    }
    const rateLimitedBooking = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${tokens.customer}` },
      payload: {},
    });
    expect(rateLimitedBooking.statusCode).toBe(429);
    expect(rateLimitedBooking.headers['retry-after']).toBeDefined();

    for (let i = 0; i < 5; i += 1) {
      await app.inject({
        method: 'POST',
        url: `/bookings/${DUMMY_UUID}/cancel`,
        headers: { authorization: `Bearer ${tokens.customer}` },
        payload: {},
      });
    }
    const rateLimitedCancel = await app.inject({
      method: 'POST',
      url: `/bookings/${DUMMY_UUID}/cancel`,
      headers: { authorization: `Bearer ${tokens.customer}` },
      payload: {},
    });
    expect(rateLimitedCancel.statusCode).toBe(429);

    // 5. Metrics snapshot shows rateLimitedTotal >= 2
    const metricsRes = await app.inject({
      method: 'GET',
      url: '/admin/metrics',
      headers: { authorization: `Bearer ${tokens.super_admin}` },
    });
    expect(metricsRes.statusCode).toBe(200);
    expect(
      (metricsRes.json() as { rateLimitedTotal: number }).rateLimitedTotal,
    ).toBeGreaterThanOrEqual(2);
  });
});
