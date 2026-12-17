import type { RefundRule } from '@bus-booking/shared';
import { TRIP_GENERATION_WINDOW_DAYS } from '@bus-booking/shared';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/database.js';
import { generateSignedQrToken, hashOpaqueToken, hashPassword } from '../../lib/crypto.js';
import { AppError, isPgUniqueViolation } from '../../lib/errors.js';
import {
  addDaysToDateString,
  getIstDayOfWeek,
  istDateAndTimeToUtc,
  toIstDateString,
} from '../../lib/ist.js';
import type { AuditService } from '../audit/service.js';
import { maskPhone } from '../../lib/pii.js';
import { OperatorRepository } from './repository.js';
import type {
  CreateBusInput,
  CreateDriverAssignmentInput,
  CreateDriverInput,
  CreateRefundPolicyInput,
  CreateRouteInput,
  CreateScheduleInput,
  CreateStopInput,
  UpdateBusInput,
  UpdateDriverInput,
  UpdateRefundPolicyInput,
  UpdateRouteInput,
  UpdateScheduleInput,
  UpdateStopInput,
} from './schemas.js';

function validateStopsAndFares(
  stops: Array<{ stopId: string; seq: number; offsetMinutesFromStart: number }>,
  stopFares: Array<{ fromStopId: string; toStopId: string; farePaise: number }>,
  effectiveMinFarePaise: number,
): void {
  const sortedStops = [...stops].sort((a, b) => a.seq - b.seq);
  const seqByStop = new Map<string, number>();

  for (let i = 0; i < sortedStops.length; i++) {
    const item = sortedStops[i];
    if (!item) continue;
    if (item.seq !== i + 1) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Stop sequences must start at 1 and be contiguous',
      );
    }
    if (i === 0 && item.offsetMinutesFromStart !== 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'First stop must have offsetMinutesFromStart = 0',
      );
    }
    const prev = sortedStops[i - 1];
    if (prev && item.offsetMinutesFromStart < prev.offsetMinutesFromStart) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Stop offsetMinutesFromStart must be non-decreasing along the route',
      );
    }
    if (seqByStop.has(item.stopId)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Duplicate stopId in route stops');
    }
    seqByStop.set(item.stopId, item.seq);
  }

  const seenPairs = new Set<string>();
  for (const fare of stopFares) {
    const fromSeq = seqByStop.get(fare.fromStopId);
    const toSeq = seqByStop.get(fare.toStopId);
    if (fromSeq === undefined || toSeq === undefined) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Stop fare references a stop not on this route');
    }
    if (fromSeq >= toSeq) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Stop fare fromStopId must precede toStopId along the route',
      );
    }
    const pairKey = `${fare.fromStopId}:${fare.toStopId}`;
    if (seenPairs.has(pairKey)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Duplicate stop-to-stop fare pair');
    }
    seenPairs.add(pairKey);

    if (fare.farePaise < effectiveMinFarePaise) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Stop-to-stop fare (${fare.farePaise} paise) cannot be below minimum fare (${effectiveMinFarePaise} paise)`,
      );
    }
  }
}

export class OperatorService {
  private readonly db: Kysely<Database>;
  private readonly repo: OperatorRepository;
  private readonly audit: AuditService;
  private readonly qrSecret: string;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    repo: OperatorRepository;
    audit: AuditService;
    qrSecret?: string;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.audit = deps.audit;
    this.qrSecret = deps.qrSecret ?? 'dev-qr-secret-fallback';
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  // --- Stops ---
  async listStops(operatorId: string) {
    const rows = await this.repo.listStops(operatorId);
    return rows.map((s) => ({
      id: s.id,
      operatorId: s.operator_id,
      shared: s.operator_id === null,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      createdAt: s.created_at.toISOString(),
    }));
  }

  async createStop(operatorId: string, input: CreateStopInput) {
    const s = await this.repo.createStop(operatorId, input);
    return {
      id: s.id,
      operatorId: s.operator_id,
      shared: false,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      createdAt: s.created_at.toISOString(),
    };
  }

  async updateStop(operatorId: string, stopId: string, input: UpdateStopInput) {
    const s = await this.repo.updateOwnStop(operatorId, stopId, input);
    if (!s) {
      throw new AppError(404, 'NOT_FOUND', 'Stop not found');
    }
    return {
      id: s.id,
      operatorId: s.operator_id,
      shared: false,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      createdAt: s.created_at.toISOString(),
    };
  }

  // --- Routes + Integrated Stops + Stop-to-Stop Fares ---
  private serializeRoute(r: NonNullable<Awaited<ReturnType<OperatorRepository['findRouteById']>>>) {
    return {
      id: r.id,
      operatorId: r.operator_id,
      name: r.name,
      minFarePaise: r.min_fare_paise !== null ? Number(r.min_fare_paise) : null,
      status: r.status,
      createdAt: r.created_at.toISOString(),
      stops: r.stops.map((s) => ({
        stopId: s.stop_id,
        name: s.stop_name,
        lat: s.lat,
        lng: s.lng,
        seq: s.seq,
        offsetMinutesFromStart: s.offset_minutes_from_start,
      })),
      stopFares: r.stopFares.map((sf) => ({
        id: sf.id,
        fromStopId: sf.from_stop_id,
        toStopId: sf.to_stop_id,
        farePaise: Number(sf.fare_paise),
      })),
    };
  }

  async listRoutes(operatorId: string) {
    const routes = await this.repo.listRoutes(operatorId);
    return routes.map((r) => this.serializeRoute(r));
  }

  async getRoute(operatorId: string, routeId: string) {
    const route = await this.repo.findRouteById(operatorId, routeId);
    if (!route) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found');
    }
    return this.serializeRoute(route);
  }

  async createRoute(operatorId: string, input: CreateRouteInput) {
    const operatorMinFare = await this.repo.findOperatorMinFare(operatorId);
    const effectiveMinFare = input.minFarePaise ?? operatorMinFare;
    validateStopsAndFares(input.stops, input.stopFares, effectiveMinFare);

    const stopIds = [...new Set(input.stops.map((s) => s.stopId))];
    const accessibleStops = await this.repo.findAccessibleStopsByIds(operatorId, stopIds);
    if (accessibleStops.length !== stopIds.length) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'One or more stopIds are invalid for this operator',
      );
    }

    const createdId = await this.db.transaction().execute(async (trx) => {
      const route = await trx
        .insertInto('routes')
        .values({
          operator_id: operatorId,
          name: input.name,
          min_fare_paise:
            input.minFarePaise !== undefined && input.minFarePaise !== null
              ? String(input.minFarePaise)
              : null,
          status: input.status ?? 'active',
        })
        .returning(['id'])
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('route_stops')
        .values(
          input.stops.map((s) => ({
            route_id: route.id,
            stop_id: s.stopId,
            seq: s.seq,
            offset_minutes_from_start: s.offsetMinutesFromStart,
          })),
        )
        .execute();

      if (input.stopFares.length > 0) {
        await trx
          .insertInto('route_stop_fares')
          .values(
            input.stopFares.map((sf) => ({
              operator_id: operatorId,
              route_id: route.id,
              from_stop_id: sf.fromStopId,
              to_stop_id: sf.toStopId,
              fare_paise: String(sf.farePaise),
            })),
          )
          .execute();
      }

      return route.id;
    });

    return this.getRoute(operatorId, createdId);
  }

  async updateRoute(operatorId: string, routeId: string, input: UpdateRouteInput) {
    await this.db.transaction().execute(async (trx) => {
      const existing = await this.repo.findRouteById(operatorId, routeId, trx);
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Route not found');
      }

      const operatorMinFare = await this.repo.findOperatorMinFare(operatorId, trx);
      const nextRouteMinFare =
        input.minFarePaise !== undefined
          ? input.minFarePaise
          : existing.min_fare_paise !== null
            ? Number(existing.min_fare_paise)
            : null;
      const effectiveMinFare = nextRouteMinFare ?? operatorMinFare;

      const nextStops =
        input.stops ??
        existing.stops.map((s) => ({
          stopId: s.stop_id,
          seq: s.seq,
          offsetMinutesFromStart: s.offset_minutes_from_start,
        }));
      const nextFares =
        input.stopFares ??
        existing.stopFares.map((sf) => ({
          fromStopId: sf.from_stop_id,
          toStopId: sf.to_stop_id,
          farePaise: Number(sf.fare_paise),
        }));

      validateStopsAndFares(nextStops, nextFares, effectiveMinFare);

      if (input.stops) {
        const stopIds = [...new Set(input.stops.map((s) => s.stopId))];
        const accessibleStops = await this.repo.findAccessibleStopsByIds(operatorId, stopIds, trx);
        if (accessibleStops.length !== stopIds.length) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'One or more stopIds are invalid for this operator',
          );
        }
      }

      await trx
        .updateTable('routes')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.minFarePaise !== undefined
            ? { min_fare_paise: input.minFarePaise !== null ? String(input.minFarePaise) : null }
            : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updated_at: new Date(),
        })
        .where('id', '=', routeId)
        .where('operator_id', '=', operatorId)
        .execute();

      if (input.stops) {
        await trx.deleteFrom('route_stops').where('route_id', '=', routeId).execute();
        await trx
          .insertInto('route_stops')
          .values(
            input.stops.map((s) => ({
              route_id: routeId,
              stop_id: s.stopId,
              seq: s.seq,
              offset_minutes_from_start: s.offsetMinutesFromStart,
            })),
          )
          .execute();
      }

      if (input.stopFares !== undefined) {
        await trx
          .deleteFrom('route_stop_fares')
          .where('route_id', '=', routeId)
          .where('operator_id', '=', operatorId)
          .execute();
        if (input.stopFares.length > 0) {
          await trx
            .insertInto('route_stop_fares')
            .values(
              input.stopFares.map((sf) => ({
                operator_id: operatorId,
                route_id: routeId,
                from_stop_id: sf.fromStopId,
                to_stop_id: sf.toStopId,
                fare_paise: String(sf.farePaise),
              })),
            )
            .execute();
        }
      }
    });

    return this.getRoute(operatorId, routeId);
  }

  // --- Buses ---
  async listBuses(operatorId: string) {
    const rows = await this.repo.listBuses(operatorId);
    return rows.map((b) => ({
      id: b.id,
      operatorId: b.operator_id,
      regNo: b.reg_no,
      name: b.name,
      seatsTotal: b.seats_total,
      qrToken: b.qr_token,
      status: b.status,
      createdAt: b.created_at.toISOString(),
    }));
  }

  async createBus(operatorId: string, input: CreateBusInput) {
    try {
      const qrToken = generateSignedQrToken(this.qrSecret);
      const tokenHash = hashOpaqueToken(qrToken);
      const b = await this.db.transaction().execute(async (trx) => {
        const bus = await trx
          .insertInto('buses')
          .values({
            operator_id: operatorId,
            reg_no: input.regNo,
            name: input.name,
            seats_total: input.seatsTotal,
            qr_token: qrToken,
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

        await trx
          .insertInto('qr_tokens')
          .values({
            operator_id: operatorId,
            target_type: 'bus',
            bus_id: bus.id,
            route_id: null,
            token_hash: tokenHash,
            token_value: qrToken,
          })
          .execute();

        return bus;
      });
      return {
        id: b.id,
        operatorId: b.operator_id,
        regNo: b.reg_no,
        name: b.name,
        seatsTotal: b.seats_total,
        qrToken: b.qr_token,
        status: b.status,
        createdAt: b.created_at.toISOString(),
      };
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new AppError(409, 'CONFLICT', 'A bus with that registration number already exists');
      }
      throw error;
    }
  }

  async updateBus(operatorId: string, busId: string, input: UpdateBusInput) {
    const now = this.nowFn();
    const updated = await this.db.transaction().execute(async (trx) => {
      const bus = await this.repo.findBusById(operatorId, busId, trx);
      if (!bus) {
        throw new AppError(404, 'NOT_FOUND', 'Bus not found');
      }

      const nextBus = await trx
        .updateTable('buses')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.seatsTotal !== undefined ? { seats_total: input.seatsTotal } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updated_at: now,
        })
        .where('id', '=', busId)
        .where('operator_id', '=', operatorId)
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

      // Edit rule: bus capacity changes affect ONLY future trips with ZERO bookings (seats_available = seats_total)
      if (input.seatsTotal !== undefined && input.seatsTotal !== bus.seats_total) {
        await trx
          .updateTable('trips')
          .set({
            seats_total: input.seatsTotal,
            seats_available: input.seatsTotal,
            updated_at: now,
          })
          .where('operator_id', '=', operatorId)
          .where('bus_id', '=', busId)
          .where('status', '=', 'scheduled')
          .where('departs_at', '>', now)
          .whereRef('seats_available', '=', 'seats_total')
          .execute();
      }

      return nextBus;
    });

    return {
      id: updated.id,
      operatorId: updated.operator_id,
      regNo: updated.reg_no,
      name: updated.name,
      seatsTotal: updated.seats_total,
      qrToken: updated.qr_token,
      status: updated.status,
      createdAt: updated.created_at.toISOString(),
    };
  }

  // --- Drivers & Assignments ---
  async listDrivers(operatorId: string) {
    const rows = await this.repo.listDrivers(operatorId);
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      phone: d.phone,
      email: d.email,
      role: d.role,
      operatorId: d.operator_id,
      status: d.status,
      createdAt: d.created_at.toISOString(),
    }));
  }

  async createDriver(operatorId: string, actorUserId: string, input: CreateDriverInput) {
    const passwordHash = await hashPassword(input.password);
    try {
      const driver = await this.repo.createDriver(operatorId, {
        name: input.name,
        phone: input.phone,
        email: input.email ?? null,
        passwordHash,
      });
      await this.audit.record({
        actorUserId,
        action: 'driver.created',
        entity: 'user',
        entityId: driver.id,
        meta: { operatorId },
      });
      return {
        id: driver.id,
        name: driver.name,
        phone: driver.phone,
        email: driver.email,
        role: driver.role,
        operatorId: driver.operator_id,
        status: driver.status,
        createdAt: driver.created_at.toISOString(),
      };
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new AppError(409, 'CONFLICT', 'Driver phone or email already exists');
      }
      throw error;
    }
  }

  async updateDriver(operatorId: string, driverId: string, input: UpdateDriverInput) {
    const driver = await this.repo.updateDriver(operatorId, driverId, input);
    if (!driver) {
      throw new AppError(404, 'NOT_FOUND', 'Driver not found');
    }
    return {
      id: driver.id,
      name: driver.name,
      phone: driver.phone,
      email: driver.email,
      role: driver.role,
      operatorId: driver.operator_id,
      status: driver.status,
      createdAt: driver.created_at.toISOString(),
    };
  }

  async listDriverAssignments(operatorId: string) {
    const rows = await this.repo.listDriverAssignments(operatorId);
    return rows.map((a) => ({
      id: a.id,
      driverUserId: a.driver_user_id,
      driverName: a.driver_name,
      busId: a.bus_id,
      busRegNo: a.bus_reg_no,
      busName: a.bus_name,
      activeFrom: a.active_from.toISOString(),
      activeTo: a.active_to ? a.active_to.toISOString() : null,
      createdAt: a.created_at.toISOString(),
    }));
  }

  async createDriverAssignment(operatorId: string, input: CreateDriverAssignmentInput) {
    const activeFrom = new Date(input.activeFrom);
    const activeTo = input.activeTo ? new Date(input.activeTo) : null;
    if (activeTo && activeTo <= activeFrom) {
      throw new AppError(400, 'VALIDATION_ERROR', 'activeTo must be after activeFrom');
    }

    const [driver, bus] = await Promise.all([
      this.repo.findDriverById(operatorId, input.driverUserId),
      this.repo.findBusById(operatorId, input.busId),
    ]);
    if (!driver) {
      throw new AppError(404, 'NOT_FOUND', 'Driver not found for this operator');
    }
    if (!bus) {
      throw new AppError(404, 'NOT_FOUND', 'Bus not found for this operator');
    }

    const row = await this.repo.createDriverAssignment(operatorId, {
      driverUserId: input.driverUserId,
      busId: input.busId,
      activeFrom,
      activeTo,
    });
    return {
      id: row.id,
      driverUserId: row.driver_user_id,
      busId: row.bus_id,
      activeFrom: row.active_from.toISOString(),
      activeTo: row.active_to ? row.active_to.toISOString() : null,
      createdAt: row.created_at.toISOString(),
    };
  }

  // --- Refund Policies ---
  async listRefundPolicies(operatorId: string) {
    const rows = await this.repo.listRefundPolicies(operatorId);
    return rows.map((p) => ({
      id: p.id,
      operatorId: p.operator_id,
      name: p.name,
      rules: p.rules,
      isDefault: p.is_default,
      createdAt: p.created_at.toISOString(),
    }));
  }

  async createRefundPolicy(
    operatorId: string,
    actorUserId: string,
    input: CreateRefundPolicyInput,
  ) {
    const created = await this.db.transaction().execute(async (trx) => {
      if (input.isDefault) {
        await trx
          .updateTable('refund_policies')
          .set({ is_default: false, updated_at: new Date() })
          .where('operator_id', '=', operatorId)
          .where('is_default', '=', true)
          .execute();
      }

      const policy = await trx
        .insertInto('refund_policies')
        .values({
          operator_id: operatorId,
          name: input.name,
          rules: sql`${JSON.stringify(input.rules)}::jsonb` as unknown as RefundRule[],
          is_default: input.isDefault,
        })
        .returning(['id', 'operator_id', 'name', 'rules', 'is_default', 'created_at'])
        .executeTakeFirstOrThrow();

      if (input.isDefault) {
        await trx
          .updateTable('operators')
          .set({ refund_policy_id: policy.id, updated_at: new Date() })
          .where('id', '=', operatorId)
          .execute();
      }

      await this.audit.record(
        {
          actorUserId,
          action: 'refund_policy.created',
          entity: 'refund_policy',
          entityId: policy.id,
          meta: { operatorId, isDefault: input.isDefault },
        },
        trx,
      );

      return policy;
    });

    return {
      id: created.id,
      operatorId: created.operator_id,
      name: created.name,
      rules: created.rules,
      isDefault: created.is_default,
      createdAt: created.created_at.toISOString(),
    };
  }

  async updateRefundPolicy(
    operatorId: string,
    policyId: string,
    actorUserId: string,
    input: UpdateRefundPolicyInput,
  ) {
    const updated = await this.db.transaction().execute(async (trx) => {
      const existing = await trx
        .selectFrom('refund_policies')
        .selectAll()
        .where('id', '=', policyId)
        .where('operator_id', '=', operatorId)
        .executeTakeFirst();

      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Refund policy not found');
      }

      if (input.isDefault === true) {
        await trx
          .updateTable('refund_policies')
          .set({ is_default: false, updated_at: new Date() })
          .where('operator_id', '=', operatorId)
          .where('is_default', '=', true)
          .where('id', '<>', policyId)
          .execute();
      }

      const policy = await trx
        .updateTable('refund_policies')
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.rules !== undefined
            ? { rules: sql`${JSON.stringify(input.rules)}::jsonb` as unknown as RefundRule[] }
            : {}),
          ...(input.isDefault !== undefined ? { is_default: input.isDefault } : {}),
          updated_at: new Date(),
        })
        .where('id', '=', policyId)
        .where('operator_id', '=', operatorId)
        .returning(['id', 'operator_id', 'name', 'rules', 'is_default', 'created_at'])
        .executeTakeFirstOrThrow();

      if (input.isDefault === true) {
        await trx
          .updateTable('operators')
          .set({ refund_policy_id: policy.id, updated_at: new Date() })
          .where('id', '=', operatorId)
          .execute();
      }

      await this.audit.record(
        {
          actorUserId,
          action: 'refund_policy.updated',
          entity: 'refund_policy',
          entityId: policy.id,
          meta: { operatorId, isDefault: policy.is_default },
        },
        trx,
      );

      return policy;
    });

    return {
      id: updated.id,
      operatorId: updated.operator_id,
      name: updated.name,
      rules: updated.rules,
      isDefault: updated.is_default,
      createdAt: updated.created_at.toISOString(),
    };
  }

  // --- Schedules & Edit Rule ---
  async listSchedules(operatorId: string) {
    const rows = await this.repo.listSchedules(operatorId);
    return rows.map((s) => ({
      id: s.id,
      operatorId: s.operator_id,
      routeId: s.route_id,
      routeName: s.route_name,
      busId: s.bus_id,
      busRegNo: s.bus_reg_no,
      busName: s.bus_name,
      departureTime: s.departure_time,
      daysOfWeek: s.days_of_week,
      farePaise: Number(s.fare_paise),
      activeFrom: s.active_from,
      activeTo: s.active_to,
      status: s.status,
      createdAt: s.created_at.toISOString(),
    }));
  }

  async createSchedule(operatorId: string, input: CreateScheduleInput) {
    if (input.activeTo && input.activeTo < input.activeFrom) {
      throw new AppError(400, 'VALIDATION_ERROR', 'activeTo cannot be before activeFrom');
    }

    const [route, bus, operatorMinFare] = await Promise.all([
      this.repo.findRouteById(operatorId, input.routeId),
      this.repo.findBusById(operatorId, input.busId),
      this.repo.findOperatorMinFare(operatorId),
    ]);
    if (!route) {
      throw new AppError(404, 'NOT_FOUND', 'Route not found for this operator');
    }
    if (!bus) {
      throw new AppError(404, 'NOT_FOUND', 'Bus not found for this operator');
    }

    const effectiveMinFare =
      route.min_fare_paise !== null ? Number(route.min_fare_paise) : operatorMinFare;
    if (input.farePaise < effectiveMinFare) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Schedule fare (${input.farePaise} paise) cannot be below minimum fare (${effectiveMinFare} paise)`,
      );
    }

    const created = await this.db
      .insertInto('schedules')
      .values({
        operator_id: operatorId,
        route_id: input.routeId,
        bus_id: input.busId,
        departure_time: input.departureTime,
        days_of_week: input.daysOfWeek,
        fare_paise: String(input.farePaise),
        active_from: input.activeFrom,
        active_to: input.activeTo ?? null,
        status: input.status ?? 'active',
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    if (created.status === 'active') {
      await this.generateTripsForWindow({
        operatorId,
        scheduleId: created.id,
        windowDays: TRIP_GENERATION_WINDOW_DAYS,
      });
    }

    return {
      id: created.id,
      operatorId: created.operator_id,
      routeId: created.route_id,
      busId: created.bus_id,
      departureTime: created.departure_time,
      daysOfWeek: created.days_of_week,
      farePaise: Number(created.fare_paise),
      activeFrom: created.active_from,
      activeTo: created.active_to,
      status: created.status,
      createdAt: created.created_at.toISOString(),
    };
  }

  async updateSchedule(operatorId: string, scheduleId: string, input: UpdateScheduleInput) {
    const now = this.nowFn();
    const updated = await this.db.transaction().execute(async (trx) => {
      const existing = await this.repo.findScheduleById(operatorId, scheduleId, trx);
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', 'Schedule not found');
      }

      const nextActiveFrom = input.activeFrom ?? existing.active_from;
      const nextActiveTo = input.activeTo !== undefined ? input.activeTo : existing.active_to;
      if (nextActiveTo && nextActiveTo < nextActiveFrom) {
        throw new AppError(400, 'VALIDATION_ERROR', 'activeTo cannot be before activeFrom');
      }

      const route = await this.repo.findRouteById(operatorId, existing.route_id, trx);
      const operatorMinFare = await this.repo.findOperatorMinFare(operatorId, trx);
      const effectiveMinFare =
        route && route.min_fare_paise !== null ? Number(route.min_fare_paise) : operatorMinFare;

      if (input.farePaise !== undefined && input.farePaise < effectiveMinFare) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Schedule fare (${input.farePaise} paise) cannot be below minimum fare (${effectiveMinFare} paise)`,
        );
      }

      const nextBusId = input.busId ?? existing.bus_id;
      const bus = await this.repo.findBusById(operatorId, nextBusId, trx);
      if (!bus) {
        throw new AppError(404, 'NOT_FOUND', 'Bus not found for this operator');
      }

      const saved = await trx
        .updateTable('schedules')
        .set({
          ...(input.busId !== undefined ? { bus_id: input.busId } : {}),
          ...(input.departureTime !== undefined ? { departure_time: input.departureTime } : {}),
          ...(input.daysOfWeek !== undefined ? { days_of_week: input.daysOfWeek } : {}),
          ...(input.farePaise !== undefined ? { fare_paise: String(input.farePaise) } : {}),
          ...(input.activeFrom !== undefined ? { active_from: input.activeFrom } : {}),
          ...(input.activeTo !== undefined ? { active_to: input.activeTo } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          updated_at: now,
        })
        .where('id', '=', scheduleId)
        .where('operator_id', '=', operatorId)
        .returningAll()
        .executeTakeFirstOrThrow();

      // Edit rule: affect ONLY future scheduled trips with ZERO bookings (seats_available = seats_total)
      const unbookedFutureTrips = await trx
        .selectFrom('trips')
        .select(['id', 'service_date'])
        .where('operator_id', '=', operatorId)
        .where('schedule_id', '=', scheduleId)
        .where('status', '=', 'scheduled')
        .where('departs_at', '>', now)
        .whereRef('seats_available', '=', 'seats_total')
        .execute();

      for (const trip of unbookedFutureTrips) {
        const matchesDate =
          saved.status === 'active' &&
          trip.service_date >= saved.active_from &&
          (saved.active_to === null || trip.service_date <= saved.active_to) &&
          saved.days_of_week.includes(getIstDayOfWeek(trip.service_date));

        if (!matchesDate) {
          await trx.deleteFrom('trips').where('id', '=', trip.id).execute();
          continue;
        }

        const nextDepartsAt = istDateAndTimeToUtc(trip.service_date, saved.departure_time);
        const driverId = await this.findActiveDriverForBus(
          operatorId,
          saved.bus_id,
          nextDepartsAt,
          trx,
        );

        await trx
          .updateTable('trips')
          .set({
            bus_id: saved.bus_id,
            driver_user_id: driverId,
            departs_at: nextDepartsAt,
            seats_total: bus.seats_total,
            seats_available: bus.seats_total,
            fare_paise: saved.fare_paise,
            updated_at: now,
          })
          .where('id', '=', trip.id)
          .execute();
      }

      return saved;
    });

    if (updated.status === 'active') {
      await this.generateTripsForWindow({
        operatorId,
        scheduleId: updated.id,
        windowDays: TRIP_GENERATION_WINDOW_DAYS,
      });
    }

    return {
      id: updated.id,
      operatorId: updated.operator_id,
      routeId: updated.route_id,
      busId: updated.bus_id,
      departureTime: updated.departure_time,
      daysOfWeek: updated.days_of_week,
      farePaise: Number(updated.fare_paise),
      activeFrom: updated.active_from,
      activeTo: updated.active_to,
      status: updated.status,
      createdAt: updated.created_at.toISOString(),
    };
  }

  private async findActiveDriverForBus(
    operatorId: string,
    busId: string,
    atTime: Date,
    exec: Kysely<Database> | Transaction<Database> = this.db,
  ): Promise<string | null> {
    const row = await exec
      .selectFrom('driver_assignments')
      .select(['driver_user_id'])
      .where('operator_id', '=', operatorId)
      .where('bus_id', '=', busId)
      .where('active_from', '<=', atTime)
      .where((eb) => eb.or([eb('active_to', 'is', null), eb('active_to', '>', atTime)]))
      .orderBy('active_from', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.driver_user_id ?? null;
  }

  // --- Trip Generation (Idempotent over 30-day rolling window in Asia/Kolkata) ---
  async generateTripsForWindow(options?: {
    operatorId?: string;
    scheduleId?: string;
    windowDays?: number;
    now?: Date;
  }): Promise<{ generatedCount: number }> {
    const now = options?.now ?? this.nowFn();
    const windowDays = options?.windowDays ?? TRIP_GENERATION_WINDOW_DAYS;
    const startDate = toIstDateString(now);

    let query = this.db
      .selectFrom('schedules')
      .innerJoin('buses', 'buses.id', 'schedules.bus_id')
      .innerJoin('routes', 'routes.id', 'schedules.route_id')
      .select([
        'schedules.id',
        'schedules.operator_id',
        'schedules.route_id',
        'schedules.bus_id',
        'schedules.departure_time',
        'schedules.days_of_week',
        'schedules.fare_paise',
        'schedules.active_from',
        'schedules.active_to',
        'buses.seats_total',
      ])
      .where('schedules.status', '=', 'active')
      .where('buses.status', '=', 'active')
      .where('routes.status', '=', 'active');

    if (options?.operatorId) {
      query = query.where('schedules.operator_id', '=', options.operatorId);
    }
    if (options?.scheduleId) {
      query = query.where('schedules.id', '=', options.scheduleId);
    }

    const schedules = await query.execute();
    let generatedCount = 0;

    for (const sched of schedules) {
      for (let dayOffset = 0; dayOffset < windowDays; dayOffset++) {
        const serviceDate = addDaysToDateString(startDate, dayOffset);
        if (serviceDate < sched.active_from) continue;
        if (sched.active_to !== null && serviceDate > sched.active_to) continue;

        const dow = getIstDayOfWeek(serviceDate);
        if (!sched.days_of_week.includes(dow)) continue;

        const departsAt = istDateAndTimeToUtc(serviceDate, sched.departure_time);
        const driverId = await this.findActiveDriverForBus(
          sched.operator_id,
          sched.bus_id,
          departsAt,
        );

        const inserted = await this.db
          .insertInto('trips')
          .values({
            operator_id: sched.operator_id,
            schedule_id: sched.id,
            route_id: sched.route_id,
            bus_id: sched.bus_id,
            driver_user_id: driverId,
            service_date: serviceDate,
            departs_at: departsAt,
            seats_total: sched.seats_total,
            seats_available: sched.seats_total,
            fare_paise: sched.fare_paise,
          })
          .onConflict((oc) => oc.columns(['schedule_id', 'service_date']).doNothing())
          .returning(['id'])
          .executeTakeFirst();

        if (inserted) {
          generatedCount += 1;
        }
      }
    }

    return { generatedCount };
  }

  async listTrips(
    operatorId: string,
    query: { date?: string; routeId?: string; page: number; limit: number },
  ) {
    const offset = (query.page - 1) * query.limit;
    const { items, total } = await this.repo.listOperatorTrips(operatorId, {
      date: query.date,
      routeId: query.routeId,
      offset,
      limit: query.limit,
    });

    return {
      items: items.map((t) => ({
        id: t.id,
        scheduleId: t.schedule_id,
        routeId: t.route_id,
        routeName: t.route_name,
        busId: t.bus_id,
        busRegNo: t.bus_reg_no,
        busName: t.bus_name,
        driverUserId: t.driver_user_id,
        serviceDate: t.service_date,
        departsAt: t.departs_at.toISOString(),
        seatsTotal: t.seats_total,
        seatsAvailable: t.seats_available,
        farePaise: Number(t.fare_paise),
        status: t.status,
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }

  async listBookings(
    operatorId: string,
    query: { status?: string; tripId?: string; page: number; limit: number },
  ) {
    const offset = (query.page - 1) * query.limit;
    const { items, total } = await this.repo.listOperatorBookings(operatorId, {
      status: query.status,
      tripId: query.tripId,
      offset,
      limit: query.limit,
    });

    return {
      items: items.map((b) => ({
        id: b.id,
        tripId: b.trip_id,
        ticketCode: b.ticket_code,
        passengerName: b.passenger_name,
        passengerPhoneMasked: maskPhone(b.passenger_phone),
        seatsCount: b.seats_count,
        amountPaise: Number(b.amount_paise),
        status: b.status,
        serviceDate: b.service_date,
        departsAt: b.departs_at.toISOString(),
        routeName: b.route_name,
        busRegNo: b.bus_reg_no,
        boardingStopName: b.boarding_stop_name,
        alightingStopName: b.alighting_stop_name,
        createdAt: b.created_at.toISOString(),
      })),
      page: query.page,
      limit: query.limit,
      total,
    };
  }
}
