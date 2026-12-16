import { calculateRefund, type AuthUser } from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/database.js';
import { AppError } from '../../lib/errors.js';
import type { RazorpayClient } from '../../lib/razorpay.js';
import type { RealtimeBroadcaster } from '../../realtime/socket.js';
import type { AuditService } from '../audit/service.js';
import { constantTimeTokenEquals, RefundsRepository } from './repository.js';

export interface NotificationHook {
  onTripCancelled(input: {
    tripId: string;
    operatorId: string;
    reason: string;
    affectedBookingIds: string[];
  }): Promise<void>;
  onRefundProcessed?(refundId: string): Promise<void>;
}

export class NoopNotificationHook implements NotificationHook {
  async onTripCancelled(): Promise<void> {
    // Notification delivery wired in Phase 6
  }
}

export class RefundsService {
  private readonly db: Kysely<Database>;
  private readonly repo: RefundsRepository;
  private readonly razorpay: RazorpayClient;
  private readonly audit: AuditService;
  private readonly realtime: RealtimeBroadcaster;
  private readonly notifications: NotificationHook;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    repo: RefundsRepository;
    razorpay: RazorpayClient;
    audit: AuditService;
    realtime: RealtimeBroadcaster;
    notifications?: NotificationHook;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.repo = deps.repo;
    this.razorpay = deps.razorpay;
    this.audit = deps.audit;
    this.realtime = deps.realtime;
    this.notifications = deps.notifications ?? new NoopNotificationHook();
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  private assertBookingCancelAccess(
    row: {
      user_id: string;
      operator_id: string;
      ticket_token: string;
    },
    authUser?: AuthUser,
    ticketToken?: string,
  ): void {
    if (ticketToken && constantTimeTokenEquals(row.ticket_token, ticketToken)) {
      return;
    }
    if (authUser) {
      if (row.user_id === authUser.id) return;
      if (authUser.role === 'operator_admin' && authUser.operatorId === row.operator_id) return;
      if (authUser.role === 'super_admin') return;
    }
    throw new AppError(404, 'NOT_FOUND', 'Booking not found');
  }

  async getRefundPreview(bookingId: string, authUser?: AuthUser, ticketToken?: string) {
    const row = await this.repo.findBookingForRefundPreview(bookingId);
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Booking not found');
    }
    this.assertBookingCancelAccess(row, authUser, ticketToken);

    const now = this.nowFn();
    const amountPaise = Number(row.amount_paise);
    const calc = calculateRefund(row.refund_policy_snapshot, row.departs_at, now, amountPaise);
    const canCancel = row.status === 'confirmed' && now < row.departs_at;

