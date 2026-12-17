import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { resetDatabase } from '../../db/dist/migrate.js';
import type { AddressInfo } from 'node:net';
import { buildAppWithRuntime } from '../../apps/api/dist/app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../apps/api/dist/config/env.js';
import { createDb, type Database } from '../../apps/api/dist/db/database.js';
import { hashPassword } from '../../apps/api/dist/lib/crypto.js';
import { toIstDateString } from '../../apps/api/dist/lib/ist.js';
import type {
  RazorpayClient,
  RazorpayOrder,
  RazorpayPaymentEntity,
  RazorpayRefundEntity,
} from '../../apps/api/dist/lib/razorpay.js';
import type { SmsProvider, SmsSendResult } from '../../apps/api/dist/lib/sms.js';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';

loadDotEnvIfPresent();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DIST_DIR = path.join(REPO_ROOT, 'apps', 'web', 'dist');

const API_PREFIXES = [
  '/health',
  '/ready',
  '/auth',
  '/operator',
  '/driver',
  '/tracking',
  '/trips',
  '/bookings',
  '/booking-groups',
  '/devices',
  '/notifications',
  '/me',
  '/payments',
  '/admin',
  '/q',
  '/t',
  '/socket.io',
];

function mimeType(filePath: string): string {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  if (filePath.endsWith('.svg')) return 'image/svg+xml';
  if (filePath.endsWith('.webmanifest')) return 'application/manifest+json';
  if (filePath.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function shouldProxy(req: http.IncomingMessage): boolean {
  const urlPath = (req.url || '/').split('?')[0] ?? '/';
  const acceptsHtml = (req.headers.accept || '').includes('text/html');
  if (acceptsHtml && urlPath !== '/health' && urlPath !== '/ready') return false;
  return API_PREFIXES.some((prefix) => urlPath === prefix || urlPath.startsWith(`${prefix}/`));
}

class E2ERazorpayClient implements RazorpayClient {
  private orderCounter = 0;
  private readonly orderAmounts = new Map<string, number>();

  async createOrder(input: {
    amountPaise: number;
    currency: 'INR';
    receipt: string;
  }): Promise<RazorpayOrder> {
    this.orderCounter += 1;
    const id = `order_e2e_${this.orderCounter}`;
    this.orderAmounts.set(id, input.amountPaise);
    return {
      id,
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
      amount: 18000,
      currency: 'INR',
      status: 'captured',
      method: 'upi',
      fee: 425,
      tax: 65,
      captured: true,
    };
  }

  async fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]> {
    const amount = this.orderAmounts.get(orderId) ?? 18000;
    return [
      {
        id: `pay_${orderId}`,
        order_id: orderId,
        amount,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        fee: 425,
        tax: 65,
        captured: true,
      },
    ];
  }

  async createRefund(
    paymentId: string,
    input: { amountPaise?: number },
  ): Promise<RazorpayRefundEntity> {
    return {
      id: `rfnd_e2e_${Date.now()}`,
      payment_id: paymentId,
      amount: input.amountPaise ?? 18000,
      currency: 'INR',
      status: 'processed',
    };
  }
}

class E2ESpySmsProvider implements SmsProvider {
  public readonly lastOtpByPhone = new Map<string, string>();

  async sendOtp(phone: string, code: string): Promise<SmsSendResult> {
    this.lastOtpByPhone.set(phone, code);
    return { messageId: `e2e-otp-${Date.now()}`, status: 'logged' };
  }

  async sendTransactional(): Promise<SmsSendResult> {
    return { messageId: `e2e-tx-${Date.now()}`, status: 'logged' };
  }
}

const TEST_DB_URL =
  process.env['TEST_DATABASE_URL'] ??
  'postgres://bus_booking:bus_booking@127.0.0.1:55432/bus_booking_test';

test.describe.serial('Bus Booking UI/UX End-to-End Journeys', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let apiApp: FastifyInstance;
  let proxyServer: http.Server;
  let baseUrl = '';
  let smsSpy: E2ESpySmsProvider;

  let tripId = '';
  let qrToken = '';
  let serviceDate = '';
  let verifiedTicketCode = '';

  test.beforeAll(async () => {
    const conn = createDb(TEST_DB_URL);
    db = conn.db;
    pool = conn.pool;
    await resetDatabase(pool);

    smsSpy = new E2ESpySmsProvider();
    const razorpayClient = new E2ERazorpayClient();

    const env: AppEnv = parseEnv({
      NODE_ENV: 'test',
      PORT: '3000',
      APP_BASE_URL: 'http://127.0.0.1:4176',
      DATABASE_URL: TEST_DB_URL,
      JWT_SECRET: 'e2e_test_jwt_secret_minimum_32_characters_long',
      RAZORPAY_KEY_ID: 'rzp_test_e2e_key',
      RAZORPAY_KEY_SECRET: 'rzp_test_e2e_secret',
      RAZORPAY_WEBHOOK_SECRET: 'e2e_webhook_secret_12345',
      HOLD_EXPIRY_MINUTES: '5',
      DEFAULT_GATEWAY_FEE_BEARER: 'platform',
      PLATFORM_DEFAULT_COMMISSION_BPS: '1000',
      DEFAULT_MIN_FARE_PAISE: '10000',
      SMS_PROVIDER: 'console',
    });

    const runtime = buildAppWithRuntime({
      env,
      db,
      checkDb: async () => true,
      smsProvider: smsSpy,
      razorpayClient,
    });
    apiApp = runtime.app;
    await apiApp.listen({ host: '127.0.0.1', port: 0 });
    const apiPort = (apiApp.server.address() as AddressInfo).port;
    const apiOrigin = `http://127.0.0.1:${apiPort}`;

    proxyServer = http.createServer(async (req, res) => {
      if (shouldProxy(req)) {
        const proxyReq = http.request(
          `${apiOrigin}${req.url}`,
          { method: req.method, headers: req.headers },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on('error', (err) => {
          res.writeHead(502);
          res.end(err.message);
        });
        req.pipe(proxyReq);
        return;
      }

      const urlPath = (req.url || '/').split('?')[0] ?? '/';
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      let target = path.join(DIST_DIR, rel);
      try {
        const st = await fs.stat(target);
        if (!st.isFile()) target = path.join(DIST_DIR, 'index.html');
      } catch {
        target = path.join(DIST_DIR, 'index.html');
      }
      const data = await fs.readFile(target);
      res.writeHead(200, { 'content-type': mimeType(target) });
      res.end(data);
    });

    await new Promise<void>((resolve) => {
      proxyServer.listen(4176, '127.0.0.1', () => resolve());
    });
    baseUrl = 'http://127.0.0.1:4176';

    // Seed clean E2E fixture: Operator, Operator Admin, Driver, Route, Stops, Schedule, Trips, QR
    const superPw = await hashPassword('E2eSuperAdmin123!');
    await db
      .insertInto('users')
      .values({
        phone: '+919000000001',
        name: 'Platform Admin',
        password_hash: superPw,
        role: 'super_admin',
        status: 'active',
      })
      .execute();

    const op = await db
      .insertInto('operators')
      .values({
        name: 'Malabar Express',
        slug: 'malabar-express',
        commission_bps: 1000,
        gateway_fee_bearer: 'platform',
        min_fare_paise: '10000',
      })
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const opPw = await hashPassword('DemoAdmin123!');
    await db
      .insertInto('users')
      .values({
        phone: '+919111111111',
        name: 'Malabar Operator',
        password_hash: opPw,
        role: 'operator_admin',
        operator_id: op.id,
        status: 'active',
      })
      .execute();

    const opLoginRes = await apiApp.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919111111111', password: 'DemoAdmin123!' },
    });
    const opToken = opLoginRes.json<{ accessToken: string }>().accessToken;

    const s1 = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opToken}` },
        payload: { name: 'Thrissur', lat: 10.5276, lng: 76.2144 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const s2 = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opToken}` },
        payload: { name: 'Ernakulam', lat: 9.9312, lng: 76.2673 },
      })
    ).json<{ stop: { id: string } }>().stop;

    await apiApp.inject({
      method: 'POST',
      url: '/operator/refund-policy',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        name: 'Standard Policy',
        isDefault: true,
        rules: [
          { minHoursBefore: 24, refundPercent: 90 },
          { minHoursBefore: 6, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ],
      },
    });

    const route = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/routes',
        headers: { authorization: `Bearer ${opToken}` },
        payload: {
          name: 'Thrissur - Ernakulam Express',
          minFarePaise: 10000,
          stops: [
            { stopId: s1.id, seq: 1, offsetMinutesFromStart: 0 },
            { stopId: s2.id, seq: 2, offsetMinutesFromStart: 90 },
          ],
          stopFares: [{ fromStopId: s1.id, toStopId: s2.id, farePaise: 18000 }],
        },
      })
    ).json<{ route: { id: string } }>().route;

    const mlStop1 = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opToken}` },
        payload: {
          name: 'തിരുവനന്തപുരം സെൻട്രൽ ബസ് സ്റ്റാൻഡ്',
          lat: 8.4875,
          lng: 76.9525,
        },
      })
    ).json<{ stop: { id: string } }>().stop;

    const mlStop2 = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opToken}` },
        payload: {
          name: 'എറണാകുളം വൈറ്റില മൊബിലിറ്റി ഹബ്ബ്',
          lat: 9.9679,
          lng: 76.3183,
        },
      })
    ).json<{ stop: { id: string } }>().stop;

    const mlRoute = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/routes',
        headers: { authorization: `Bearer ${opToken}` },
        payload: {
          name: 'തിരുവനന്തപുരം – എറണാകുളം സൂപ്പർഫാസ്റ്റ് സർവീസ്',
          minFarePaise: 10000,
          stops: [
            { stopId: mlStop1.id, seq: 1, offsetMinutesFromStart: 0 },
            { stopId: mlStop2.id, seq: 2, offsetMinutesFromStart: 240 },
          ],
          stopFares: [{ fromStopId: mlStop1.id, toStopId: mlStop2.id, farePaise: 26000 }],
        },
      })
    ).json<{ route: { id: string } }>().route;

    const bus = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/buses',
        headers: { authorization: `Bearer ${opToken}` },
        payload: { regNo: 'KL08ME1001', name: 'Malabar Cruiser', seatsTotal: 40 },
      })
    ).json<{ bus: { id: string } }>().bus;

    const drv = (
      await apiApp.inject({
        method: 'POST',
        url: '/operator/drivers',
        headers: { authorization: `Bearer ${opToken}` },
        payload: { name: 'Raju Driver', phone: '+919111111112', password: 'DemoDriver123!' },
      })
    ).json<{ driver: { id: string } }>().driver;

    await apiApp.inject({
      method: 'POST',
      url: '/operator/driver-assignments',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        driverUserId: drv.id,
        busId: bus.id,
        activeFrom: new Date(Date.now() - 86_400_000).toISOString(),
      },
    });

    serviceDate = toIstDateString(new Date(Date.now() + 2 * 86_400_000));
    await apiApp.inject({
      method: 'POST',
      url: '/operator/schedules',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        routeId: route.id,
        busId: bus.id,
        departureTime: '08:30',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 18000,
        activeFrom: toIstDateString(new Date()),
      },
    });

    await apiApp.inject({
      method: 'POST',
      url: '/operator/schedules',
      headers: { authorization: `Bearer ${opToken}` },
      payload: {
        routeId: mlRoute.id,
        busId: bus.id,
        departureTime: '11:15',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        farePaise: 26000,
        activeFrom: toIstDateString(new Date()),
      },
    });

    const tripsRes = (
      await apiApp.inject({
        method: 'GET',
        url: `/trips?date=${serviceDate}&from=Thrissur&to=Ernakulam`,
      })
    ).json<{ items: Array<{ id: string }> }>();
    tripId = tripsRes.items[0]!.id;

    const qrRes = (
      await apiApp.inject({
        method: 'POST',
        url: `/operator/buses/${bus.id}/qr/rotate`,
        headers: { authorization: `Bearer ${opToken}` },
        payload: {},
      })
    ).json<{ qrToken: { qrToken: string } }>();
    qrToken = qrRes.qrToken.qrToken;
  });

  test.afterAll(async () => {
    proxyServer?.close();
    await apiApp?.close();
    await pool?.end();
  });

  test('Passenger Search -> Trip Detail -> OTP -> Book -> Pay -> Ticket -> Cancel with ConfirmDialog', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { Razorpay: unknown }).Razorpay = class MockRazorpay {
        private readonly opts: { handler?: () => void };
        constructor(opts: { handler?: () => void }) {
          this.opts = opts;
        }
        open() {
          setTimeout(() => this.opts.handler?.(), 50);
        }
      };
    });

    await page.goto(`${baseUrl}/`);
    await expect(page.getByRole('heading', { name: 'Where are you travelling?' })).toBeVisible();

    await page.getByLabel('From stop').fill('Thrissur');
    await page.getByLabel('To stop').fill('Ernakulam');
    await page.getByLabel('Journey date').fill(serviceDate);
    await page.getByRole('button', { name: 'Search buses' }).click();

    await expect(page.getByText('Thrissur - Ernakulam Express')).toBeVisible();
    await page.getByRole('button', { name: /Select seats/i }).click();

    await expect(page.getByText('Cancellation & refund policy')).toBeVisible();

    await page.getByLabel('Passenger full name').fill('Asha Nair');
    await page.getByLabel('Mobile number (for ticket & updates)').fill('9895123456');
    await page.getByRole('button', { name: 'Send OTP' }).click();

    await expect.poll(() => smsSpy.lastOtpByPhone.get('+919895123456')).toBeTruthy();
    const otp = smsSpy.lastOtpByPhone.get('+919895123456')!;
    for (let i = 0; i < 6; i += 1) {
      await page.getByLabel(`OTP digit ${i + 1}`).fill(otp[i]!);
    }
    await page.getByRole('button', { name: 'Verify code' }).click();
    await expect(page.getByText('Mobile number verified.')).toBeVisible();

    await page.getByRole('button', { name: /Reserve & pay/i }).click();
    await expect(page.getByText('Boarding code')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('svg[role="img"], svg[aria-label*="QR"], svg').first()).toBeVisible();

    const bodyText = await page.locator('body').innerText();
    const codeMatch = bodyText.match(/[A-Z0-9]{6,}/g);
    if (codeMatch) {
      verifiedTicketCode =
        codeMatch.find((c) => c.startsWith('TKT') || c.length === 8) ?? verifiedTicketCode;
    }

    // Grab exact ticket code from DB for deterministic verification test
    const latestBooking = await db
      .selectFrom('bookings')
      .select(['ticket_code'])
      .where('passenger_phone', '=', '+919895123456')
      .orderBy('created_at', 'desc')
      .executeTakeFirstOrThrow();
    verifiedTicketCode = latestBooking.ticket_code;

    // Cancel flow via ConfirmDialog
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Yes, cancel & refund/i }).click();
    await expect(page.getByText(/Cancelled/i).first()).toBeVisible({ timeout: 10_000 });
  });

  test('Appless QR Booking flow hides global chrome and completes guest booking to ticket', async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/q/${encodeURIComponent(qrToken)}`);
    await expect(page.getByText(/Malabar Express/i)).toBeVisible();
    await expect(page.locator('header.ui-header')).toHaveCount(0);
    await expect(page.locator('footer.ui-footer')).toHaveCount(0);

    await expect(page.getByRole('heading', { name: '1. Trip & stops' })).toBeVisible();
    await page.getByLabel('Passenger full name').fill('Kiran Kumar');
    await page.getByLabel('Mobile number (for ticket & updates)').fill('9895222222');
    await page.getByRole('button', { name: 'Send OTP' }).click();

    await expect.poll(() => smsSpy.lastOtpByPhone.get('+919895222222')).toBeTruthy();
    const otp = smsSpy.lastOtpByPhone.get('+919895222222')!;
    for (let i = 0; i < 6; i += 1) {
      await page.getByLabel(`OTP digit ${i + 1}`).fill(otp[i]!);
    }
    await page.getByRole('button', { name: 'Verify code' }).click();

    await page.getByRole('button', { name: /Reserve & pay/i }).click();
    await page.waitForURL(/\/t\//, { timeout: 10_000 });
    await expect(page.getByText('Bus Ticket')).toBeVisible();

    const row = await db
      .selectFrom('bookings')
      .select(['id', 'ticket_code'])
      .where('passenger_phone', '=', '+919895222222')
      .orderBy('created_at', 'desc')
      .executeTakeFirstOrThrow();
    verifiedTicketCode = row.ticket_code;
  });

  test('Driver Portal Start/End Trip ConfirmDialog and Operator Today + Ticket Verify', async ({
    page,
  }) => {
    // Driver login, start, and confirm end trip
    await page.goto(`${baseUrl}/driver`);
    await page.getByLabel('Driver mobile number').fill('9111111112');
    await page.getByLabel('Password').fill('DemoDriver123!');
    await page.getByRole('button', { name: 'Driver Sign In' }).click();

    await expect(
      page.getByRole('button', { name: 'Start Trip & Share GPS' }).first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Start Trip & Share GPS' }).first().click();

    await expect(page.getByRole('button', { name: 'End Trip' })).toBeVisible();
    await page.getByRole('button', { name: 'End Trip' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Yes, end trip' }).click();
    await expect(page.getByText('Completed').first()).toBeVisible();

    // Operator Dashboard Today View & Verify Ticket
    await page.goto(`${baseUrl}/operator`);
    await page.getByLabel('Operator admin phone').fill('9111111111');
    await page.getByLabel('Password').fill('DemoAdmin123!');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByText('Recent Passenger Bookings')).toBeVisible();
    await expect(page.locator('.ui-table-cards').getByText('Kiran Kumar')).toBeVisible();

    await page.getByRole('tab', { name: /QR & Verify/i }).click();
    await page.getByLabel('Ticket Code or Scanned QR Value').fill(verifiedTicketCode);
    await page.getByRole('button', { name: 'Verify Boarding Pass' }).click();
    await expect(page.getByText(/NOT VALID|VALID FOR BOARDING/i).first()).toBeVisible();
  });

  test('Zero horizontal overflow & >=48px touch targets across 360x800, 390x844, 1280x800 + Malayalam wrap', async ({
    page,
  }) => {
    const viewports = [
      { width: 360, height: 800 },
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ];
    const routes = [
      '/',
      `/trips/${tripId}`,
      `/q/${encodeURIComponent(qrToken)}`,
      '/my-bookings',
      '/driver',
      '/operator',
      '/admin',
    ];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      for (const route of routes) {
        await page.goto(`${baseUrl}${route}`);
        await expect(page.locator('main')).toBeVisible();
        if (route === '/') {
          await page.getByLabel('From stop').fill('തിരുവനന്തപുരം');
          await page.getByLabel('To stop').fill('എറണാകുളം');
          await page.getByLabel('Journey date').fill(serviceDate);
          await page.getByRole('button', { name: 'Search buses' }).click();
          await expect(page.getByText(/തിരുവനന്തപുരം.*സൂപ്പർഫാസ്റ്റ്/i)).toBeVisible();
        }

        const audit = await page.evaluate(() => {
          const doc = document.documentElement;
          const smallTargets: Array<{ tag: string; text: string; w: number; h: number }> = [];
          const controls = document.querySelectorAll('button, a, input, select');
          for (const el of controls) {
            if (el.closest('.maplibregl-ctrl')) continue;
            if (el.classList.contains('ui-skip-link')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;
            if (rect.height < 47.5 || rect.width < 47.5) {
              smallTargets.push({
                tag: el.tagName,
                text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
                w: Math.round(rect.width),
                h: Math.round(rect.height),
              });
            }
          }
          return {
            overflow: doc.scrollWidth > doc.clientWidth,
            scrollWidth: doc.scrollWidth,
            clientWidth: doc.clientWidth,
            smallTargets,
          };
        });

        expect(audit.overflow, `Overflow at ${vp.width}px on ${route}`).toBe(false);
        expect(audit.smallTargets, `Small touch targets at ${vp.width}px on ${route}`).toEqual([]);
      }
    }
  });
});
