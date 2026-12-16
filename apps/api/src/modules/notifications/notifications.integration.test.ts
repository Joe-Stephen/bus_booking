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
import type { EmailProvider, EmailSendInput, PushProvider, PushSendInput } from './channels.js';
import type { NotificationsService } from './service.js';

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
      id: `order_notif_${this.orderSeq}`,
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
      id: `rfnd_notif_${Date.now()}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 15000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

class SpyPushProvider implements PushProvider {
  public sent: PushSendInput[] = [];
  public mode: 'ok' | 'fail_once' | 'always_fail' | 'invalid_token' | 'throw' = 'ok';
  private failCount = 0;

  async send(input: PushSendInput) {
    if (this.mode === 'throw') {
      throw new Error('FCM connection reset');
    }
    if (this.mode === 'invalid_token') {
      return { ok: false, provider: 'fcm' as const, invalidToken: true, error: 'UNREGISTERED' };
    }
    if (this.mode === 'always_fail') {
      return { ok: false, provider: 'fcm' as const, error: '503 Unavailable' };
    }
    if (this.mode === 'fail_once' && this.failCount === 0) {
      this.failCount += 1;
      return { ok: false, provider: 'fcm' as const, error: 'Transient 500' };
    }
    this.sent.push(input);
    return { ok: true, provider: 'fcm' as const, providerMessageId: `msg_${this.sent.length}` };
  }
}

class SpyEmailProvider implements EmailProvider {
  public sent: EmailSendInput[] = [];

  async send(input: EmailSendInput) {
    this.sent.push(input);
    return { ok: true, provider: 'console' as const, providerMessageId: `em_${this.sent.length}` };
  }
}

class SpySmsProvider implements SmsProvider {
  public transactionalSent: Array<{ phone: string; body: string }> = [];

  async sendOtp(): Promise<SmsSendResult> {
    return { provider: 'console', messageId: 'otp-1' };
  }

  async sendTransactional(phone: string, body: string): Promise<SmsSendResult> {
    this.transactionalSent.push({ phone, body });
    return { provider: 'console', messageId: `tx-${this.transactionalSent.length}` };
  }
}

function signWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

describe('Phase 6 Notifications Queue, Channels, Retries, Token Cleanup & Isolation', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let pushSpy: SpyPushProvider;
  let emailSpy: SpyEmailProvider;
  let smsSpy: SpySmsProvider;
  let notificationsService: NotificationsService;
  let app: FastifyInstance;

  let opId: string;
  let adminToken: string;
  let userId: string;
  let userToken: string;
  let tripId: string;
  let stop1Id: string;
  let stop2Id: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      TRIP_REMINDER_HOURS_BEFORE: '2',
      RAZORPAY_WEBHOOK_SECRET: 'notif_webhook_secret_123456',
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
    pushSpy = new SpyPushProvider();
    emailSpy = new SpyEmailProvider();
    smsSpy = new SpySmsProvider();

    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      razorpayClient: new MockRazorpayClient(),
      pushProvider: pushSpy,
      emailProvider: emailSpy,
      smsProvider: smsSpy,
      nowFn: () => new Date(nowMs),
    });
    app = runtime.app;
    notificationsService = runtime.notificationsService!;

    const op = await db
      .insertInto('operators')
      .values({ name: 'Malabar Lines', slug: 'malabar-notif', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    opId = op.id;

    const pol = await db
      .insertInto('refund_policies')
      .values({
        operator_id: opId,
        name: 'Standard',
        is_default: true,
        rules: JSON.stringify([{ minHoursBefore: 0, refundPercent: 100 }]) as unknown as never,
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
        phone: '+919100000001',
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
        phone: '+919876543210',
        name: 'Deepa',
        role: 'customer',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    userId = customer.id;
    userToken = signAccessToken(
      { sub: userId, role: 'customer', operatorId: null },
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
      .values({ operator_id: opId, name: 'Aluva', lat: 10.1, lng: 76.35 })
      .returning('id')
      .executeTakeFirstOrThrow();
    stop1Id = s1.id;
    stop2Id = s2.id;

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opId, name: 'Kochi - Aluva', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: stop1Id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: stop2Id, seq: 2, offset_minutes_from_start: 45 },
      ])
      .execute();
    await db
      .insertInto('route_stop_fares')
      .values({
        operator_id: opId,
        route_id: route.id,
        from_stop_id: stop1Id,
        to_stop_id: stop2Id,
        fare_paise: '15000',
      })
      .execute();
    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opId,
        reg_no: 'KL-07-NT-1',
        name: 'Swift',
        seats_total: 40,
        qr_token: 'qr-bus-notif-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opId,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '20:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '15000',
        active_from: '2026-01-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const departsAt = new Date(nowMs + 90 * 60 * 1000); // 1.5h from now (inside 2h reminder window)
    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: opId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: departsAt.toISOString().slice(0, 10),
        departs_at: departsAt,
        seats_total: 40,
        seats_available: 40,
        fare_paise: '15000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripId = trip.id;
  });

  it('sends exactly one notification per channel on duplicate webhooks and blocks SMS for non-confirmation events', async () => {
    // Register device & email preferences
    const devRes = await app.inject({
      method: 'POST',
      url: '/devices',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { token: 'fcm_device_token_123456', platform: 'web' },
    });
    expect(devRes.statusCode).toBe(201);

    const prefRes = await app.inject({
      method: 'PUT',
      url: '/me/notification-preferences',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        pushEnabled: true,
        emailEnabled: true,
        smsEnabled: true,
        emailAddress: 'deepa@example.com',
      },
    });
    expect(prefRes.statusCode).toBe(200);

    // Book & confirm via duplicate webhooks
    const hold = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'n-hold-1' },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        passengerName: 'Deepa',
        passengerPhone: '+919876543210',
      },
    });
    expect(hold.statusCode).toBe(201);
    const { booking, razorpayOrder } = hold.json<{
      booking: { id: string; amountPaise: number };
      razorpayOrder: { id: string; amountPaise: number };
    }>();

    const body = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_n_1',
            order_id: razorpayOrder.id,
            amount: razorpayOrder.amountPaise,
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
    // Send same event ID twice + different event ID for same order
    for (const evtId of ['evt_dup_1', 'evt_dup_1', 'evt_dup_2']) {
      const w = await app.inject({
        method: 'POST',
        url: '/payments/webhook/razorpay',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': signWebhook(body, env.RAZORPAY_WEBHOOK_SECRET!),
          'x-razorpay-event-id': evtId,
        },
        payload: body,
      });
      expect(w.statusCode).toBe(200);
    }

    await notificationsService.processPendingNotifications();
    expect(pushSpy.sent).toHaveLength(1);
    expect(emailSpy.sent).toHaveLength(1);
    expect(smsSpy.transactionalSent).toHaveLength(1); // Only booking_confirmed SMS!

    // Trip reminders (within 2h window) -> run twice -> deduped to 1 push + 1 email, 0 SMS
    await notificationsService.enqueueUpcomingTripReminders();
    await notificationsService.enqueueUpcomingTripReminders();
    await notificationsService.processPendingNotifications();
    expect(pushSpy.sent).toHaveLength(2);
    expect(emailSpy.sent).toHaveLength(2);
    expect(smsSpy.transactionalSent).toHaveLength(1); // Still only 1 SMS!

    // Operator trip cancel -> push + email, 0 SMS
    const cancelOp = await app.inject({
      method: 'POST',
      url: `/operator/trips/${tripId}/cancel`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { reason: 'Traffic closure' },
    });
    expect(cancelOp.statusCode).toBe(200);
    await notificationsService.processPendingNotifications();
    expect(pushSpy.sent.some((s) => s.title.includes('Cancelled'))).toBe(true);
    expect(smsSpy.transactionalSent).toHaveLength(1); // SMS NEVER called for trip_cancelled / trip_reminder

    // Verify GET /me/notifications returns delivered history
    const history = await app.inject({
      method: 'GET',
      url: '/me/notifications',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(history.statusCode).toBe(200);
    expect((history.json() as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(4);
    expect(booking.id).toBeTruthy();
  });

  it('retries with exponential backoff, moves to dead_letter, cleans up invalid tokens, and never breaks payment transactions', async () => {
    await app.inject({
      method: 'POST',
      url: '/devices',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { token: 'fcm_flaky_token_123456', platform: 'android' },
    });

    // Even if PushProvider throws during dispatch, payment webhook still succeeds 200
    pushSpy.mode = 'throw';
    const hold = await app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { authorization: `Bearer ${userToken}`, 'idempotency-key': 'n-hold-2' },
      payload: {
        tripId,
        boardingStopId: stop1Id,
        alightingStopId: stop2Id,
        seatsCount: 1,
        passengerName: 'Deepa',
        passengerPhone: '+919876543210',
      },
    });
    expect(hold.statusCode).toBe(201);
    const { razorpayOrder } = hold.json<{ razorpayOrder: { id: string; amountPaise: number } }>();
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_n_2',
            order_id: razorpayOrder.id,
            amount: razorpayOrder.amountPaise,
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
    const hook = await app.inject({
      method: 'POST',
      url: '/payments/webhook/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': signWebhook(payload, env.RAZORPAY_WEBHOOK_SECRET!),
        'x-razorpay-event-id': 'evt_retry_1',
      },
      payload,
    });
    expect(hook.statusCode).toBe(200);

    // Worker runs 5 times advancing clock past exponential backoff -> ends in dead_letter
    pushSpy.mode = 'always_fail';
    for (let attempt = 1; attempt <= 5; attempt++) {
      await notificationsService.processPendingNotifications();
      nowMs += 60 * 60 * 1000;
    }
    const deadRows = await db
      .selectFrom('notifications')
      .select(['status', 'attempts'])
      .where('channel', '=', 'push')
      .execute();
    expect(deadRows[0]?.status).toBe('dead_letter');
    expect(deadRows[0]?.attempts).toBe(5);

    // Invalid token cleanup: register a token, simulate UNREGISTERED -> device_tokens row deleted
    await app.inject({
      method: 'POST',
      url: '/devices',
      headers: { authorization: `Bearer ${userToken}` },
      payload: { token: 'fcm_dead_token_999999', platform: 'android' },
    });
    const devRow = await db
      .selectFrom('device_tokens')
      .select('id')
      .where('token', '=', 'fcm_dead_token_999999')
      .executeTakeFirstOrThrow();

    await db
      .insertInto('notifications')
      .values({
        user_id: userId,
        operator_id: opId,
        device_token_id: devRow.id,
        channel: 'push',
        template_key: 'trip_started',
        dedupe_key: `cleanup-test-${Date.now()}`,
        next_attempt_at: new Date(nowMs),
      })
      .execute();

    pushSpy.mode = 'invalid_token';
    await notificationsService.processPendingNotifications();
    const deletedDev = await db
      .selectFrom('device_tokens')
      .select('id')
      .where('id', '=', devRow.id)
      .executeTakeFirst();
    expect(deletedDev).toBeUndefined();
  });
});
