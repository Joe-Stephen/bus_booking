import type { Kysely } from 'kysely';
import type { Database } from '../../db/database.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TripsRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async searchPublicTrips(filters: {
    from?: string;
    to?: string;
    date?: string;
    now: Date;
    offset: number;
    limit: number;
  }) {
    let query = this.db
      .selectFrom('trips')
      .innerJoin('operators', 'operators.id', 'trips.operator_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .select([
        'trips.id',
        'trips.route_id',
        'trips.service_date',
        'trips.departs_at',
        'trips.seats_total',
        'trips.seats_available',
        'trips.fare_paise',
        'trips.status',
        'operators.id as operator_id',
        'operators.name as operator_name',
        'operators.slug as operator_slug',
        'operators.min_fare_paise as operator_min_fare_paise',
        'operators.refund_policy_id as operator_refund_policy_id',
        'routes.name as route_name',
        'routes.min_fare_paise as route_min_fare_paise',
        'buses.name as bus_name',
      ])
      .where('operators.status', '=', 'active')
      .where('routes.status', '=', 'active')
      .where('trips.status', '=', 'scheduled')
      .where('trips.departs_at', '>=', filters.now);

    if (filters.date) {
      query = query.where('trips.service_date', '=', filters.date);
    }

    const trips = await query.orderBy('trips.departs_at', 'asc').execute();
    if (trips.length === 0) {
      return { items: [], total: 0 };
    }

    const routeIds = [...new Set(trips.map((t) => t.route_id))];
    const [routeStops, stopFares] = await Promise.all([
      this.db
        .selectFrom('route_stops')
        .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
        .select([
          'route_stops.route_id',
          'route_stops.stop_id',
          'route_stops.seq',
          'route_stops.offset_minutes_from_start',
          'stops.name as stop_name',
        ])
        .where('route_stops.route_id', 'in', routeIds)
        .orderBy('route_stops.seq', 'asc')
        .execute(),
      this.db
        .selectFrom('route_stop_fares')
        .select(['route_id', 'from_stop_id', 'to_stop_id', 'fare_paise'])
        .where('route_id', 'in', routeIds)
        .execute(),
    ]);

    const stopsByRoute = new Map<string, typeof routeStops>();
    for (const rs of routeStops) {
      const arr = stopsByRoute.get(rs.route_id) ?? [];
      arr.push(rs);
      stopsByRoute.set(rs.route_id, arr);
    }

    const fareMap = new Map<string, number>();
    for (const sf of stopFares) {
      fareMap.set(`${sf.route_id}:${sf.from_stop_id}:${sf.to_stop_id}`, Number(sf.fare_paise));
    }

    const matchesStop = (stop: { stop_id: string; stop_name: string }, term: string) => {
      if (UUID_REGEX.test(term)) {
        return stop.stop_id.toLowerCase() === term.toLowerCase();
      }
      return stop.stop_name.toLowerCase().includes(term.toLowerCase());
    };

    const matched: Array<{
      id: string;
      operatorName: string;
      operatorSlug: string;
      routeId: string;
      routeName: string;
      busName: string;
      serviceDate: string;
      departsAt: string;
      boardingDepartsAt: string;
      boardingStop: { stopId: string; name: string; seq: number } | null;
      alightingStop: { stopId: string; name: string; seq: number } | null;
      seatsTotal: number;
      seatsAvailable: number;
      farePaise: number;
      status: string;
    }> = [];

    for (const trip of trips) {
      const stops = stopsByRoute.get(trip.route_id) ?? [];
      const effectiveMinFare = Number(trip.route_min_fare_paise ?? trip.operator_min_fare_paise);

      let fromStop = stops[0];
      let toStop = stops[stops.length - 1];

      if (filters.from || filters.to) {
        const fromCandidates = filters.from
          ? stops.filter((s) => matchesStop(s, filters.from!))
          : stops.slice(0, 1);
        const toCandidates = filters.to
          ? stops.filter((s) => matchesStop(s, filters.to!))
          : stops.slice(-1);

        let pair: { from: (typeof stops)[number]; to: (typeof stops)[number] } | undefined;
        for (const f of fromCandidates) {
          for (const t of toCandidates) {
            if (f.seq < t.seq) {
              pair = { from: f, to: t };
              break;
            }
          }
          if (pair) break;
        }
        if (!pair) continue;
        fromStop = pair.from;
        toStop = pair.to;
      }

      const rawFare =
        fromStop && toStop
          ? (fareMap.get(`${trip.route_id}:${fromStop.stop_id}:${toStop.stop_id}`) ??
            Number(trip.fare_paise))
          : Number(trip.fare_paise);

      const farePaise = Math.max(rawFare, effectiveMinFare);
      const boardingDepartsAt = fromStop
        ? new Date(trip.departs_at.getTime() + fromStop.offset_minutes_from_start * 60_000)
        : trip.departs_at;

      matched.push({
        id: trip.id,
        operatorName: trip.operator_name,
        operatorSlug: trip.operator_slug,
        routeId: trip.route_id,
        routeName: trip.route_name,
        busName: trip.bus_name,
        serviceDate: trip.service_date,
        departsAt: trip.departs_at.toISOString(),
        boardingDepartsAt: boardingDepartsAt.toISOString(),
        boardingStop: fromStop
          ? { stopId: fromStop.stop_id, name: fromStop.stop_name, seq: fromStop.seq }
          : null,
        alightingStop: toStop
          ? { stopId: toStop.stop_id, name: toStop.stop_name, seq: toStop.seq }
          : null,
        seatsTotal: trip.seats_total,
        seatsAvailable: trip.seats_available,
        farePaise,
        status: trip.status,
      });
    }

    const total = matched.length;
    const items = matched.slice(filters.offset, filters.offset + filters.limit);
    return { items, total };
  }

  async findPublicTripById(tripId: string) {
    const trip = await this.db
      .selectFrom('trips')
      .innerJoin('operators', 'operators.id', 'trips.operator_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .select([
        'trips.id',
        'trips.route_id',
        'trips.service_date',
        'trips.departs_at',
        'trips.seats_total',
        'trips.seats_available',
        'trips.fare_paise',
        'trips.status',
        'operators.id as operator_id',
        'operators.name as operator_name',
        'operators.slug as operator_slug',
        'operators.min_fare_paise as operator_min_fare_paise',
        'operators.refund_policy_id as operator_refund_policy_id',
        'routes.name as route_name',
        'routes.min_fare_paise as route_min_fare_paise',
        'buses.name as bus_name',
      ])
      .where('trips.id', '=', tripId)
      .where('operators.status', '=', 'active')
      .executeTakeFirst();

    if (!trip) return undefined;

    const [stops, stopFares, policy] = await Promise.all([
      this.db
        .selectFrom('route_stops')
        .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
        .select([
          'route_stops.stop_id',
          'route_stops.seq',
          'route_stops.offset_minutes_from_start',
          'stops.name',
          'stops.lat',
          'stops.lng',
        ])
        .where('route_stops.route_id', '=', trip.route_id)
        .orderBy('route_stops.seq', 'asc')
        .execute(),
      this.db
        .selectFrom('route_stop_fares')
        .select(['from_stop_id', 'to_stop_id', 'fare_paise'])
        .where('route_id', '=', trip.route_id)
        .execute(),
      trip.operator_refund_policy_id
        ? this.db
            .selectFrom('refund_policies')
            .select(['name', 'rules'])
            .where('id', '=', trip.operator_refund_policy_id)
            .executeTakeFirst()
        : this.db
            .selectFrom('refund_policies')
            .select(['name', 'rules'])
            .where('operator_id', '=', trip.operator_id)
            .where('is_default', '=', true)
            .executeTakeFirst(),
    ]);

    const effectiveMinFare = Number(trip.route_min_fare_paise ?? trip.operator_min_fare_paise);
    const fareMap = new Map<string, number>();
    for (const sf of stopFares) {
      fareMap.set(`${sf.from_stop_id}:${sf.to_stop_id}`, Number(sf.fare_paise));
    }

    const pairFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }> = [];
    for (let i = 0; i < stops.length; i++) {
      for (let j = i + 1; j < stops.length; j++) {
        const from = stops[i];
        const to = stops[j];
        if (!from || !to) continue;
        const explicit = fareMap.get(`${from.stop_id}:${to.stop_id}`);
        pairFares.push({
          fromStopId: from.stop_id,
          toStopId: to.stop_id,
          farePaise: Math.max(explicit ?? Number(trip.fare_paise), effectiveMinFare),
        });
      }
    }

    return {
      id: trip.id,
      operatorName: trip.operator_name,
      operatorSlug: trip.operator_slug,
      routeId: trip.route_id,
      routeName: trip.route_name,
      busName: trip.bus_name,
      serviceDate: trip.service_date,
      departsAt: trip.departs_at.toISOString(),
      seatsTotal: trip.seats_total,
      seatsAvailable: trip.seats_available,
      baseFarePaise: Math.max(Number(trip.fare_paise), effectiveMinFare),
      minFarePaise: effectiveMinFare,
      status: trip.status,
      stops: stops.map((s) => ({
        stopId: s.stop_id,
        name: s.name,
        lat: s.lat,
        lng: s.lng,
        seq: s.seq,
        offsetMinutesFromStart: s.offset_minutes_from_start,
        estimatedAt: new Date(
          trip.departs_at.getTime() + s.offset_minutes_from_start * 60_000,
        ).toISOString(),
      })),
      stopFares: pairFares,
      refundPolicy: policy ? { name: policy.name, rules: policy.rules } : null,
    };
  }
}
