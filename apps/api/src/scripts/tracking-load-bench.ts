import { performance } from 'node:perf_hooks';
import { migrateUp } from '@bus-booking/db';
import { io as ioClient, type Socket } from 'socket.io-client';
import { buildAppWithRuntime } from '../app.js';
import { loadDotEnvIfPresent, parseEnv } from '../config/env.js';
import { checkDbHealth, createDb } from '../db/database.js';
import { signAccessToken } from '../lib/crypto.js';
import { HaversineRoutingProvider } from '../modules/tracking/routing.js';
import { createSocketRealtime, type RealtimeBroadcaster } from '../realtime/socket.js';

loadDotEnvIfPresent();

async function runLoadBench(): Promise<void> {
  const env = parseEnv({ ...process.env, LOG_LEVEL: 'silent' });
  const { db, pool } = createDb(env.DATABASE_URL);
  await migrateUp(pool);

  await pool.query(
    `TRUNCATE TABLE location_samples, notifications, notification_preferences, qr_tokens, refunds,
     ledger_entries, webhook_events, payments, bookings, booking_groups, trips, schedules,
     driver_assignments, buses, route_stop_fares, route_stops, routes, stops, refund_policies,
     audit_log, device_tokens, refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE`,
  );

  let nowMs = Date.now();
  const liveRealtimeRef: { current?: RealtimeBroadcaster } = {};
  const realtimeProxy: RealtimeBroadcaster = {
    emitSeatsUpdate(tId, s) {
      liveRealtimeRef.current?.emitSeatsUpdate(tId, s);
    },
    emitTripLocation(pos) {
      liveRealtimeRef.current?.emitTripLocation?.(pos);
    },
    emitTripEta(eta) {
      liveRealtimeRef.current?.emitTripEta?.(eta);
    },
    emitTripStatus(tId, st) {
      liveRealtimeRef.current?.emitTripStatus?.(tId, st);
    },
    getTrackingViewerCount(tId) {
      return liveRealtimeRef.current?.getTrackingViewerCount?.(tId) ?? 0;
    },
    async close() {
      await liveRealtimeRef.current?.close();
    },
  };

  const runtime = buildAppWithRuntime({
    env,
    db,
    checkDb: () => checkDbHealth(pool),
    routingProvider: new HaversineRoutingProvider(),
    realtime: realtimeProxy,
    nowFn: () => new Date(nowMs),
  });
  liveRealtimeRef.current = createSocketRealtime(
    runtime.app.server,
    '*',
    runtime.app.log,
    runtime.socketTrackingHandlers,
  );
  await runtime.app.listen({ port: 0, host: '127.0.0.1' });
  const addr = runtime.app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
  const url = `http://127.0.0.1:${addr.port}`;

  const op = await db
    .insertInto('operators')
    .values({ name: 'Bench Op', slug: 'bench-op', status: 'active' })
    .returning('id')
    .executeTakeFirstOrThrow();
  const s1 = await db
    .insertInto('stops')
    .values({ operator_id: op.id, name: 'Stop A', lat: 10.0, lng: 76.2 })
    .returning('id')
    .executeTakeFirstOrThrow();
  const s2 = await db
    .insertInto('stops')
    .values({ operator_id: op.id, name: 'Stop B', lat: 10.5, lng: 76.3 })
    .returning('id')
    .executeTakeFirstOrThrow();
  const route = await db
    .insertInto('routes')
    .values({ operator_id: op.id, name: 'Bench Route', status: 'active' })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('route_stops')
    .values([
      { route_id: route.id, stop_id: s1.id, seq: 1, offset_minutes_from_start: 0 },
      { route_id: route.id, stop_id: s2.id, seq: 2, offset_minutes_from_start: 60 },
    ])
    .execute();

  const viewerUser = await db
    .insertInto('users')
    .values({
      operator_id: op.id,
      phone: '+919999990000',
      role: 'operator_admin',
      status: 'active',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const viewerToken = signAccessToken(
    { sub: viewerUser.id, role: 'operator_admin', operatorId: op.id },
    env.JWT_SECRET,
    3600,
  );

  // Create 50 live buses/trips & 50 driver accounts
  const busesCount = 50;
  const viewersCount = 500;
  const drivers: Array<{ tripId: string; socket: Socket }> = [];

  for (let i = 0; i < busesCount; i++) {
    const drv = await db
      .insertInto('users')
      .values({
        operator_id: op.id,
        phone: `+91940000${String(i).padStart(4, '0')}`,
        role: 'driver',
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: op.id,
        reg_no: `KL-07-B-${i}`,
        name: `Bus ${i}`,
        seats_total: 40,
        qr_token: `qr-bench-${i}`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: op.id,
        route_id: route.id,
        bus_id: bus.id,
        departure_time: '08:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '10000',
        active_from: '2026-01-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const trip = await db
      .insertInto('trips')
      .values({
        operator_id: op.id,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: bus.id,
        driver_user_id: drv.id,
        service_date: new Date(nowMs).toISOString().slice(0, 10),
        departs_at: new Date(nowMs),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '10000',
        status: 'in_progress',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const token = signAccessToken(
      { sub: drv.id, role: 'driver', operatorId: op.id },
      env.JWT_SECRET,
      3600,
    );
    const sock = ioClient(url, { transports: ['websocket'], auth: { token } });
    await new Promise<void>((r) => sock.on('connect', r));
    sock.emit('driver:join', { tripId: trip.id });
    drivers.push({ tripId: trip.id, socket: sock });
  }

  // Connect 500 viewers spread evenly (10 viewers per trip)
  const viewerSockets: Socket[] = [];
  const latenciesMs: number[] = [];
  let receivedBroadcasts = 0;

  for (let v = 0; v < viewersCount; v++) {
    const tripId = drivers[v % busesCount]!.tripId;
    const sock = ioClient(url, { transports: ['websocket'], auth: { token: viewerToken } });
    viewerSockets.push(sock);
    await new Promise<void>((r) => sock.on('connect', r));
    sock.on('trip:location', (pos: { ts: number }) => {
      receivedBroadcasts += 1;
      latenciesMs.push(Date.now() - pos.ts);
    });
    sock.emit('tracking:subscribe', { tripId });
  }
  await new Promise((r) => setTimeout(r, 200));

  const cpuStart = process.cpuUsage();
  const wallStart = performance.now();

  // Simulate 7 rounds at 5s intervals (30s window): 50 * 7 = 350 GPS pings, 500 viewers -> 3,500 deliveries
  for (let tick = 0; tick < 7; tick++) {
    const wallTickTs = Date.now();
    for (let i = 0; i < drivers.length; i++) {
      drivers[i]!.socket.emit('driver:location', {
        tripId: drivers[i]!.tripId,
        lat: 10.0 + tick * 0.001,
        lng: 76.2 + i * 0.0001,
        speed: 12,
        heading: 90,
        accuracy: 10,
        ts: wallTickTs,
      });
    }
    nowMs += 5000;
    await new Promise((r) => setTimeout(r, 150));
  }

  const wallElapsedMs = performance.now() - wallStart;
  const cpuDiff = process.cpuUsage(cpuStart);
  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

  const sampleCountRow = await db
    .selectFrom('location_samples')
    .select((eb) => eb.fn.countAll<string>().as('cnt'))
    .executeTakeFirstOrThrow();

  latenciesMs.sort((a, b) => a - b);
  const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
  const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;

  process.stdout.write(
    `${JSON.stringify(
      {
        buses: busesCount,
        viewers: viewersCount,
        driverUpdatesSent: busesCount * 7,
        viewerBroadcastsReceived: receivedBroadcasts,
        dbSamplesWritten: Number(sampleCountRow.cnt),
        latencyMs: { p50, p95 },
        wallElapsedMs: Math.round(wallElapsedMs),
        cpuMs: {
          user: Math.round(cpuDiff.user / 1000),
          system: Math.round(cpuDiff.system / 1000),
        },
        rssMemoryMb: memMb,
      },
      null,
      2,
    )}\n`,
  );

  for (const d of drivers) d.socket.disconnect();
  for (const s of viewerSockets) s.disconnect();
  await runtime.app.close();
  await pool.end();
}

runLoadBench().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
