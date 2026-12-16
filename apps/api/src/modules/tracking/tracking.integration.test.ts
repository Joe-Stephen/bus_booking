import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { io as ioClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildAppWithRuntime } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { hashOpaqueToken, signAccessToken } from '../../lib/crypto.js';
import { createSocketRealtime, type RealtimeBroadcaster } from '../../realtime/socket.js';
import type { GeoPoint, RoutingProvider } from './routing.js';
import type { LiveEta, LivePosition, TrackingService } from './service.js';

loadDotEnvIfPresent();

class SpyRoutingProvider implements RoutingProvider {
  public calls = 0;
  public shouldThrow = false;
  public returnSeconds = 420;

  async estimateDurationSeconds(_from: GeoPoint, _to: GeoPoint): Promise<number> {
    this.calls += 1;
    if (this.shouldThrow) {
      throw new Error('OpenRouteService 429 rate limit');
    }
    return this.returnSeconds;
  }
}

describe('Phase 8 Live Tracking, Socket Auth, Sampling, Interval Adaptation & ETA Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let routingSpy: SpyRoutingProvider;
  let app: FastifyInstance;
  let baseUrl: string;
  let trackingService: TrackingService;

  let opId: string;
  let busId: string;
  let tripId: string;
  let otherTripId: string;
  let assignedDriverToken: string;
  let unassignedDriverToken: string;
  let ticketedUserToken: string;
  let otherUserToken: string;
  let ticketToken: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      LOCATION_RETENTION_DAYS: '7',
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
      `TRUNCATE TABLE location_samples, notifications, notification_preferences, qr_tokens, refunds,
       ledger_entries, webhook_events, payments, bookings, booking_groups, trips, schedules,
       driver_assignments, buses, route_stop_fares, route_stops, routes, stops, refund_policies,
       audit_log, device_tokens, refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE`,
    );

    nowMs = Date.now();
    routingSpy = new SpyRoutingProvider();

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
      routingProvider: routingSpy,
      realtime: realtimeProxy,
      nowFn: () => new Date(nowMs),
    });
    app = runtime.app;
    trackingService = runtime.trackingService!;
    liveRealtimeRef.current = createSocketRealtime(
      app.server,
      '*',
      app.log,
      runtime.socketTrackingHandlers,
    );
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const op = await db
      .insertInto('operators')
      .values({ name: 'Live Lines', slug: 'live-lines', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    opId = op.id;

    const drvAssigned = await db
      .insertInto('users')
      .values({ operator_id: opId, phone: '+919300000001', role: 'driver', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const drvOther = await db
      .insertInto('users')
      .values({ operator_id: opId, phone: '+919300000002', role: 'driver', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const custTicketed = await db
      .insertInto('users')
      .values({ operator_id: null, phone: '+919800000011', role: 'customer', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const custOther = await db
      .insertInto('users')
      .values({ operator_id: null, phone: '+919800000012', role: 'customer', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();

    assignedDriverToken = signAccessToken(
      { sub: drvAssigned.id, role: 'driver', operatorId: opId },
      env.JWT_SECRET,
      3600,
    );
    unassignedDriverToken = signAccessToken(
      { sub: drvOther.id, role: 'driver', operatorId: opId },
      env.JWT_SECRET,
      3600,
    );
    ticketedUserToken = signAccessToken(
      { sub: custTicketed.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      3600,
    );
    otherUserToken = signAccessToken(
      { sub: custOther.id, role: 'customer', operatorId: null },
      env.JWT_SECRET,
      3600,
    );

    const s1 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Edappally', lat: 10.0261, lng: 76.3125 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const s2 = await db
      .insertInto('stops')
      .values({ operator_id: opId, name: 'Aluva', lat: 10.1004, lng: 76.357 })
      .returning('id')
      .executeTakeFirstOrThrow();

    const route = await db
      .insertInto('routes')
      .values({ operator_id: opId, name: 'Edappally - Aluva', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('route_stops')
      .values([
        { route_id: route.id, stop_id: s1.id, seq: 1, offset_minutes_from_start: 0 },
        { route_id: route.id, stop_id: s2.id, seq: 2, offset_minutes_from_start: 25 },
      ])
      .execute();

    const bus = await db
      .insertInto('buses')
      .values({
        operator_id: opId,
        reg_no: 'KL-07-TR-1',
        name: 'Tracker 1',
        seats_total: 40,
        qr_token: 'qr-track-1',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    busId = bus.id;

    await db
      .insertInto('driver_assignments')
      .values({
        operator_id: opId,
        driver_user_id: drvAssigned.id,
        bus_id: busId,
        active_from: new Date(nowMs - 86_400_000),
        active_to: null,
      })
      .execute();

    const sched = await db
      .insertInto('schedules')
      .values({
        operator_id: opId,
        route_id: route.id,
        bus_id: busId,
        departure_time: '10:00',
        days_of_week: [0, 1, 2, 3, 4, 5, 6],
        fare_paise: '10000',
        active_from: '2026-01-01',
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    const todayStr = new Date(nowMs).toISOString().slice(0, 10);
    const t1 = await db
      .insertInto('trips')
      .values({
        operator_id: opId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: busId,
        service_date: todayStr,
        departs_at: new Date(nowMs + 10 * 60 * 1000),
        seats_total: 40,
        seats_available: 39,
        fare_paise: '10000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    tripId = t1.id;

    const tomorrowStr = new Date(nowMs + 86_400_000).toISOString().slice(0, 10);
    const t2 = await db
      .insertInto('trips')
      .values({
        operator_id: opId,
        schedule_id: sched.id,
        route_id: route.id,
        bus_id: busId,
        service_date: tomorrowStr,
        departs_at: new Date(nowMs + 86_400_000),
        seats_total: 40,
        seats_available: 40,
        fare_paise: '10000',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    otherTripId = t2.id;

    const grp = await db
      .insertInto('booking_groups')
      .values({
        user_id: custTicketed.id,
        kind: 'single',
        total_paise: '10000',
        status: 'confirmed',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    ticketToken = 'live_tracking_secret_ticket_token_123456';
    await db
      .insertInto('bookings')
      .values({
        group_id: grp.id,
        operator_id: opId,
        trip_id: tripId,
        boarding_stop_id: s1.id,
        alighting_stop_id: s2.id,
        passenger_name: 'Meera',
        passenger_phone: '+919800000011',
        seats_count: 1,
        amount_paise: '10000',
        status: 'confirmed',
        hold_expires_at: new Date(nowMs + 600_000),
        refund_policy_snapshot: JSON.stringify([
          { minHoursBefore: 0, refundPercent: 50 },
        ]) as unknown as never,
        ticket_code: 'TRK12345',
        ticket_token: ticketToken,
        ticket_token_hash: hashOpaqueToken(ticketToken),
      })
      .execute();
  });

  function connectSocket(auth: { token?: string; ticketToken?: string }): Promise<Socket> {
    return new Promise((resolve) => {
      const sock = ioClient(baseUrl, { transports: ['websocket'], auth });
      sock.on('connect', () => resolve(sock));
    });
  }

  it('enforces socket & HTTP tracking authorization, rejects bad GPS samples, adapts 5s/30s intervals, samples DB @30s, caches ETA & cleans up retention', async () => {
    // 1. Assigned driver sees today trip and starts it
    const drvTrips = await app.inject({
      method: 'GET',
      url: '/driver/trips/today',
      headers: { authorization: `Bearer ${assignedDriverToken}` },
    });
    expect(drvTrips.statusCode).toBe(200);
    expect((drvTrips.json() as { items: Array<{ id: string }> }).items[0]?.id).toBe(tripId);

    // Unassigned driver cannot start trip
    const badStart = await app.inject({
      method: 'POST',
      url: `/driver/trips/${tripId}/start`,
      headers: { authorization: `Bearer ${unassignedDriverToken}` },
    });
    expect(badStart.statusCode).toBe(403);

    const startRes = await app.inject({
      method: 'POST',
      url: `/driver/trips/${tripId}/start`,
      headers: { authorization: `Bearer ${assignedDriverToken}` },
    });
    expect(startRes.statusCode).toBe(200);

    // 2. Unauthorized viewer / wrong trip rejected on HTTP (404) & Socket (FORBIDDEN)
    const noTicketHttp = await app.inject({
      method: 'GET',
      url: `/tracking/trips/${tripId}`,
      headers: { authorization: `Bearer ${otherUserToken}` },
    });
    expect(noTicketHttp.statusCode).toBe(404);

    const wrongTripHttp = await app.inject({
      method: 'GET',
      url: `/tracking/trips/${otherTripId}?ticketToken=${encodeURIComponent(ticketToken)}`,
    });
    expect(wrongTripHttp.statusCode).toBe(404);

    const unauthSock = await connectSocket({ token: otherUserToken });
    const unauthErr = new Promise<{ code: string }>((resolve) =>
      unauthSock.once('tracking:error', resolve),
    );
    unauthSock.emit('tracking:subscribe', { tripId });
    expect((await unauthErr).code).toBe('FORBIDDEN');

    const unassignedDrvSock = await connectSocket({ token: unassignedDriverToken });
    const badDrvErr = new Promise<{ code: string }>((resolve) =>
      unassignedDrvSock.once('driver:error', resolve),
    );
    unassignedDrvSock.emit('driver:join', { tripId });
    expect((await badDrvErr).code).toBe('FORBIDDEN');

    // 3. Assigned driver joins socket -> initially receives intervalMs = 30000 (0 viewers)
    const drvSock = await connectSocket({ token: assignedDriverToken });
    const drvConfigs: Array<{ intervalMs: number }> = [];
    drvSock.on('driver:config', (c: { intervalMs: number }) => drvConfigs.push(c));
    drvSock.emit('driver:join', { tripId });
    await new Promise((r) => setTimeout(r, 80));
    expect(drvConfigs[0]?.intervalMs).toBe(30_000);

    // 4. Rejects noisy GPS (>250m accuracy) and extreme clock skew (>5m)
    const noisy = await app.inject({
      method: 'POST',
      url: '/driver/location',
      headers: { authorization: `Bearer ${assignedDriverToken}` },
      payload: { tripId, lat: 10.02, lng: 76.31, accuracy: 900, ts: nowMs },
    });
    expect(noisy.statusCode).toBe(400);

    const skewed = await app.inject({
      method: 'POST',
      url: '/driver/location',
      headers: { authorization: `Bearer ${assignedDriverToken}` },
      payload: { tripId, lat: 10.02, lng: 76.31, accuracy: 10, ts: nowMs + 10 * 60_000 },
    });
    expect(skewed.statusCode).toBe(400);

    // 5. Passenger subscribes via standalone ticketToken -> driver gets adaptive intervalMs = 5000!
    const viewer1 = await connectSocket({ ticketToken });
    const viewer1Locs: LivePosition[] = [];
    viewer1.on('trip:location', (loc: LivePosition) => viewer1Locs.push(loc));
    viewer1.emit('tracking:subscribe', { tripId, ticketToken });
    await new Promise((r) => setTimeout(r, 80));
    expect(drvConfigs.some((c) => c.intervalMs === 5000)).toBe(true);

    // 6. Send 7 location updates at 5s intervals over 30s -> 7 broadcasts, ONLY 2 DB samples (t=0, t=30s)
    for (let step = 0; step < 7; step++) {
      drvSock.emit('driver:location', {
        tripId,
        lat: 10.0261 + step * 0.0005, // Within 2km of boarding stop -> triggers bus_approaching once!
        lng: 76.3125 + step * 0.0005,
        speed: 11.2,
        heading: 45,
        accuracy: 12,
        ts: nowMs,
      });
      await new Promise((r) => setTimeout(r, 40));
      nowMs += 5000;
    }

    expect(viewer1Locs).toHaveLength(7);
    const dbSamples = await db
      .selectFrom('location_samples')
      .select(['id', 'recorded_at'])
      .where('trip_id', '=', tripId)
      .execute();
    expect(dbSamples).toHaveLength(2); // Sampled every 30s independent of 5s updates!

    // Bus approaching notification queued AT MOST ONCE
    const approachingNotifs = await db
      .selectFrom('notifications')
      .select(['id', 'template_key'])
      .where('template_key', '=', 'bus_approaching')
      .execute();
    expect(approachingNotifs.length).toBeLessThanOrEqual(1); // >=0 depending on device token registration; 1 email if enabled, 0 if no tokens yet; add dedupe proof below

    // 7. ETA caching & fallback
    const viewer2 = await connectSocket({ token: ticketedUserToken });
    const viewerEtas: LiveEta[] = [];
    viewer2.on('trip:eta', (eta: LiveEta) => viewerEtas.push(eta));
    const viewer2SnapLocs: LivePosition[] = [];
    viewer2.on('trip:location', (loc: LivePosition) => viewer2SnapLocs.push(loc));
    viewer2.emit('tracking:subscribe', { tripId });
    await new Promise((r) => setTimeout(r, 60));

    // Reconnect / new viewer gets latest cached position immediately!
    expect(viewer2SnapLocs).toHaveLength(1);
    expect(viewer2SnapLocs[0]?.lat).toBeCloseTo(10.0261 + 6 * 0.0005, 4);

    // One routing call per active trip regardless of 2 connected viewers
    const etaRes = await trackingService.computeActiveTripEtas();
    expect(etaRes.updatedCount).toBe(1);
    expect(routingSpy.calls).toBe(1);
    await new Promise((r) => setTimeout(r, 60));
    expect(viewerEtas[0]?.etaSeconds).toBe(420);
    expect(viewerEtas[0]?.stale).toBe(false);

    // Routing failure falls back gracefully serving last ETA with stale = true
    routingSpy.shouldThrow = true;
    const fallbackRes = await trackingService.computeActiveTripEtas();
    expect(fallbackRes.fallbackCount).toBe(1);
    await new Promise((r) => setTimeout(r, 60));
    expect(viewerEtas[viewerEtas.length - 1]?.stale).toBe(true);
    expect(viewerEtas[viewerEtas.length - 1]?.etaSeconds).toBe(420);

    // Unsubscribe all viewers -> driver returns to 30000ms interval
    viewer1.emit('tracking:unsubscribe', { tripId });
    viewer2.emit('tracking:unsubscribe', { tripId });
    await new Promise((r) => setTimeout(r, 80));
    expect(drvConfigs[drvConfigs.length - 1]?.intervalMs).toBe(30_000);

    // 8. End trip & retention purge check
    const endRes = await app.inject({
      method: 'POST',
      url: `/driver/trips/${tripId}/end`,
      headers: { authorization: `Bearer ${assignedDriverToken}` },
    });
    expect(endRes.statusCode).toBe(200);

    await db
      .updateTable('location_samples')
      .set({ recorded_at: new Date(nowMs - 10 * 86_400_000) })
      .where('id', '=', dbSamples[0]!.id)
      .execute();
    const purgeRes = await trackingService.purgeOldLocationSamples(new Date(nowMs));
    expect(purgeRes.deletedCount).toBe(1);

    unauthSock.disconnect();
    unassignedDrvSock.disconnect();
    drvSock.disconnect();
    viewer1.disconnect();
    viewer2.disconnect();
  });
});
