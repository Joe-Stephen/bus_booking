import { randomBytes } from 'node:crypto';
import type { AuthUser } from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/crypto.js';
import { AppError, isPgUniqueViolation } from '../../lib/errors.js';
import { maskPhone } from '../../lib/pii.js';
import type { RazorpayClient } from '../../lib/razorpay.js';
import type { RealtimeBroadcaster } from '../../realtime/socket.js';
import { BookingsRepository } from './repository.js';
import type {
  CreateBookingInput,
  CreateRecurringBookingInput,
  RecurringPreviewInput,
} from './schemas.js';

function generateTicketCode(): string {
  // 8-character uppercase unambiguous code
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    const b = bytes[i] ?? 0;
    out += alphabet[b % alphabet.length];
  }
  return out;
}

export class BookingsService {
  private readonly db: Kysely<Database>;
  private readonly repo: BookingsRepository;
  private readonly razorpay: RazorpayClient;
  private readonly realtime: RealtimeBroadcaster;
  private readonly env: AppEnv;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    repo: BookingsRepository;
    razorpay: RazorpayClient;
    realtime: RealtimeBroadcaster;
    env: AppEnv;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.razorpay = deps.razorpay;
    this.realtime = deps.realtime;
    this.env = deps.env;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  async createBooking(
    user: AuthUser,
    input: CreateBookingInput,
    options?: { idempotencyKey?: string; clientIp?: string },
  ) {
    const idempotencyKey = options?.idempotencyKey;
    const clientIp = options?.clientIp ?? 'unknown';
    const trimmedKey = idempotencyKey?.trim() ? idempotencyKey.trim().slice(0, 128) : null;
    if (trimmedKey) {
      const existing = await this.repo.findByIdempotencyKey(user.id, trimmedKey);
      if (existing) {
        return {
          booking: this.serializeBookingRow(existing.booking),
          razorpayOrder: {
            id: existing.payment.razorpay_order_id,
            amountPaise: Number(existing.payment.amount_paise),
            currency: 'INR',
            keyId: this.env.RAZORPAY_KEY_ID,
          },
        };
      }
    }

    const now = this.nowFn();
    const holdExpiresAt = new Date(now.getTime() + this.env.HOLD_MINUTES * 60 * 1000);
    const ticketCode = generateTicketCode();
    const ticketToken = generateOpaqueToken();
    const ticketTokenHash = hashOpaqueToken(ticketToken);

    let reserved: {
      groupId: string;
      booking: Awaited<ReturnType<BookingsRepository['insertHeldGroupAndBooking']>>['booking'];
      totalPaise: number;
      seatsAvailableAfterHold: number;
    };

    try {
      reserved = await this.db.transaction().execute(async (trx) => {
        const [userHolds, ipHolds] = await Promise.all([
          this.repo.countActiveHoldsForUser(trx, user.id, now),
          this.repo.countActiveHoldsForIp(trx, clientIp, now),
        ]);
        if (userHolds >= this.env.MAX_ACTIVE_HOLDS_PER_USER) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many active unpaid holds for this account; complete or wait for expiry',
          );
        }
        if (ipHolds >= this.env.MAX_ACTIVE_HOLDS_PER_IP) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many active unpaid holds from this IP address',
          );
        }

        const meta = await this.repo.loadTripPricingAndPolicy(
          trx,
          input.tripId,
          input.boardingStopId,
          input.alightingStopId,
        );

