import { migrateUp } from '@bus-booking/db';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import { loadDotEnvIfPresent, parseEnv, type AppEnv } from '../../config/env.js';
import { checkDbHealth, createDb, type Database } from '../../db/database.js';
import { hashPassword } from '../../lib/crypto.js';
import { getIstDayOfWeek } from '../../lib/ist.js';

loadDotEnvIfPresent();

describe('Phase 2 Operator Setup, Stop-to-Stop Fares, Trip Generation & Public Search Integration', () => {
  let db: Kysely<Database>;
  let pool: Pool;
  let env: AppEnv;
  let nowMs: number;
  let app: FastifyInstance;
  let superToken: string;
  let opAToken: string;
  let opBToken: string;
  let opAId: string;

  beforeAll(async () => {
    env = parseEnv({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    });
    const conn = createDb(env.DATABASE_URL);
    db = conn.db;
    pool = conn.pool;
    await migrateUp(pool);
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE TABLE trips, schedules, driver_assignments, buses, route_stop_fares,
       route_stops, routes, stops, refund_policies, audit_log, device_tokens,
       refresh_tokens, otp_requests, users, operators RESTART IDENTITY CASCADE`,
    );

    // 2026-12-21T06:00:00+05:30 (Monday in IST)
    nowMs = Date.parse('2026-12-21T06:00:00+05:30');
    app = buildApp({
      env,
      db,
      checkDb: () => checkDbHealth(pool),
      nowFn: () => new Date(nowMs),
    });

    const password = 'Password123!';
    const pwHash = await hashPassword(password);
    await db
      .insertInto('users')
      .values({
        phone: '+919000000001',
        name: 'Super Admin',
        password_hash: pwHash,
        role: 'super_admin',
        operator_id: null,
      })
      .execute();

    const superLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000001', password },
    });
    superToken = superLogin.json<{ accessToken: string }>().accessToken;

    const createOpA = await app.inject({
      method: 'POST',
      url: '/admin/operators',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        name: 'Operator A',
        slug: 'operator-a',
        admin: { name: 'Admin A', phone: '+919000000010', password },
      },
    });
    opAId = createOpA.json<{ operator: { id: string } }>().operator.id;

    await app.inject({
      method: 'POST',
      url: '/admin/operators',
      headers: { authorization: `Bearer ${superToken}` },
      payload: {
        name: 'Operator B',
        slug: 'operator-b',
        admin: { name: 'Admin B', phone: '+919000000020', password },
      },
    });

    const loginA = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000010', password },
    });
    opAToken = loginA.json<{ accessToken: string }>().accessToken;

    const loginB = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { phone: '+919000000020', password },
    });
    opBToken = loginB.json<{ accessToken: string }>().accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it('enforces configurable minimum fare on stop-to-stop fares and searches stop pairs publicly', async () => {
    const s1 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'Thrissur', lat: 10.5161, lng: 76.2144 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const s2 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'Chalakudy', lat: 10.3072, lng: 76.332 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const s3 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'Ernakulam', lat: 9.9675, lng: 76.3183 },
      })
    ).json<{ stop: { id: string } }>().stop;

    // Below default min fare (10000 paise = ₹100) -> rejected
    const badFareRes = await app.inject({
      method: 'POST',
      url: '/operator/routes',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        name: 'Thrissur - Ernakulam',
        stops: [
          { stopId: s1.id, seq: 1, offsetMinutesFromStart: 0 },
          { stopId: s2.id, seq: 2, offsetMinutesFromStart: 40 },
          { stopId: s3.id, seq: 3, offsetMinutesFromStart: 110 },
        ],
        stopFares: [
          { fromStopId: s1.id, toStopId: s2.id, farePaise: 9000 },
          { fromStopId: s1.id, toStopId: s3.id, farePaise: 18000 },
        ],
      },
    });
    expect(badFareRes.statusCode).toBe(400);

    // Valid stop-to-stop fares (>= 10000 paise)
    const routeRes = await app.inject({
      method: 'POST',
      url: '/operator/routes',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        name: 'Thrissur - Ernakulam',
        stops: [
          { stopId: s1.id, seq: 1, offsetMinutesFromStart: 0 },
          { stopId: s2.id, seq: 2, offsetMinutesFromStart: 40 },
          { stopId: s3.id, seq: 3, offsetMinutesFromStart: 110 },
        ],
        stopFares: [
          { fromStopId: s1.id, toStopId: s2.id, farePaise: 10000 },
          { fromStopId: s1.id, toStopId: s3.id, farePaise: 18000 },
          { fromStopId: s2.id, toStopId: s3.id, farePaise: 12000 },
        ],
      },
    });
    expect(routeRes.statusCode).toBe(201);
    const routeId = routeRes.json<{ route: { id: string } }>().route.id;

    const busRes = await app.inject({
      method: 'POST',
      url: '/operator/buses',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { regNo: 'KL08AA1111', name: 'Express 40', seatsTotal: 40 },
    });
    const busId = busRes.json<{ bus: { id: string } }>().bus.id;

    const schedRes = await app.inject({
      method: 'POST',
      url: '/operator/schedules',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        routeId,
        busId,
        departureTime: '08:00',
        daysOfWeek: [1], // Mondays only
        farePaise: 18000,
        activeFrom: '2026-12-21',
      },
    });
    expect(schedRes.statusCode).toBe(201);

    // Public search: Thrissur -> Chalakudy returns ₹100 (10000 paise)
    const shortSearch = await app.inject({
      method: 'GET',
      url: '/trips?from=Thrissur&to=Chalakudy&date=2026-12-21',
    });
    expect(shortSearch.statusCode).toBe(200);
    const shortItems = shortSearch.json<{
      items: Array<{ id: string; farePaise: number; qrToken?: string; driverUserId?: string }>;
    }>().items;
    expect(shortItems).toHaveLength(1);
    expect(shortItems[0]?.farePaise).toBe(10000);
    expect(shortItems[0]?.qrToken).toBeUndefined();
    expect(shortItems[0]?.driverUserId).toBeUndefined();

    // Public search: Chalakudy -> Ernakulam returns ₹120 (12000 paise) and adjusted boarding time
    const midSearch = await app.inject({
      method: 'GET',
      url: '/trips?from=Chalakudy&to=Ernakulam&date=2026-12-21',
    });
    const midItems = midSearch.json<{
      items: Array<{ id: string; farePaise: number; boardingDepartsAt: string }>;
    }>().items;
    expect(midItems).toHaveLength(1);
    expect(midItems[0]?.farePaise).toBe(12000);
    expect(midItems[0]?.boardingDepartsAt).toBe(
      new Date('2026-12-21T08:40:00+05:30').toISOString(),
    );

    // Reverse direction returns 0 results
    const reverseSearch = await app.inject({
      method: 'GET',
      url: '/trips?from=Ernakulam&to=Thrissur&date=2026-12-21',
    });
    expect(reverseSearch.json<{ items: unknown[] }>().items).toHaveLength(0);

    // Trip detail returns ordered stops & all stop-to-stop fares
    const detail = await app.inject({
      method: 'GET',
      url: `/trips/${shortItems[0]!.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail.json<{ trip: { stopFares: unknown[]; stops: unknown[] } }>().trip.stops,
    ).toHaveLength(3);
    expect(detail.json<{ trip: { stopFares: unknown[] } }>().trip.stopFares).toHaveLength(3);
  });

  it('trip generation is idempotent, respects IST midnight & daysOfWeek, and protects booked trips on edit', async () => {
    const s1 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'Stop A', lat: 10, lng: 76 },
      })
    ).json<{ stop: { id: string } }>().stop;
    const s2 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'Stop B', lat: 10.5, lng: 76.5 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const routeId = (
      await app.inject({
        method: 'POST',
        url: '/operator/routes',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: {
          name: 'Night Express',
          stops: [
            { stopId: s1.id, seq: 1, offsetMinutesFromStart: 0 },
            { stopId: s2.id, seq: 2, offsetMinutesFromStart: 60 },
          ],
          stopFares: [{ fromStopId: s1.id, toStopId: s2.id, farePaise: 15000 }],
        },
      })
    ).json<{ route: { id: string } }>().route.id;

    const busId = (
      await app.inject({
        method: 'POST',
        url: '/operator/buses',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { regNo: 'KL07BB2222', name: 'Night Cruiser', seatsTotal: 30 },
      })
    ).json<{ bus: { id: string } }>().bus.id;

    // 00:15 IST on Mon/Wed/Fri (crosses UTC date boundary: 18:45 UTC previous day)
    const schedId = (
      await app.inject({
        method: 'POST',
        url: '/operator/schedules',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: {
          routeId,
          busId,
          departureTime: '00:15',
          daysOfWeek: [1, 3, 5],
          farePaise: 15000,
          activeFrom: '2026-12-21',
        },
      })
    ).json<{ schedule: { id: string } }>().schedule.id;

    const initialTrips = await db
      .selectFrom('trips')
      .selectAll()
      .where('schedule_id', '=', schedId)
      .orderBy('service_date', 'asc')
      .execute();

    expect(initialTrips.length).toBeGreaterThan(8);
    for (const trip of initialTrips) {
      expect([1, 3, 5]).toContain(getIstDayOfWeek(trip.service_date));
      expect(trip.departs_at.getUTCHours()).toBe(18);
      expect(trip.departs_at.getUTCMinutes()).toBe(45);
    }

    // Re-run generation -> 0 new rows, total unchanged
    const secondRun = await app.inject({
      method: 'POST',
      url: '/operator/trips/generate',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { windowDays: 30 },
    });
    expect(secondRun.statusCode).toBe(200);
    expect(secondRun.json<{ generatedCount: number }>().generatedCount).toBe(0);

    // Simulate a fixture booking on the 2nd future trip (2026-12-23 or next future trip)
    const futureTrips = initialTrips.filter((t) => t.departs_at.getTime() > nowMs);
    const bookedTrip = futureTrips[0]!;
    const unbookedTrip = futureTrips[1]!;

    await db
      .updateTable('trips')
      .set({ seats_available: bookedTrip.seats_total - 2 })
      .where('id', '=', bookedTrip.id)
      .execute();

    // Update schedule fare and bus seat capacity
    await app.inject({
      method: 'PATCH',
      url: `/operator/buses/${busId}`,
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { seatsTotal: 36 },
    });

    await app.inject({
      method: 'PATCH',
      url: `/operator/schedules/${schedId}`,
      headers: { authorization: `Bearer ${opAToken}` },
      payload: { farePaise: 20000 },
    });

    const refreshedBooked = await db
      .selectFrom('trips')
      .selectAll()
      .where('id', '=', bookedTrip.id)
      .executeTakeFirstOrThrow();
    const refreshedUnbooked = await db
      .selectFrom('trips')
      .selectAll()
      .where('id', '=', unbookedTrip.id)
      .executeTakeFirstOrThrow();

    // Booked trip is untouched!
    expect(Number(refreshedBooked.fare_paise)).toBe(15000);
    expect(refreshedBooked.seats_total).toBe(30);
    expect(refreshedBooked.seats_available).toBe(28);

    // Unbooked future trip is updated!
    expect(Number(refreshedUnbooked.fare_paise)).toBe(20000);
    expect(refreshedUnbooked.seats_total).toBe(36);
    expect(refreshedUnbooked.seats_available).toBe(36);
  });

  it('validates refund policies and enforces strict tenant isolation on every operator endpoint', async () => {
    // Refund policy validation
    const invalidPolicy = await app.inject({
      method: 'POST',
      url: '/operator/refund-policy',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        name: 'Bad Policy',
        rules: [{ minHoursBefore: 12, refundPercent: 50 }],
      },
    });
    expect(invalidPolicy.statusCode).toBe(400);

    const validPolicy = await app.inject({
      method: 'POST',
      url: '/operator/refund-policy',
      headers: { authorization: `Bearer ${opAToken}` },
      payload: {
        name: 'Standard',
        isDefault: true,
        rules: [
          { minHoursBefore: 24, refundPercent: 90 },
          { minHoursBefore: 6, refundPercent: 50 },
          { minHoursBefore: 0, refundPercent: 0 },
        ],
      },
    });
    expect(validPolicy.statusCode).toBe(201);
    const policyId = validPolicy.json<{ policy: { id: string } }>().policy.id;

    const opRow = await db
      .selectFrom('operators')
      .select(['refund_policy_id'])
      .where('id', '=', opAId)
      .executeTakeFirstOrThrow();
    expect(opRow.refund_policy_id).toBe(policyId);

    // Create resources under Operator A
    const stopA = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'OpA Stop', lat: 10, lng: 76 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const stopA2 = (
      await app.inject({
        method: 'POST',
        url: '/operator/stops',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'OpA Stop 2', lat: 10.1, lng: 76.1 },
      })
    ).json<{ stop: { id: string } }>().stop;

    const routeA = (
      await app.inject({
        method: 'POST',
        url: '/operator/routes',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: {
          name: 'OpA Route',
          stops: [
            { stopId: stopA.id, seq: 1, offsetMinutesFromStart: 0 },
            { stopId: stopA2.id, seq: 2, offsetMinutesFromStart: 30 },
          ],
          stopFares: [{ fromStopId: stopA.id, toStopId: stopA2.id, farePaise: 10000 }],
        },
      })
    ).json<{ route: { id: string } }>().route;

    const busA = (
      await app.inject({
        method: 'POST',
        url: '/operator/buses',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { regNo: 'KL01AA0001', name: 'OpA Bus', seatsTotal: 35 },
      })
    ).json<{ bus: { id: string } }>().bus;

    const driverA = (
      await app.inject({
        method: 'POST',
        url: '/operator/drivers',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: { name: 'OpA Driver', phone: '+919000000015', password: 'DriverPassword123!' },
      })
    ).json<{ driver: { id: string } }>().driver;

    const schedA = (
      await app.inject({
        method: 'POST',
        url: '/operator/schedules',
        headers: { authorization: `Bearer ${opAToken}` },
        payload: {
          routeId: routeA.id,
          busId: busA.id,
          departureTime: '09:00',
          daysOfWeek: [1, 2, 3, 4, 5],
          farePaise: 10000,
          activeFrom: '2026-12-21',
        },
      })
    ).json<{ schedule: { id: string } }>().schedule;

    // Operator B must NOT see or modify any of Operator A's resources
    for (const listUrl of [
      '/operator/stops',
      '/operator/routes',
      '/operator/buses',
      '/operator/drivers',
      '/operator/driver-assignments',
      '/operator/refund-policy',
      '/operator/schedules',
      '/operator/trips',
      '/operator/bookings',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url: listUrl,
        headers: { authorization: `Bearer ${opBToken}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json<{ items: unknown[] }>().items).toHaveLength(0);
    }

    for (const patchCase of [
      { url: `/operator/stops/${stopA.id}`, payload: { name: 'Hijack' } },
      { url: `/operator/routes/${routeA.id}`, payload: { name: 'Hijack' } },
      { url: `/operator/buses/${busA.id}`, payload: { name: 'Hijack' } },
      { url: `/operator/drivers/${driverA.id}`, payload: { name: 'Hijack' } },
      { url: `/operator/refund-policy/${policyId}`, payload: { name: 'Hijack' } },
      { url: `/operator/schedules/${schedA.id}`, payload: { status: 'paused' } },
    ]) {
      const res = await app.inject({
        method: 'PATCH',
        url: patchCase.url,
        headers: { authorization: `Bearer ${opBToken}` },
        payload: patchCase.payload,
      });
      expect(res.statusCode).toBe(404);
    }

    // Operator A's public trip detail exposes its refund policy cleanly
    const opATrips = (
      await app.inject({
        method: 'GET',
        url: '/operator/trips',
        headers: { authorization: `Bearer ${opAToken}` },
      })
    ).json<{ items: Array<{ id: string }> }>().items;
    expect(opATrips.length).toBeGreaterThan(0);
    const publicTripRes = await app.inject({
      method: 'GET',
      url: `/trips/${opATrips[0]!.id}`,
    });
    expect(publicTripRes.statusCode).toBe(200);
    expect(
      publicTripRes.json<{ trip: { refundPolicy: { name: string } | null } }>().trip.refundPolicy
        ?.name,
    ).toBe('Standard');

    // Operator B cannot reference Operator A's route/bus/driver
    const crossAssign = await app.inject({
      method: 'POST',
      url: '/operator/driver-assignments',
      headers: { authorization: `Bearer ${opBToken}` },
      payload: {
        driverUserId: driverA.id,
        busId: busA.id,
        activeFrom: '2026-12-21T00:00:00Z',
      },
    });
    expect(crossAssign.statusCode).toBe(404);
  });
});
