import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { AppError } from '../../lib/errors.js';
import {
  verifyRazorpayWebhookSignature,
  type RazorpayClient,
  type RazorpayPaymentEntity,
  type RazorpayRefundEntity,
} from '../../lib/razorpay.js';
import type { RealtimeBroadcaster } from '../../realtime/socket.js';
import type { AuditService } from '../audit/service.js';

interface WebhookPayloadShape {
  event?: unknown;
  payload?: {
    payment?: {
      entity?: RazorpayPaymentEntity;
    };
    refund?: {
      entity?: RazorpayRefundEntity;
    };
    order?: {
      entity?: { id?: string };
    };
  };
}

export interface PaymentNotificationHook {
  onBookingGroupConfirmed(groupId: string): Promise<void>;
  onPaymentFailed(groupId: string): Promise<void>;
  onRefundProcessed(refundId: string): Promise<void>;
}

export interface PaymentsTestHooks {
  beforeConfirmCommit?: (trx: Transaction<Database>) => Promise<void>;
}

export class PaymentsService {
  private readonly db: Kysely<Database>;
  private readonly razorpay: RazorpayClient;
  private readonly audit: AuditService;
  private readonly realtime: RealtimeBroadcaster;
  private readonly notifications?: PaymentNotificationHook;
  private readonly env: AppEnv;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;
  private readonly testHooks?: PaymentsTestHooks;

  constructor(deps: {
    db: Kysely<Database>;
    razorpay: RazorpayClient;
    audit: AuditService;
    realtime: RealtimeBroadcaster;
    notifications?: PaymentNotificationHook;
    env: AppEnv;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
    testHooks?: PaymentsTestHooks;
  }) {
    this.db = deps.db;
    this.razorpay = deps.razorpay;
    this.audit = deps.audit;
    this.realtime = deps.realtime;
    this.notifications = deps.notifications;
    this.env = deps.env;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
    this.testHooks = deps.testHooks;
  }

