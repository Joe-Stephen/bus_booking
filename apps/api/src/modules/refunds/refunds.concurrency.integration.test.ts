import { createHmac } from 'node:crypto';
import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { signAccessToken } from '../../lib/crypto.js';
import type {
  RazorpayClient,
  RazorpayOrder,
  RazorpayPaymentEntity,
  RazorpayRefundEntity,
} from '../../lib/razorpay.js';

loadDotEnvIfPresent();

class FakeRefundRazorpay implements RazorpayClient {
  public refundCalls = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    return {
      id: `order_rc_${Date.now()}`,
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
      amount: 20000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      fee: 400,
      tax: 60,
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
    this.refundCalls += 1;
    return {
      id: `rfnd_conc_${this.refundCalls}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 0,
      currency: 'INR',
      status: 'processed',
    };
  }
}

describe('Phase 4 Concurrent Cancellation (10 parallel cancels on same booking)', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;
  let razorpay: FakeRefundRazorpay;
  let tripId: string;
  let bookingId: string;
  let customerToken: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RAZORPAY_KEY_ID: 'rzp_test_mockid',
      RAZORPAY_KEY_SECRET: 'rzp_test_mocksecret',
      RAZORPAY_WEBHOOK_SECRET: 'rzp_webhook_test_secret_123',
    });
    const conn = createDb(env.DATABASE_URL);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE TABLE refunds, ledger_entries, webhook_events, payments, bookings, booking_groups,
       trips, schedules, driver_assignments, buses, route_stop_fares, route_stops, routes,
       stops, refund_policies, audit_log, device_tokens, refresh_tokens, otp_requests, users,
       operators RESTART IDENTITY CASCADE`,
    );

    razorpay = new FakeRefundRazorpay();
    app = buildApp({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: razorpay,
    });

    const op = await db
      .insertInto('operators')
      .values({ name: 'Refund Conc Bus', slug: 'refund-conc-bus' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: op.id,
        name: 'Standard',
        rules: JSON.stringify([
          { minHoursBefore: 24, refundPercent: 90 },
          { minHoursBefore: 0, refundPercent: 0 },
        ]) as unknown as never,
        is_default: true,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    await db
      .updateTable('operators')
      .set({ refund_policy_id: pol.id })
      .where('id', '=', op.id)
      .execute();

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'S1', lat: 10, lng: 76 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'S2', lat: 10.5, lng: 76.5 })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const route = await db
      .insertInto('routes')
      .values({ operator_id: op.id, name: 'R1' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: s1.id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: s2.id, seq: 2, offset_minutes_from_start: 60 },
      ])
      .execute();

    await db
      .insertInto('route_stop_fares')
      .values({
        operator_id: op.id,
        route_id: route.id,
        from_stop_id: s1.id,
        to_stop_id: s2.id,
        fare_paise: '10000',
      })
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: op.id,
        reg_no: 'KL01RC0001',
        name: 'Bus 1',
        seats_total: 40,
        qr_token: 'qr_rc_1',
      })
      .returning(['id'])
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
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: op.id,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2027-02-01',
        departs_at: new Date(Date.now() + 72 * 60 * 60 * 1000),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '10000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    tripId = trip.id;

    const cust = await db
      .insertInto('users')
      .values({
        phone: '+919876500001',
        name: 'Cust',
        role: 'customer',
        operator_id: null,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    customerToken = signAccessToken(
      { sub: cust.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      900,
    );

    const bookRes = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: s1.id,
        alightingStopId: s2.id,
        seatsCount: 2,
        passengerName: 'Cust',
        passengerPhone: '+919876500001',
      },
    });
    const created = bookRes.json<{ booking: { id: string }; razorpayOrder: { id: string } }>();
    bookingId = created.booking.id;

    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_rc_1',
            order_id: created.razorpayOrder.id,
            amount: 20000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 400,
            tax: 60,
            captured: true,
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
          .update(payload)
          .digest('hex'),
        'x-razorpay-event-id': 'evt_rc_1',
      },
      payload,
    });
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('produces exactly one refund and returns seats once under 10 parallel cancel requests', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        app.inject({
          method: 'POST',
          url: `/bookings/${bookingId}/cancel`,
          headers: { authorization: `Bearer ${customerToken}` },
        }),
      ),
    );

    const ok = responses.filter((r) => r.statusCode === 200);
    const conflicts = responses.filter((r) => r.statusCode === 409);

    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(9);
    expect(razorpay.refundCalls).toBe(1);

    const refunds = await db
      .selectFrom('refunds')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .execute();
    expect(refunds).toHaveLength(1);
    expect(Number(refunds[0]?.amount_paise)).toBe(18000);

    const tripRow = await db
      .selectFrom('trips')
      .select(['seats_available'])
      .where('id', '=', tripId)
      .executeTakeFirstOrThrow();
    expect(tripRow.seats_available).toBe(40);
  });
});
