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

loadDotEnvIfPresent();

class MockRazorpayClient implements RazorpayClient {
  private seq = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.seq += 1;
    return {
      id: `order_rec_conc_${this.seq}`,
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
      amount: 10000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      fee: 0,
      tax: 0,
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
    return {
      id: `rfnd_rec_conc_${Date.now()}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 10000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

describe('Phase 7 Overlapping Concurrent Recurring Holds (Deadlock-Free, All-or-Nothing, No Oversell)', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;

  let stop1Id: string;
  let stop2Id: string;
  let tripIds: string[];
  let dates: string[];
  let userTokens: string[];

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      MAX_ACTIVE_HOLDS_PER_USER: '10',
      MAX_ACTIVE_HOLDS_PER_IP: '100',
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
      `TRUNCATE TABLE notifications, notification_preferences, qr_tokens, refunds, ledger_entries,
       webhook_events, payments, bookings, booking_groups, trips, schedules, driver_assignments, buses,
       route_stop_fares, route_stops, routes, stops, refund_policies, audit_log, device_tokens,
       refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE`,
    );

    const nowMs = Date.now();
    app = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new MockRazorpayClient(),
      nowFn: () => new Date(nowMs),
    }).app;

    const op = await db
      .insertInto('operators')
      .values({ name: 'Concurrency Bus', slug: 'conc-rec-op', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const opId = op.id;

    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opId,
        name: 'Default',
        is_default: true,
        rules: JSON.stringify([{ minHoursBefore: 0, refundPercent: 50 }]) as unknown as never,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('operators')
      .set({ refund_policy_id: pol.id })
      .where('id', '=', opId)
      .execute();

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Origin', lat: 10.0, lng: 76.0 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Dest', lat: 10.5, lng: 76.5 })
      .returning('id')
      .executeTakeFirstOrThrow();
    stop1Id = s1.id;
    stop2Id = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opId, name: 'Concurrent Route', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: stop1Id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: stop2Id, seq: 2, offset_minutes_from_start: 60 },
      ])
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opId,
        reg_no: 'KL-01-CR-1',
        name: 'ConcBus',
        seats_total: 10,
        qr_token: 'qr-bus-conc-rec',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opId,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '09:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '10000',
        active_from: '2026-01-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    dates = [];
    tripIds = [];
    // Bottleneck on day 2 (5 seats available), ample seats on day 1 and day 3 (10 seats)
    for (let i = 0; i < 3; i++) {
      const departs = new Date(nowMs + (12 + i * 24) * 60 * 60 * 1000);
      const serviceDate = departs.toISOString().slice(0, 10);
      dates.push(serviceDate);
      const t = await db
        .insertInto('trips')
        .values({
          operator_id: opId,
          schedule_id: sched.id,
          route_id: route.id,
          bus_id: bus.id,
          service_date: serviceDate,
          departs_at: departs,
          seats_total: 10,
          seats_available: i === 1 ? 5 : 10,
          fare_paise: '10000',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      tripIds.push(t.id);
    }

    userTokens = [];
    for (let i = 0; i < 16; i++) {
      const u = await db
        .insertInto('users')
        .values({
          operator_id: null,
          phone: `+9199110000${String(i).padStart(2, '0')}`,
          name: `User${i}`,
          role: 'customer',
          status: 'active',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      userTokens.push(
        signAccessToken({ sub: u.id, role: 'customer', operatorId: null }, env.JWT_SECRET, 3600),
      );
    }
  });

  it('prevents deadlocks and overselling under 16 parallel reversed-order recurring requests across 3 dates (2 seats each, 5 seats bottleneck)', async () => {
    const responses = await Promise.all(
      userTokens.map((token, idx) =>
        app.inject({
          method: 'POST',
          url: '/bookings/recurring',
          headers: {
            authorization: `Bearer ${token}`,
            'idempotency-key': `rec-conc-${idx}`,
          },
          payload: {
            baseTripId: tripIds[0],
            boardingStopId: stop1Id,
            alightingStopId: stop2Id,
            seatsCount: 2,
            passengerName: `User${idx}`,
            passengerPhone: `+9199110000${String(idx).padStart(2, '0')}`,
            // Alternate forward and reversed date arrays to prove order-independent locking
            dates: idx % 2 === 0 ? dates : [...dates].reverse(),
          },
        }),
      ),
    );

    const succeeded = responses.filter((r) => r.statusCode === 201);
    const unavailable = responses.filter((r) => r.statusCode === 409);

    // 5 seats / 2 seats per booking = at most 2 complete 3-date holds! No 500 deadlocks!
    expect(succeeded).toHaveLength(2);
    expect(unavailable).toHaveLength(14);
    expect(responses.every((r) => r.statusCode === 201 || r.statusCode === 409)).toBe(true);

    const tripsAfter = await db
      .selectFrom('trips')
      .select(['id', 'seats_available'])
      .where('id', 'in', tripIds)
      .execute();

    const byTrip = new Map(tripsAfter.map((t) => [t.id, t.seats_available]));
    expect(byTrip.get(tripIds[0]!)).toBe(6); // 10 - 2*2
    expect(byTrip.get(tripIds[1]!)).toBe(1); // 5 - 2*2
    expect(byTrip.get(tripIds[2]!)).toBe(6); // 10 - 2*2

    // Every succeeded group holds all 3 bookings; total bookings rows = 6
    const allBookings = await db.selectFrom('bookings').select(['id', 'status']).execute();
    expect(allBookings).toHaveLength(6);
    expect(allBookings.every((b) => b.status === 'pending_payment')).toBe(true);
  });
});
