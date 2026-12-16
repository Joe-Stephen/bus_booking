import type { AuthUser } from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { hashOpaqueToken } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { toIstDateString } from '../../lib/ist.js';
import type { RealtimeBroadcaster } from '../../realtime/socket.js';
import type { AuditService } from '../audit/service.js';
import type { NotificationsService } from '../notifications/service.js';
import { constantTimeTokenEquals } from '../refunds/repository.js';
import { haversineDistanceMeters, type RoutingProvider } from './routing.js';
import type { DriverLocationInput } from './schemas.js';

export interface LivePosition {
  tripId: string;
  lat: number;
  lng: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  ts: number;
}

export interface LiveEta {
  tripId: string;
  nextStopId: string;
  nextStopName: string;
  etaSeconds: number;
  computedAt: string;
  stale: boolean;
}

const SAMPLE_PERSIST_INTERVAL_MS = 30_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_ACCEPTABLE_ACCURACY_M = 250;
const APPROACHING_DISTANCE_M = 2000;
const APPROACHING_ETA_S = 600;

export class TrackingService {
  private readonly db: Kysely<Database>;
  private readonly routing: RoutingProvider;
  private readonly audit: AuditService;
  private readonly realtime: RealtimeBroadcaster;
  private readonly notifications: NotificationsService;
  private readonly env: AppEnv;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  private readonly latestByTrip = new Map<string, LivePosition>();
  private readonly lastSampleSavedMs = new Map<string, number>();
  private readonly cachedEtaByTrip = new Map<string, LiveEta>();
  private readonly approachingSentKeys = new Set<string>();

