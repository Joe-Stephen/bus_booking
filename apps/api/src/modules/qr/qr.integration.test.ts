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
import type { SmsProvider, SmsSendResult } from '../../lib/sms.js';

loadDotEnvIfPresent();

class MockRazorpayClient implements RazorpayClient {
  public orderCalls = 0;

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderCalls += 1;
    return {
      id: `order_qr_${this.orderCalls}`,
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

  async createRefund(
    paymentId: string,
    input: { amountPaise?: number },
  ): Promise<RazorpayRefundEntity> {
    return {
      id: `rfnd_qr_${Date.now()}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 10000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

class SpySmsProvider implements SmsProvider {
  public lastOtpByPhone = new Map<string, string>();

  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    this.lastOtpByPhone.set(phone, code);
    return { provider: 'console', messageId: `spy-otp-${Date.now()}` };
  }

  async sendTransactional(): Promise<SmsSendResult> {
    return { provider: 'console', messageId: `spy-tx-${Date.now()}` };
  }
}

function signWebhookBody(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 5 Appless QR Booking, Rotation, Hoarding Caps & Standalone Tickets Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let smsSpy: SpySmsProvider;
  let app: FastifyInstance;

  let opAId: string;
  let opBId: string;
  let opAAdminToken: string;
  let opBAdminToken: string;
  let busAId: string;
  let routeAId: string;
  let tripAId: string;
  let stop1Id: string;
  let stop2Id: string;
  let busQrToken: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_MOCK_RAZORPAY: 'true',
      HOLD_MINUTES: '5',
      MAX_ACTIVE_HOLDS_PER_USER: '3',
      MAX_ACTIVE_HOLDS_PER_IP: '5',
      RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET ?? 'test_webhook_secret_123456',
    });

    const created = createDb(env.DATABASE_URL);
    db = created.db;
    pool = created.pool;
    await migrateUp(pool);
    nowMs = Date.now();
    smsSpy = new SpySmsProvider();

    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new MockRazorpayClient(),
      smsProvider: smsSpy,
      nowFn: () => new Date(nowMs),
    });
    app = runtime.app;
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  beforeEach(async () => {
    nowMs = Date.now();
    smsSpy.lastOtpByPhone.clear();

    await pool.query(
      'TRUNCATE TABLE qr_tokens, refunds, ledger_entries, webhook_events, payments, bookings, booking_groups, trips, schedules, driver_assignments, buses, route_stop_fares, route_stops, routes, stops, refund_policies, audit_log, device_tokens, refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE',
    );

    const opA = await db
      .insertInto('operators')
      .values({
        name: ' Malabar Travels ',
        slug: 'malabar-qr',
        commission_bps: 1000,
        gateway_fee_bearer: 'platform',
        min_fare_paise: '10000',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    opAId = opA.id;

    const opB = await db
      .insertInto('operators')
      .values({
        name: 'Other Operator',
        slug: 'other-qr',
        commission_bps: 1000,
        gateway_fee_bearer: 'platform',
        min_fare_paise: '10000',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    opBId = opB.id;

    const adminA = await db
      .insertInto('users')
      .values({
        operator_id: opAId,
        phone: '+919111111101',
        name: 'OpA Admin',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const adminB = await db
      .insertInto('users')
      .values({
        operator_id: opBId,
        phone: '+919222222202',
        name: 'OpB Admin',
        role: 'operator_admin',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    opAAdminToken = signAccessToken(
      { sub: adminA.id, role: 'operator_admin', operatorId: opAId },
      env.JWT_SECRET,
      3600,
    );
    opBAdminToken = signAccessToken(
      { sub: adminB.id, role: 'operator_admin', operatorId: opBId },
      env.JWT_SECRET,
      3600,
    );

    const stop1 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Kochi', lat: 9.93, lng: 76.26 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const stop2 = await db
      .insertInto('stops')
      .values({ operator_id: opAId, name: 'Thrissur', lat: 10.52, lng: 76.21 })
      .returning('id')
      .executeTakeFirstOrThrow();
    stop1Id = stop1.id;
    stop2Id = stop2.id;

    // Create route, bus (auto-generates bus QR), schedule, trips via API so bus QR creation is exercised
    const routeRes = await app.inject({
      method: 'POST',
      url: '/operator/routes',
      headers: { authorization: `Bearer ${opAAdminToken}` },
      payload: {
        name: 'Kochi - Thrissur Express',
        stops: [
          { stopId: stop1Id, seq: 1, offsetMinutesFromStart: 0 },
          { stopId: stop2Id, seq: 2, offsetMinutesFromStart: 90 },
        ],
        stopFares: [{ fromStopId: stop1Id, toStopId: stop2Id, farePaise: 15000 }],
      },
    });
    expect(routeRes.statusCode).toBe(201);
    routeAId = (routeRes.json() as { route: { id: string } }).route.id;

    const busRes = await app.inject({
      method: 'POST',
      url: '/operator/buses',
      headers: { authorization: `Bearer ${opAAdminToken}` },
      payload: { regNo: 'KL-07-QR-1001', name: 'Malabar Express', seatsTotal: 40 },
    });
    expect(busRes.statusCode).toBe(201);
    busAId = (busRes.json() as { bus: { id: string } }).bus.id;

    const qrListRes = await app.inject({
      method: 'GET',
      url: '/operator/qr-tokens',
      headers: { authorization: `Bearer ${opAAdminToken}` },
    });
    expect(qrListRes.statusCode).toBe(200);
    const items = (
      qrListRes.json() as { items: Array<{ targetType: string; busId: string; qrToken: string }> }
    ).items;
    const busQr = items.find((i) => i.targetType === 'bus' && i.busId === busAId);
    expect(busQr?.qrToken).toBeTruthy();
    busQrToken = busQr!.qrToken;

    const polRes = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opAId,
        name: 'Standard',
        is_default: true,
        rules: JSON.stringify([{ minHoursBefore: 1, refundPercent: 80 }]) as unknown as never,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .updateTable('operators')
      .set({ refund_policy_id: polRes.id })
      .where('id', '=', opAId)
      .execute();

    const activeFromDate = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const schedRes = await app.inject({
      method: 'POST',
      url: '/operator/schedules',
      headers: { authorization: `Bearer ${opAAdminToken}` },
      payload: {
        routeId: routeAId,
        busId: busAId,
        departureTime: '23:30',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 15000,
        activeFrom: activeFromDate,
      },
    });
    expect(schedRes.statusCode).toBe(201);

    const genRes = await app.inject({
      method: 'POST',
      url: '/operator/trips/generate',
      headers: { authorization: `Bearer ${opAAdminToken}` },
      payload: { windowDays: 5 },
    });
    expect(genRes.statusCode).toBe(200);

    const tripsList = await app.inject({
      method: 'GET',
      url: '/operator/trips?limit=10',
      headers: { authorization: `Bearer ${opAAdminToken}` },
    });
    tripAId = (tripsList.json() as { items: Array<{ id: string }> }).items[0]!.id;
  });

  it('completes end-to-end guest QR flow -> OTP -> booking -> Razorpay webhook -> standalone ticket -> verify -> cancel', async () => {
    // 1. Resolve bus QR without login
    const qrRes = await app.inject({
      method: 'GET',
      url: `/q/${encodeURIComponent(busQrToken)}`,
    });
    expect(qrRes.statusCode).toBe(200);
    const qrBody = qrRes.json() as {
      targetType: string;
      operatorName: string;
      trips: Array<{ id: string }>;
    };
    expect(qrBody.targetType).toBe('bus');
    expect(qrBody.trips.length).toBeGreaterThanOrEqual(1);

    // 2. Guest OTP login
    const guestPhone = '+919876543210';
    const otpReq = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone: guestPhone, purpose: 'guest_checkout' },
    });
    expect(otpReq.statusCode).toBe(200);
    const otp = smsSpy.lastOtpByPhone.get(guestPhone)!;
    expect(otp).toMatch(/^\d{6}$/);

    const otpVerify = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone: guestPhone, code: otp, name: 'Asha' },
    });
    expect(otpVerify.statusCode).toBe(200);
    const guestToken = (otpVerify.json() as { accessToken: string }).accessToken;

    // 3. Create seat hold
    const holdRes = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: {
        authorization: `Bearer ${guestToken}`,
        'idempotency-key': 'qr-guest-hold-1',
      },
      payload: {
        tripId: tripAId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Asha',
        passengerPhone: guestPhone,
      },
    });
    expect(holdRes.statusCode).toBe(201);
    const holdBody = holdRes.json() as {
      booking: { id: string; ticketToken: string; ticketCode: string; status: string };
      razorpayOrder: { id: string; amountPaise: number };
    };
    expect(holdBody.booking.status).toBe('pending_payment');
    expect(holdBody.booking.ticketToken.length).toBeGreaterThanOrEqual(40);

    // 4. Confirm booking via Razorpay payment.captured webhook
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_qr_1',
            order_id: holdBody.razorpayOrder.id,
            amount: holdBody.razorpayOrder.amountPaise,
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
        'x-razorpay-signature': signWebhookBody(payload, env.RAZORPAY_WEBHOOK_SECRET!),
        'x-razorpay-event-id': 'evt_qr_1',
      },
      payload,
    });
    expect(hookRes.statusCode).toBe(200);

    // 5. Standalone ticket link /t/:ticketToken without login
    const tktRes = await app.inject({
      method: 'GET',
      url: `/t/${encodeURIComponent(holdBody.booking.ticketToken)}`,
    });
    expect(tktRes.statusCode).toBe(200);
    const tktBody = tktRes.json() as {
      ticket: {
        status: string;
        ticketCode: string;
        passengerPhoneMasked: string;
      };
    };
    expect(tktBody.ticket.status).toBe('confirmed');
    expect(tktBody.ticket.ticketCode).toBe(holdBody.booking.ticketCode);
    expect(tktBody.ticket.passengerPhoneMasked).not.toContain('987654');

    // 6. Conductor ticket verification works for Operator A and rejects Operator B (404 cross-tenant)
    const verifyOk = await app.inject({
      method: 'GET',
      url: `/operator/tickets/verify?code=${encodeURIComponent(holdBody.booking.ticketCode)}`,
      headers: { authorization: `Bearer ${opAAdminToken}` },
    });
    expect(verifyOk.statusCode).toBe(200);
    expect(
      (verifyOk.json() as { ticket: { validForBoarding: boolean } }).ticket.validForBoarding,
    ).toBe(true);

    const verifyOther = await app.inject({
      method: 'GET',
      url: `/operator/tickets/verify?code=${encodeURIComponent(holdBody.booking.ticketCode)}`,
      headers: { authorization: `Bearer ${opBAdminToken}` },
    });
    expect(verifyOther.statusCode).toBe(404);

    // 7. Standalone ticket cancellation with x-ticket-token
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/bookings/${holdBody.booking.id}/cancel`,
      headers: {
        'x-ticket-token': holdBody.booking.ticketToken,
        'idempotency-key': 'qr-cancel-1',
      },
      payload: { reason: 'Plans changed' },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect((cancelRes.json() as { booking: { status: string } }).booking.status).toBe('cancelled');
  });

  it('rejects tampered/invalid/rotated QR tokens and unguessable ticketTokens cleanly with 404', async () => {
    // Random / tampered QR
    const badQr = await app.inject({ method: 'GET', url: '/q/not-a-valid-signed-token' });
    expect(badQr.statusCode).toBe(404);

    // Random ticket token (no enumeration)
    const badTicket = await app.inject({
      method: 'GET',
      url: '/t/nonexistent_ticket_token_123456',
    });
    expect(badTicket.statusCode).toBe(404);

    // Rotate bus QR -> old token returns 404, new token works
    const rotRes = await app.inject({
      method: 'POST',
      url: `/operator/buses/${busAId}/qr/rotate`,
      headers: { authorization: `Bearer ${opAAdminToken}` },
    });
    expect(rotRes.statusCode).toBe(200);
    const newBusQr = (rotRes.json() as { qrToken: { qrToken: string } }).qrToken.qrToken;
    expect(newBusQr).not.toBe(busQrToken);

    const oldLookup = await app.inject({
      method: 'GET',
      url: `/q/${encodeURIComponent(busQrToken)}`,
    });
    expect(oldLookup.statusCode).toBe(404);

    const newLookup = await app.inject({
      method: 'GET',
      url: `/q/${encodeURIComponent(newBusQr)}`,
    });
    expect(newLookup.statusCode).toBe(200);

    // Route QR rotate works & resolves route trips
    const routeRotRes = await app.inject({
      method: 'POST',
      url: `/operator/routes/${routeAId}/qr/rotate`,
      headers: { authorization: `Bearer ${opAAdminToken}` },
    });
    expect(routeRotRes.statusCode).toBe(200);
    const routeQr = (routeRotRes.json() as { qrToken: { qrToken: string } }).qrToken.qrToken;
    const routeLookup = await app.inject({
      method: 'GET',
      url: `/q/${encodeURIComponent(routeQr)}`,
    });
    expect(routeLookup.statusCode).toBe(200);
    expect((routeLookup.json() as { targetType: string }).targetType).toBe('route');
  });

  it('enforces hold hoarding caps: max 3 active holds per user and max 5 active holds per IP', async () => {
    const loginPassenger = async (phone: string) => {
      await app.inject({ method: 'POST', url: '/auth/otp/request', payload: { phone } });
      const code = smsSpy.lastOtpByPhone.get(phone)!;
      const v = await app.inject({
        method: 'POST',
        url: '/auth/otp/verify',
        payload: { phone, code },
      });
      expect(v.statusCode).toBe(200);
      return (v.json() as { accessToken: string }).accessToken;
    };

    const user1Token = await loginPassenger('+919800000001');
    const user2Token = await loginPassenger('+919800000002');

    // User 1 creates 3 active holds -> allowed, 4th -> 429
    for (let i = 1; i <= 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/bookings',
        headers: {
          authorization: `Bearer ${user1Token}`,
          'idempotency-key': `hoard-u1-${i}`,
        },
        payload: {
          tripId: tripAId,
          boardingStopId: stop1Id,
          alightingStopId: stop2Id,
          seatsCount: 1,
          passengerName: `U1-${i}`,
          passengerPhone: '+919800000001',
        },
      });
      expect(res.statusCode).toBe(201);
    }

    const u1Fourth = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: {
        authorization: `Bearer ${user1Token}`,
        'idempotency-key': 'hoard-u1-4',
      },
      payload: {
        tripId: tripAId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        passengerName: 'U1-4',
        passengerPhone: '+919800000001',
      },
    });
    expect(u1Fourth.statusCode).toBe(429);

    // User 2 on the same IP (127.0.0.1) can create 2 more holds (total 5 on IP), 3rd on same IP -> 429
    for (let i = 1; i <= 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/bookings',
        headers: {
          authorization: `Bearer ${user2Token}`,
          'idempotency-key': `hoard-u2-${i}`,
        },
        payload: {
          tripId: tripAId,
          boardingStopId: stop1Id,
          alightingStopId: stop2Id,
          seatsCount: 1,
          passengerName: `U2-${i}`,
          passengerPhone: '+919800000002',
        },
      });
      expect(res.statusCode).toBe(201);
    }

    const ipSixth = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: {
        authorization: `Bearer ${user2Token}`,
        'idempotency-key': 'hoard-u2-3',
      },
      payload: {
        tripId: tripAId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        passengerName: 'U2-3',
        passengerPhone: '+919800000002',
      },
    });
    expect(ipSixth.statusCode).toBe(429);
  });
});
