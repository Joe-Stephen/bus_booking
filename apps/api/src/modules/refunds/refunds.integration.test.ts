import { createHmac } from 'node:crypto';
import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { hashPassword, signAccessToken } from '../../lib/crypto.js';
import type {
  RazorpayClient,
  RazorpayOrder,
  RazorpayPaymentEntity,
  RazorpayRefundEntity,
} from '../../lib/razorpay.js';
import type { NotificationHook } from './service.js';

loadDotEnvIfPresent();

class MockRefundRazorpay implements RazorpayClient {
  public orderSeq = 0;
  public refundSeq = 0;
  public failNextRefund = false;
  public refundStatusToReturn: 'processed' | 'pending' = 'processed';

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderSeq += 1;
    return {
      id: `order_ref_${this.orderSeq}`,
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
      fee: 200,
      tax: 30,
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
    if (this.failNextRefund) {
      this.failNextRefund = false;
      throw new Error('Transient Razorpay 503');
    }
    this.refundSeq += 1;
    return {
      id: `rfnd_test_${this.refundSeq}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 0,
      currency: 'INR',
      status: this.refundStatusToReturn,
    };
  }
}

function signWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 4 Refunds, Policy Snapshot, Webhooks & Operator Trip Cancel Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let razorpay: MockRefundRazorpay;
  let cancelledTripNotifications: Array<{ tripId: string; affectedBookingIds: string[] }>;
  let app: FastifyInstance;
  let refundsService: NonNullable<ReturnType<typeof buildAppWithRuntime>['refundsService']>;

  let opAId: string;
  let opAToken: string;
  let opBToken: string;
  let customerToken: string;
  let customer2Token: string;
  let tripId: string;
  let stop1Id: string;
  let stop2Id: string;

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

    nowMs = Date.UTC(2026, 11, 20, 10, 0, 0);
    razorpay = new MockRefundRazorpay();
    cancelledTripNotifications = [];

    const notifHook: NotificationHook = {
      async onTripCancelled(input) {
        cancelledTripNotifications.push({
          tripId: input.tripId,
          affectedBookingIds: input.affectedBookingIds,
        });
      },
    };

    const rt = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: razorpay,
      nowFn: () => new Date(nowMs),
      notificationHook: notifHook,
    });
    app = rt.app;
    refundsService = rt.refundsService!;

    const pwHash = await hashPassword('Password123!');
    const opA = await db
      .insertInto('operators')
      .values({ name: 'Op A', slug: 'op-a', commission_bps: 1000, gateway_fee_bearer: 'platform' })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    opAId = opA.id;

    const opB = await db
      .insertInto('operators')
      .values({ name: 'Op B', slug: 'op-b', commission_bps: 1000, gateway_fee_bearer: 'platform' })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const adminA = await db
      .insertInto('users')
      .values({
        phone: '+919000000010',
        name: 'Admin A',
        password_hash: pwHash,
        role: 'operator_admin',
        operator_id: opAId,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const adminB = await db
      .insertInto('users')
      .values({
        phone: '+919000000020',
        name: 'Admin B',
        password_hash: pwHash,
        role: 'operator_admin',
        operator_id: opB.id,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    opAToken = signAccessToken(
      { sub: adminA.id, role: 'operator_admin', operatorId: opAId },
      env.JWT_SECRET,
      900,
    );
    opBToken = signAccessToken(
      { sub: adminB.id, role: 'operator_admin', operatorId: opB.id },
      env.JWT_SECRET,
      900,
    );

    const cust1 = await db
      .insertInto('users')
      .values({ phone: '+919876543210', name: 'Cust 1', role: 'customer', operator_id: null })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    const cust2 = await db
      .insertInto('users')
      .values({ phone: '+919876543211', name: 'Cust 2', role: 'customer', operator_id: null })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    customerToken = signAccessToken(
      { sub: cust1.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      900,
    );
    customer2Token = signAccessToken(
      { sub: cust2.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      900,
    );

    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opAId,
        name: 'Tiered 90/50/0',
        rules: JSON.stringify([
          { minHoursBefore: 24, refundPercent: 90 },
          { minHoursBefore: 6, refundPercent: 50 },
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
      .values({ operator_id: opAId, name: 'Ernakulam', lat: 9.96, lng: 76.31 })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    stop1Id = s1.id;
    stop2Id = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opAId, name: 'NH544' })
      .returning(['id'])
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
        operator_id: opAId,
        route_id: route.id,
        from_stop_id: stop1Id,
        to_stop_id: stop2Id,
        fare_paise: '10000',
      })
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opAId,
        reg_no: 'KL08AA1000',
        name: 'Cruiser',
        seats_total: 40,
        qr_token: 'qr_opA',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opAId,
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
        operator_id: opAId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: '2026-12-22',
        departs_at: new Date(nowMs + 48 * 3_600_000),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '10000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();
    tripId = trip.id;
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  async function bookAndConfirm(token: string, seatsCount: number, rzpPaymentId: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount,
        passengerName: 'Passenger',
        passengerPhone: '+919876543210',
      },
    });
    const created = res.json<{
      booking: { id: string; ticketToken: string; amountPaise: number };
      razorpayOrder: { id: string };
    }>();
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: rzpPaymentId,
            order_id: created.razorpayOrder.id,
            amount: created.booking.amountPaise,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 200,
            tax: 30,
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
        'x-razorpay-signature': signWebhook(payload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': `evt_${rzpPaymentId}`,
      },
      payload,
    });
    return created.booking;
  }

  it('uses snapshot after operator policy change, supports ticketToken, rejects post-departure & unauthorized cancel, and handles refund webhooks', async () => {
    const b1 = await bookAndConfirm(customerToken, 2, 'pay_snap_1'); // 20000 paise

    // Operator changes default policy to 0% -> existing booking snapshot MUST still use 90%
    await app.inject({
      method: 'POST',
      url: '/operator/refund-policy',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        name: 'Strict 0%',
        isDefault: true,
        rules: [{ minHoursBefore: 0, refundPercent: 0 }],
      },
    });

    // Unauthorized user and cross-operator admin rejected (404)
    const unauthPreview = await app.inject({
      method: 'GET',
      url: `/bookings/${b1.id}/refund-preview`,
    });
    expect(unauthPreview.statusCode).toBe(404);

    const cust2Cancel = await app.inject({
      method: 'POST',
      url: `/bookings/${b1.id}/cancel`,
      headers: { authorization: `Bearer ${customer2Token}` },
    });
    expect(cust2Cancel.statusCode).toBe(404);

    const opBCancel = await app.inject({
      method: 'POST',
      url: `/bookings/${b1.id}/cancel`,
      headers: { authorization: `Bearer ${opBToken}` },
    });
    expect(opBCancel.statusCode).toBe(404);

    // Ticket token preview succeeds without JWT -> 90% (18000 paise)
    const tokenPreview = await app.inject({
      method: 'GET',
      url: `/bookings/${b1.id}/refund-preview?ticketToken=${b1.ticketToken}`,
    });
    expect(tokenPreview.statusCode).toBe(200);
    expect(tokenPreview.json<{ percentApplied: number; refundPaise: number }>()).toMatchObject({
      percentApplied: 90,
      refundPaise: 18000,
    });

    // Cancel with Razorpay returning 'pending' so refund.processed webhook completes it
    razorpay.refundStatusToReturn = 'pending';
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/bookings/${b1.id}/cancel`,
      headers: {
        'x-ticket-token': b1.ticketToken,
        'idempotency-key': 'cancel-idem-1',
      },
    });
    expect(cancelRes.statusCode).toBe(200);
    const cancelBody = cancelRes.json<{
      booking: { status: string };
      refund: {
        id: string;
        amountPaise: number;
        percentApplied: number;
        status: string;
        razorpayRefundId: string;
      };
    }>();
    expect(cancelBody.booking.status).toBe('cancelled');
    expect(cancelBody.refund).toMatchObject({
      amountPaise: 18000,
      percentApplied: 90,
      status: 'pending',
    });

