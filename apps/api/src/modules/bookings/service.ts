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
import type { CreateBookingInput } from './schemas.js';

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
