import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { createDb, type Database } from '../../db/database.js';
import { hashOpaqueToken, signAccessToken } from '../../lib/crypto.js';
import type { PlatformMetrics } from '../../lib/metrics.js';
import type { RazorpayClient } from '../../lib/razorpay.js';

loadDotEnvIfPresent();

describe('Phase 10 Data Integrity Audit & Corrupted Fixture Detection', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;
  let metrics: PlatformMetrics;
  let superToken: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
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
    });
    app = runtime.app;
    metrics = runtime.metrics;
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE TABLE payout_ledger_links, payouts, location_samples, notifications,
       notification_preferences, qr_tokens, refunds, ledger_entries, webhook_events, payments,
       bookings, booking_groups, trips, schedules, driver_assignments, buses, route_stop_fares,
       route_stops, routes, stops, refund_policies, audit_log, refresh_tokens, otp_requests, users,
       operators CASCADE`,
    );
    const sa = await db
      .insertInto('users')
      .values({ phone: '+919000000022', role: 'super_admin', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    superToken = signAccessToken(
      { sub: sa.id, role: 'super_admin', operatorId: null },
      env.JWT_SECRET,
      3600,
    );
  });

  it('reports clean on empty/valid DB and flags all deliberately injected corruption types', async () => {
    const cleanRes = await app.inject({
      method: 'GET',
      url: '/admin/integrity',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(cleanRes.statusCode).toBe(200);
    expect(cleanRes.json()).toMatchObject({ clean: true, issueCount: 0 });

    const op = await db
      .insertInto('operators')
      .values({ name: 'Corrupt Bus Co', slug: 'corrupt-co', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'S1', lat: 10.1, lng: 76.2 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'S2', lat: 10.2, lng: 76.3 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const route = await db
      .insertInto('routes')
      .values({ operator_id: op.id, name: 'S1-S2' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: op.id,
        reg_no: 'KL-01-Z-9999',
        name: 'Audit Bus',
        seats_total: 40,
        qr_token: 'audit-qr-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: op.id,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '10:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '10000',
        active_from: '2026-12-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: op.id,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-25',
        departs_at: new Date('2026-12-25T10:00:00.000Z'),
        seats_total: 40,
        seats_available: 35, // 1) Corrupted: no active bookings exist, expected 40 != 35
        fare_paise: '10000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const cust = await db
      .insertInto('users')
      .values({ phone: '+919800000022', role: 'customer', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();

    const group = await db
      .insertInto('booking_groups')
      .values({ user_id: cust.id, kind: 'single', total_paise: '10000', status: 'confirmed' })
      .returning('id')
      .executeTakeFirstOrThrow();

    // 2) Corrupted: confirmed booking with zero captured payment row in booking_group
    const booking = await db
      .insertInto('bookings')
      .values({
        group_id: group.id,
        operator_id: op.id,
        trip_id: trip.id,
        boarding_stop_id: s1.id,
        alighting_stop_id: s2.id,
        passenger_name: 'Corrupt Test',
        passenger_phone: '+919800000022',
        seats_count: 1,
        amount_paise: '10000',
        status: 'confirmed',
        hold_expires_at: new Date(),
        refund_policy_snapshot: JSON.stringify([
          { minHoursBefore: 1, refundPercent: 90 },
        ]) as unknown as never,
        ticket_code: 'CORR01',
        ticket_token: 'corrupt_tok_1',
        ticket_token_hash: hashOpaqueToken('corrupt_tok_1'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // 3) Corrupted: captured payment in a second group with NO booking_revenue ledger entry
    const group2 = await db
      .insertInto('booking_groups')
      .values({ user_id: cust.id, kind: 'single', total_paise: '20000', status: 'confirmed' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const unledgeredPay = await db
      .insertInto('payments')
      .values({
        group_id: group2.id,
        razorpay_order_id: 'order_unledgered_1',
        razorpay_payment_id: 'pay_unledgered_1',
        amount_paise: '20000',
        status: 'captured',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // 4) Corrupted: processed refund missing refund ledger row
    await db
      .insertInto('refunds')
      .values({
        booking_id: booking.id,
        payment_id: unledgeredPay.id,
        razorpay_refund_id: 'rfnd_unledgered_1',
        amount_paise: '9000',
        percent_applied: 90,
        reason: 'Corrupt refund test',
        status: 'processed',
      })
      .execute();

    // 5) Failed webhook event
    await db
      .insertInto('webhook_events')
      .values({
        provider: 'razorpay',
        event_id: 'evt_failed_1',
        event_type: 'payment.captured',
        payload: {} as unknown as never,
        status: 'failed',
        error_message: 'Simulated failure',
      })
      .execute();

    const dirtyRes = await app.inject({
      method: 'GET',
      url: '/admin/integrity',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(dirtyRes.statusCode).toBe(200);
    const body = dirtyRes.json<{
      clean: boolean;
      issueCount: number;
      checks: {
        seatsMismatches: unknown[];
        orphanBookings: unknown[];
        unledgeredCapturedPayments: unknown[];
        unledgeredProcessedRefunds: unknown[];
        failedWebhooks: unknown[];
      };
    }>();

    expect(body.clean).toBe(false);
    expect(body.issueCount).toBe(5);
    expect(body.checks.seatsMismatches).toHaveLength(1);
    expect(body.checks.orphanBookings).toHaveLength(1);
    expect(body.checks.unledgeredCapturedPayments).toHaveLength(1);
    expect(body.checks.unledgeredProcessedRefunds).toHaveLength(1);
    expect(body.checks.failedWebhooks).toHaveLength(1);
    expect(metrics.snapshot().integrityIssuesLastCount).toBe(5);
  });
});
