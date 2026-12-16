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

class FakeRazorpayClient implements RazorpayClient {
  private seq = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.seq += 1;
    return {
      id: `order_conc_${this.seq}`,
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
      fee: 236,
      tax: 36,
      captured: true,
    };
  }

  async fetchOrderPayments(): Promise<RazorpayPaymentEntity[]> {
    return [];
  }

  async createRefund(paymentId: string): Promise<RazorpayRefundEntity> {
    return {
      id: 'rfnd_1',
      payment_id: paymentId,
      amount: 10000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

describe('Phase 3 Seat Reservation Concurrency (50 parallel requests on last 3 seats)', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;
  let tripId: string;
  let stopAId: string;
  let stopBId: string;
  let customerTokens: string[];

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      MAX_ACTIVE_HOLDS_PER_IP: '100',
    });
    const conn = createDb(env.DATABASE_URL);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE TABLE ledger_entries, webhook_events, payments, bookings, booking_groups,
       trips, schedules, driver_assignments, buses, route_stop_fares, route_stops, routes,
       stops, refund_policies, audit_log, device_tokens, refresh_tokens, otp_requests, users,
       operators RESTART IDENTITY CASCADE`,
    );

    app = buildApp({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new FakeRazorpayClient(),
    });

    const op = await db
      .insertInto('operators')
      .values({ name: 'Concurrency Bus', slug: 'conc-bus' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'Stop 1', lat: 10, lng: 76 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'Stop 2', lat: 10.5, lng: 76.5 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    stopAId = s1.id;
    stopBId = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: op.id, name: 'Conc Route' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: stopAId, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: stopBId, seq: 2, offset_minutes_from_start: 60 },
      ])
      .execute();

    await db
      .insertInto('route_stop_fares')
      .values({
        operator_id: op.id,
        route_id: route.id,
        from_stop_id: stopAId,
        to_stop_id: stopBId,
        fare_paise: '12000',
      })
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: op.id,
        reg_no: 'KL01CC9999',
        name: 'Bus 99',
        seats_total: 40,
        qr_token: 'qr_conc_9999',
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
        fare_paise: '12000',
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
        service_date: '2027-01-15',
        departs_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
        seats_total: 40,
        seats_available: 3, // Last 3 seats!
        fare_paise: '12000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    tripId = trip.id;

    customerTokens = [];
    for (let i = 0; i < 50; i++) {
      const u = await db
        .insertInto('users')
        .values({
          phone: `+9199990000${String(i).padStart(2, '0')}`,
          name: `Cust ${i}`,
          role: 'customer',
          operator_id: null,
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();
      customerTokens.push(
        signAccessToken({ sub: u.id, role: 'customer', operatorId: null }, env.JWT_SECRET, 900),
      );
    }
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('never oversells: 50 parallel bookings for the last 3 seats -> exactly 3 succeed, seats_available=0', async () => {
    const responses = await Promise.all(
      customerTokens.map((token, idx) =>
        app.inject({
          method: 'POST',
          url: '/bookings',
          headers: { authorization: `Bearer ${token}` },
          payload: {
            tripId,
            boardingStopId: stopAId,
            alightingStopId: stopBId,
            seatsCount: 1,
            passengerName: `Passenger ${idx}`,
            passengerPhone: `+9199990000${String(idx).padStart(2, '0')}`,
          },
        }),
      ),
    );

    const succeeded = responses.filter((r) => r.statusCode === 201);
    const rejected = responses.filter((r) => r.statusCode === 409);

    expect(succeeded).toHaveLength(3);
    expect(rejected).toHaveLength(47);

    const tripRow = await db
      .selectFrom('trips')
      .select(['seats_available'])
      .where('id', '=', tripId)
      .executeTakeFirstOrThrow();
    expect(tripRow.seats_available).toBe(0);

    const bookingRows = await db
      .selectFrom('bookings')
      .select(['id', 'status'])
      .where('trip_id', '=', tripId)
      .execute();
    expect(bookingRows).toHaveLength(3);
  });
});
