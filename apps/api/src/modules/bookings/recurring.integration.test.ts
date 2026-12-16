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
import type { PaymentsService } from '../payments/service.js';

loadDotEnvIfPresent();

class MockRazorpayClient implements RazorpayClient {
  public orderSeq = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderSeq += 1;
    return {
      id: `order_rec_${this.orderSeq}`,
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
      amount: 15000,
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
      id: `rfnd_rec_${Date.now()}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 15000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

function signWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 7 Recurring Multi-Date Booking, Partial Availability, Expiry & Per-Date Cancel', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let paymentsService: PaymentsService;
  let app: FastifyInstance;

  let opId: string;
  let adminToken: string;
  let userToken: string;
  let stop1Id: string;
  let stop2Id: string;
  let dates: string[];
  let tripIds: string[];

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      HOLD_MINUTES: '5',
      MAX_ACTIVE_HOLDS_PER_USER: '3',
      MAX_ACTIVE_HOLDS_PER_IP: '10',
      RAZORPAY_WEBHOOK_SECRET: 'rec_webhook_secret_123456',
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

    nowMs = Date.now();
    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new MockRazorpayClient(),
      nowFn: () => new Date(nowMs),
    });
    app = runtime.app;
    paymentsService = runtime.paymentsService!;

    const op = await db
      .insertInto('operators')
      .values({
        name: 'Malabar Lines',
        slug: 'malabar-rec',
        commission_bps: 1000,
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    opId = op.id;

    // Far date (>= 48h -> 90%), Near date (>= 1h -> 50%, < 1h -> 0%)
    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opId,
        name: 'Tiered Recurring Policy',
        is_default: true,
        rules: JSON.stringify([
          { minHoursBefore: 48, refundPercent: 90 },
          { minHoursBefore: 1, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ]) as unknown as never,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('operators')
      .set({ refund_policy_id: pol.id })
      .where('id', '=', opId)
      .execute();

    const admin = await db
      .insertInto('users')
      .values({
        operator_id: opId,
        phone: '+919100000101',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    adminToken = signAccessToken(
      { sub: admin.id, role: 'operator_admin', operatorId: opId },
      env.JWT_SECRET,
      3600,
    );

    const customer = await db
      .insertInto('users')
      .values({
        operator_id: null,
        phone: '+919876543299',
        name: 'Ravi',
        role: 'customer',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    userToken = signAccessToken(
      { sub: customer.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Kochi', lat: 9.93, lng: 76.26 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Kottayam', lat: 9.59, lng: 76.52 })
      .returning('id')
      .executeTakeFirstOrThrow();
    stop1Id = s1.id;
    stop2Id = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opId, name: 'Kochi - Kottayam', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: stop1Id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: stop2Id, seq: 2, offset_minutes_from_start: 90 },
      ])
      .execute();
    await db
      .insertInto('route_stop_fares')
      .values({
        operator_id: opId,
        route_id: route.id,
        from_stop_id: stop1Id,
        to_stop_id: stop2Id,
        fare_paise: '20000',
      })
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opId,
        reg_no: 'KL-05-RC-1',
        name: 'Commuter',
        seats_total: 40,
        qr_token: 'qr-bus-rec-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opId,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '08:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '20000',
        active_from: '2026-01-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    dates = [];
    tripIds = [];
    // Create 7 daily trips: day 0 is +3h (50% refund tier), days 1..6 are +24h..+144h
    for (let i = 0; i < 7; i++) {
      const departs = new Date(nowMs + (3 + i * 24) * 60 * 60 * 1000);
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
          seats_total: 40,
          seats_available: 40,
          fare_paise: '20000',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      tripIds.push(t.id);
    }
  });

  it('rejects partial availability atomically (zero seats held), allows subset retry, confirms & supports per-date cancellation + operator cancel', async () => {
    // Reduce day 3 (index 2) to only 1 seat available
    await db
      .updateTable('trips')
      .set({ seats_available: 1 })
      .where('id', '=', tripIds[2]!)
      .execute();

    // 1. Preview all 7 dates for 2 seats -> identifies date[2] as not_enough_seats
    const previewRes = await app.inject({
      method: 'POST',
      url: '/bookings/recurring/preview',
      payload: {
        baseTripId: tripIds[0],
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        dates,
      },
    });
    expect(previewRes.statusCode).toBe(200);
    const previewBody = previewRes.json<{
      allAvailable: boolean;
      availableDates: string[];
      unavailableDates: Array<{ date: string; reason: string }>;
      totalPaise: number;
    }>();
    expect(previewBody.allAvailable).toBe(false);
    expect(previewBody.availableDates).toHaveLength(6);
    expect(previewBody.unavailableDates).toEqual([{ date: dates[2], reason: 'not_enough_seats' }]);
    expect(previewBody.totalPaise).toBe(6 * 2 * 20000);

    // 2. Attempt full 7-date hold -> 409 SEATS_UNAVAILABLE, zero seats decremented on ANY trip
    const failHold = await app.inject({
      method: 'POST',
      url: '/bookings/recurring',
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'rec-fail-1' },
      payload: {
        baseTripId: tripIds[0],
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Ravi',
        passengerPhone: '+919876543299',
        dates,
      },
    });
    expect(failHold.statusCode).toBe(409);
    const failErr = failHold.json<{
      error: { details: { unavailableDates: Array<{ date: string }> } };
    }>();
    expect(failErr.error.details.unavailableDates[0]?.date).toBe(dates[2]);

    const t0SeatsAfterFail = (
      await db
        .selectFrom('trips')
        .select('seats_available')
        .where('id', '=', tripIds[0]!)
        .executeTakeFirstOrThrow()
    ).seats_available;
    expect(t0SeatsAfterFail).toBe(40); // All-or-nothing rollback verified!

    // 3. Retry with availableDates (6 dates) -> 201, single order for 2,40,000 paise
    const okHold = await app.inject({
      method: 'POST',
      url: '/bookings/recurring',
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'rec-ok-1' },
      payload: {
        baseTripId: tripIds[0],
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Ravi',
        passengerPhone: '+919876543299',
        dates: previewBody.availableDates,
      },
    });
    expect(okHold.statusCode).toBe(201);
    const holdBody = okHold.json<{
      group: { id: string; kind: string; totalPaise: number; status: string };
      bookings: Array<{ id: string; tripId: string; amountPaise: number }>;
      razorpayOrder: { id: string; amountPaise: number };
    }>();
    expect(holdBody.group.kind).toBe('recurring');
    expect(holdBody.group.totalPaise).toBe(240000);
    expect(holdBody.bookings).toHaveLength(6);
    expect(holdBody.razorpayOrder.amountPaise).toBe(240000);

    // 4. Confirm via single Razorpay webhook -> confirms all 6 bookings and writes 18 ledger entries
    const hookPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_rec_1',
            order_id: holdBody.razorpayOrder.id,
            amount: 240000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 0,
            tax: 0,
            captured: true,
          },
        },
      },
    });
    const hookRes = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhook(hookPayload, env.RAZORPAY_WEBHOOK_SECRET!),
        'x-razorpay-event-id': 'evt_rec_1',
      },
      payload: hookPayload,
    });
    expect(hookRes.statusCode).toBe(200);

    const ledgerRowsBeforeCancel = await db
      .selectFrom('ledger_entries')
      .select(['booking_id', 'entry_type', 'amount_paise'])
      .execute();
    expect(ledgerRowsBeforeCancel).toHaveLength(18);

    // 5. Cancel NEAR date (tripIds[0], +3h -> 50% refund = 20000 paise)
    const nearBooking = holdBody.bookings.find((b) => b.tripId === tripIds[0])!;
    const farBooking = holdBody.bookings.find((b) => b.tripId === tripIds[6])!; // +147h -> 90% = 36000 paise

    const cancelNear = await app.inject({
      method: 'POST',
      url: `/bookings/${nearBooking.id}/cancel`,
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'c-near' },
      payload: { reason: 'Late plan' },
    });
    expect(cancelNear.statusCode).toBe(200);
    expect(
      (cancelNear.json() as { refund: { percentApplied: number; amountPaise: number } }).refund
        .percentApplied,
    ).toBe(50);
    expect((cancelNear.json() as { refund: { amountPaise: number } }).refund.amountPaise).toBe(
      20000,
    );

    // Cancel FAR date (tripIds[6], +147h -> 90% refund = 36000 paise)
    const cancelFar = await app.inject({
      method: 'POST',
      url: `/bookings/${farBooking.id}/cancel`,
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'c-far' },
      payload: { reason: 'Far plan' },
    });
    expect(cancelFar.statusCode).toBe(200);
    expect(
      (cancelFar.json() as { refund: { percentApplied: number; amountPaise: number } }).refund
        .percentApplied,
    ).toBe(90);
    expect((cancelFar.json() as { refund: { amountPaise: number } }).refund.amountPaise).toBe(
      36000,
    );

    // Group status should be 'partially_cancelled' (4 active left)
    const grpRes = await app.inject({
      method: 'GET',
      url: `/booking-groups/${holdBody.group.id}`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(grpRes.statusCode).toBe(200);
    const grpJson = grpRes.json() as {
      group: { status: string };
      bookings: Array<{ id: string; status: string }>;
    };
    expect(grpJson.group.status).toBe('partially_cancelled');
    expect(grpJson.bookings.filter((b) => b.status === 'confirmed')).toHaveLength(4);
    expect(grpJson.bookings.filter((b) => b.status === 'cancelled')).toHaveLength(2);

    // Only cancelled dates returned seats; remaining dates still at 38
    const t0Seats = (
      await db
        .selectFrom('trips')
        .select('seats_available')
        .where('id', '=', tripIds[0]!)
        .executeTakeFirstOrThrow()
    ).seats_available;
    const t1Seats = (
      await db
        .selectFrom('trips')
        .select('seats_available')
        .where('id', '=', tripIds[1]!)
        .executeTakeFirstOrThrow()
    ).seats_available;
    expect(t0Seats).toBe(40);
    expect(t1Seats).toBe(38);

    // 6. Operator cancels tripIds[1] -> only that date gets 100% refund, other 3 remain confirmed
    const opCancel = await app.inject({
      method: 'POST',
      url: `/operator/trips/${tripIds[1]}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Bus maintenance' },
    });
    expect(opCancel.statusCode).toBe(200);
    const grpAfterOp = await app.inject({
      method: 'GET',
      url: `/booking-groups/${holdBody.group.id}`,
      headers: { authorization: `Bearer ${userToken}` },
    });
    const grpAfterOpJson = grpAfterOp.json() as {
      group: { status: string };
      bookings: Array<{ status: string }>;
    };
    expect(grpAfterOpJson.group.status).toBe('partially_cancelled');
    expect(grpAfterOpJson.bookings.filter((b) => b.status === 'confirmed')).toHaveLength(3);
  });

  it('releases all dates seats once on hold expiry and enforces MAX_RECURRING_DATES=31', async () => {
    // 32 dates rejected
    const tooManyDates = Array.from({ length: 32 }, (_, i) =>
      new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
    );
    const badRes = await app.inject({
      method: 'POST',
      url: '/bookings/recurring/preview',
      payload: {
        baseTripId: tripIds[0],
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        dates: tooManyDates,
      },
    });
    expect(badRes.statusCode).toBe(400);

    // Hold 4 dates then expire hold -> all 4 trips return to 40 seats_available
    const res = await app.inject({
      method: 'POST',
      url: '/bookings/recurring',
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'rec-expire-1' },
      payload: {
        baseTripId: tripIds[0],
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 3,
        passengerName: 'Ravi',
        passengerPhone: '+919876543299',
        dates: dates.slice(0, 4),
      },
    });
    expect(res.statusCode).toBe(201);

    // Advance past 5m hold expiry
    nowMs += 6 * 60 * 1000;
    const exp = await paymentsService.expireExpiredHolds();
    expect(exp.expiredCount).toBe(4);

    // Run twice -> idempotent 0 expired
    const exp2 = await paymentsService.expireExpiredHolds();
    expect(exp2.expiredCount).toBe(0);

    const seatsRows = await db
      .selectFrom('trips')
      .select('seats_available')
      .where('id', 'in', tripIds.slice(0, 4))
      .execute();
    expect(seatsRows.every((r) => r.seats_available === 40)).toBe(true);
  });
});
