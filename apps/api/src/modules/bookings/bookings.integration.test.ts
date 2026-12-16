import { createHmac } from 'node:crypto';
import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { io as ioClient } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { signAccessToken } from '../../lib/crypto.js';
import {
  HttpRazorpayClient,
  type RazorpayClient,
  type RazorpayOrder,
  type RazorpayPaymentEntity,
  type RazorpayRefundEntity,
} from '../../lib/razorpay.js';
import type { PaymentsTestHooks } from '../payments/service.js';
import { createSocketRealtime } from '../../realtime/socket.js';

loadDotEnvIfPresent();

class MockRazorpayClient implements RazorpayClient {
  public orderCalls = 0;
  public refundCalls: Array<{ paymentId: string; amountPaise?: number }> = [];
  public orderPaymentsByOrderId = new Map<string, RazorpayPaymentEntity[]>();
  public failNextOrder = false;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderCalls += 1;
    if (this.failNextOrder) {
      this.failNextOrder = false;
      throw new Error('Razorpay down');
    }
    return {
      id: `order_mock_${this.orderCalls}`,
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

  async fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]> {
    return this.orderPaymentsByOrderId.get(orderId) ?? [];
  }

  async createRefund(
    paymentId: string,
    input: { amountPaise?: number },
  ): Promise<RazorpayRefundEntity> {
    this.refundCalls.push({ paymentId, amountPaise: input.amountPaise });
    return {
      id: `rfnd_mock_${this.refundCalls.length}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 10000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

function signWebhookBody(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 3 Booking, Webhook, Ledger, Expiry & Reconciliation Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let razorpay: MockRazorpayClient;
  let testHooks: PaymentsTestHooks;
  let app: FastifyInstance;
  let runtimePaymentsService: NonNullable<
    ReturnType<typeof buildAppWithRuntime>['paymentsService']
  >;

  let opAId: string;
  let tripId: string;
  let stop1Id: string;
  let stop2Id: string;
  let stop3Id: string;
  let customerId: string;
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
      `TRUNCATE TABLE ledger_entries, webhook_events, payments, bookings, booking_groups,
       trips, schedules, driver_assignments, buses, route_stop_fares, route_stops, routes,
       stops, refund_policies, audit_log, device_tokens, refresh_tokens, otp_requests, users,
       operators RESTART IDENTITY CASCADE`,
    );

    nowMs = Date.UTC(2026, 11, 20, 10, 0, 0);
    razorpay = new MockRazorpayClient();
    testHooks = {};

    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: razorpay,
      nowFn: () => new Date(nowMs),
      paymentTestHooks: testHooks,
    });
    app = runtime.app;
    runtimePaymentsService = runtime.paymentsService!;

    const op = await db
      .insertInto('operators')
      .values({
        name: 'Kerala Lines',
        slug: 'kerala-lines',
        commission_bps: 1000,
        gateway_fee_bearer: 'platform',
        min_fare_paise: '10000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    opAId = op.id;

    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opAId,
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
      .where('id', '=', opAId)
      .execute();

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Thrissur', lat: 10.5, lng: 76.2 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Chalakudy', lat: 10.3, lng: 76.3 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    const s3 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Ernakulam', lat: 9.96, lng: 76.31 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    stop1Id = s1.id;
    stop2Id = s2.id;
    stop3Id = s3.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opAId, name: 'Thrissur - Ernakulam' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: stop1Id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: stop2Id, seq: 2, offset_minutes_from_start: 40 },
        { route_id: route.id, stop_id: stop3Id, seq: 3, offset_minutes_from_start: 110 },
      ])
      .execute();

    await db
      .insertInto('route_stop_fares')
      .values([
        {
          operator_id: opAId,
          route_id: route.id,
          from_stop_id: stop1Id,
          to_stop_id: stop2Id,
          fare_paise: '10000',
        },
        {
          operator_id: opAId,
          route_id: route.id,
          from_stop_id: stop1Id,
          to_stop_id: stop3Id,
          fare_paise: '18000',
        },
      ])
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opAId,
        reg_no: 'KL08AA1000',
        name: 'Cruiser',
        seats_total: 40,
        qr_token: 'qr_1000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opAId,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '09:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '18000',
        active_from: '2026-12-01',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-25',
        departs_at: new Date(nowMs + 48 * 60 * 60 * 1000),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '18000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    tripId = trip.id;

    const cust = await db
      .insertInto('users')
      .values({
        phone: '+919876543210',
        name: 'Customer One',
        role: 'customer',
        operator_id: null,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    customerId = cust.id;
    customerToken = signAccessToken(
      { sub: customerId, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      900,
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('ignores client-tampered amounts, enforces Idempotency-Key, confirms via signed webhook once, and guards ledger append-only', async () => {
    // Client passes bogus amountPaise: 1; server computes 2 * 18000 = 36000 paise
    const createRes1 = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: {
        authorization: `Bearer ${customerToken}`,
        'idempotency-key': 'idem-key-1',
      },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop3Id,
        seatsCount: 2,
        passengerName: 'Meera',
        passengerPhone: '+919876543210',
        amountPaise: 1,
      },
    });
    expect(createRes1.statusCode).toBe(201);
    const body1 = createRes1.json<{
      booking: { id: string; amountPaise: number; status: string };
      razorpayOrder: { id: string; amountPaise: number };
    }>();
    expect(body1.booking.amountPaise).toBe(36000);
    expect(body1.booking.status).toBe('pending_payment');
    expect(body1.razorpayOrder.amountPaise).toBe(36000);

    // Idempotency-Key replay returns exact same booking/order without creating another order or taking more seats
    const createRes2 = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: {
        authorization: `Bearer ${customerToken}`,
        'idempotency-key': 'idem-key-1',
      },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop3Id,
        seatsCount: 2,
        passengerName: 'Meera',
        passengerPhone: '+919876543210',
      },
    });
    expect(createRes2.statusCode).toBe(201);
    expect(createRes2.json<{ booking: { id: string } }>().booking.id).toBe(body1.booking.id);
    expect(razorpay.orderCalls).toBe(1);

    const tripAfterHold = await db
      .selectFrom('trips')
      .select(['seats_available'])
      .where('id', '=', tripId)
      .executeTakeFirstOrThrow();
    expect(tripAfterHold.seats_available).toBe(38);

    // Bad webhook signature rejected
    const capturePayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: body1.razorpayOrder.id,
            amount: 36000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 848,
            tax: 129,
            captured: true,
          },
        },
      },
    });
    const badSigRes = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': 'bad_sig',
        'x-razorpay-event-id': 'evt_1',
      },
      payload: capturePayload,
    });
    expect(badSigRes.statusCode).toBe(401);

    // Mismatched amount webhook rejected and does NOT confirm
    const badAmountPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_bad_amt',
            order_id: body1.razorpayOrder.id,
            amount: 100,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 2,
            tax: 0,
            captured: true,
          },
        },
      },
    });
    const badAmtRes = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhookBody(badAmountPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_bad_amt',
      },
      payload: badAmountPayload,
    });
    expect(badAmtRes.statusCode).toBe(200);
    expect(badAmtRes.json<{ status: string }>().status).toBe('failed');

    // Valid signature -> confirms booking and writes ledger entries
    const okSig = signWebhookBody(capturePayload, env.RAZORPAY_WEBHOOK_SECRET);
    const wh1 = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': okSig,
        'x-razorpay-event-id': 'evt_cap_1',
      },
      payload: capturePayload,
    });
    expect(wh1.statusCode).toBe(200);
    expect(wh1.json<{ status: string }>().status).toBe('processed');

    // Duplicate event delivery -> duplicate, no double ledger
    const whDup = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': okSig,
        'x-razorpay-event-id': 'evt_cap_1',
      },
      payload: capturePayload,
    });
    expect(whDup.statusCode).toBe(200);
    expect(whDup.json<{ status: string }>().status).toBe('duplicate');

    // Out-of-order payment.failed after capture -> leaves booking confirmed & seats at 38
    const lateFailedPayload = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: body1.razorpayOrder.id,
            amount: 36000,
            currency: 'INR',
            status: 'failed',
            method: 'upi',
            fee: null,
            tax: null,
            captured: false,
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhookBody(lateFailedPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_late_fail',
      },
      payload: lateFailedPayload,
    });

    const bookingDetail = await app.inject({
      method: 'GET',
      url: `/bookings/${body1.booking.id}`,
      headers: { authorization: `Bearer ${customerToken}` },
    });
    expect(bookingDetail.json<{ booking: { status: string } }>().booking.status).toBe('confirmed');

    const ledgerRows = await db
      .selectFrom('ledger_entries')
      .selectAll()
      .where('booking_id', '=', body1.booking.id)
      .execute();
    expect(ledgerRows).toHaveLength(3);
    const byType = new Map(ledgerRows.map((r) => [r.entry_type, Number(r.amount_paise)]));
    expect(byType.get('booking_revenue')).toBe(36000);
    expect(byType.get('platform_commission')).toBe(-3600); // 10% of 36000
    expect(byType.get('gateway_fee')).toBe(0); // platform bears fee by default

    // Append-only trigger rejects UPDATE and DELETE on ledger_entries
    await expect(
      pool.query(`UPDATE ledger_entries SET amount_paise = 0 WHERE booking_id = $1`, [
        body1.booking.id,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool.query(`DELETE FROM ledger_entries WHERE booking_id = $1`, [body1.booking.id]),
    ).rejects.toThrow(/append-only/);
  });

  it('hold expiry and payment failure return seats exactly once, and forced mid-tx failure leaves nothing partial', async () => {
    const res1 = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 5,
        passengerName: 'Ravi',
        passengerPhone: '+919876543210',
      },
    });
    const b1 = res1.json<{ booking: { id: string }; razorpayOrder: { id: string } }>();
    expect(
      (
        await db
          .selectFrom('trips')
          .select(['seats_available'])
          .where('id', '=', tripId)
          .executeTakeFirstOrThrow()
      ).seats_available,
    ).toBe(35);

    // Forced mid-transaction failure during webhook confirmation -> rolls back completely!
    testHooks.beforeConfirmCommit = async () => {
      throw new Error('Simulated crash before commit');
    };
    const capturePayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_crash',
            order_id: b1.razorpayOrder.id,
            amount: 50000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 1000,
            tax: 150,
            captured: true,
          },
        },
      },
    });
    const crashRes = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhookBody(capturePayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_crash',
      },
      payload: capturePayload,
    });
    expect(crashRes.statusCode).toBe(500);
    testHooks.beforeConfirmCommit = undefined;

    expect(
      (
        await db
          .selectFrom('bookings')
          .select(['status'])
          .where('id', '=', b1.booking.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('pending_payment');
    expect(await db.selectFrom('ledger_entries').select(['id']).execute()).toHaveLength(0);
    expect(await db.selectFrom('webhook_events').select(['id']).execute()).toHaveLength(0);

    // Advance past 5-minute hold expiry -> expireExpiredHolds returns seats exactly once
    nowMs += 6 * 60 * 1000;
    const exp1 = await runtimePaymentsService.expireExpiredHolds();
    const exp2 = await runtimePaymentsService.expireExpiredHolds();
    expect(exp1.expiredCount).toBe(1);
    expect(exp2.expiredCount).toBe(0);
    expect(
      (
        await db
          .selectFrom('trips')
          .select(['seats_available'])
          .where('id', '=', tripId)
          .executeTakeFirstOrThrow()
      ).seats_available,
    ).toBe(40);

    // Payment failure returns seats exactly once
    const res2 = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 4,
        passengerName: 'Sita',
        passengerPhone: '+919876543210',
      },
    });
    const b2 = res2.json<{ razorpayOrder: { id: string } }>();
    const failPayload = JSON.stringify({
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: 'pay_fail_1',
            order_id: b2.razorpayOrder.id,
            amount: 40000,
            currency: 'INR',
            status: 'failed',
            method: 'upi',
            fee: null,
            tax: null,
            captured: false,
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhookBody(failPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_fail_1',
      },
      payload: failPayload,
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhookBody(failPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_fail_2',
      },
      payload: failPayload,
    });
    expect(
      (
        await db
          .selectFrom('trips')
          .select(['seats_available'])
          .where('id', '=', tripId)
          .executeTakeFirstOrThrow()
      ).seats_available,
    ).toBe(40);
  });

  it('handles captured-after-expiry (re-reserve when available vs full auto-refund when sold out) and reconciliation', async () => {
    // Case A: captured after expiry when seats ARE still available -> re-reserves and confirms
    const rA = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 3,
        passengerName: 'Late Success',
        passengerPhone: '+919876543210',
      },
    });
    const bA = rA.json<{ booking: { id: string }; razorpayOrder: { id: string } }>();

    nowMs += 6 * 60 * 1000;
    await runtimePaymentsService.expireExpiredHolds();

    const lateOkPayload = JSON.stringify({
      event: 'order.paid',
      payload: {
        payment: {
          entity: {
            id: 'pay_late_ok',
            order_id: bA.razorpayOrder.id,
            amount: 30000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 600,
            tax: 90,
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
        'x-razorpay-signature': signWebhookBody(lateOkPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_late_ok',
      },
      payload: lateOkPayload,
    });
    expect(
      (
        await db
          .selectFrom('bookings')
          .select(['status'])
          .where('id', '=', bA.booking.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('confirmed');
    expect(
      (
        await db
          .selectFrom('trips')
          .select(['seats_available'])
          .where('id', '=', tripId)
          .executeTakeFirstOrThrow()
      ).seats_available,
    ).toBe(37);

    // Case B: captured after expiry when trip is SOLD OUT -> auto-refund in full
    const rB = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Late Sold Out',
        passengerPhone: '+919876543210',
      },
    });
    const bB = rB.json<{ booking: { id: string }; razorpayOrder: { id: string } }>();
    nowMs += 6 * 60 * 1000;
    await runtimePaymentsService.expireExpiredHolds();
    await db.updateTable('trips').set({ seats_available: 0 }).where('id', '=', tripId).execute();

    const lateSoldOutPayload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_late_soldout',
            order_id: bB.razorpayOrder.id,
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
        'x-razorpay-signature': signWebhookBody(lateSoldOutPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_late_soldout',
      },
      payload: lateSoldOutPayload,
    });
    expect(razorpay.refundCalls).toEqual([{ paymentId: 'pay_late_soldout', amountPaise: 20000 }]);
    expect(
      (
        await db
          .selectFrom('bookings')
          .select(['status'])
          .where('id', '=', bB.booking.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('expired');
    expect(
      (
        await db
          .selectFrom('payments')
          .select(['status'])
          .where('razorpay_order_id', '=', bB.razorpayOrder.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('refunded_full');

    // Case C: Reconciliation fixes a missed webhook
    await db.updateTable('trips').set({ seats_available: 10 }).where('id', '=', tripId).execute();
    const rC = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        passengerName: 'Missed Webhook',
        passengerPhone: '+919876543210',
      },
    });
    const bC = rC.json<{ booking: { id: string }; razorpayOrder: { id: string } }>();
    await db
      .updateTable('payments')
      .set({ created_at: new Date(nowMs - 10 * 60 * 1000) as unknown as never })
      .where('razorpay_order_id', '=', bC.razorpayOrder.id)
      .execute();

    razorpay.orderPaymentsByOrderId.set(bC.razorpayOrder.id, [
      {
        id: 'pay_reconciled',
        order_id: bC.razorpayOrder.id,
        amount: 10000,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        fee: 236,
        tax: 36,
        captured: true,
      },
    ]);

    const rec = await runtimePaymentsService.reconcilePendingPayments(new Date(nowMs));
    expect(rec.checkedCount).toBe(1);
    expect(
      (
        await db
          .selectFrom('bookings')
          .select(['status'])
          .where('id', '=', bC.booking.id)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe('confirmed');
  });

  it('broadcasts live seats:update over Socket.io when booking is created', async () => {
    const liveRealtimeRef: { current?: ReturnType<typeof createSocketRealtime> } = {};
    const rt = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: razorpay,
      realtime: {
        emitSeatsUpdate(tId, seats) {
          liveRealtimeRef.current?.emitSeatsUpdate(tId, seats);
        },
        async close() {
          await liveRealtimeRef.current?.close();
        },
      },
    });
    const liveRealtime = createSocketRealtime(rt.app.server, '*', rt.app.log);
    liveRealtimeRef.current = liveRealtime;

    const address = await rt.app.listen({ port: 0, host: '127.0.0.1' });
    const socket = ioClient(address, { transports: ['websocket'] });

    const received = new Promise<{ tripId: string; seatsAvailable: number }>((resolve) => {
      socket.on('seats:update', (payload: { tripId: string; seatsAvailable: number }) => {
        resolve(payload);
      });
    });

    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    socket.emit('trip:subscribe', { tripId });
    await new Promise((r) => setTimeout(r, 50));

    await rt.app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Socket Watcher',
        passengerPhone: '+919876543210',
      },
    });

    const eventPayload = await received;
    expect(eventPayload).toEqual({ tripId, seatsAvailable: 38 });

    socket.disconnect();
    await liveRealtime.close();
    await rt.app.close();
  });

  const realRzpConfigured =
    Boolean(process.env['RAZORPAY_KEY_ID']?.startsWith('rzp_test_')) &&
    process.env['RAZORPAY_KEY_ID'] !== 'rzp_test_placeholder' &&
    Boolean(process.env['RAZORPAY_KEY_SECRET']) &&
    process.env['RAZORPAY_KEY_SECRET'] !== 'replace-with-test-key-secret';

  it.skipIf(!realRzpConfigured)('optional live Razorpay test-mode order creation', async () => {
    const client = new HttpRazorpayClient(
      {
        keyId: process.env['RAZORPAY_KEY_ID']!,
        keySecret: process.env['RAZORPAY_KEY_SECRET']!,
      },
      { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as FastifyInstance['log'],
    );
    const order = await client.createOrder({
      amountPaise: 10000,
      currency: 'INR',
      receipt: `test_receipt_${Date.now()}`,
    });
    expect(order.id.startsWith('order_')).toBe(true);
    expect(order.amount).toBe(10000);
  });
});