        if (!meta) {
          throw new AppError(404, 'NOT_FOUND', 'Trip not found');
        }
        if (meta.trip.operator_status !== 'active' || meta.trip.route_status !== 'active') {
          throw new AppError(400, 'VALIDATION_ERROR', 'Trip is not available for booking');
        }
        if (meta.trip.status !== 'scheduled' || meta.trip.departs_at <= now) {
          throw new AppError(400, 'VALIDATION_ERROR', 'Trip is no longer open for booking');
        }
        if (
          meta.boardingSeq === null ||
          meta.alightingSeq === null ||
          meta.boardingSeq >= meta.alightingSeq
        ) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Invalid boarding/alighting stop pair for this trip route',
          );
        }

        const effectiveMinFare = Number(
          meta.trip.route_min_fare_paise ?? meta.trip.operator_min_fare_paise,
        );
        const unitFarePaise = Math.max(
          meta.explicitPairFarePaise ?? Number(meta.trip.fare_paise),
          effectiveMinFare,
        );
        const totalPaise = unitFarePaise * input.seatsCount;

        const seatsAvailableAfterHold = await this.repo.atomicDecrementSeats(
          trx,
          input.tripId,
          input.seatsCount,
          now,
        );
        if (seatsAvailableAfterHold === null) {
          throw new AppError(409, 'SEATS_UNAVAILABLE', 'Not enough seats available');
        }

        const { group, booking } = await this.repo.insertHeldGroupAndBooking(trx, {
          userId: user.id,
          operatorId: meta.trip.operator_id,
          tripId: input.tripId,
          boardingStopId: input.boardingStopId,
          alightingStopId: input.alightingStopId,
          passengerName: input.passengerName,
          passengerPhone: input.passengerPhone,
          seatsCount: input.seatsCount,
          totalPaise,
          holdExpiresAt,
          refundPolicySnapshot: meta.rulesSnapshot,
          ticketCode,
          ticketToken,
          ticketTokenHash,
          createdIp: clientIp,
          idempotencyKey: trimmedKey,
        });

        return {
          groupId: group.id,
          booking,
          totalPaise,
          seatsAvailableAfterHold,
        };
      });
    } catch (error) {
      if (trimmedKey && isPgUniqueViolation(error)) {
        const existing = await this.repo.findByIdempotencyKey(user.id, trimmedKey);
        if (existing) {
          return {
            booking: this.serializeBookingRow(existing.booking),
            razorpayOrder: {
              id: existing.payment.razorpay_order_id,
              amountPaise: Number(existing.payment.amount_paise),
              currency: 'INR',
              keyId: this.env.RAZORPAY_KEY_ID,
            },
          };
        }
      }
      throw error;
    }

    // Create Razorpay order outside the DB lock; compensate cleanly if provider fails
    let order: Awaited<ReturnType<RazorpayClient['createOrder']>>;
    try {
      order = await this.razorpay.createOrder({
        amountPaise: reserved.totalPaise,
        currency: 'INR',
        receipt: reserved.groupId,
        notes: {
          bookingGroupId: reserved.groupId,
          bookingId: reserved.booking.id,
          tripId: input.tripId,
        },
      });
    } catch (error) {
      const seatsAfterRelease = await this.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('bookings')
          .set({ status: 'failed', updated_at: this.nowFn() })
          .where('id', '=', reserved.booking.id)
          .where('status', '=', 'held')
          .execute();
        await trx
          .updateTable('booking_groups')
          .set({ status: 'failed', updated_at: this.nowFn() })
          .where('id', '=', reserved.groupId)
          .where('status', '=', 'held')
          .execute();
        return this.repo.atomicIncrementSeats(trx, input.tripId, input.seatsCount, this.nowFn());
      });
      if (seatsAfterRelease !== null) {
        this.realtime.emitSeatsUpdate(input.tripId, seatsAfterRelease);
      }
      throw error;
    }

    const updatedBooking = await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('payments')
        .values({
          group_id: reserved.groupId,
          provider: 'razorpay',
          razorpay_order_id: order.id,
          amount_paise: String(reserved.totalPaise),
          status: 'created',
          raw: { orderId: order.id, status: order.status },
        })
        .execute();

      await trx
        .updateTable('booking_groups')
        .set({ status: 'pending_payment', updated_at: this.nowFn() })
        .where('id', '=', reserved.groupId)
        .execute();

      return trx
        .updateTable('bookings')
        .set({ status: 'pending_payment', updated_at: this.nowFn() })
        .where('id', '=', reserved.booking.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    });

    this.logger.info(
      {
        bookingId: updatedBooking.id,
        groupId: reserved.groupId,
        tripId: input.tripId,
        seatsCount: input.seatsCount,
        amountPaise: reserved.totalPaise,
        passengerPhone: maskPhone(input.passengerPhone),
        status: updatedBooking.status,
      },
      'Booking hold created and awaiting payment',
    );

    this.realtime.emitSeatsUpdate(input.tripId, reserved.seatsAvailableAfterHold);

    return {
      booking: this.serializeBookingRow(updatedBooking),
      razorpayOrder: {
        id: order.id,
        amountPaise: reserved.totalPaise,
        currency: 'INR',
        keyId: this.env.RAZORPAY_KEY_ID,
      },
    };
  }

  async previewRecurringBooking(input: RecurringPreviewInput) {
    const now = this.nowFn();
    const meta = await this.repo.loadScheduleTripsForDates(
      this.db,
      input.baseTripId,
      input.dates,
      input.boardingStopId,
      input.alightingStopId,
    );
    if (!meta) {
      throw new AppError(404, 'NOT_FOUND', 'Trip not found');
    }
    if (meta.baseTrip.operator_status !== 'active' || meta.baseTrip.route_status !== 'active') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Route is not active for booking');
    }
    if (
      meta.boardingSeq === null ||
      meta.alightingSeq === null ||
      meta.boardingSeq >= meta.alightingSeq
    ) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid boarding/alighting stop pair for this trip route',
      );
    }

    const effectiveMinFare = Number(
      meta.baseTrip.route_min_fare_paise ?? meta.baseTrip.operator_min_fare_paise,
    );
    const byDate = new Map(meta.trips.map((t) => [t.service_date, t]));

    const dateItems = input.dates.map((date) => {
      const trip = byDate.get(date);
      if (!trip) {
        return {
          date,
          tripId: null as string | null,
          available: false,
          seatsAvailable: 0,
          farePaise: 0,
          reason: 'no_trip_scheduled' as const,
        };
      }
      const unitFare = Math.max(
        meta.explicitPairFarePaise ?? Number(trip.fare_paise),
        effectiveMinFare,
      );
      const totalForDate = unitFare * input.seatsCount;
      if (trip.status !== 'scheduled') {
        return {
          date,
          tripId: trip.id,
          available: false,
          seatsAvailable: trip.seats_available,
          farePaise: totalForDate,
          reason: 'trip_cancelled' as const,
        };
      }
      if (trip.departs_at <= now) {
        return {
          date,
          tripId: trip.id,
          available: false,
          seatsAvailable: trip.seats_available,
          farePaise: totalForDate,
          reason: 'trip_departed' as const,
        };
      }
      if (trip.seats_available < input.seatsCount) {
        return {
          date,
          tripId: trip.id,
          available: false,
          seatsAvailable: trip.seats_available,
          farePaise: totalForDate,
          reason: 'not_enough_seats' as const,
        };
      }
      return {
        date,
        tripId: trip.id,
        available: true,
        seatsAvailable: trip.seats_available,
        farePaise: totalForDate,
      };
    });

    const availableDates = dateItems.filter((d) => d.available).map((d) => d.date);
    const unavailableDates = dateItems
      .filter((d) => !d.available)
      .map((d) => ({ date: d.date, reason: d.reason ?? 'unavailable' }));
    const totalPaise = dateItems
      .filter((d) => d.available)
      .reduce((acc, d) => acc + d.farePaise, 0);

    return {
      scheduleId: meta.baseTrip.schedule_id,
      operatorName: meta.baseTrip.operator_name,
      routeName: meta.baseTrip.route_name,
      dates: dateItems,
      availableDates,
      unavailableDates,
      allAvailable: unavailableDates.length === 0,
      totalPaise,
    };
  }

  async createRecurringBooking(
    user: AuthUser,
    input: CreateRecurringBookingInput,
    options?: { idempotencyKey?: string; clientIp?: string },
  ) {
    const idempotencyKey = options?.idempotencyKey;
    const clientIp = options?.clientIp ?? 'unknown';
    const trimmedKey = idempotencyKey?.trim() ? idempotencyKey.trim().slice(0, 128) : null;
    if (trimmedKey) {
      const existing = await this.repo.findByIdempotencyKey(user.id, trimmedKey);
      if (existing) {
        return {
          group: {
            id: existing.group.id,
            kind: existing.group.kind,
            totalPaise: Number(existing.group.total_paise),
            status: existing.group.status,
          },
          bookings: existing.bookings.map((b) => this.serializeBookingRow(b)),
          razorpayOrder: {
            id: existing.payment.razorpay_order_id,
            amountPaise: Number(existing.payment.amount_paise),
            currency: 'INR',
            keyId: this.env.RAZORPAY_KEY_ID,
          },
        };
      }
    }

    const now = this.nowFn();
    const holdExpiresAt = new Date(now.getTime() + this.env.HOLD_MINUTES * 60 * 1000);

    let reserved: {
      groupId: string;
      groupKind: string;
      groupStatus: string;
      bookings: Array<
        Awaited<
          ReturnType<BookingsRepository['insertHeldRecurringGroupAndBookings']>
        >['bookings'][number]
      >;
      totalPaise: number;
      seatUpdates: Array<{ tripId: string; seatsAvailable: number }>;
    };

    try {
      reserved = await this.db.transaction().execute(async (trx) => {
        const [userHolds, ipHolds] = await Promise.all([
          this.repo.countActiveHoldsForUser(trx, user.id, now),
          this.repo.countActiveHoldsForIp(trx, clientIp, now),
        ]);
        if (userHolds >= this.env.MAX_ACTIVE_HOLDS_PER_USER) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many active unpaid holds for this account; complete or wait for expiry',
          );
        }
        if (ipHolds >= this.env.MAX_ACTIVE_HOLDS_PER_IP) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Too many active unpaid holds from this IP address',
          );
        }

        const meta = await this.repo.loadScheduleTripsForDates(
          trx,
          input.baseTripId,
          input.dates,
          input.boardingStopId,
          input.alightingStopId,
        );
        if (!meta) {
          throw new AppError(404, 'NOT_FOUND', 'Trip not found');
        }
        if (meta.baseTrip.operator_status !== 'active' || meta.baseTrip.route_status !== 'active') {
          throw new AppError(400, 'VALIDATION_ERROR', 'Route is not active for booking');
        }
        if (
          meta.boardingSeq === null ||
          meta.alightingSeq === null ||
          meta.boardingSeq >= meta.alightingSeq
        ) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Invalid boarding/alighting stop pair for this trip route',
          );
        }

        const byDate = new Map(meta.trips.map((t) => [t.service_date, t]));
        const preUnavailable: Array<{ date: string; reason: string }> = [];
        for (const d of input.dates) {
          const trip = byDate.get(d);
          if (!trip) {
            preUnavailable.push({ date: d, reason: 'no_trip_scheduled' });
          } else if (trip.status !== 'scheduled') {
            preUnavailable.push({ date: d, reason: 'trip_cancelled' });
          } else if (trip.departs_at <= now) {
            preUnavailable.push({ date: d, reason: 'trip_departed' });
          }
        }
        if (preUnavailable.length > 0) {
          throw new AppError(
            409,
            'SEATS_UNAVAILABLE',
            'One or more selected dates are unavailable',
            { unavailableDates: preUnavailable },
          );
        }

        // Lock and decrement trips in deterministic trip_id ASC order to prevent deadlocks
        const orderedTrips = [...meta.trips].sort((a, b) => a.id.localeCompare(b.id));
        const effectiveMinFare = Number(
          meta.baseTrip.route_min_fare_paise ?? meta.baseTrip.operator_min_fare_paise,
        );

        const seatUpdates: Array<{ tripId: string; seatsAvailable: number }> = [];
        const failedDates: Array<{ date: string; reason: string }> = [];
        const heldItems: Array<{
          tripId: string;
          amountPaise: number;
          ticketCode: string;
          ticketToken: string;
          ticketTokenHash: string;
        }> = [];

        for (const trip of orderedTrips) {
          const remaining = await this.repo.atomicDecrementSeats(
            trx,
            trip.id,
            input.seatsCount,
            now,
          );
          if (remaining === null) {
            failedDates.push({ date: trip.service_date, reason: 'not_enough_seats' });
          } else {
            seatUpdates.push({ tripId: trip.id, seatsAvailable: remaining });
            const unitFare = Math.max(
              meta.explicitPairFarePaise ?? Number(trip.fare_paise),
              effectiveMinFare,
            );
            const ticketToken = generateOpaqueToken();
            heldItems.push({
              tripId: trip.id,
              amountPaise: unitFare * input.seatsCount,
              ticketCode: generateTicketCode(),
              ticketToken,
              ticketTokenHash: hashOpaqueToken(ticketToken),
            });
          }
        }

        if (failedDates.length > 0) {
          // Throwing rolls back the entire transaction so ZERO seats remain held
          throw new AppError(
            409,
            'SEATS_UNAVAILABLE',
            'Insufficient seats on one or more selected dates',
            { unavailableDates: failedDates },
          );
        }

        const totalPaise = heldItems.reduce((acc, item) => acc + item.amountPaise, 0);
        const { group, bookings } = await this.repo.insertHeldRecurringGroupAndBookings(trx, {
          userId: user.id,
          operatorId: meta.baseTrip.operator_id,
          boardingStopId: input.boardingStopId,
          alightingStopId: input.alightingStopId,
          passengerName: input.passengerName,
          passengerPhone: input.passengerPhone,
          seatsCount: input.seatsCount,
          totalPaise,
          holdExpiresAt,
          refundPolicySnapshot: meta.rulesSnapshot,
          createdIp: clientIp,
          idempotencyKey: trimmedKey,
          items: heldItems,
        });

        return {
          groupId: group.id,
          groupKind: group.kind,
          groupStatus: group.status,
          bookings,
          totalPaise,
          seatUpdates,
        };
      });
    } catch (error) {
      if (trimmedKey && isPgUniqueViolation(error)) {
        const existing = await this.repo.findByIdempotencyKey(user.id, trimmedKey);
        if (existing) {
          return {
            group: {
              id: existing.group.id,
              kind: existing.group.kind,
              totalPaise: Number(existing.group.total_paise),
              status: existing.group.status,
            },
            bookings: existing.bookings.map((b) => this.serializeBookingRow(b)),
            razorpayOrder: {
              id: existing.payment.razorpay_order_id,
              amountPaise: Number(existing.payment.amount_paise),
              currency: 'INR',
              keyId: this.env.RAZORPAY_KEY_ID,
            },
          };
        }
      }
      throw error;
    }

    let order: Awaited<ReturnType<RazorpayClient['createOrder']>>;
    try {
      order = await this.razorpay.createOrder({
        amountPaise: reserved.totalPaise,
        currency: 'INR',
        receipt: reserved.groupId,
        notes: {
          bookingGroupId: reserved.groupId,
          kind: 'recurring',
          datesCount: String(reserved.bookings.length),
        },
      });
    } catch (error) {
      const releasedUpdates = await this.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('bookings')
          .set({ status: 'failed', updated_at: this.nowFn() })
          .where('group_id', '=', reserved.groupId)
          .where('status', '=', 'held')
          .execute();
        await trx
          .updateTable('booking_groups')
          .set({ status: 'failed', updated_at: this.nowFn() })
          .where('id', '=', reserved.groupId)
          .where('status', '=', 'held')
          .execute();
        const updates: Array<{ tripId: string; seatsAvailable: number }> = [];
        for (const s of [...reserved.seatUpdates].sort((a, b) =>
          a.tripId.localeCompare(b.tripId),
        )) {
          const count = await this.repo.atomicIncrementSeats(
            trx,
            s.tripId,
            input.seatsCount,
            this.nowFn(),
          );
          if (count !== null) {
            updates.push({ tripId: s.tripId, seatsAvailable: count });
          }
        }
        return updates;
      });
      for (const u of releasedUpdates) {
        this.realtime.emitSeatsUpdate(u.tripId, u.seatsAvailable);
      }
      throw error;
    }

    const updatedBookings = await this.db.transaction().execute(async (trx) => {
      await trx
        .insertInto('payments')
        .values({
          group_id: reserved.groupId,
          provider: 'razorpay',
          razorpay_order_id: order.id,
          amount_paise: String(reserved.totalPaise),
          status: 'created',
          raw: { orderId: order.id, status: order.status },
        })
        .execute();

      await trx
        .updateTable('booking_groups')
        .set({ status: 'pending_payment', updated_at: this.nowFn() })
        .where('id', '=', reserved.groupId)
        .execute();

      return trx
        .updateTable('bookings')
        .set({ status: 'pending_payment', updated_at: this.nowFn() })
        .where('group_id', '=', reserved.groupId)
        .returningAll()
        .execute();
    });

    for (const u of reserved.seatUpdates) {
      this.realtime.emitSeatsUpdate(u.tripId, u.seatsAvailable);
    }

    return {
      group: {
        id: reserved.groupId,
        kind: reserved.groupKind,
        totalPaise: reserved.totalPaise,
        status: 'pending_payment',
      },
      bookings: updatedBookings.map((b) => this.serializeBookingRow(b)),
      razorpayOrder: {
        id: order.id,
        amountPaise: reserved.totalPaise,
        currency: 'INR',
        keyId: this.env.RAZORPAY_KEY_ID,
      },
    };
  }

  async getBookingGroupById(user: AuthUser, groupId: string) {
    const detail = await this.repo.findBookingGroupDetail(groupId);
    if (!detail || detail.bookings.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Booking group not found');
    }

    const first = detail.bookings[0]!;
    const isOwner = detail.group.user_id === user.id;
    const isOperatorAdmin = user.role === 'operator_admin' && user.operatorId === first.operator_id;
    const isSuperAdmin = user.role === 'super_admin';
    if (!isOwner && !isOperatorAdmin && !isSuperAdmin) {
      throw new AppError(404, 'NOT_FOUND', 'Booking group not found');
    }

    return {
      group: {
        id: detail.group.id,
        kind: detail.group.kind,
        totalPaise: Number(detail.group.total_paise),
        status: detail.group.status,
        operatorName: first.operator_name,
        routeName: first.route_name,
        boardingStopName: first.boarding_stop_name,
        alightingStopName: first.alighting_stop_name,
        razorpayOrderId: detail.payment?.razorpay_order_id ?? null,
        razorpayPaymentId: detail.payment?.razorpay_payment_id ?? null,
        paymentStatus: detail.payment?.status ?? null,
        razorpayKeyId: this.env.RAZORPAY_KEY_ID,
        createdAt: detail.group.created_at.toISOString(),
      },
      bookings: detail.bookings.map((b) => ({
        id: b.id,
        tripId: b.trip_id,
        serviceDate: b.service_date,
        departsAt: b.departs_at.toISOString(),
        seatsCount: b.seats_count,
        amountPaise: Number(b.amount_paise),
        status: b.status,
        holdExpiresAt: b.hold_expires_at.toISOString(),
        ticketCode: b.ticket_code,
        ticketToken: b.ticket_token,
        refund: b.refund_status
          ? {
              amountPaise: Number(b.refund_amount_paise),
              percentApplied: b.refund_percent_applied,
              status: b.refund_status,
            }
          : null,
      })),
    };
  }

  async getBookingById(user: AuthUser, bookingId: string) {
    const row = await this.repo.findBookingDetail(bookingId);
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Booking not found');
    }

    const isOwner = row.user_id === user.id;
    const isOperatorAdmin = user.role === 'operator_admin' && user.operatorId === row.operator_id;
    const isSuperAdmin = user.role === 'super_admin';
    if (!isOwner && !isOperatorAdmin && !isSuperAdmin) {
      throw new AppError(404, 'NOT_FOUND', 'Booking not found');
    }

    return {
      id: row.id,
      groupId: row.group_id,
      operatorId: row.operator_id,
      operatorName: row.operator_name,
      tripId: row.trip_id,
      routeName: row.route_name,
      serviceDate: row.service_date,
      departsAt: row.departs_at.toISOString(),
      boardingStopId: row.boarding_stop_id,
      boardingStopName: row.boarding_stop_name,
      alightingStopId: row.alighting_stop_id,
      alightingStopName: row.alighting_stop_name,
      passengerName: row.passenger_name,
      passengerPhone: row.passenger_phone,
      seatsCount: row.seats_count,
      amountPaise: Number(row.amount_paise),
      status: row.status,
      holdExpiresAt: row.hold_expires_at.toISOString(),
      refundPolicySnapshot: row.refund_policy_snapshot,
      ticketCode: row.ticket_code,
      ticketToken: row.ticket_token,
      razorpayOrderId: row.razorpay_order_id,
      razorpayPaymentId: row.razorpay_payment_id,
      paymentStatus: row.payment_status,
      razorpayKeyId: this.env.RAZORPAY_KEY_ID,
      createdAt: row.created_at.toISOString(),
    };
  }

  async listMyBookings(userId: string, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const { items, total } = await this.repo.listUserBookings(userId, offset, limit);
    return {
      items: items.map((row) => ({
        id: row.id,
        groupId: row.group_id,
        tripId: row.trip_id,
        operatorName: row.operator_name,
        routeName: row.route_name,
        serviceDate: row.service_date,
        departsAt: row.departs_at.toISOString(),
        boardingStopName: row.boarding_stop_name,
        alightingStopName: row.alighting_stop_name,
        seatsCount: row.seats_count,
        amountPaise: Number(row.amount_paise),
        status: row.status,
        holdExpiresAt: row.hold_expires_at.toISOString(),
        ticketCode: row.ticket_code,
        ticketToken: row.ticket_token,
        createdAt: row.created_at.toISOString(),
      })),
      page,
      limit,
      total,
    };
  }

  private serializeBookingRow(row: {
    id: string;
    group_id: string;
    trip_id: string;
    boarding_stop_id: string;
    alighting_stop_id: string;
    passenger_name: string;
    passenger_phone: string;
    seats_count: number;
    amount_paise: string;
    status: string;
    hold_expires_at: Date;
    ticket_code: string;
    ticket_token: string;
    created_at: Date;
  }) {
    return {
      id: row.id,
      groupId: row.group_id,
      tripId: row.trip_id,
      boardingStopId: row.boarding_stop_id,
      alightingStopId: row.alighting_stop_id,
      passengerName: row.passenger_name,
      passengerPhone: row.passenger_phone,
      seatsCount: row.seats_count,
      amountPaise: Number(row.amount_paise),
      status: row.status,
      holdExpiresAt: row.hold_expires_at.toISOString(),
      ticketCode: row.ticket_code,
      ticketToken: row.ticket_token,
      createdAt: row.created_at.toISOString(),
    };
  }
}