  async handleRazorpayWebhook(
    rawBody: Buffer,
    signatureHeader: string | undefined,
    eventIdHeader: string | undefined,
  ) {
    if (
      !this.env.RAZORPAY_WEBHOOK_SECRET ||
      !verifyRazorpayWebhookSignature(rawBody, signatureHeader, this.env.RAZORPAY_WEBHOOK_SECRET)
    ) {
      throw new AppError(401, 'UNAUTHORIZED', 'Invalid webhook signature');
    }

    let parsed: WebhookPayloadShape;
    try {
      parsed = JSON.parse(rawBody.toString('utf8')) as WebhookPayloadShape;
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid webhook JSON payload');
    }

    const eventType = typeof parsed.event === 'string' ? parsed.event : 'unknown';
    const eventId = eventIdHeader?.trim() || createHash('sha256').update(rawBody).digest('hex');

    let paymentEntity = parsed.payload?.payment?.entity;
    const refundEntity = parsed.payload?.refund?.entity;

    // If captured webhook omits fee breakdown and credentials exist, fetch full payment details outside DB lock
    if (
      (eventType === 'payment.captured' || eventType === 'order.paid') &&
      paymentEntity &&
      paymentEntity.fee === undefined &&
      this.env.RAZORPAY_KEY_ID &&
      this.env.RAZORPAY_KEY_SECRET
    ) {
      try {
        paymentEntity = await this.razorpay.fetchPayment(paymentEntity.id);
      } catch (err) {
        this.logger.warn(
          { err, paymentId: paymentEntity.id },
          'Could not enrich payment fee from Razorpay API; proceeding with webhook payload',
        );
      }
    }

    const txResult = await this.db.transaction().execute(async (trx) => {
      const insertedEvent = await trx
        .insertInto('webhook_events')
        .values({
          provider: 'razorpay',
          event_id: eventId,
          event_type: eventType,
          payload: parsed as Record<string, unknown>,
          status: 'received',
        })
        .onConflict((oc) => oc.columns(['provider', 'event_id']).doNothing())
        .returning(['id'])
        .executeTakeFirst();

      if (!insertedEvent) {
        return {
          status: 'duplicate' as const,
          seatUpdates: [] as Array<{ tripId: string; seatsAvailable: number }>,
          autoRefund: null as null | {
            paymentRowId: string;
            paymentId: string;
            amountPaise: number;
          },
          confirmedGroupId: undefined as string | undefined,
          failedGroupId: undefined as string | undefined,
          processedRefundId: undefined as string | undefined,
        };
      }

      const now = this.nowFn();
      const seatUpdates: Array<{ tripId: string; seatsAvailable: number }> = [];
      let autoRefund: null | { paymentRowId: string; paymentId: string; amountPaise: number } =
        null;
      let webhookStatus: 'processed' | 'ignored' | 'failed' = 'ignored';
      let errorMessage: string | null = null;
      let confirmedGroupId: string | undefined;
      let failedGroupId: string | undefined;
      let processedRefundId: string | undefined;

      if (
        (eventType === 'payment.captured' || eventType === 'order.paid') &&
        paymentEntity &&
        paymentEntity.order_id
      ) {
        const res = await this.applyCapturedPaymentInTrx(trx, paymentEntity, now);
        webhookStatus = res.webhookStatus;
        errorMessage = res.errorMessage ?? null;
        seatUpdates.push(...res.seatUpdates);
        autoRefund = res.autoRefund ?? null;
        confirmedGroupId = res.confirmedGroupId;
      } else if (eventType === 'payment.failed' && paymentEntity && paymentEntity.order_id) {
        const res = await this.applyFailedPaymentInTrx(trx, paymentEntity, now);
        webhookStatus = res.webhookStatus;
        seatUpdates.push(...res.seatUpdates);
        failedGroupId = res.failedGroupId;
      } else if (
        (eventType === 'refund.processed' || eventType === 'refund.failed') &&
        refundEntity
      ) {
        const res = await this.applyRefundWebhookInTrx(trx, eventType, refundEntity, now);
        webhookStatus = res.webhookStatus;
        processedRefundId = res.processedRefundId;
      }

      await trx
        .updateTable('webhook_events')
        .set({
          status: webhookStatus,
          error_message: errorMessage,
          processed_at: now,
        })
        .where('id', '=', insertedEvent.id)
        .execute();

      return {
        status: webhookStatus,
        seatUpdates,
        autoRefund,
        confirmedGroupId,
        failedGroupId,
        processedRefundId,
      };
    });

    for (const update of txResult.seatUpdates) {
      this.realtime.emitSeatsUpdate(update.tripId, update.seatsAvailable);
    }

    if (txResult.autoRefund) {
      await this.executeAutoRefund(txResult.autoRefund);
    }

    if (txResult.confirmedGroupId && this.notifications) {
      await this.notifications.onBookingGroupConfirmed(txResult.confirmedGroupId);
    }
    if (txResult.failedGroupId && this.notifications) {
      await this.notifications.onPaymentFailed(txResult.failedGroupId);
    }
    if (txResult.processedRefundId && this.notifications) {
      await this.notifications.onRefundProcessed(txResult.processedRefundId);
    }

    return { status: txResult.status };
  }