  constructor(deps: {
    db: Kysely<Database>;
    routing: RoutingProvider;
    audit: AuditService;
    realtime: RealtimeBroadcaster;
    notifications: NotificationsService;
    env: AppEnv;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.routing = deps.routing;
    this.audit = deps.audit;
    this.realtime = deps.realtime;
    this.notifications = deps.notifications;
    this.env = deps.env;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  getLatestPosition(tripId: string): LivePosition | null {
    return this.latestByTrip.get(tripId) ?? null;
  }

  getLatestEta(tripId: string): LiveEta | null {
    return this.cachedEtaByTrip.get(tripId) ?? null;
  }

  async isDriverAssignedToTrip(
    driverUserId: string,
    tripId: string,
    at: Date = this.nowFn(),
  ): Promise<boolean> {
    const trip = await this.db
      .selectFrom('trips')
      .select(['id', 'bus_id', 'driver_user_id'])
      .where('id', '=', tripId)
      .executeTakeFirst();
    if (!trip) return false;
    if (trip.driver_user_id === driverUserId) return true;

    const assignment = await this.db
      .selectFrom('driver_assignments')
      .select(['id'])
      .where('bus_id', '=', trip.bus_id)
      .where('driver_user_id', '=', driverUserId)
      .where('active_from', '<=', at)
      .where((eb) => eb.or([eb('active_to', 'is', null), eb('active_to', '>=', at)]))
      .limit(1)
      .executeTakeFirst();

    return Boolean(assignment);
  }

  async canTrackTrip(tripId: string, authUser?: AuthUser, ticketToken?: string): Promise<boolean> {
    const trip = await this.db
      .selectFrom('trips')
      .select(['id', 'operator_id'])
      .where('id', '=', tripId)
      .executeTakeFirst();
    if (!trip) return false;

    if (authUser) {
      if (authUser.role === 'super_admin') return true;
      if (authUser.role === 'operator_admin' && authUser.operatorId === trip.operator_id) {
        return true;
      }
      if (authUser.role === 'driver') {
        return this.isDriverAssignedToTrip(authUser.id, tripId);
      }
      const userBooking = await this.db
        .selectFrom('bookings')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .select(['bookings.id'])
        .where('bookings.trip_id', '=', tripId)
        .where('booking_groups.user_id', '=', authUser.id)
        .where('bookings.status', 'in', ['confirmed', 'completed'])
        .limit(1)
        .executeTakeFirst();
      if (userBooking) return true;
    }

    if (ticketToken) {
      const tokenHash = hashOpaqueToken(ticketToken);
      const tokenBooking = await this.db
        .selectFrom('bookings')
        .select(['bookings.id', 'bookings.ticket_token', 'bookings.status'])
        .where('bookings.trip_id', '=', tripId)
        .where('bookings.ticket_token_hash', '=', tokenHash)
        .where('bookings.status', 'in', ['confirmed', 'completed'])
        .executeTakeFirst();
      if (tokenBooking && constantTimeTokenEquals(tokenBooking.ticket_token, ticketToken)) {
        return true;
      }
    }

    return false;
  }

  async listDriverTodayTrips(driverUserId: string) {
    const now = this.nowFn();
    const todayIst = toIstDateString(now);

    const candidateTrips = await this.db
      .selectFrom('trips')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .leftJoin('driver_assignments', (join) =>
        join
          .onRef('driver_assignments.bus_id', '=', 'trips.bus_id')
          .on('driver_assignments.driver_user_id', '=', driverUserId)
          .on('driver_assignments.active_from', '<=', now)
          .on((eb) =>
            eb.or([
              eb('driver_assignments.active_to', 'is', null),
              eb('driver_assignments.active_to', '>=', now),
            ]),
          ),
      )
      .select([
        'trips.id',
        'trips.route_id',
        'trips.bus_id',
        'trips.service_date',
        'trips.departs_at',
        'trips.status',
        'routes.name as route_name',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
      ])
      .where((eb) =>
        eb.or([
          eb('trips.driver_user_id', '=', driverUserId),
          eb('driver_assignments.id', 'is not', null),
        ]),
      )
      .where((eb) =>
        eb.or([eb('trips.service_date', '=', todayIst), eb('trips.status', '=', 'in_progress')]),
      )
      .distinctOn('trips.id')
      .orderBy('trips.id', 'asc')
      .execute();

    const ordered = candidateTrips.sort((a, b) => a.departs_at.getTime() - b.departs_at.getTime());

    const routeIds = [...new Set(ordered.map((t) => t.route_id))];
    const stopsRows =
      routeIds.length > 0
        ? await this.db
            .selectFrom('route_stops')
            .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
            .select([
              'route_stops.route_id',
              'route_stops.stop_id',
              'route_stops.seq',
              'stops.name',
              'stops.lat',
              'stops.lng',
            ])
            .where('route_stops.route_id', 'in', routeIds)
            .orderBy('route_stops.seq', 'asc')
            .execute()
        : [];

    return ordered.map((t) => ({
      id: t.id,
      routeName: t.route_name,
      busRegNo: t.bus_reg_no,
      busName: t.bus_name,
      serviceDate: t.service_date,
      departsAt: t.departs_at.toISOString(),
      status: t.status,
      stops: stopsRows
        .filter((s) => s.route_id === t.route_id)
        .map((s) => ({
          stopId: s.stop_id,
          name: s.name,
          seq: s.seq,
          lat: s.lat,
          lng: s.lng,
        })),
    }));
  }

  async startTrip(driverUser: AuthUser, tripId: string) {
    const now = this.nowFn();
    const assigned = await this.isDriverAssignedToTrip(driverUser.id, tripId, now);
    if (!assigned) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this trip');
    }

    const updated = await this.db
      .updateTable('trips')
      .set({ status: 'in_progress', updated_at: now })
      .where('id', '=', tripId)
      .where('status', '=', 'scheduled')
      .returning(['id', 'status'])
      .executeTakeFirst();

    if (!updated) {
      const existing = await this.db
        .selectFrom('trips')
        .select(['id', 'status'])
        .where('id', '=', tripId)
        .executeTakeFirst();
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Trip not found');
      if (existing.status === 'in_progress') {
        return { trip: { id: existing.id, status: existing.status } };
      }
      throw new AppError(409, 'CONFLICT', `Cannot start trip in status ${existing.status}`);
    }

    await this.audit.record({
      actorUserId: driverUser.id,
      action: 'trip.started',
      entity: 'trip',
      entityId: tripId,
    });
    this.realtime.emitTripStatus?.(tripId, 'in_progress');
    await this.notifications.onTripLifecycle(tripId, 'live');
    return { trip: { id: updated.id, status: updated.status } };
  }

  async endTrip(driverUser: AuthUser, tripId: string) {
    const now = this.nowFn();
    const assigned = await this.isDriverAssignedToTrip(driverUser.id, tripId, now);
    if (!assigned) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this trip');
    }

    const updated = await this.db
      .updateTable('trips')
      .set({ status: 'completed', updated_at: now })
      .where('id', '=', tripId)
      .where('status', '=', 'in_progress')
      .returning(['id', 'status'])
      .executeTakeFirst();

    if (!updated) {
      const existing = await this.db
        .selectFrom('trips')
        .select(['id', 'status'])
        .where('id', '=', tripId)
        .executeTakeFirst();
      if (!existing) throw new AppError(404, 'NOT_FOUND', 'Trip not found');
      if (existing.status === 'completed') {
        return { trip: { id: existing.id, status: existing.status } };
      }
      throw new AppError(409, 'CONFLICT', `Cannot end trip in status ${existing.status}`);
    }

    this.latestByTrip.delete(tripId);
    this.cachedEtaByTrip.delete(tripId);

    await this.audit.record({
      actorUserId: driverUser.id,
      action: 'trip.completed',
      entity: 'trip',
      entityId: tripId,
    });
    this.realtime.emitTripStatus?.(tripId, 'completed');
    await this.notifications.onTripLifecycle(tripId, 'completed');
    return { trip: { id: updated.id, status: updated.status } };
  }