    return {
      bookingId: row.id,
      status: row.status,
      amountPaise,
      percentApplied: calc.percentApplied,
      refundPaise: calc.refundPaise,
      departsAt: row.departs_at.toISOString(),
      hoursBefore: calc.hoursBefore,
      canCancel,
      existingRefund: row.refund_id
        ? {
            id: row.refund_id,
            amountPaise: Number(row.refund_amount_paise),
            percentApplied: row.refund_percent_applied,
            status: row.refund_status,
            razorpayRefundId: row.razorpay_refund_id,
          }
        : null,
    };
  }

  private async insertCancellationLedgerEntries(
    trx: Transaction<Database>,
    input: {
      operatorId: string;
      bookingId: string;
      paymentId: string;
      refundId: string;
      grossPaise: number;
      refundPaise: number;
      percentApplied: number;
      commissionBps: number;
      gatewayFeeBearer: string;
    },
  ): Promise<void> {
    const originalCommissionPaise = Math.floor((input.grossPaise * input.commissionBps) / 10_000);
    const reversedCommissionPaise = Math.floor(
      (originalCommissionPaise * input.percentApplied) / 100,
    );

    await trx
      .insertInto('ledger_entries')
      .values([
        {
          operator_id: input.operatorId,
          booking_id: input.bookingId,
          payment_id: input.paymentId,
          refund_id: input.refundId,
          entry_type: 'refund',
          amount_paise: String(-input.refundPaise),
          meta: { percentApplied: input.percentApplied },
        },
        {
          operator_id: input.operatorId,
          booking_id: input.bookingId,
          payment_id: input.paymentId,
          refund_id: input.refundId,
          entry_type: 'platform_commission',
          amount_paise: String(reversedCommissionPaise),
          meta: {
            reversal: true,
            percentApplied: input.percentApplied,
            commissionBps: input.commissionBps,
          },
        },
        {
          operator_id: input.operatorId,
          booking_id: input.bookingId,
          payment_id: input.paymentId,
          refund_id: input.refundId,
          entry_type: 'refund_fee_adjustment',
          amount_paise: '0',
          meta: { bearer: input.gatewayFeeBearer },
        },
      ])
      .execute();
  }

  async cancelBooking(
    bookingId: string,
    input: {
      authUser?: AuthUser;
      ticketToken?: string;
      reason?: string;
      idempotencyKey?: string;
    },
  ) {
    const trimmedKey = input.idempotencyKey?.trim()
      ? input.idempotencyKey.trim().slice(0, 128)
      : null;
    const now = this.nowFn();

    const txResult = await this.db.transaction().execute(async (trx) => {
      const booking = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('id', '=', bookingId)
        .forUpdate()
        .executeTakeFirst();

      if (!booking) {
        throw new AppError(404, 'NOT_FOUND', 'Booking not found');
      }

      const group = await trx
        .selectFrom('booking_groups')
        .selectAll()
        .where('id', '=', booking.group_id)
        .forUpdate()
        .executeTakeFirstOrThrow();

      this.assertBookingCancelAccess(
        {
          user_id: group.user_id,
          operator_id: booking.operator_id,
          ticket_token: booking.ticket_token,
        },
        input.authUser,
        input.ticketToken,
      );

      if (booking.status === 'cancelled') {
        const existingRefund = await trx
          .selectFrom('refunds')
          .selectAll()
          .where('booking_id', '=', booking.id)
          .executeTakeFirst();
        if (trimmedKey && existingRefund?.idempotency_key === trimmedKey) {
          return {
            replay: true as const,
            booking,
            refund: existingRefund,
            seatUpdate: null as null | { tripId: string; seatsAvailable: number },
          };
        }
        throw new AppError(409, 'CONFLICT', 'Booking is already cancelled');
      }

      if (booking.status !== 'confirmed') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Only confirmed bookings can be cancelled');
      }

      const trip = await trx
        .selectFrom('trips')
        .select(['id', 'departs_at', 'seats_total', 'seats_available'])
        .where('id', '=', booking.trip_id)
        .forUpdate()
        .executeTakeFirstOrThrow();

      if (now >= trip.departs_at) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Cannot cancel booking after departure');
      }

      const payment = await trx
        .selectFrom('payments')
        .selectAll()
        .where('group_id', '=', booking.group_id)
        .forUpdate()
        .executeTakeFirstOrThrow();

      const operator = await trx
        .selectFrom('operators')
        .select(['id', 'commission_bps', 'gateway_fee_bearer'])
        .where('id', '=', booking.operator_id)
        .executeTakeFirstOrThrow();

      const grossPaise = Number(booking.amount_paise);
      const calc = calculateRefund(
        booking.refund_policy_snapshot,
        trip.departs_at,
        now,
        grossPaise,
      );

      const updatedBooking = await trx
        .updateTable('bookings')
        .set({ status: 'cancelled', updated_at: now })
        .where('id', '=', booking.id)
        .returningAll()
        .executeTakeFirstOrThrow();

      // Update booking_groups status to cancelled only if all bookings in the group are cancelled
      const remainingActive = await trx
        .selectFrom('bookings')
        .select(['id'])
        .where('group_id', '=', booking.group_id)
        .where('status', '<>', 'cancelled')
        .limit(1)
        .executeTakeFirst();

      const nextGroupStatus = remainingActive ? 'partially_cancelled' : 'cancelled';
      await trx
        .updateTable('booking_groups')
        .set({ status: nextGroupStatus, updated_at: now })
        .where('id', '=', booking.group_id)
        .execute();

      const updatedTrip = await trx
        .updateTable('trips')
        .set({
          seats_available: sql`LEAST(seats_total, seats_available + ${booking.seats_count})`,
          updated_at: now,
        })
        .where('id', '=', trip.id)
        .returning(['seats_available'])
        .executeTakeFirstOrThrow();

      const refundStatus = calc.refundPaise === 0 ? 'processed' : 'pending';
      const refund = await trx
        .insertInto('refunds')
        .values({
          booking_id: booking.id,
          payment_id: payment.id,
          amount_paise: String(calc.refundPaise),
          percent_applied: calc.percentApplied,
          reason: input.reason ?? 'customer_cancelled',
          status: refundStatus,
          idempotency_key: trimmedKey,
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.insertCancellationLedgerEntries(trx, {
        operatorId: booking.operator_id,
        bookingId: booking.id,
        paymentId: payment.id,
        refundId: refund.id,
        grossPaise,
        refundPaise: calc.refundPaise,
        percentApplied: calc.percentApplied,
        commissionBps: operator.commission_bps,
        gatewayFeeBearer: operator.gateway_fee_bearer,
      });

      await this.audit.record(
        {
          actorUserId: input.authUser?.id ?? null,
          action: 'booking.cancelled',
          entity: 'booking',
          entityId: booking.id,
          meta: {
            refundId: refund.id,
            refundPaise: calc.refundPaise,
            percentApplied: calc.percentApplied,
          },
        },
        trx,
      );

      return {
        replay: false as const,
        booking: updatedBooking,
        refund,
        seatUpdate: { tripId: trip.id, seatsAvailable: updatedTrip.seats_available },
      };
    });

    if (txResult.seatUpdate) {
      this.realtime.emitSeatsUpdate(txResult.seatUpdate.tripId, txResult.seatUpdate.seatsAvailable);
    }

    let finalRefund = txResult.refund;
    if (!txResult.replay && finalRefund && Number(finalRefund.amount_paise) > 0) {
      finalRefund = (await this.dispatchRefundToRazorpay(finalRefund.id)) ?? finalRefund;
    }

    return {
      booking: {
        id: txResult.booking.id,
        status: txResult.booking.status,
        amountPaise: Number(txResult.booking.amount_paise),
      },
      refund: finalRefund
        ? {
            id: finalRefund.id,
            amountPaise: Number(finalRefund.amount_paise),
            percentApplied: finalRefund.percent_applied,
            status: finalRefund.status,
            razorpayRefundId: finalRefund.razorpay_refund_id,
          }
        : null,
    };
  }

  async cancelTripByOperator(
    operatorId: string,
    actorUserId: string,
    tripId: string,
    reason?: string,
  ) {
    const now = this.nowFn();
    const resolvedReason = reason ?? 'operator_trip_cancelled';

    const txResult = await this.db.transaction().execute(async (trx) => {
      const trip = await trx
        .selectFrom('trips')
        .selectAll()
        .where('id', '=', tripId)
        .where('operator_id', '=', operatorId)
        .forUpdate()
        .executeTakeFirst();

      if (!trip) {
        throw new AppError(404, 'NOT_FOUND', 'Trip not found');
      }
      if (trip.status === 'completed') {
        throw new AppError(400, 'VALIDATION_ERROR', 'Cannot cancel a completed trip');
      }
      if (trip.status === 'cancelled') {
        return {
          alreadyCancelled: true as const,
          createdRefundIds: [] as string[],
          affectedBookingIds: [] as string[],
          seatsTotal: trip.seats_total,
        };
      }

      const operator = await trx
        .selectFrom('operators')
        .select(['id', 'commission_bps', 'gateway_fee_bearer'])
        .where('id', '=', operatorId)
        .executeTakeFirstOrThrow();

      // Expire any pending holds on this trip
      const pendingBookings = await trx
        .selectFrom('bookings')
        .select(['id', 'group_id'])
        .where('trip_id', '=', trip.id)
        .where('status', 'in', ['held', 'pending_payment'])
        .forUpdate()
        .execute();

      if (pendingBookings.length > 0) {
        await trx
          .updateTable('bookings')
          .set({ status: 'expired', updated_at: now })
          .where(
            'id',
            'in',
            pendingBookings.map((b) => b.id),
          )
          .execute();
        await trx
          .updateTable('booking_groups')
          .set({ status: 'expired', updated_at: now })
          .where('id', 'in', [...new Set(pendingBookings.map((b) => b.group_id))])
          .where('status', 'in', ['held', 'pending_payment'])
          .execute();
      }

      // Cancel all confirmed bookings with 100% refund
      const confirmedBookings = await trx
        .selectFrom('bookings')
        .selectAll()
        .where('trip_id', '=', trip.id)
        .where('status', '=', 'confirmed')
        .orderBy('id', 'asc')
        .forUpdate()
        .execute();

      const createdRefundIds: string[] = [];
      const affectedBookingIds: string[] = [];

      for (const b of confirmedBookings) {
        affectedBookingIds.push(b.id);
        const payment = await trx
          .selectFrom('payments')
          .selectAll()
          .where('group_id', '=', b.group_id)
          .forUpdate()
          .executeTakeFirstOrThrow();

        await trx
          .updateTable('bookings')
          .set({ status: 'cancelled', updated_at: now })
          .where('id', '=', b.id)
          .execute();

        const remainingActive = await trx
          .selectFrom('bookings')
          .select(['id'])
          .where('group_id', '=', b.group_id)
          .where('status', '<>', 'cancelled')
          .limit(1)
          .executeTakeFirst();

        const nextGroupStatus = remainingActive ? 'partially_cancelled' : 'cancelled';
        await trx
          .updateTable('booking_groups')
          .set({ status: nextGroupStatus, updated_at: now })
          .where('id', '=', b.group_id)
          .execute();

        const refund = await trx
          .insertInto('refunds')
          .values({
            booking_id: b.id,
            payment_id: payment.id,
            amount_paise: b.amount_paise,
            percent_applied: 100,
            reason: resolvedReason,
            status: 'pending',
          })
          .onConflict((oc) => oc.column('booking_id').doNothing())
          .returningAll()
          .executeTakeFirst();

        if (refund) {
          createdRefundIds.push(refund.id);
          await this.insertCancellationLedgerEntries(trx, {
            operatorId,
            bookingId: b.id,
            paymentId: payment.id,
            refundId: refund.id,
            grossPaise: Number(b.amount_paise),
            refundPaise: Number(b.amount_paise),
            percentApplied: 100,
            commissionBps: operator.commission_bps,
            gatewayFeeBearer: operator.gateway_fee_bearer,
          });
        }
      }

      await trx
        .updateTable('trips')
        .set({
          status: 'cancelled',
          seats_available: trip.seats_total,
          updated_at: now,
        })
        .where('id', '=', trip.id)
        .execute();

      await this.audit.record(
        {
          actorUserId,
          action: 'trip.cancelled_by_operator',
          entity: 'trip',
          entityId: trip.id,
          meta: {
            reason: resolvedReason,
            cancelledBookingsCount: confirmedBookings.length,
            expiredHoldsCount: pendingBookings.length,
          },
        },
        trx,
      );

      return {
        alreadyCancelled: false as const,
        createdRefundIds,
        affectedBookingIds,
        seatsTotal: trip.seats_total,
      };
    });

    if (!txResult.alreadyCancelled) {
      this.realtime.emitSeatsUpdate(tripId, txResult.seatsTotal);
      await this.notifications.onTripCancelled({
        tripId,
        operatorId,
        reason: resolvedReason,
        affectedBookingIds: txResult.affectedBookingIds,
      });

      for (const refundId of txResult.createdRefundIds) {
        await this.dispatchRefundToRazorpay(refundId);
      }
    }

    return {
      tripId,
      status: 'cancelled',
      cancelledBookingsCount: txResult.affectedBookingIds.length,
      refundsInitiated: txResult.createdRefundIds.length,
    };
  }

  async dispatchRefundToRazorpay(refundId: string) {
    const refundRow = await this.db
      .selectFrom('refunds')
      .innerJoin('payments', 'payments.id', 'refunds.payment_id')
      .select([
        'refunds.id',
        'refunds.booking_id',
        'refunds.payment_id',
        'refunds.amount_paise',
        'refunds.reason',
        'refunds.status',
        'refunds.razorpay_refund_id',
        'refunds.attempts',
        'payments.razorpay_payment_id',
        'payments.amount_paise as payment_amount_paise',
      ])
      .where('refunds.id', '=', refundId)
      .executeTakeFirst();

    if (!refundRow) return undefined;
    if (refundRow.razorpay_refund_id || Number(refundRow.amount_paise) === 0) {
      return this.db
        .selectFrom('refunds')
        .selectAll()
        .where('id', '=', refundId)
        .executeTakeFirst();
    }
    if (!refundRow.razorpay_payment_id) {
      await this.db
        .updateTable('refunds')
        .set({
          attempts: refundRow.attempts + 1,
          last_error: 'Missing razorpay_payment_id on payment',
          status: 'failed',
          updated_at: this.nowFn(),
        })
        .where('id', '=', refundId)
        .execute();
      return this.db
        .selectFrom('refunds')
        .selectAll()
        .where('id', '=', refundId)
        .executeTakeFirst();
    }

    try {
      const rzpRefund = await this.razorpay.createRefund(refundRow.razorpay_payment_id, {
        amountPaise: Number(refundRow.amount_paise),
        receipt: refundRow.id,
        notes: {
          bookingId: refundRow.booking_id,
          reason: refundRow.reason,
        },
      });

      const nextStatus = rzpRefund.status === 'processed' ? 'processed' : 'pending';
      const now = this.nowFn();

      const updatedRefund = await this.db.transaction().execute(async (trx) => {
        const saved = await trx
          .updateTable('refunds')
          .set({
            razorpay_refund_id: rzpRefund.id,
            status: nextStatus,
            attempts: refundRow.attempts + 1,
            last_error: null,
            updated_at: now,
          })
          .where('id', '=', refundRow.id)
          .returningAll()
          .executeTakeFirstOrThrow();

        if (nextStatus === 'processed') {
          await this.syncPaymentRefundStatusInTrx(
            trx,
            refundRow.payment_id,
            Number(refundRow.payment_amount_paise),
            now,
          );
        }
        return saved;
      });

      if (updatedRefund.status === 'processed' && this.notifications.onRefundProcessed) {
        await this.notifications.onRefundProcessed(updatedRefund.id);
      }

      return updatedRefund;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Refund API failure';
      this.logger.error(
        { err: error, refundId },
        'Razorpay refund API call failed; queued for retry',
      );
      return this.db
        .updateTable('refunds')
        .set({
          attempts: refundRow.attempts + 1,
          last_error: message.slice(0, 500),
          status: refundRow.attempts + 1 >= 5 ? 'failed' : 'pending',
          updated_at: this.nowFn(),
        })
        .where('id', '=', refundId)
        .returningAll()
        .executeTakeFirst();
    }
  }

  async syncPaymentRefundStatusInTrx(
    trx: Transaction<Database>,
    paymentId: string,
    paymentAmountPaise: number,
    now: Date,
  ): Promise<void> {
    const sumRow = await trx
      .selectFrom('refunds')
      .select((eb) => eb.fn.sum<string>('amount_paise').as('total_refunded'))
      .where('payment_id', '=', paymentId)
      .where('status', '=', 'processed')
      .executeTakeFirstOrThrow();

    const totalRefunded = Number(sumRow.total_refunded ?? 0);
    if (totalRefunded <= 0) return;

    const nextPaymentStatus =
      totalRefunded >= paymentAmountPaise ? 'refunded_full' : 'refunded_partial';
    await trx
      .updateTable('payments')
      .set({ status: nextPaymentStatus, updated_at: now })
      .where('id', '=', paymentId)
      .execute();
  }

  async retryPendingRefunds(): Promise<{ retriedCount: number }> {
    const rows = await this.db
      .selectFrom('refunds')
      .select(['id'])
      .where('status', 'in', ['pending', 'failed'])
      .where('razorpay_refund_id', 'is', null)
      .where('amount_paise', '>', '0')
      .where('attempts', '<', 5)
      .orderBy('created_at', 'asc')
      .limit(50)
      .execute();

    for (const row of rows) {
      await this.dispatchRefundToRazorpay(row.id);
    }

    return { retriedCount: rows.length };
  }
}