    // Idempotency-Key replay returns same result
    const replayCancel = await app.inject({
      method: 'POST',
      url: `/bookings/${b1.id}/cancel`,
      headers: {
        'x-ticket-token': b1.ticketToken,
        'idempotency-key': 'cancel-idem-1',
      },
    });
    expect(replayCancel.statusCode).toBe(200);
    expect(replayCancel.json<{ refund: { id: string } }>().refund.id).toBe(cancelBody.refund.id);

    // Deliver refund.processed webhook -> marks refund processed & payment refunded_partial
    const rfndProcessedPayload = JSON.stringify({
      event: 'refund.processed',
      payload: {
        refund: {
          entity: {
            id: cancelBody.refund.razorpayRefundId,
            payment_id: 'pay_snap_1',
            amount: 18000,
            currency: 'INR',
            status: 'processed',
            receipt: cancelBody.refund.id,
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhook(rfndProcessedPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_rfnd_proc_1',
      },
      payload: rfndProcessedPayload,
    });

    const paymentRow = await db
      .selectFrom('payments')
      .select(['status'])
      .where('razorpay_payment_id', '=', 'pay_snap_1')
      .executeTakeFirstOrThrow();
    expect(paymentRow.status).toBe('refunded_partial');

    // Out-of-order refund.failed after processed does NOT downgrade refund
    const rfndFailedPayload = JSON.stringify({
      event: 'refund.failed',
      payload: {
        refund: {
          entity: {
            id: cancelBody.refund.razorpayRefundId,
            payment_id: 'pay_snap_1',
            amount: 18000,
            currency: 'INR',
            status: 'failed',
          },
        },
      },
    });
    await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhook(rfndFailedPayload, env.RAZORPAY_WEBHOOK_SECRET),
        'x-razorpay-event-id': 'evt_rfnd_fail_ooo',
      },
      payload: rfndFailedPayload,
    });
    const refundAfterOoo = await db
      .selectFrom('refunds')
      .select(['status'])
      .where('id', '=', cancelBody.refund.id)
      .executeTakeFirstOrThrow();
    expect(refundAfterOoo.status).toBe('processed');

