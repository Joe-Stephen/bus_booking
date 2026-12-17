import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../../db/database.js';

export class OperatorRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async findOperatorMinFare(
    operatorId: string,
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ): Promise<number> {
    const row = await exec
      .selectFrom('operators')
      .select(['min_fare_paise'])
      .where('id', '=', operatorId)
      .executeTakeFirstOrThrow();
    return Number(row.min_fare_paise);
  }

  // --- Stops ---
  async listStops(operatorId: string) {
    return this.db
      .selectFrom('stops')
      .select(['id', 'operator_id', 'name', 'lat', 'lng', 'created_at'])
      .where((eb) => eb.or([eb('operator_id', '=', operatorId), eb('operator_id', 'is', null)]))
      .orderBy('name', 'asc')
      .execute();
  }

  async findAccessibleStopsByIds(
    operatorId: string,
    stopIds: string[],
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ) {
    if (stopIds.length === 0) return [];
    return exec
      .selectFrom('stops')
      .select(['id', 'operator_id', 'name', 'lat', 'lng'])
      .where('id', 'in', stopIds)
      .where((eb) => eb.or([eb('operator_id', '=', operatorId), eb('operator_id', 'is', null)]))
      .execute();
  }

  async createStop(operatorId: string, input: { name: string; lat: number; lng: number }) {
    return this.db
      .insertInto('stops')
      .values({ operator_id: operatorId, name: input.name, lat: input.lat, lng: input.lng })
      .returning(['id', 'operator_id', 'name', 'lat', 'lng', 'created_at'])
      .executeTakeFirstOrThrow();
  }

  async updateOwnStop(
    operatorId: string,
    stopId: string,
    input: { name?: string; lat?: number; lng?: number },
  ) {
    return this.db
      .updateTable('stops')
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.lat !== undefined ? { lat: input.lat } : {}),
        ...(input.lng !== undefined ? { lng: input.lng } : {}),
        updated_at: new Date(),
      })
      .where('id', '=', stopId)
      .where('operator_id', '=', operatorId)
      .returning(['id', 'operator_id', 'name', 'lat', 'lng', 'created_at'])
      .executeTakeFirst();
  }

  // --- Routes + Stops + Stop-to-Stop Fares ---
  async listRoutes(operatorId: string) {
    const routes = await this.db
      .selectFrom('routes')
      .select(['id', 'operator_id', 'name', 'min_fare_paise', 'status', 'created_at'])
      .where('operator_id', '=', operatorId)
      .orderBy('created_at', 'desc')
      .execute();

    if (routes.length === 0) return [];
    const routeIds = routes.map((r) => r.id);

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
          'stops.lat',
          'stops.lng',
        ])
        .where('route_stops.route_id', 'in', routeIds)
        .orderBy('route_stops.seq', 'asc')
        .execute(),
      this.db
        .selectFrom('route_stop_fares')
        .select(['id', 'route_id', 'from_stop_id', 'to_stop_id', 'fare_paise'])
        .where('operator_id', '=', operatorId)
        .where('route_id', 'in', routeIds)
        .execute(),
    ]);

    return routes.map((r) => ({
      ...r,
      stops: routeStops.filter((rs) => rs.route_id === r.id),
      stopFares: stopFares.filter((sf) => sf.route_id === r.id),
    }));
  }

  async findRouteById(
    operatorId: string,
    routeId: string,
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ) {
    const route = await exec
      .selectFrom('routes')
      .select(['id', 'operator_id', 'name', 'min_fare_paise', 'status', 'created_at'])
      .where('id', '=', routeId)
      .where('operator_id', '=', operatorId)
      .executeTakeFirst();

    if (!route) return undefined;

    const [stops, stopFares] = await Promise.all([
      exec
        .selectFrom('route_stops')
        .innerJoin('stops', 'stops.id', 'route_stops.stop_id')
        .select([
          'route_stops.route_id',
          'route_stops.stop_id',
          'route_stops.seq',
          'route_stops.offset_minutes_from_start',
          'stops.name as stop_name',
          'stops.lat',
          'stops.lng',
        ])
        .where('route_stops.route_id', '=', routeId)
        .orderBy('route_stops.seq', 'asc')
        .execute(),
      exec
        .selectFrom('route_stop_fares')
        .select(['id', 'route_id', 'from_stop_id', 'to_stop_id', 'fare_paise'])
        .where('operator_id', '=', operatorId)
        .where('route_id', '=', routeId)
        .execute(),
    ]);

    return { ...route, stops, stopFares };
  }

  // --- Buses ---
  async listBuses(operatorId: string) {
    return this.db
      .selectFrom('buses')
      .select([
        'id',
        'operator_id',
        'reg_no',
        'name',
        'seats_total',
        'qr_token',
        'status',
        'created_at',
      ])
      .where('operator_id', '=', operatorId)
      .orderBy('created_at', 'desc')
      .execute();
  }

  async findBusById(
    operatorId: string,
    busId: string,
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ) {
    return exec
      .selectFrom('buses')
      .select([
        'id',
        'operator_id',
        'reg_no',
        'name',
        'seats_total',
        'qr_token',
        'status',
        'created_at',
      ])
      .where('id', '=', busId)
      .where('operator_id', '=', operatorId)
      .executeTakeFirst();
  }

  async createBus(
    operatorId: string,
    input: { regNo: string; name: string; seatsTotal: number; qrToken: string },
  ) {
    return this.db
      .insertInto('buses')
      .values({
        operator_id: operatorId,
        reg_no: input.regNo,
        name: input.name,
        seats_total: input.seatsTotal,
        qr_token: input.qrToken,
      })
      .returning([
        'id',
        'operator_id',
        'reg_no',
        'name',
        'seats_total',
        'qr_token',
        'status',
        'created_at',
      ])
      .executeTakeFirstOrThrow();
  }

  // --- Drivers & Assignments ---
  async listDrivers(operatorId: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'name', 'phone', 'email', 'role', 'operator_id', 'status', 'created_at'])
      .where('operator_id', '=', operatorId)
      .where('role', '=', 'driver')
      .orderBy('created_at', 'desc')
      .execute();
  }

  async createDriver(
    operatorId: string,
    input: { name: string; phone: string; email: string | null; passwordHash: string },
  ) {
    return this.db
      .insertInto('users')
      .values({
        operator_id: operatorId,
        name: input.name,
        phone: input.phone,
        email: input.email,
        password_hash: input.passwordHash,
        role: 'driver',
      })
      .returning(['id', 'name', 'phone', 'email', 'role', 'operator_id', 'status', 'created_at'])
      .executeTakeFirstOrThrow();
  }

  async updateDriver(
    operatorId: string,
    driverId: string,
    input: { name?: string; status?: 'active' | 'disabled' },
  ) {
    return this.db
      .updateTable('users')
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updated_at: new Date(),
      })
      .where('id', '=', driverId)
      .where('operator_id', '=', operatorId)
      .where('role', '=', 'driver')
      .returning(['id', 'name', 'phone', 'email', 'role', 'operator_id', 'status', 'created_at'])
      .executeTakeFirst();
  }

  async findDriverById(operatorId: string, driverId: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'name', 'phone', 'status'])
      .where('id', '=', driverId)
      .where('operator_id', '=', operatorId)
      .where('role', '=', 'driver')
      .executeTakeFirst();
  }

  async listDriverAssignments(operatorId: string) {
    return this.db
      .selectFrom('driver_assignments')
      .innerJoin('users', 'users.id', 'driver_assignments.driver_user_id')
      .innerJoin('buses', 'buses.id', 'driver_assignments.bus_id')
      .select([
        'driver_assignments.id',
        'driver_assignments.driver_user_id',
        'users.name as driver_name',
        'driver_assignments.bus_id',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
        'driver_assignments.active_from',
        'driver_assignments.active_to',
        'driver_assignments.created_at',
      ])
      .where('driver_assignments.operator_id', '=', operatorId)
      .orderBy('driver_assignments.active_from', 'desc')
      .execute();
  }

  async createDriverAssignment(
    operatorId: string,
    input: { driverUserId: string; busId: string; activeFrom: Date; activeTo: Date | null },
  ) {
    return this.db
      .insertInto('driver_assignments')
      .values({
        operator_id: operatorId,
        driver_user_id: input.driverUserId,
        bus_id: input.busId,
        active_from: input.activeFrom,
        active_to: input.activeTo,
      })
      .returning(['id', 'driver_user_id', 'bus_id', 'active_from', 'active_to', 'created_at'])
      .executeTakeFirstOrThrow();
  }

  // --- Refund Policies ---
  async listRefundPolicies(operatorId: string) {
    return this.db
      .selectFrom('refund_policies')
      .select(['id', 'operator_id', 'name', 'rules', 'is_default', 'created_at'])
      .where('operator_id', '=', operatorId)
      .orderBy('created_at', 'desc')
      .execute();
  }

  // --- Schedules & Trips ---
  async listSchedules(operatorId: string) {
    return this.db
      .selectFrom('schedules')
      .innerJoin('routes', 'routes.id', 'schedules.route_id')
      .innerJoin('buses', 'buses.id', 'schedules.bus_id')
      .select([
        'schedules.id',
        'schedules.operator_id',
        'schedules.route_id',
        'routes.name as route_name',
        'schedules.bus_id',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
        'schedules.departure_time',
        'schedules.days_of_week',
        'schedules.fare_paise',
        'schedules.active_from',
        'schedules.active_to',
        'schedules.status',
        'schedules.created_at',
      ])
      .where('schedules.operator_id', '=', operatorId)
      .orderBy('schedules.created_at', 'desc')
      .execute();
  }

  async findScheduleById(
    operatorId: string,
    scheduleId: string,
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ) {
    return exec
      .selectFrom('schedules')
      .selectAll()
      .where('id', '=', scheduleId)
      .where('operator_id', '=', operatorId)
      .executeTakeFirst();
  }

  async listOperatorTrips(
    operatorId: string,
    filters: { date?: string; routeId?: string; offset: number; limit: number },
  ) {
    let base = this.db
      .selectFrom('trips')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .where('trips.operator_id', '=', operatorId);

    if (filters.date) {
      base = base.where('trips.service_date', '=', filters.date);
    }
    if (filters.routeId) {
      base = base.where('trips.route_id', '=', filters.routeId);
    }

    const [items, countRow] = await Promise.all([
      base
        .select([
          'trips.id',
          'trips.schedule_id',
          'trips.route_id',
          'routes.name as route_name',
          'trips.bus_id',
          'buses.reg_no as bus_reg_no',
          'buses.name as bus_name',
          'trips.driver_user_id',
          'trips.service_date',
          'trips.departs_at',
          'trips.seats_total',
          'trips.seats_available',
          'trips.fare_paise',
          'trips.status',
        ])
        .orderBy('trips.departs_at', 'asc')
        .limit(filters.limit)
        .offset(filters.offset)
        .execute(),
      base.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
    ]);

    return { items, total: Number(countRow.total) };
  }

  async listOperatorBookings(
    operatorId: string,
    filters: { status?: string; tripId?: string; offset: number; limit: number },
  ) {
    let base = this.db
      .selectFrom('bookings as b')
      .innerJoin('trips as t', 't.id', 'b.trip_id')
      .innerJoin('routes as r', 'r.id', 't.route_id')
      .innerJoin('buses as bus', 'bus.id', 't.bus_id')
      .innerJoin('stops as bs', 'bs.id', 'b.boarding_stop_id')
      .innerJoin('stops as as_', 'as_.id', 'b.alighting_stop_id')
      .where('b.operator_id', '=', operatorId);

    if (filters.status) {
      base = base.where('b.status', '=', filters.status as never);
    }
    if (filters.tripId) {
      base = base.where('b.trip_id', '=', filters.tripId);
    }

    const [items, countRow] = await Promise.all([
      base
        .select([
          'b.id',
          'b.trip_id',
          'b.ticket_code',
          'b.passenger_name',
          'b.passenger_phone',
          'b.seats_count',
          'b.amount_paise',
          'b.status',
          'b.created_at',
          't.service_date',
          't.departs_at',
          'r.name as route_name',
          'bus.reg_no as bus_reg_no',
          'bs.name as boarding_stop_name',
          'as_.name as alighting_stop_name',
        ])
        .orderBy('b.created_at', 'desc')
        .limit(filters.limit)
        .offset(filters.offset)
        .execute(),
      base.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
    ]);

    return { items, total: Number(countRow.total) };
  }
}
