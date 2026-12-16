import { createHmac } from 'node:crypto';
import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { signAccessToken } from '../../lib/crypto.js';
import type {
  RazorpayClient,
  RazorpayOrder,
  RazorpayPaymentEntity,
  RazorpayRefundEntity,
} from '../../lib/razorpay.js';
import type { PayoutsService } from './service.js';

loadDotEnvIfPresent();

class MockRazorpayClient implements RazorpayClient {
  private orderSeq = 0;
  private refundSeq = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderSeq += 1;
    return {
      id: `order_pay_${this.orderSeq}`,
      amount: input.amountPaise,
      currency: input.currency,
      receipt: input.receipt,
      status: 'created',
    };
  }

  async fetchPayment(paymentId: string): Promise<RazorpayPaymentEntity> {
    return {
      id: paymentId,
      order_id: null,
      amount: 100000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      fee: 2360,
      tax: 360,
      captured: true,
    };
  }

  async fetchOrderPayments(): Promise<RazorpayPaymentEntity[]> {
    return [];
  }

  async createRefund(
    paymentId: string,
    input: { amountPaise?: number },
  ): Promise<RazorpayRefundEntity> {
    this.refundSeq += 1;
    return {
      id: `rfnd_pay_${this.refundSeq}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 10000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

function signWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 9 Operator Payouts, Hand-Calculated Verification, Double-Payout Guard, Carry-Forward & Reconciliation', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let payoutsService: PayoutsService;
  let app: FastifyInstance;

  let superToken: string;
  let opAId: string;
  let opAToken: string;
  let opBId: string;
  let opBToken: string;
  let custToken: string;

  let tripCompletedId: string;
  let tripCancelledId: string;
  let tripScheduledId: string;
  let tripPeriod3Id: string;
  let s1Id: string;
  let s2Id: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RAZORPAY_WEBHOOK_SECRET: 'payout_webhook_secret_123456',
    });
    const conn = createDb(env.DATABASE_URL);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);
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
       route_stops, routes, stops, refund_policies, audit_log, device_tokens, refresh_tokens,
       otp_requests, users, operators RESTART IDENTITY CASCADE`,
    );

    nowMs = Date.parse('2026-12-10T04:00:00.000Z'); // 09:30 IST on 2026-12-10
    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new MockRazorpayClient(),
      nowFn: () => new Date(nowMs),
    });
    app = runtime.app;
    payoutsService = runtime.payoutsService!;

    const superAdmin = await db
      .insertInto('users')
      .values({ operator_id: null, phone: '+919000000001', role: 'super_admin', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    superToken = signAccessToken(
      { sub: superAdmin.id, role: 'super_admin', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const opA = await db
      .insertInto('operators')
      .values({
        name: 'Malabar Lines',
        slug: 'malabar-pay',
        commission_bps: 1000,
        gateway_fee_bearer: 'platform',
        payout_frequency: 'weekly',
        payout_day: 1,
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    opAId = opA.id;

    const opB = await db
      .insertInto('operators')
      .values({
        name: 'Cochin Motors',
        slug: 'cochin-pay',
        commission_bps: 1200,
        gateway_fee_bearer: 'operator',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    opBId = opB.id;

    const polA = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opAId,
        name: '90% early',
        is_default: true,
        rules: JSON.stringify([
          { minHoursBefore: 1, refundPercent: 90 },
          { minHoursBefore: 0, refundPercent: 0 },
        ]) as unknown as never,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('operators')
      .set({ refund_policy_id: polA.id })
      .where('id', '=', opAId)
      .execute();

    const adminA = await db
      .insertInto('users')
      .values({
        operator_id: opAId,
        phone: '+919100000001',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const adminB = await db
      .insertInto('users')
      .values({
        operator_id: opBId,
        phone: '+919200000001',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const cust = await db
      .insertInto('users')
      .values({
        operator_id: null,
        phone: '+919800000001',
        name: 'Sita',
        role: 'customer',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    opAToken = signAccessToken(
      { sub: adminA.id, role: 'operator_admin', operatorId: opAId },
      env.JWT_SECRET,
      3600,
    );
    opBToken = signAccessToken(
      { sub: adminB.id, role: 'operator_admin', operatorId: opBId },
      env.JWT_SECRET,
      3600,
    );
    custToken = signAccessToken(
      { sub: cust.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Kochi', lat: 9.93, lng: 76.26 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Thrissur', lat: 10.52, lng: 76.21 })
      .returning('id')
      .executeTakeFirstOrThrow();
    s1Id = s1.id;
    s2Id = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opAId, name: 'Kochi - Thrissur', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: s1Id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: s2Id, seq: 2, offset_minutes_from_start: 90 },
      ])
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opAId,
        reg_no: 'KL-07-PY-1',
        name: 'Gold',
        seats_total: 40,
        qr_token: 'qr-bus-py-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opAId,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '18:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '50000', // 500 INR per seat
        active_from: '2026-12-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // Trip 1 (2026-12-10, departs 12:30Z -> will complete)
    const t1 = await db
      .insertInto('trips')
      .values({
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-10',
        departs_at: new Date('2026-12-10T12:30:00.000Z'),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '50000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripCompletedId = t1.id;

    // Trip 2 (2026-12-11, will be operator-cancelled 100% refund)
    const t2 = await db
      .insertInto('trips')
      .values({
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-11',
        departs_at: new Date('2026-12-11T12:30:00.000Z'),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '40000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripCancelledId = t2.id;

    // Trip 3 (2026-12-20, still scheduled -> excluded from completed payout)
    const t3 = await db
      .insertInto('trips')
      .values({
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-20',
        departs_at: new Date('2026-12-20T12:30:00.000Z'),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '80000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripScheduledId = t3.id;

    // Trip 4 (2026-12-21, scheduled initially -> booked & completed in Period 3)
    const t4 = await db
      .insertInto('trips')
      .values({
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-21',
        departs_at: new Date('2026-12-21T12:30:00.000Z'),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '50000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripPeriod3Id = t4.id;
  });

  async function bookAndCapture(
    tripId: string,
    seatsCount: number,
    idemKey: string,
    payId: string,
  ) {
    const res = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${custToken}`, 'idempotency-key': idemKey },
      payload: {
        tripId,
        boardingStopId: s1Id,
        alightingStopId: s2Id,
        seatsCount,
        passengerName: 'Sita',
        passengerPhone: '+919800000001',
      },
    });
    expect(res.statusCode).toBe(201);
    const { booking, razorpayOrder } = res.json<{
      booking: { id: string; amountPaise: number };
      razorpayOrder: { id: string; amountPaise: number };
    }>();

    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: payId,
            order_id: razorpayOrder.id,
            amount: razorpayOrder.amountPaise,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 2000,
            tax: 300,
            captured: true,
          },
        },
      },
    });
    const hook = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhook(body, env.RAZORPAY_WEBHOOK_SECRET!),
        'x-razorpay-event-id': `evt_${payId}`,
      },
      payload: body,
    });
    expect(hook.statusCode).toBe(200);
    return booking;
  }

  it('matches hand-calculated seeded fixture, guards double payout, exports CSV, isolates tenants, carries forward negative net & reconciles cleanly', async () => {
    // Seed scenario:
    // B1: 2 seats on Trip 1 = 100,000 paise (remains confirmed -> Trip 1 completed)
    // B2: 1 seat on Trip 1 = 50,000 paise -> cancelled early (90% refund = 45,000, comm reversal +4,500)
    // B3: 1 seat on Trip 2 = 40,000 paise -> operator trip cancel (100% refund = 40,000, comm reversal +4,000)
    // B4: 1 seat on Trip 3 (2026-12-20, still scheduled) = 80,000 -> EXCLUDED until completed!
    const b1 = await bookAndCapture(tripCompletedId, 2, 'py-b1', 'pay_b1');
    const b2 = await bookAndCapture(tripCompletedId, 1, 'py-b2', 'pay_b2');
    await bookAndCapture(tripCancelledId, 1, 'py-b3', 'pay_b3');
    await bookAndCapture(tripScheduledId, 1, 'py-b4', 'pay_b4');

    // Cancel B2 (early 90%) and Trip 2 (operator 100%)
    const cB2 = await app.inject({
      method: 'POST',
      url: `/bookings/${b2.id}/cancel`,
      headers: { authorization: `Bearer ${custToken}`, 'idempotency-key': 'c-py-b2' },
      payload: { reason: 'Change of plans' },
    });
    expect(cB2.statusCode).toBe(200);

    const cTrip2 = await app.inject({
      method: 'POST',
      url: `/operator/trips/${tripCancelledId}/cancel`,
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { reason: 'Vehicle issue' },
    });
    expect(cTrip2.statusCode).toBe(200);

    // Mark Trip 1 as completed
    await db
      .updateTable('trips')
      .set({ status: 'completed', updated_at: new Date(nowMs) })
      .where('id', '=', tripCompletedId)
      .execute();

    // Generate payout draft for 2026-12-08 .. 2026-12-14 via admin endpoint
    const gen1 = await app.inject({
      method: 'POST',
      url: '/admin/payouts/generate',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { operatorId: opAId, periodStart: '2026-12-08', periodEnd: '2026-12-14' },
    });
    expect(gen1.statusCode).toBe(200);
    const gBody = gen1.json<{
      createdCount: number;
      payouts: Array<{
        id: string;
        grossPaise: number;
        refundsPaise: number;
        commissionPaise: number;
        gatewayFeePaise: number;
        carryForwardInPaise: number;
        netPaise: number;
        status: string;
      }>;
    }>();
    expect(gBody.createdCount).toBe(1);
    const p1 = gBody.payouts[0]!;

    // Verify exact hand-calculated totals:
    // Gross = 100,000 + 50,000 + 40,000 = 190,000
    // Refunds = 45,000 + 40,000 = 85,000
    // Commission = 10,000 + 5,000 - 4,500 + 4,000 - 4,000 = 10,500
    // Gateway Fee = 0 (platform bears)
    // Net = 190,000 - 85,000 - 10,500 = 94,500
    expect(p1.grossPaise).toBe(190_000);
    expect(p1.refundsPaise).toBe(85_000);
    expect(p1.commissionPaise).toBe(10_500);
    expect(p1.gatewayFeePaise).toBe(0);
    expect(p1.carryForwardInPaise).toBe(0);
    expect(p1.netPaise).toBe(94_500);
    expect(p1.status).toBe('draft');

    // No double payout: running buildPayoutDrafts again for overlapping window creates 0 payouts & re-links nothing
    const genDup = await app.inject({
      method: 'POST',
      url: '/admin/payouts/generate',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { operatorId: opAId, periodStart: '2026-12-01', periodEnd: '2026-12-15' },
    });
    expect((genDup.json() as { createdCount: number }).createdCount).toBe(0);

    // Tenant isolation: Operator B cannot read Operator A's payout
    const crossRead = await app.inject({
      method: 'GET',
      url: `/operator/payouts/${p1.id}`,
      headers: { authorization: `Bearer ${opBToken}` },
    });
    expect(crossRead.statusCode).toBe(404);

    // Operator A can view their payouts + pending balance (Trip 3 pending only after Trip 3 completes -> 0 right now) & CSV statement
    const opOverview = await app.inject({
      method: 'GET',
      url: '/operator/payouts',
      headers: { authorization: `Bearer ${opAToken}` },
    });
    expect(opOverview.statusCode).toBe(200);
    expect(
      (opOverview.json() as { pendingSummary: { netPaise: number } }).pendingSummary.netPaise,
    ).toBe(0);

    const csvRes = await app.inject({
      method: 'GET',
      url: `/operator/payouts/${p1.id}/statement.csv`,
      headers: { authorization: `Bearer ${opAToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain('NetPaise,94500');
    expect(csvRes.body).toContain('TODO(human)');

    // Concurrent approve -> succeeds idempotently, then mark-paid with bank reference
    const [a1, a2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: `/admin/payouts/${p1.id}/approve`,
        headers: { authorization: `Bearer ${superToken}` },
      }),
      app.inject({
        method: 'POST',
        url: `/admin/payouts/${p1.id}/approve`,
        headers: { authorization: `Bearer ${superToken}` },
      }),
    ]);
    expect(a1.statusCode).toBe(200);
    expect(a2.statusCode).toBe(200);

    const paidRes = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${p1.id}/mark-paid`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { bankReference: 'UTR-AXIS-20261215-001' },
    });
    expect(paidRes.statusCode).toBe(200);
    expect((paidRes.json() as { payout: { status: string } }).payout.status).toBe('paid');

    // Negative net carry-forward scenario:
    // Post-payout refund on B1 (90% = 90,000 refund + +9,000 commission reversal) occurs AFTER Payout 1 -> Period 2 net = -81,000
    nowMs = Date.parse('2026-12-10T05:00:00.000Z');
    const postRefund = await app.inject({
      method: 'POST',
      url: `/bookings/${b1.id}/cancel`,
      headers: { authorization: `Bearer ${custToken}`, 'idempotency-key': 'c-post-b1' },
      payload: { reason: 'Late post-payout adjustment test' },
    });
    expect(postRefund.statusCode).toBe(200);

    const gen2 = await payoutsService.buildPayoutDrafts({
      operatorId: opAId,
      periodStart: '2026-12-15',
      periodEnd: '2026-12-18',
    });
    expect(gen2.createdCount).toBe(1);
    const p2 = gen2.payouts[0]!;
    expect(p2.netPaise).toBe(-81_000);

    // Negative draft cannot be approved
    const badApprove = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${p2.id}/approve`,
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(badApprove.statusCode).toBe(400);

    // Next period completes Trip 3 (+80,000 gross, -8,000 commission -> +72,000)
    // and Trip 4 B5 (+50,000 gross, -5,000 commission -> +45,000).
    // Combined period 3 = 72,000 + 45,000 - 81,000 carryIn = +36,000!
    await bookAndCapture(tripPeriod3Id, 1, 'py-b5', 'pay_b5');
    await db
      .updateTable('trips')
      .set({ status: 'completed' })
      .where('id', 'in', [tripScheduledId, tripPeriod3Id])
      .execute();
    const gen3 = await payoutsService.buildPayoutDrafts({
      operatorId: opAId,
      periodStart: '2026-12-19',
      periodEnd: '2026-12-25',
    });
    expect(gen3.createdCount).toBe(1);
    const p3 = gen3.payouts[0]!;
    expect(p3.carryForwardInPaise).toBe(81_000);
    expect(p3.grossPaise).toBe(130_000); // 80,000 + 50,000
    expect(p3.commissionPaise).toBe(13_000); // 8,000 + 5,000
    expect(p3.netPaise).toBe(36_000); // 130,000 - 13,000 - 81,000

    // Reconciliation check matches payments vs ledger cleanly
    const reconRes = await app.inject({
      method: 'GET',
      url: '/admin/reconciliation',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(reconRes.statusCode).toBe(200);
    expect((reconRes.json() as { mismatchCount: number }).mismatchCount).toBe(0);
  });
});
