import { performance } from 'node:perf_hooks';
import { migrateUp } from '@bus-booking/db';
import { buildAppWithRuntime } from '../app.js';
import { loadDotEnvIfPresent, parseEnv } from '../config/env.js';
import { createDb } from '../db/database.js';
import { signAccessToken } from '../lib/crypto.js';
import type { RazorpayClient } from '../lib/razorpay.js';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return Number((sorted[idx] ?? 0).toFixed(2));
}

async function runPerfBench(): Promise<void> {
  loadDotEnvIfPresent();
  const env = parseEnv({
    ...process.env,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_POOL_MAX: '10',
    BOOKING_RATE_LIMIT_MAX: '5000',
    MAX_ACTIVE_HOLDS_PER_USER: '100',
    MAX_ACTIVE_HOLDS_PER_IP: '100',
  });
  const { db, pool } = createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX);
  await migrateUp(pool);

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
        id: `rfnd_${Date.now()}`,
        payment_id: paymentId,
        amount: amountPaise ?? 12000,
        currency: 'INR',
        status: 'processed',
      };
    },
    async fetchPayment(paymentId) {
      return {
        id: paymentId,
        order_id: null,
        amount: 12000,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
        fee: 240,
        tax: 40,
        captured: true,
      };
    },
    async fetchOrderPayments() {
      return [];
    },
  };

  const { app } = buildAppWithRuntime({
    env,
    db,
    checkDb: async () => true,
    razorpayClient: mockRazorpay,
  });

  try {
    await pool.query(
      `TRUNCATE TABLE payout_ledger_links, payouts, location_samples, notifications,
       notification_preferences, qr_tokens, refunds, ledger_entries, webhook_events, payments,
       bookings, booking_groups, trips, schedules, driver_assignments, buses, route_stop_fares,
       route_stops, routes, stops, refund_policies, audit_log, refresh_tokens, otp_requests, users,
       operators CASCADE`,
    );

    const op = await db
      .insertInto('operators')
      .values({ name: 'Perf Travels', slug: 'perf-travels', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const user = await db
      .insertInto('users')
      .values({ phone: '+919700000001', role: 'customer', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const token = signAccessToken(
      { sub: user.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'Aluva', lat: 10.1, lng: 76.35 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: op.id, name: 'Angamaly', lat: 10.19, lng: 76.38 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const route = await db
      .insertInto('routes')
      .values({ operator_id: op.id, name: 'Aluva-Angamaly' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: s1.id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: s2.id, seq: 2, offset_minutes_from_start: 25 },
      ])
      .execute();
    await db
      .insertInto('route_stop_fares')
      .values({
        operator_id: op.id,
        route_id: route.id,
        from_stop_id: s1.id,
        to_stop_id: s2.id,
        fare_paise: '12000',
      })
      .execute();
    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: op.id,
        reg_no: 'KL-07-PERF-1',
        name: 'Perf Express',
        seats_total: 60,
        qr_token: 'perf-bus-qr-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: op.id,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '09:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '12000',
        active_from: '2026-12-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const futureDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: op.id,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        service_date: futureDate,
        departs_at: new Date(Date.now() + 2 * 86_400_000),
        seats_total: 60,
        seats_available: 60,
        fare_paise: '12000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    // Benchmark 100 search requests (20 concurrency batches x 5)
    const searchLatencies: number[] = [];
    for (let batch = 0; batch < 10; batch += 1) {
      await Promise.all(
        Array.from({ length: 10 }, async () => {
          const t0 = performance.now();
          const res = await app.inject({
            method: 'GET',
            url: `/trips?from=Aluva&to=Angamaly&date=${futureDate}`,
          });
          if (res.statusCode !== 200) throw new Error(`Search failed ${res.statusCode}`);
          searchLatencies.push(performance.now() - t0);
        }),
      );
    }

    // Benchmark 50 booking hold requests (10 batches x 5 parallel)
    const bookingLatencies: number[] = [];
    for (let i = 0; i < 50; i += 1) {
      const t0 = performance.now();
      const res = await app.inject({
        method: 'POST',
        url: '/bookings',
        headers: { authorization: `Bearer ${token}`, 'idempotency-key': `perf-b-${i}` },
        payload: {
          tripId: trip.id,
          boardingStopId: s1.id,
          alightingStopId: s2.id,
          seatsCount: 1,
          passengerName: 'Perf Rider',
          passengerPhone: '+919700000001',
        },
      });
      if (res.statusCode !== 201) throw new Error(`Booking failed ${res.statusCode}`);
      bookingLatencies.push(performance.now() - t0);
    }

    // EXPLAIN ANALYZE on core queries
    const searchExplain = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT t.id, t.service_date, t.seats_available
       FROM trips t
       WHERE t.status = 'scheduled' AND t.service_date = $1 AND t.departs_at > NOW()
       ORDER BY t.departs_at ASC
       LIMIT 20`,
      [futureDate],
    );
    const bookingExplain = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT id, seats_available FROM trips WHERE id = $1 AND status = 'scheduled'`,
      [trip.id],
    );
    const ledgerExplain = await pool.query<{ 'QUERY PLAN': string }>(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT le.id, le.entry_type, le.amount_paise
       FROM ledger_entries le
       LEFT JOIN payout_ledger_links pll ON pll.ledger_entry_id = le.id
       WHERE le.operator_id = $1 AND pll.id IS NULL AND le.created_at <= NOW()`,
      [op.id],
    );

    searchLatencies.sort((a, b) => a - b);
    bookingLatencies.sort((a, b) => a - b);

    process.stdout.write(
      `${JSON.stringify(
        {
          poolMax: env.DATABASE_POOL_MAX,
          searchSamples: searchLatencies.length,
          searchP50Ms: percentile(searchLatencies, 0.5),
          searchP95Ms: percentile(searchLatencies, 0.95),
          bookingSamples: bookingLatencies.length,
          bookingP50Ms: percentile(bookingLatencies, 0.5),
          bookingP95Ms: percentile(bookingLatencies, 0.95),
          explainSearch: searchExplain.rows.map((r) => r['QUERY PLAN']),
          explainBooking: bookingExplain.rows.map((r) => r['QUERY PLAN']),
          explainLedgerUnlinked: ledgerExplain.rows.map((r) => r['QUERY PLAN']),
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await app.close();
    await pool.end();
  }
}

void runPerfBench();