  private async executeAutoRefund(target: {
    paymentRowId: string;
    paymentId: string;
    amountPaise: number;
  }): Promise<void> {
    try {
      const refund = await this.razorpay.createRefund(target.paymentId, {
        amountPaise: target.amountPaise,
        receipt: target.paymentRowId,
        notes: { reason: 'captured_after_hold_expiry_sold_out' },
      });
      await this.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('payments')
          .set({
            status: 'refunded_full',
            raw: sql`raw || ${JSON.stringify({ autoRefund: refund })}::jsonb`,
            updated_at: this.nowFn(),
          })
          .where('id', '=', target.paymentRowId)
          .execute();
        await this.audit.record(
          {
            actorUserId: null,
            action: 'payment.auto_refunded_sold_out',
            entity: 'payment',
            entityId: target.paymentRowId,
            meta: {
              razorpayPaymentId: target.paymentId,
              refundId: refund.id,
              amountPaise: target.amountPaise,
            },
          },
          trx,
        );
      });
    } catch (err) {
      this.logger.error(
        { err, paymentRowId: target.paymentRowId, razorpayPaymentId: target.paymentId },
        'Auto-refund failed after late capture on sold-out trip',
      );
    }
  }

  async applyCapturedPaymentInTrx(
    trx: Transaction<Database>,
    entity: RazorpayPaymentEntity,
    now: Date,
  ): Promise<{
    webhookStatus: 'processed' | 'ignored' | 'failed';
    errorMessage?: string;
    seatUpdates: Array<{ tripId: string; seatsAvailable: number }>;
    autoRefund?: { paymentRowId: string; paymentId: string; amountPaise: number };
    confirmedGroupId?: string;
  }> {
    if (!entity.order_id) {
      return { webhookStatus: 'ignored', seatUpdates: [] };
    }

    const payment = await trx
      .selectFrom('payments')
      .selectAll()
      .where('razorpay_order_id', '=', entity.order_id)
      .forUpdate()
      .executeTakeFirst();

    if (!payment) {
      return { webhookStatus: 'ignored', seatUpdates: [] };
    }

    if (entity.amount !== Number(payment.amount_paise) || entity.currency !== 'INR') {
      this.logger.error(
        {
          paymentRowId: payment.id,
          expectedPaise: Number(payment.amount_paise),
          actualPaise: entity.amount,
          currency: entity.currency,
        },
        'Razorpay payment amount or currency mismatch',
      );
      return {
        webhookStatus: 'failed',
        errorMessage: 'AMOUNT_OR_CURRENCY_MISMATCH',
        seatUpdates: [],
      };
    }

    if (
      payment.status === 'captured' ||
      payment.status === 'refunded_full' ||
      payment.status === 'refunded_partial'
    ) {
      return { webhookStatus: 'processed', seatUpdates: [] };
    }

    const bookings = await trx
      .selectFrom('bookings')
      .selectAll()
      .where('group_id', '=', payment.group_id)
      .orderBy('id', 'asc')
      .forUpdate()
      .execute();

    const group = await trx
      .selectFrom('booking_groups')
      .selectAll()
      .where('id', '=', payment.group_id)
      .forUpdate()
      .executeTakeFirstOrThrow();

    const needsReReserve = bookings.some((b) => b.status === 'expired' || b.status === 'failed');
    const seatUpdates: Array<{ tripId: string; seatsAvailable: number }> = [];

    if (needsReReserve) {
      // Savepoint ensures all-or-nothing re-reservation across the booking group
      await sql`SAVEPOINT sp_rereserve`.execute(trx);
      let soldOut = false;

      for (const b of bookings) {
        if (b.status === 'held' || b.status === 'pending_payment') {
          continue;
        }
        const decremented = await trx
          .updateTable('trips')
          .set({
            seats_available: sql`seats_available - ${b.seats_count}`,
            updated_at: now,
          })
          .where('id', '=', b.trip_id)
          .where('status', '=', 'scheduled')
          .where('departs_at', '>', now)
          .where('seats_available', '>=', b.seats_count)
          .returning(['seats_available'])
          .executeTakeFirst();

        if (!decremented) {
          soldOut = true;
          break;
        }
        seatUpdates.push({ tripId: b.trip_id, seatsAvailable: decremented.seats_available });
      }

      if (soldOut) {
        await sql`ROLLBACK TO SAVEPOINT sp_rereserve`.execute(trx);
        await trx
          .updateTable('payments')
          .set({
            status: 'captured',
            razorpay_payment_id: entity.id,
            gateway_fee_paise:
              entity.fee !== null && entity.fee !== undefined ? String(entity.fee) : null,
            gateway_tax_paise:
              entity.tax !== null && entity.tax !== undefined ? String(entity.tax) : null,
            method: entity.method ?? null,
            raw: entity as unknown as Record<string, unknown>,
            updated_at: now,
          })
          .where('id', '=', payment.id)
          .execute();

        await this.audit.record(
          {
            actorUserId: null,
            action: 'payment.captured_after_expiry_sold_out',
            entity: 'payment',
            entityId: payment.id,
            meta: { groupId: group.id, razorpayPaymentId: entity.id },
          },
          trx,
        );

        return {
          webhookStatus: 'processed',
          seatUpdates: [],
          autoRefund: {
            paymentRowId: payment.id,
            paymentId: entity.id,
            amountPaise: Number(payment.amount_paise),
          },
        };
      }
      await sql`RELEASE SAVEPOINT sp_rereserve`.execute(trx);
    }

    const totalGatewayFee = entity.fee ?? 0;
    const totalGatewayTax = entity.tax ?? 0;

    await trx
      .updateTable('payments')
      .set({
        status: 'captured',
        razorpay_payment_id: entity.id,
        gateway_fee_paise:
          entity.fee !== null && entity.fee !== undefined ? String(entity.fee) : null,
        gateway_tax_paise:
          entity.tax !== null && entity.tax !== undefined ? String(entity.tax) : null,
        method: entity.method ?? null,
        raw: entity as unknown as Record<string, unknown>,
        updated_at: now,
      })
      .where('id', '=', payment.id)
      .execute();

    await trx
      .updateTable('booking_groups')
      .set({ status: 'confirmed', updated_at: now })
      .where('id', '=', group.id)
      .execute();

    await trx
      .updateTable('bookings')
      .set({ status: 'confirmed', updated_at: now })
      .where('group_id', '=', group.id)
      .execute();

    const operatorIds = [...new Set(bookings.map((b) => b.operator_id))];
    const operators = await trx
      .selectFrom('operators')
      .select(['id', 'commission_bps', 'gateway_fee_bearer'])
      .where('id', 'in', operatorIds)
      .execute();
    const opMap = new Map(operators.map((op) => [op.id, op]));

    // Allocate gateway fee proportionally if multiple bookings share a group
    const groupTotalPaise = Number(group.total_paise);
    let allocatedFee = 0;

    for (let idx = 0; idx < bookings.length; idx++) {
      const b = bookings[idx];
      if (!b) continue;
      const op = opMap.get(b.operator_id);
      if (!op) continue;

      const grossPaise = Number(b.amount_paise);
      const commissionPaise = Math.floor((grossPaise * op.commission_bps) / 10_000);
      const bookingFeePaise =
        idx === bookings.length - 1
          ? totalGatewayFee - allocatedFee
          : Math.floor((totalGatewayFee * grossPaise) / groupTotalPaise);
      allocatedFee += bookingFeePaise;

      const operatorFeeDeduction = op.gateway_fee_bearer === 'operator' ? -bookingFeePaise : 0;

      await trx
        .insertInto('ledger_entries')
        .values([
          {
            operator_id: b.operator_id,
            booking_id: b.id,
            payment_id: payment.id,
            entry_type: 'booking_revenue',
            amount_paise: String(grossPaise),
            meta: { currency: 'INR' },
          },
          {
            operator_id: b.operator_id,
            booking_id: b.id,
            payment_id: payment.id,
            entry_type: 'platform_commission',
            amount_paise: String(-commissionPaise),
            meta: { commissionBps: op.commission_bps },
          },
          {
            operator_id: b.operator_id,
            booking_id: b.id,
            payment_id: payment.id,
            entry_type: 'gateway_fee',
            amount_paise: String(operatorFeeDeduction),
            meta: {
              bearer: op.gateway_fee_bearer,
              actualFeePaise: bookingFeePaise,
              taxPaise: totalGatewayTax,
            },
          },
        ])
        .execute();
    }

    if (this.testHooks?.beforeConfirmCommit) {
      await this.testHooks.beforeConfirmCommit(trx);
    }

    this.logger.info(
      {
        paymentId: payment.id,
        groupId: group.id,
        razorpayPaymentId: entity.id,
        amountPaise: Number(payment.amount_paise),
      },
      'Payment captured and bookings confirmed',
    );

    return { webhookStatus: 'processed', seatUpdates, confirmedGroupId: group.id };
  }

  async applyFailedPaymentInTrx(
    trx: Transaction<Database>,
    entity: RazorpayPaymentEntity,
    now: Date,
  ): Promise<{
    webhookStatus: 'processed' | 'ignored';
    seatUpdates: Array<{ tripId: string; seatsAvailable: number }>;
    failedGroupId?: string;
  }> {
    if (!entity.order_id) {
      return { webhookStatus: 'ignored', seatUpdates: [] };
    }

    const payment = await trx
      .selectFrom('payments')
      .selectAll()
      .where('razorpay_order_id', '=', entity.order_id)
      .forUpdate()
      .executeTakeFirst();

    if (!payment) {
      return { webhookStatus: 'ignored', seatUpdates: [] };
    }

    // Never downgrade a captured/refunded payment on out-of-order payment.failed
    if (payment.status !== 'created') {
      return { webhookStatus: 'processed', seatUpdates: [] };
    }

    await trx
      .updateTable('payments')
      .set({
        status: 'failed',
        razorpay_payment_id: entity.id,
        method: entity.method ?? null,
        raw: entity as unknown as Record<string, unknown>,
        updated_at: now,
      })
      .where('id', '=', payment.id)
      .execute();

    const bookings = await trx
      .selectFrom('bookings')
      .selectAll()
      .where('group_id', '=', payment.group_id)
      .where('status', 'in', ['held', 'pending_payment'])
      .orderBy('id', 'asc')
      .forUpdate()
      .execute();

    const seatUpdates: Array<{ tripId: string; seatsAvailable: number }> = [];
    for (const b of bookings) {
      await trx
        .updateTable('bookings')
        .set({ status: 'failed', updated_at: now })
        .where('id', '=', b.id)
        .execute();

      const updatedTrip = await trx
        .updateTable('trips')
        .set({
          seats_available: sql`LEAST(seats_total, seats_available + ${b.seats_count})`,
          updated_at: now,
        })
        .where('id', '=', b.trip_id)
        .returning(['seats_available'])
        .executeTakeFirst();

      if (updatedTrip) {
        seatUpdates.push({ tripId: b.trip_id, seatsAvailable: updatedTrip.seats_available });
      }
    }

    await trx
      .updateTable('booking_groups')
      .set({ status: 'failed', updated_at: now })
      .where('id', '=', payment.group_id)
      .where('status', 'in', ['held', 'pending_payment'])
      .execute();

    return {
      webhookStatus: 'processed',
      seatUpdates,
      failedGroupId: bookings.length > 0 ? payment.group_id : undefined,
    };
  }

  async applyRefundWebhookInTrx(
    trx: Transaction<Database>,
    eventType: 'refund.processed' | 'refund.failed',
    entity: RazorpayRefundEntity,
    now: Date,
  ): Promise<{ webhookStatus: 'processed' | 'ignored'; processedRefundId?: string }> {
    let refund = await trx
      .selectFrom('refunds')
      .selectAll()
      .where('razorpay_refund_id', '=', entity.id)
      .forUpdate()
      .executeTakeFirst();

    if (!refund && entity.receipt) {
      refund = await trx
        .selectFrom('refunds')
        .selectAll()
        .where('id', '=', entity.receipt)
        .forUpdate()
        .executeTakeFirst();
    }

    if (!refund) {
      return { webhookStatus: 'ignored' };
    }

    if (eventType === 'refund.processed') {
      if (refund.status === 'processed' && refund.razorpay_refund_id === entity.id) {
        return { webhookStatus: 'processed' };
      }

      await trx
        .updateTable('refunds')
        .set({
          razorpay_refund_id: entity.id,
          status: 'processed',
          last_error: null,
          updated_at: now,
        })
        .where('id', '=', refund.id)
        .execute();

      const payment = await trx
        .selectFrom('payments')
        .select(['id', 'amount_paise'])
        .where('id', '=', refund.payment_id)
        .forUpdate()
        .executeTakeFirst();

      if (payment) {
        const sumRow = await trx
          .selectFrom('refunds')
          .select((eb) => eb.fn.sum<string>('amount_paise').as('total_refunded'))
          .where('payment_id', '=', payment.id)
          .where('status', '=', 'processed')
          .executeTakeFirstOrThrow();

        const totalRefunded = Number(sumRow.total_refunded ?? 0);
        if (totalRefunded > 0) {
          const nextStatus =
            totalRefunded >= Number(payment.amount_paise) ? 'refunded_full' : 'refunded_partial';
          await trx
            .updateTable('payments')
            .set({ status: nextStatus, updated_at: now })
            .where('id', '=', payment.id)
            .execute();
        }
      }

      return { webhookStatus: 'processed', processedRefundId: refund.id };
    }

    // refund.failed
    if (refund.status === 'processed') {
      return { webhookStatus: 'processed', processedRefundId: refund.id };
    }

    await trx
      .updateTable('refunds')
      .set({
        razorpay_refund_id: entity.id,
        status: 'failed',
        last_error: 'Razorpay reported refund.failed webhook',
        updated_at: now,
      })
      .where('id', '=', refund.id)
      .execute();

    await this.audit.record(
      {
        actorUserId: null,
        action: 'refund.webhook_failed',
        entity: 'refund',
        entityId: refund.id,
        meta: { razorpayRefundId: entity.id, paymentId: entity.payment_id },
      },
      trx,
    );

    return { webhookStatus: 'processed' };
  }

  async expireExpiredHolds(now: Date = this.nowFn()): Promise<{ expiredCount: number }> {
    const result = await this.db.transaction().execute(async (trx) => {
      const expiredRows = await trx
        .selectFrom('bookings')
        .select(['id', 'group_id', 'trip_id', 'seats_count'])
        .where('status', 'in', ['held', 'pending_payment'])
        .where('hold_expires_at', '<=', now)
        .forUpdate()
        .skipLocked()
        .execute();

      if (expiredRows.length === 0) {
        return {
          expiredCount: 0,
          seatUpdates: [] as Array<{ tripId: string; seatsAvailable: number }>,
        };
      }

      const bookingIds = expiredRows.map((r) => r.id);
      const groupIds = [...new Set(expiredRows.map((r) => r.group_id))];

      await trx
        .updateTable('bookings')
        .set({ status: 'expired', updated_at: now })
        .where('id', 'in', bookingIds)
        .execute();

      await trx
        .updateTable('booking_groups')
        .set({ status: 'expired', updated_at: now })
        .where('id', 'in', groupIds)
        .where('status', 'in', ['held', 'pending_payment'])
        .execute();

      const seatUpdates: Array<{ tripId: string; seatsAvailable: number }> = [];
      for (const row of expiredRows) {
        const updatedTrip = await trx
          .updateTable('trips')
          .set({
            seats_available: sql`LEAST(seats_total, seats_available + ${row.seats_count})`,
            updated_at: now,
          })
          .where('id', '=', row.trip_id)
          .returning(['seats_available'])
          .executeTakeFirst();
        if (updatedTrip) {
          seatUpdates.push({ tripId: row.trip_id, seatsAvailable: updatedTrip.seats_available });
        }
      }

      return { expiredCount: expiredRows.length, seatUpdates };
    });

    for (const update of result.seatUpdates) {
      this.realtime.emitSeatsUpdate(update.tripId, update.seatsAvailable);
    }

    return { expiredCount: result.expiredCount };
  }

  async syncOrderFromRazorpay(orderId: string): Promise<void> {
    const payments = await this.razorpay.fetchOrderPayments(orderId);
    const captured = payments.find((p) => p.status === 'captured' || p.captured === true);
    const now = this.nowFn();

    if (captured) {
      const res = await this.db
        .transaction()
        .execute((trx) =>
          this.applyCapturedPaymentInTrx(
            trx,
            { ...captured, order_id: captured.order_id ?? orderId },
            now,
          ),
        );
      for (const update of res.seatUpdates) {
        this.realtime.emitSeatsUpdate(update.tripId, update.seatsAvailable);
      }
      if (res.autoRefund) {
        await this.executeAutoRefund(res.autoRefund);
      }
      if (res.confirmedGroupId && this.notifications) {
        await this.notifications.onBookingGroupConfirmed(res.confirmedGroupId);
      }
      return;
    }

    const failed = payments.find((p) => p.status === 'failed');
    if (failed && payments.every((p) => p.status === 'failed')) {
      const res = await this.db
        .transaction()
        .execute((trx) =>
          this.applyFailedPaymentInTrx(
            trx,
            { ...failed, order_id: failed.order_id ?? orderId },
            now,
          ),
        );
      for (const update of res.seatUpdates) {
        this.realtime.emitSeatsUpdate(update.tripId, update.seatsAvailable);
      }
      if (res.failedGroupId && this.notifications) {
        await this.notifications.onPaymentFailed(res.failedGroupId);
      }
    }
  }

  async reconcilePendingPayments(now: Date = this.nowFn()): Promise<{ checkedCount: number }> {
    const cutoff = new Date(now.getTime() - (this.env.HOLD_MINUTES + 2) * 60 * 1000);
    const stuck = await this.db
      .selectFrom('payments')
      .select(['razorpay_order_id'])
      .where('status', '=', 'created')
      .where('created_at', '<=', cutoff)
      .limit(50)
      .execute();

    for (const row of stuck) {
      try {
        await this.syncOrderFromRazorpay(row.razorpay_order_id);
      } catch (err) {
        this.logger.error(
          { err, razorpayOrderId: row.razorpay_order_id },
          'Failed to reconcile pending payment with Razorpay',
        );
      }
    }

    return { checkedCount: stuck.length };
  }
}
