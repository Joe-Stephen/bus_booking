import type { RefundRule } from '@bus-booking/shared';
import { DEFAULT_REFUND_POLICY_RULES } from '@bus-booking/shared';
import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import type { Database } from '../../db/database.js';

export class BookingsRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async findByIdempotencyKey(userId: string, idempotencyKey: string) {
    const group = await this.db
      .selectFrom('booking_groups')
      .selectAll()
      .where('user_id', '=', userId)
      .where('idempotency_key', '=', idempotencyKey)
      .executeTakeFirst();
    if (!group) return undefined;

    const [booking, payment] = await Promise.all([
      this.db
        .selectFrom('bookings')
        .selectAll()
        .where('group_id', '=', group.id)
        .executeTakeFirst(),
      this.db
        .selectFrom('payments')
        .selectAll()
        .where('group_id', '=', group.id)
        .executeTakeFirst(),
    ]);

    if (!booking || !payment) return undefined;
    return { group, booking, payment };
  }

  async loadTripPricingAndPolicy(
    trx: Transaction<Database>,
    tripId: string,
    boardingStopId: string,
    alightingStopId: string,
  ) {
    const trip = await trx
      .selectFrom('trips')
      .innerJoin('operators', 'operators.id', 'trips.operator_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .select([
        'trips.id',
        'trips.operator_id',
        'trips.route_id',
        'trips.departs_at',
        'trips.fare_paise',
        'trips.seats_available',
        'trips.status',
        'operators.status as operator_status',
        'operators.min_fare_paise as operator_min_fare_paise',
        'operators.refund_policy_id',
        'routes.status as route_status',
        'routes.min_fare_paise as route_min_fare_paise',
      ])
      .where('trips.id', '=', tripId)
      .executeTakeFirst();

    if (!trip) return undefined;

    const [routeStops, stopFare, policy] = await Promise.all([
      trx
        .selectFrom('route_stops')
        .select(['stop_id', 'seq'])
        .where('route_id', '=', trip.route_id)
        .where('stop_id', 'in', [boardingStopId, alightingStopId])
        .execute(),
      trx
        .selectFrom('route_stop_fares')
        .select(['fare_paise'])
        .where('route_id', '=', trip.route_id)
        .where('from_stop_id', '=', boardingStopId)
        .where('to_stop_id', '=', alightingStopId)
        .executeTakeFirst(),
      trip.refund_policy_id
        ? trx
            .selectFrom('refund_policies')
            .select(['rules'])
            .where('id', '=', trip.refund_policy_id)
            .where('operator_id', '=', trip.operator_id)
            .executeTakeFirst()
        : Promise.resolve(undefined),
    ]);

    const boarding = routeStops.find((rs) => rs.stop_id === boardingStopId);
    const alighting = routeStops.find((rs) => rs.stop_id === alightingStopId);

    let rulesSnapshot: RefundRule[] = [...DEFAULT_REFUND_POLICY_RULES];
    if (policy?.rules && policy.rules.length > 0) {
      rulesSnapshot = policy.rules;
    } else {
      const defaultPol = await trx
        .selectFrom('refund_policies')
        .select(['rules'])
        .where('operator_id', '=', trip.operator_id)
        .where('is_default', '=', true)
        .executeTakeFirst();
      if (defaultPol?.rules && defaultPol.rules.length > 0) {
        rulesSnapshot = defaultPol.rules;
      }
    }

    return {
      trip,
      boardingSeq: boarding?.seq ?? null,
      alightingSeq: alighting?.seq ?? null,
      explicitPairFarePaise: stopFare ? Number(stopFare.fare_paise) : null,
      rulesSnapshot,
    };
  }

  async atomicDecrementSeats(
    trx: Transaction<Database>,
    tripId: string,
    seatsCount: number,
    now: Date,
  ): Promise<number | null> {
    const updated = await trx
      .updateTable('trips')
      .set({
        seats_available: sql`seats_available - ${seatsCount}`,
        updated_at: now,
      })
      .where('id', '=', tripId)
      .where('status', '=', 'scheduled')
      .where('departs_at', '>', now)
      .where('seats_available', '>=', seatsCount)
      .returning(['seats_available'])
      .executeTakeFirst();

    return updated ? updated.seats_available : null;
  }

  async atomicIncrementSeats(
    trx: Transaction<Database>,
    tripId: string,
    seatsCount: number,
    now: Date,
  ): Promise<number | null> {
    const updated = await trx
      .updateTable('trips')
      .set({
        seats_available: sql`LEAST(seats_total, seats_available + ${seatsCount})`,
        updated_at: now,
      })
      .where('id', '=', tripId)
      .returning(['seats_available'])
      .executeTakeFirst();
    return updated ? updated.seats_available : null;
  }

  async countActiveHoldsForUser(
    trx: Transaction<Database>,
    userId: string,
    now: Date,
  ): Promise<number> {
    const row = await trx
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('booking_groups.user_id', '=', userId)
      .where('bookings.status', 'in', ['held', 'pending_payment'])
      .where('bookings.hold_expires_at', '>', now)
      .executeTakeFirstOrThrow();
    return Number(row.cnt);
  }

  async countActiveHoldsForIp(
    trx: Transaction<Database>,
    clientIp: string,
    now: Date,
  ): Promise<number> {
    const row = await trx
      .selectFrom('bookings')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('created_ip', '=', clientIp)
      .where('status', 'in', ['held', 'pending_payment'])
      .where('hold_expires_at', '>', now)
      .executeTakeFirstOrThrow();
    return Number(row.cnt);
  }

  async insertHeldGroupAndBooking(
    trx: Transaction<Database>,
    input: {
      userId: string;
      operatorId: string;
      tripId: string;
      boardingStopId: string;
      alightingStopId: string;
      passengerName: string;
      passengerPhone: string;
      seatsCount: number;
      totalPaise: number;
      holdExpiresAt: Date;
      refundPolicySnapshot: RefundRule[];
      ticketCode: string;
      ticketToken: string;
      ticketTokenHash: string;
      createdIp: string;
      idempotencyKey: string | null;
    },
  ) {
    const group = await trx
      .insertInto('booking_groups')
      .values({
        user_id: input.userId,
        kind: 'single',
        total_paise: String(input.totalPaise),
        status: 'held',
        idempotency_key: input.idempotencyKey,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    const booking = await trx
      .insertInto('bookings')
      .values({
        group_id: group.id,
        operator_id: input.operatorId,
        trip_id: input.tripId,
        boarding_stop_id: input.boardingStopId,
        alighting_stop_id: input.alightingStopId,
        passenger_name: input.passengerName,
        passenger_phone: input.passengerPhone,
        seats_count: input.seatsCount,
        amount_paise: String(input.totalPaise),
        status: 'held',
        hold_expires_at: input.holdExpiresAt,
        refund_policy_snapshot:
          sql`${JSON.stringify(input.refundPolicySnapshot)}::jsonb` as unknown as RefundRule[],
        ticket_code: input.ticketCode,
        ticket_token: input.ticketToken,
        ticket_token_hash: input.ticketTokenHash,
        created_ip: input.createdIp,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return { group, booking };
  }

  async findBookingDetail(bookingId: string) {
    return this.db
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('operators', 'operators.id', 'bookings.operator_id')
      .innerJoin('stops as bs', 'bs.id', 'bookings.boarding_stop_id')
      .innerJoin('stops as als', 'als.id', 'bookings.alighting_stop_id')
      .leftJoin('payments', 'payments.group_id', 'booking_groups.id')
      .select([
        'bookings.id',
        'bookings.group_id',
        'bookings.operator_id',
        'bookings.trip_id',
        'bookings.boarding_stop_id',
        'bookings.alighting_stop_id',
        'bookings.passenger_name',
        'bookings.passenger_phone',
        'bookings.seats_count',
        'bookings.amount_paise',
        'bookings.status',
        'bookings.hold_expires_at',
        'bookings.refund_policy_snapshot',
        'bookings.ticket_code',
        'bookings.ticket_token',
        'bookings.created_at',
        'booking_groups.user_id',
        'trips.service_date',
        'trips.departs_at',
        'routes.name as route_name',
        'operators.name as operator_name',
        'bs.name as boarding_stop_name',
        'als.name as alighting_stop_name',
        'payments.razorpay_order_id',
        'payments.razorpay_payment_id',
        'payments.status as payment_status',
      ])
      .where('bookings.id', '=', bookingId)
      .executeTakeFirst();
  }

  async listUserBookings(userId: string, offset: number, limit: number) {
    const base = this.db
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('operators', 'operators.id', 'bookings.operator_id')
      .innerJoin('stops as bs', 'bs.id', 'bookings.boarding_stop_id')
      .innerJoin('stops as als', 'als.id', 'bookings.alighting_stop_id')
      .where('booking_groups.user_id', '=', userId);

    const [items, countRow] = await Promise.all([
      base
        .select([
          'bookings.id',
          'bookings.group_id',
          'bookings.trip_id',
          'bookings.seats_count',
          'bookings.amount_paise',
          'bookings.status',
          'bookings.hold_expires_at',
          'bookings.ticket_code',
          'bookings.ticket_token',
          'bookings.created_at',
          'trips.service_date',
          'trips.departs_at',
          'routes.name as route_name',
          'operators.name as operator_name',
          'bs.name as boarding_stop_name',
          'als.name as alighting_stop_name',
        ])
        .orderBy('bookings.created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
      base.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
    ]);

    return { items, total: Number(countRow.total) };
  }
}
