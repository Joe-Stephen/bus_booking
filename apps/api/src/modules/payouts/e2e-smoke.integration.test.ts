import { createHmac } from 'node:crypto';
import { resetDatabase } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { createDb, type Database } from '../../db/database.js';
import { signAccessToken } from '../../lib/crypto.js';
import type { RazorpayClient } from '../../lib/razorpay.js';

loadDotEnvIfPresent();

function signWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 10 Fresh-DB End-to-End Smoke Journey', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let app: FastifyInstance;
  let capturedOtp = '';

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RAZORPAY_WEBHOOK_SECRET: 'smoke_webhook_secret_123456',
    });
    const conn = createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX);
    db = conn.db;
    pool = conn.pool;
    // Full rollback + fresh re-apply of all migrations from 0001..0011
    await resetDatabase(pool);

    const mockRazorpay: RazorpayClient = {
      async createOrder({ amountPaise, currency, receipt }) {
        return {
          id: `order_${receipt.slice(0, 12)}`,
          amount: amountPaise,
          currency,
          receipt,
          status: 'created',
        };
      },
      async createRefund(paymentId, { amountPaise }) {
        return {
          id: 'rfnd_smoke_1',
          payment_id: paymentId,
          amount: amountPaise ?? 27000,
          currency: 'INR',
          status: 'processed',
        };
      },
      async fetchPayment(paymentId) {
        return {
          id: paymentId,
          order_id: null,
          amount: 30000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
          fee: 600,
          tax: 108,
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
      smsProvider: {
        async sendOtp(_phone, code) {
          capturedOtp = code;
          return { provider: 'console', messageId: 'smoke-otp' };
        },
        async sendTransactional() {
          return { provider: 'console', messageId: 'smoke-conf' };
        },
      },
    });
    app = runtime.app;
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('completes search -> OTP -> book -> webhook capture -> cancel -> refund -> payout draft -> approve -> paid -> integrity & reconciliation clean', async () => {
    // 1. Seed super admin & create operator with operator_admin via HTTP API
    const superAdmin = await db
      .insertInto('users')
      .values({ phone: '+919000000099', role: 'super_admin', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const superToken = signAccessToken(
      { sub: superAdmin.id, role: 'super_admin', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const opRes = await app.inject({
      method: 'POST',
      url: '/admin/operators',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        name: 'Smoke Kottayam Express',
        slug: 'smoke-kottayam',
        admin: {
          name: 'Smoke Admin',
          phone: '+919100000099',
          password: 'SmokePassword123!',
        },
      },
    });
    expect(opRes.statusCode).toBe(201);
    const { operator } = opRes.json<{ operator: { id: string } }>();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919100000099', password: 'SmokePassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const opToken = (loginRes.json() as { accessToken: string }).accessToken;

    // 2. Setup stops, route + stop fares, bus, policy, schedule & generate future trips
    const s1 = await app.inject({
      method: 'POST',
      url: '/operator/stops',
      headers: { authorization: `Bearer ${opToken}` },
      payload: { name: 'Kottayam', lat: 9.5916, lng: 76.5222 },
    });
    const s2 = await app.inject({
      method: 'POST',
      url: '/operator/stops',
      headers: { authorization: `Bearer ${opToken}` },
      payload: { name: 'Ernakulam', lat: 9.9312, lng: 76.2673 },
    });
    const stop1Id = (s1.json() as { stop: { id: string } }).stop.id;
    const stop2Id = (s2.json() as { stop: { id: string } }).stop.id;

    const routeRes = await app.inject({
      method: 'POST',
      url: '/operator/routes',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        name: 'Kottayam - Ernakulam',
        stops: [
          { stopId: stop1Id, seq: 1, offsetMinutesFromStart: 0 },
          { stopId: stop2Id, seq: 2, offsetMinutesFromStart: 120 },
        ],
        stopFares: [{ fromStopId: stop1Id, toStopId: stop2Id, farePaise: 15000 }],
      },
    });
    expect(routeRes.statusCode).toBe(201);
    const routeId = (routeRes.json() as { route: { id: string } }).route.id;

    const busRes = await app.inject({
      method: 'POST',
      url: '/operator/buses',
      headers: { authorization: `Bearer ${opToken}` },
      payload: { regNo: 'KL-05-SMK-1', name: 'Smoke Coach', seatsTotal: 30 },
    });
    expect(busRes.statusCode).toBe(201);
    const busId = (busRes.json() as { bus: { id: string } }).bus.id;

    const policyRes = await app.inject({
      method: 'POST',
      url: '/operator/refund-policy',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        name: 'Smoke 90%',
        isDefault: true,
        rules: [
          { minHoursBefore: 2, refundPercent: 90 },
          { minHoursBefore: 0, refundPercent: 0 },
        ],
      },
    });
    expect(policyRes.statusCode).toBe(201);

    const todayIst = new Date().toISOString().slice(0, 10);
    const schedRes = await app.inject({
      method: 'POST',
      url: '/operator/schedules',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        routeId,
        busId,
        departureTime: '14:00',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 15000,
        activeFrom: todayIst,
      },
    });
    expect(schedRes.statusCode).toBe(201);

    const genTripsRes = await app.inject({
      method: 'POST',
      url: '/operator/trips/generate',
      headers: { authorization: `Bearer ${opToken}` },
      payload: { windowDays: 10 },
    });
    expect(genTripsRes.statusCode).toBe(200);

    // 3. Customer searches public /trips -> finds upcoming trip (> 2h away)
    const searchRes = await app.inject({
      method: 'GET',
      url: '/trips?from=Kottayam&to=Ernakulam',
    });
    expect(searchRes.statusCode).toBe(200);
    const trips = (searchRes.json() as { items: Array<{ id: string; serviceDate: string }> }).items;
    expect(trips.length).toBeGreaterThan(1);
    const pickedTrip = trips[trips.length - 1]!;

    // 4. Customer OTP login
    const otpReq = await app.inject({
      method: 'POST',
      url: '/auth/otp/request',
      payload: { phone: '+919895000099' },
    });
    expect(otpReq.statusCode).toBe(200);
    const otpVerify = await app.inject({
      method: 'POST',
      url: '/auth/otp/verify',
      payload: { phone: '+919895000099', code: capturedOtp, name: 'Anu' },
    });
    expect(otpVerify.statusCode).toBe(200);
    const custToken = (otpVerify.json() as { accessToken: string }).accessToken;

    // 5. Book 2 seats & capture via Razorpay webhook
    const bookRes = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${custToken}`, 'idempotency-key': 'smoke-b-1' },
      payload: {
        tripId: pickedTrip.id,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 2,
        passengerName: 'Anu',
        passengerPhone: '+919895000099',
      },
    });
    expect(bookRes.statusCode).toBe(201);
    const { booking, razorpayOrder } = bookRes.json<{
      booking: { id: string; amountPaise: number };
      razorpayOrder: { id: string; amountPaise: number };
    }>();
    expect(booking.amountPaise).toBe(30_000);

    const hookBody = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_smoke_1',
            order_id: razorpayOrder.id,
            amount: 30_000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
            fee: 600,
            tax: 108,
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
        'x-razorpay-signature': signWebhook(hookBody, env.RAZORPAY_WEBHOOK_SECRET!),
        'x-razorpay-event-id': 'evt_smoke_cap_1',
      },
      payload: hookBody,
    });
    expect(hookRes.statusCode).toBe(200);

    // 6. Customer cancels (>2h before departure -> 90% refund = 27,000, net operator gross - refund - net comm = 2,700)
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/bookings/${booking.id}/cancel`,
      headers: { authorization: `Bearer ${custToken}`, 'idempotency-key': 'smoke-c-1' },
      payload: { reason: 'Smoke check' },
    });
    expect(cancelRes.statusCode).toBe(200);

    // 7. Complete trip & generate/approve/pay payout draft
    await db
      .updateTable('trips')
      .set({ status: 'completed', updated_at: new Date() })
      .where('id', '=', pickedTrip.id)
      .execute();

    const todayOrFuture = pickedTrip.serviceDate > todayIst ? pickedTrip.serviceDate : todayIst;
    const payoutGen = await app.inject({
      method: 'POST',
      url: '/admin/payouts/generate',
      headers: { authorization: `Bearer ${superToken}` },
      payload: { operatorId: operator.id, periodStart: '2026-12-01', periodEnd: todayOrFuture },
    });
    expect(payoutGen.statusCode).toBe(200);
    const { payouts } = payoutGen.json<{ payouts: Array<{ id: string; netPaise: number }> }>();
    expect(payouts).toHaveLength(1);
    expect(payouts[0]!.netPaise).toBe(2700); // 30,000 - 27,000 - (3,000 - 2,700)

    const approveRes = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payouts[0]!.id}/approve`,
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(approveRes.statusCode).toBe(200);

    const paidRes = await app.inject({
      method: 'POST',
      url: `/admin/payouts/${payouts[0]!.id}/mark-paid`,
      headers: { authorization: `Bearer ${superToken}` },
      payload: { bankReference: 'UTR-SMOKE-001' },
    });
    expect(paidRes.statusCode).toBe(200);

    // 8. Final integrity & reconciliation verification
    const [integrityRes, reconRes] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/admin/integrity',
        headers: { authorization: `Bearer ${superToken}` },
      }),
      app.inject({
        method: 'GET',
        url: '/admin/reconciliation',
        headers: { authorization: `Bearer ${superToken}` },
      }),
    ]);
    expect(integrityRes.statusCode).toBe(200);
    expect(integrityRes.json()).toMatchObject({ clean: true, issueCount: 0 });
    expect(reconRes.statusCode).toBe(200);
    expect(reconRes.json()).toMatchObject({ mismatchCount: 0 });
  });
});