    // Cancel after departure rejected (400)
    const b2 = await bookAndConfirm(customer2Token, 1, 'pay_post_dep');
    nowMs += 49 * 3_600_000;
    const postDepCancel = await app.inject({
      method: 'POST',
      url: `/bookings/${b2.id}/cancel`,
      headers: { authorization: `Bearer ${customer2Token}` },
    });
    expect(postDepCancel.statusCode).toBe(400);
  });

  it('operator trip cancel refunds everyone 100% once, reconciles ledger to zero, and retries failed refund API calls', async () => {
    const b1 = await bookAndConfirm(customerToken, 2, 'pay_op_1'); // 20000
    const b2 = await bookAndConfirm(customer2Token, 1, 'pay_op_2'); // 10000

    // Also create a held/pending_payment booking that should expire cleanly
    await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${customerToken}` },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 3,
        passengerName: 'Held User',
        passengerPhone: '+919876543210',
      },
    });

    // Operator B cannot cancel Operator A's trip
    const crossCancel = await app.inject({
      method: 'POST',
      url: `/operator/trips/${tripId}/cancel`,
      headers: { authorization: `Bearer ${opBToken}` },
    });
    expect(crossCancel.statusCode).toBe(404);

    // Simulate 1 transient Razorpay API failure during bulk trip cancellation
    razorpay.failNextRefund = true;

    const opCancelRes = await app.inject({
      method: 'POST',
      url: `/operator/trips/${tripId}/cancel`,
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { reason: 'Bus breakdown' },
    });
    expect(opCancelRes.statusCode).toBe(200);
    expect(opCancelRes.json<{ status: string; cancelledBookingsCount: number }>()).toMatchObject({
      status: 'cancelled',
      cancelledBookingsCount: 2,
    });

    // Notification hook fired with both confirmed bookings
    expect(cancelledTripNotifications).toHaveLength(1);
    expect(cancelledTripNotifications[0]?.affectedBookingIds.sort()).toEqual([b1.id, b2.id].sort());

    // One refund succeeded immediately, one stayed pending for retry
    const refundsBeforeRetry = await db.selectFrom('refunds').selectAll().execute();
    expect(refundsBeforeRetry).toHaveLength(2);
    expect(refundsBeforeRetry.filter((r) => r.status === 'processed')).toHaveLength(1);
    expect(refundsBeforeRetry.filter((r) => r.status === 'pending')).toHaveLength(1);

    // Retry job resolves the remaining pending refund
    const retryRes = await refundsService.retryPendingRefunds();
    expect(retryRes.retriedCount).toBe(1);

    const refundsAfterRetry = await db.selectFrom('refunds').selectAll().execute();
    expect(refundsAfterRetry.every((r) => r.status === 'processed' && r.razorpay_refund_id)).toBe(
      true,
    );

    // Per-booking ledger reconciles to 0 net revenue and 0 net commission
    for (const bId of [b1.id, b2.id]) {
      const entries = await db
        .selectFrom('ledger_entries')
        .select(['amount_paise'])
        .where('booking_id', '=', bId)
        .execute();
      const sum = entries.reduce((acc, row) => acc + Number(row.amount_paise), 0);
      expect(sum).toBe(0);
    }

    const tripRow = await db
      .selectFrom('trips')
      .select(['status', 'seats_available', 'seats_total'])
      .where('id', '=', tripId)
      .executeTakeFirstOrThrow();
    expect(tripRow.status).toBe('cancelled');
    expect(tripRow.seats_available).toBe(tripRow.seats_total);
  });
});