  async ingestLocation(
    driverUser: AuthUser,
    input: DriverLocationInput,
    viewerCount = 0,
  ): Promise<{ accepted: boolean; persistedSample: boolean; intervalMs: number }> {
    const now = this.nowFn();
    const nowMs = now.getTime();

    if (
      input.accuracy !== undefined &&
      input.accuracy !== null &&
      input.accuracy > MAX_ACCEPTABLE_ACCURACY_M
    ) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `GPS accuracy ${input.accuracy}m exceeds ${MAX_ACCEPTABLE_ACCURACY_M}m threshold`,
      );
    }

    if (Math.abs(nowMs - input.ts) > MAX_CLOCK_SKEW_MS) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Location timestamp outside allowed 5m skew');
    }

    const trip = await this.db
      .selectFrom('trips')
      .select(['id', 'operator_id', 'status'])
      .where('id', '=', input.tripId)
      .executeTakeFirst();
    if (!trip) {
      throw new AppError(404, 'NOT_FOUND', 'Trip not found');
    }
    const assigned = await this.isDriverAssignedToTrip(driverUser.id, input.tripId, now);
    if (!assigned) {
      throw new AppError(403, 'FORBIDDEN', 'Driver is not assigned to this trip');
    }
    if (trip.status !== 'in_progress') {
      throw new AppError(409, 'CONFLICT', 'Location accepted only while trip is in_progress');
    }

    const prev = this.latestByTrip.get(input.tripId);
    if (prev && input.ts < prev.ts) {
      // Ignore out-of-order stale sample
      return {
        accepted: false,
        persistedSample: false,
        intervalMs: viewerCount > 0 ? 5000 : 30000,
      };
    }

    const pos: LivePosition = {
      tripId: input.tripId,
      lat: input.lat,
      lng: input.lng,
      speed: input.speed ?? null,
      heading: input.heading ?? null,
      accuracy: input.accuracy ?? null,
      ts: input.ts,
    };
    this.latestByTrip.set(input.tripId, pos);
    this.realtime.emitTripLocation?.(pos);

    let persistedSample = false;
    const lastSaved = this.lastSampleSavedMs.get(input.tripId) ?? 0;
    if (nowMs - lastSaved >= SAMPLE_PERSIST_INTERVAL_MS) {
      this.lastSampleSavedMs.set(input.tripId, nowMs);
      await this.db
        .insertInto('location_samples')
        .values({
          trip_id: input.tripId,
          operator_id: trip.operator_id,
          lat: input.lat,
          lng: input.lng,
          speed_mps: input.speed ?? null,
          heading_deg: input.heading ?? null,
          accuracy_m: input.accuracy ?? null,
          recorded_at: new Date(input.ts),
        })
        .execute();
      persistedSample = true;
    }

    await this.checkApproachingNotifications(input.tripId, trip.operator_id, pos);

    return {
      accepted: true,
      persistedSample,
      intervalMs: viewerCount > 0 ? 5000 : 30000,
    };
  }

  private async checkApproachingNotifications(
    tripId: string,
    operatorId: string,
    pos: LivePosition,
  ): Promise<void> {
    const cachedEta = this.cachedEtaByTrip.get(tripId);
    const bookings = await this.db
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .innerJoin('stops', 'stops.id', 'bookings.boarding_stop_id')
      .select([
        'bookings.id',
        'booking_groups.user_id',
        'bookings.boarding_stop_id',
        'stops.name as stop_name',
        'stops.lat as stop_lat',
        'stops.lng as stop_lng',
      ])
      .where('bookings.trip_id', '=', tripId)
      .where('bookings.status', '=', 'confirmed')
      .execute();

    for (const b of bookings) {
      const cacheKey = `${tripId}:${b.id}`;
      if (this.approachingSentKeys.has(cacheKey)) continue;

      const distMeters = haversineDistanceMeters(pos, { lat: b.stop_lat, lng: b.stop_lng });
      const etaMatch =
        cachedEta &&
        cachedEta.nextStopId === b.boarding_stop_id &&
        cachedEta.etaSeconds <= APPROACHING_ETA_S;

      if (distMeters <= APPROACHING_DISTANCE_M || etaMatch) {
        this.approachingSentKeys.add(cacheKey);
        const estMinutes = Math.max(
          1,
          Math.round((etaMatch ? cachedEta!.etaSeconds : distMeters / 10) / 60),
        );
        await this.notifications.onBusApproaching({
          tripId,
          bookingId: b.id,
          userId: b.user_id,
          operatorId,
          boardingStopId: b.boarding_stop_id,
          boardingStopName: b.stop_name,
          etaMinutes: estMinutes,
        });
      }
    }
  }

  async computeActiveTripEtas(): Promise<{ updatedCount: number; fallbackCount: number }> {
    const now = this.nowFn();
    const activeTrips = await this.db
      .selectFrom('trips')
      .select(['id', 'route_id'])
      .where('status', '=', 'in_progress')
      .execute();

    let updatedCount = 0;
    let fallbackCount = 0;

    for (const trip of activeTrips) {
      const pos = this.latestByTrip.get(trip.id);
      if (!pos) continue;

      const stops = await this.db
        .selectFrom('route_stops')
        .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
        .select(['stops.id', 'stops.name', 'stops.lat', 'stops.lng', 'route_stops.seq'])
        .where('route_stops.route_id', '=', trip.route_id)
        .orderBy('route_stops.seq', 'asc')
        .execute();

      if (stops.length === 0) continue;

      // Pick nearest upcoming stop ahead (or final stop)
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < stops.length; i++) {
        const d = haversineDistanceMeters(pos, stops[i]!);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }
      const nextStop =
        nearestDist < 250 && nearestIdx + 1 < stops.length
          ? stops[nearestIdx + 1]!
          : stops[nearestIdx]!;

      try {
        const etaSeconds = await this.routing.estimateDurationSeconds(pos, {
          lat: nextStop.lat,
          lng: nextStop.lng,
        });
        const eta: LiveEta = {
          tripId: trip.id,
          nextStopId: nextStop.id,
          nextStopName: nextStop.name,
          etaSeconds,
          computedAt: now.toISOString(),
          stale: false,
        };
        this.cachedEtaByTrip.set(trip.id, eta);
        this.realtime.emitTripEta?.(eta);
        updatedCount += 1;
      } catch (err) {
        this.logger.warn({ err, tripId: trip.id }, 'ETA routing call failed; serving cached ETA');
        const prev = this.cachedEtaByTrip.get(trip.id);
        if (prev) {
          const staleEta: LiveEta = { ...prev, stale: true };
          this.cachedEtaByTrip.set(trip.id, staleEta);
          this.realtime.emitTripEta?.(staleEta);
        }
        fallbackCount += 1;
      }
    }

    return { updatedCount, fallbackCount };
  }

  async purgeOldLocationSamples(now: Date = this.nowFn()): Promise<{ deletedCount: number }> {
    const cutoff = new Date(now.getTime() - this.env.LOCATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const res = await this.db
      .deleteFrom('location_samples')
      .where('recorded_at', '<', cutoff)
      .executeTakeFirst();
    return { deletedCount: Number(res.numDeletedRows ?? 0) };
  }

  async autoCompleteElapsedTrips(bufferHours = 4): Promise<{ completedCount: number }> {
    const now = this.nowFn();
    const cutoff = new Date(now.getTime() - bufferHours * 60 * 60 * 1000);
    const rows = await this.db
      .updateTable('trips')
      .set({ status: 'completed', updated_at: now })
      .where('status', 'in', ['scheduled', 'in_progress'])
      .where('departs_at', '<=', cutoff)
      .returning(['id'])
      .execute();

    for (const r of rows) {
      this.latestByTrip.delete(r.id);
      this.cachedEtaByTrip.delete(r.id);
      this.realtime.emitTripStatus?.(r.id, 'completed');
    }
    return { completedCount: rows.length };
  }

  async getPassengerTracking(tripId: string, authUser?: AuthUser, ticketToken?: string) {
    const allowed = await this.canTrackTrip(tripId, authUser, ticketToken);
    if (!allowed) {
      throw new AppError(404, 'NOT_FOUND', 'Tracking not available');
    }

    const trip = await this.db
      .selectFrom('trips')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .innerJoin('operators', 'operators.id', 'trips.operator_id')
      .select([
        'trips.id',
        'trips.route_id',
        'trips.service_date',
        'trips.departs_at',
        'trips.status',
        'routes.name as route_name',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
        'operators.name as operator_name',
      ])
      .where('trips.id', '=', tripId)
      .executeTakeFirst();
    if (!trip) {
      throw new AppError(404, 'NOT_FOUND', 'Trip not found');
    }

    const stops = await this.db
      .selectFrom('route_stops')
      .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
      .select(['stops.id', 'stops.name', 'stops.lat', 'stops.lng', 'route_stops.seq'])
      .where('route_stops.route_id', '=', trip.route_id)
      .orderBy('route_stops.seq', 'asc')
      .execute();

    const latest = this.latestByTrip.get(tripId) ?? null;
    const eta = this.cachedEtaByTrip.get(tripId) ?? null;

    return {
      trip: {
        id: trip.id,
        operatorName: trip.operator_name,
        routeName: trip.route_name,
        busRegNo: trip.bus_reg_no,
        busName: trip.bus_name,
        serviceDate: trip.service_date,
        departsAt: trip.departs_at.toISOString(),
        status: trip.status,
      },
      stops: stops.map((s) => ({
        stopId: s.id,
        name: s.name,
        seq: s.seq,
        lat: s.lat,
        lng: s.lng,
      })),
      latestLocation: latest,
      eta,
      staleAfterSeconds: 60,
    };
  }

  async listOperatorActiveFleet(operatorId: string) {
    const activeTrips = await this.db
      .selectFrom('trips')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .select([
        'trips.id',
        'trips.service_date',
        'trips.departs_at',
        'trips.status',
        'routes.name as route_name',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
      ])
      .where('trips.operator_id', '=', operatorId)
      .where('trips.status', '=', 'in_progress')
      .orderBy('trips.departs_at', 'desc')
      .limit(100)
      .execute();

    return activeTrips.map((t) => ({
      tripId: t.id,
      routeName: t.route_name,
      busRegNo: t.bus_reg_no,
      busName: t.bus_name,
      serviceDate: t.service_date,
      departsAt: t.departs_at.toISOString(),
      status: t.status,
      latestLocation: this.latestByTrip.get(t.id) ?? null,
      eta: this.cachedEtaByTrip.get(t.id) ?? null,
    }));
  }
}
