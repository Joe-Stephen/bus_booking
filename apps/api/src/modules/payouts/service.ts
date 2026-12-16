import {
  computePayoutSummary,
  formatPaiseToInr,
  type AuthUser,
  type PayoutFrequency,
  type PayoutStatus,
} from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../../db/database.js';
import { AppError } from '../../lib/errors.js';
import {
  addDaysToDateString,
  getIstDayOfWeek,
  istDateAndTimeToUtc,
  toIstDateString,
} from '../../lib/ist.js';
import type { AuditService } from '../audit/service.js';

export function computeNextPayoutDate(
  frequency: PayoutFrequency,
  payoutDay: number,
  now: Date,
): string {
  const todayIst = toIstDateString(now);
  if (frequency === 'monthly') {
    const clampedDay = Math.min(28, Math.max(1, payoutDay));
    const [y, m, d] = todayIst.split('-').map(Number) as [number, number, number];
    if (d < clampedDay) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
    }
    const nextMonth = m === 12 ? 1 : m + 1;
    const nextYear = m === 12 ? y + 1 : y;
    return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  }

  const targetDow = ((payoutDay % 7) + 7) % 7;
  const currentDow = getIstDayOfWeek(todayIst);
  let delta = (targetDow - currentDow + 7) % 7;
  if (delta === 0) delta = frequency === 'biweekly' ? 14 : 7;
  return addDaysToDateString(todayIst, delta);
}

function defaultPeriodForOperator(
  frequency: PayoutFrequency,
  now: Date,
): { periodStart: string; periodEnd: string } {
  const periodEnd = addDaysToDateString(toIstDateString(now), -1);
  if (frequency === 'monthly') {
    return { periodStart: `${periodEnd.slice(0, 7)}-01`, periodEnd };
  }
  const daysBack = frequency === 'biweekly' ? -13 : -6;
  return { periodStart: addDaysToDateString(periodEnd, daysBack), periodEnd };
}

function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export class PayoutsService {
  private readonly db: Kysely<Database>;
  private readonly audit: AuditService;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    audit: AuditService;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.audit = deps.audit;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  private async loadEligibleUnlinkedLedgerEntriesInTrx(
    trx: Transaction<Database>,
    operatorId: string,
    periodEndIst: string,
  ) {
    // Include periodEnd through 23:59:59.999 IST
    const periodEndUtc = new Date(istDateAndTimeToUtc(periodEndIst, '23:59').getTime() + 59_999);

    const rows = await trx
      .selectFrom('ledger_entries as le')
      .leftJoin('bookings as b', 'b.id', 'le.booking_id')
      .leftJoin('trips as t', 't.id', 'b.trip_id')
      .select(['le.id', 'le.entry_type', 'le.amount_paise', 'le.booking_id', 'le.created_at'])
      .where('le.operator_id', '=', operatorId)
      .where('le.entry_type', '<>', 'payout')
      .where(
        sql<boolean>`NOT EXISTS (SELECT 1 FROM payout_ledger_links pll WHERE pll.ledger_entry_id = le.id)`,
      )
      .where((eb) =>
        eb.or([
          // Completed or cancelled trip ending cleanly within period
          eb.and([
            eb('t.status', 'in', ['completed', 'cancelled']),
            eb('t.service_date', '<=', periodEndIst),
          ]),
          // Post-payout refund adjustments generated up through period end
          eb.and([
            eb('le.entry_type', 'in', ['refund', 'refund_fee_adjustment', 'platform_commission']),
            eb('le.refund_id', 'is not', null),
            eb('le.created_at', '<=', periodEndUtc),
          ]),
        ]),
      )
      .orderBy('le.created_at', 'asc')
      .forUpdate('le')
      .execute();

    return rows;
  }

  async buildPayoutDrafts(options?: {
    operatorId?: string;
    periodStart?: string;
    periodEnd?: string;
    actorUserId?: string;
  }) {
    const now = this.nowFn();
    let opQuery = this.db
      .selectFrom('operators')
      .select(['id', 'name', 'payout_frequency', 'payout_day'])
      .where('status', '=', 'active');

    if (options?.operatorId) {
      opQuery = opQuery.where('id', '=', options.operatorId);
    }

    const operators = await opQuery.execute();
    const createdPayouts = [];

    for (const op of operators) {
      const defaults = defaultPeriodForOperator(op.payout_frequency, now);
      const periodStart = options?.periodStart ?? defaults.periodStart;
      const periodEnd = options?.periodEnd ?? defaults.periodEnd;

      if (periodEnd < periodStart) {
        throw new AppError(400, 'VALIDATION_ERROR', 'periodEnd must be >= periodStart');
      }

      const created = await this.db.transaction().execute(async (trx) => {
        const existingPeriod = await trx
          .selectFrom('payouts')
          .select(['id'])
          .where('operator_id', '=', op.id)
          .where('period_start', '=', periodStart)
          .where('period_end', '=', periodEnd)
          .forUpdate()
          .executeTakeFirst();
        if (existingPeriod) {
          return null;
        }

        const eligibleEntries = await this.loadEligibleUnlinkedLedgerEntriesInTrx(
          trx,
          op.id,
          periodEnd,
        );

        const priorNegativeDrafts = await trx
          .selectFrom('payouts')
          .select(['id', 'net_paise'])
          .where('operator_id', '=', op.id)
          .where('carried_forward_to_payout_id', 'is', null)
          .where('net_paise', '<', '0')
          .forUpdate()
          .execute();

        const carryForwardInPaise = priorNegativeDrafts.reduce(
          (acc, p) => acc + Math.abs(Number(p.net_paise)),
          0,
        );

        if (eligibleEntries.length === 0 && carryForwardInPaise === 0) {
          return null;
        }

        const summary = computePayoutSummary(
          eligibleEntries.map((e) => ({
            entryType: e.entry_type,
            amountPaise: Number(e.amount_paise),
          })),
          carryForwardInPaise,
        );

        const payout = await trx
          .insertInto('payouts')
          .values({
            operator_id: op.id,
            period_start: periodStart,
            period_end: periodEnd,
            gross_paise: String(summary.grossPaise),
            refunds_paise: String(summary.refundsPaise),
            commission_paise: String(summary.commissionPaise),
            gateway_fee_paise: String(summary.gatewayFeePaise),
            carry_forward_in_paise: String(summary.carryForwardInPaise),
            net_paise: String(summary.netPaise),
            status: 'draft',
          })
          .returningAll()
          .executeTakeFirstOrThrow();

        if (eligibleEntries.length > 0) {
          await trx
            .insertInto('payout_ledger_links')
            .values(
              eligibleEntries.map((e) => ({
                payout_id: payout.id,
                ledger_entry_id: e.id,
              })),
            )
            .execute();
        }

        if (priorNegativeDrafts.length > 0) {
          await trx
            .updateTable('payouts')
            .set({ carried_forward_to_payout_id: payout.id, updated_at: now })
            .where(
              'id',
              'in',
              priorNegativeDrafts.map((p) => p.id),
            )
            .execute();
        }

        await this.audit.record(
          {
            actorUserId: options?.actorUserId ?? null,
            action: 'payout.draft_created',
            entity: 'payout',
            entityId: payout.id,
            meta: {
              operatorId: op.id,
              periodStart,
              periodEnd,
              entriesCount: eligibleEntries.length,
              netPaise: summary.netPaise,
            },
          },
          trx,
        );

        return payout;
      });

      if (created) {
        this.logger.info(
          { payoutId: created.id, operatorId: op.id, netPaise: Number(created.net_paise) },
          'Generated payout draft',
        );
        createdPayouts.push(this.serializePayout(created));
      }
    }

    return { createdCount: createdPayouts.length, payouts: createdPayouts };
  }

  async approvePayout(payoutId: string, adminUser: AuthUser) {
    const now = this.nowFn();
    const updated = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('payouts')
        .selectAll()
        .where('id', '=', payoutId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Payout not found');

      if (row.status === 'approved') return row;
      if (row.status !== 'draft') {
        throw new AppError(409, 'CONFLICT', `Cannot approve payout in status ${row.status}`);
      }
      if (Number(row.net_paise) <= 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Non-positive payout nets carry forward automatically and cannot be approved for bank transfer',
        );
      }

      const saved = await trx
        .updateTable('payouts')
        .set({
          status: 'approved',
          approved_by_user_id: adminUser.id,
          approved_at: now,
          updated_at: now,
        })
        .where('id', '=', payoutId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.audit.record(
        {
          actorUserId: adminUser.id,
          action: 'payout.approved',
          entity: 'payout',
          entityId: payoutId,
          meta: { operatorId: row.operator_id, netPaise: Number(row.net_paise) },
        },
        trx,
      );

      return saved;
    });

    return { payout: this.serializePayout(updated) };
  }

  async markPayoutPaid(payoutId: string, adminUser: AuthUser, bankReference: string) {
    const now = this.nowFn();
    const updated = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('payouts')
        .selectAll()
        .where('id', '=', payoutId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Payout not found');

      if (row.status === 'paid') return row;
      if (row.status !== 'approved') {
        throw new AppError(
          409,
          'CONFLICT',
          `Payout must be approved before marking paid (current: ${row.status})`,
        );
      }

      const saved = await trx
        .updateTable('payouts')
        .set({
          status: 'paid',
          bank_reference: bankReference,
          paid_by_user_id: adminUser.id,
          paid_at: now,
          updated_at: now,
        })
        .where('id', '=', payoutId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await trx
        .insertInto('ledger_entries')
        .values({
          operator_id: row.operator_id,
          payout_id: row.id,
          entry_type: 'payout',
          amount_paise: String(-Number(row.net_paise)),
          meta: {
            bankReference,
            periodStart: row.period_start,
            periodEnd: row.period_end,
          },
        })
        .execute();

      await this.audit.record(
        {
          actorUserId: adminUser.id,
          action: 'payout.marked_paid',
          entity: 'payout',
          entityId: payoutId,
          meta: {
            operatorId: row.operator_id,
            netPaise: Number(row.net_paise),
            bankReference,
          },
        },
        trx,
      );

      return saved;
    });

    return { payout: this.serializePayout(updated) };
  }

  async markPayoutFailed(payoutId: string, adminUser: AuthUser, reason: string) {
    const now = this.nowFn();
    const updated = await this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('payouts')
        .selectAll()
        .where('id', '=', payoutId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Payout not found');
      if (row.status === 'paid') {
        throw new AppError(409, 'CONFLICT', 'Cannot mark an already paid payout as failed');
      }

      const saved = await trx
        .updateTable('payouts')
        .set({
          status: 'failed',
          failure_reason: reason,
          updated_at: now,
        })
        .where('id', '=', payoutId)
        .returningAll()
        .executeTakeFirstOrThrow();

      await this.audit.record(
        {
          actorUserId: adminUser.id,
          action: 'payout.marked_failed',
          entity: 'payout',
          entityId: payoutId,
          meta: { operatorId: row.operator_id, reason },
        },
        trx,
      );

      return saved;
    });

    return { payout: this.serializePayout(updated) };
  }

  async listOperatorPayouts(operatorId: string, page: number, limit: number) {
    const now = this.nowFn();
    const offset = (page - 1) * limit;

    const op = await this.db
      .selectFrom('operators')
      .select(['id', 'payout_frequency', 'payout_day'])
      .where('id', '=', operatorId)
      .executeTakeFirstOrThrow();

    const [items, totalRow, unlinkedEntries, unabsorbedNegatives] = await Promise.all([
      this.db
        .selectFrom('payouts')
        .selectAll()
        .where('operator_id', '=', operatorId)
        .orderBy('created_at', 'desc')
        .limit(limit)
        .offset(offset)
        .execute(),
      this.db
        .selectFrom('payouts')
        .select((eb) => eb.fn.countAll<string>().as('total'))
        .where('operator_id', '=', operatorId)
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('ledger_entries as le')
        .leftJoin('bookings as b', 'b.id', 'le.booking_id')
        .leftJoin('trips as t', 't.id', 'b.trip_id')
        .select(['le.entry_type', 'le.amount_paise'])
        .where('le.operator_id', '=', operatorId)
        .where('le.entry_type', '<>', 'payout')
        .where(
          sql<boolean>`NOT EXISTS (SELECT 1 FROM payout_ledger_links pll WHERE pll.ledger_entry_id = le.id)`,
        )
        .where((eb) =>
          eb.or([
            eb('t.status', 'in', ['completed', 'cancelled']),
            eb('le.refund_id', 'is not', null),
          ]),
        )
        .execute(),
      this.db
        .selectFrom('payouts')
        .select(['net_paise'])
        .where('operator_id', '=', operatorId)
        .where('carried_forward_to_payout_id', 'is', null)
        .where('net_paise', '<', '0')
        .execute(),
    ]);

    const carryIn = unabsorbedNegatives.reduce((acc, p) => acc + Math.abs(Number(p.net_paise)), 0);
    const pendingSummary = computePayoutSummary(
      unlinkedEntries.map((e) => ({
        entryType: e.entry_type,
        amountPaise: Number(e.amount_paise),
      })),
      carryIn,
    );

    return {
      items: items.map((p) => this.serializePayout(p)),
      page,
      limit,
      total: Number(totalRow.total),
      pendingSummary,
      nextPayoutDate: computeNextPayoutDate(op.payout_frequency, op.payout_day, now),
    };
  }

  async listAdminPayouts(filters: {
    status?: PayoutStatus;
    operatorId?: string;
    page: number;
    limit: number;
  }) {
    const offset = (filters.page - 1) * filters.limit;
    let query = this.db
      .selectFrom('payouts')
      .innerJoin('operators', 'operators.id', 'payouts.operator_id');

    if (filters.status) {
      query = query.where('payouts.status', '=', filters.status);
    }
    if (filters.operatorId) {
      query = query.where('payouts.operator_id', '=', filters.operatorId);
    }

    const [rows, totalRow] = await Promise.all([
      query
        .select([
          'payouts.id',
          'payouts.operator_id',
          'operators.name as operator_name',
          'payouts.period_start',
          'payouts.period_end',
          'payouts.gross_paise',
          'payouts.refunds_paise',
          'payouts.commission_paise',
          'payouts.gateway_fee_paise',
          'payouts.carry_forward_in_paise',
          'payouts.net_paise',
          'payouts.status',
          'payouts.bank_reference',
          'payouts.failure_reason',
          'payouts.approved_at',
          'payouts.paid_at',
          'payouts.created_at',
        ])
        .orderBy('payouts.created_at', 'desc')
        .limit(filters.limit)
        .offset(offset)
        .execute(),
      query.select((eb) => eb.fn.countAll<string>().as('total')).executeTakeFirstOrThrow(),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        operatorId: r.operator_id,
        operatorName: r.operator_name,
        periodStart: r.period_start,
        periodEnd: r.period_end,
        grossPaise: Number(r.gross_paise),
        refundsPaise: Number(r.refunds_paise),
        commissionPaise: Number(r.commission_paise),
        gatewayFeePaise: Number(r.gateway_fee_paise),
        carryForwardInPaise: Number(r.carry_forward_in_paise),
        netPaise: Number(r.net_paise),
        status: r.status,
        bankReference: r.bank_reference,
        failureReason: r.failure_reason,
        approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
        paidAt: r.paid_at ? r.paid_at.toISOString() : null,
        createdAt: r.created_at.toISOString(),
      })),
      page: filters.page,
      limit: filters.limit,
      total: Number(totalRow.total),
    };
  }

  async getPayoutStatement(payoutId: string, actorUser: AuthUser) {
    const payout = await this.db
      .selectFrom('payouts')
      .innerJoin('operators', 'operators.id', 'payouts.operator_id')
      .select([
        'payouts.id',
        'payouts.operator_id',
        'operators.name as operator_name',
        'operators.commission_bps',
        'operators.gateway_fee_bearer',
        'payouts.period_start',
        'payouts.period_end',
        'payouts.gross_paise',
        'payouts.refunds_paise',
        'payouts.commission_paise',
        'payouts.gateway_fee_paise',
        'payouts.carry_forward_in_paise',
        'payouts.net_paise',
        'payouts.status',
        'payouts.bank_reference',
        'payouts.failure_reason',
        'payouts.approved_at',
        'payouts.paid_at',
        'payouts.created_at',
      ])
      .where('payouts.id', '=', payoutId)
      .executeTakeFirst();

    if (!payout) {
      throw new AppError(404, 'NOT_FOUND', 'Payout not found');
    }
    if (actorUser.role !== 'super_admin' && actorUser.operatorId !== payout.operator_id) {
      throw new AppError(404, 'NOT_FOUND', 'Payout not found');
    }

    const lineItems = await this.db
      .selectFrom('payout_ledger_links as pll')
      .innerJoin('ledger_entries as le', 'le.id', 'pll.ledger_entry_id')
      .leftJoin('bookings as b', 'b.id', 'le.booking_id')
      .leftJoin('trips as t', 't.id', 'b.trip_id')
      .leftJoin('routes as r', 'r.id', 't.route_id')
      .select([
        'le.id as ledgerEntryId',
        'le.booking_id as bookingId',
        'le.payment_id as paymentId',
        'le.refund_id as refundId',
        'le.entry_type as entryType',
        'le.amount_paise as amountPaise',
        'le.created_at as recordedAt',
        'b.ticket_code as ticketCode',
        'b.passenger_name as passengerName',
        'b.seats_count as seatsCount',
        't.service_date as serviceDate',
        't.status as tripStatus',
        'r.name as routeName',
      ])
      .where('pll.payout_id', '=', payoutId)
      .orderBy('le.created_at', 'asc')
      .execute();

    return {
      payout: {
        id: payout.id,
        operatorId: payout.operator_id,
        operatorName: payout.operator_name,
        commissionBps: payout.commission_bps,
        gatewayFeeBearer: payout.gateway_fee_bearer,
        periodStart: payout.period_start,
        periodEnd: payout.period_end,
        grossPaise: Number(payout.gross_paise),
        refundsPaise: Number(payout.refunds_paise),
        commissionPaise: Number(payout.commission_paise),
        gatewayFeePaise: Number(payout.gateway_fee_paise),
        carryForwardInPaise: Number(payout.carry_forward_in_paise),
        netPaise: Number(payout.net_paise),
        status: payout.status,
        bankReference: payout.bank_reference,
        failureReason: payout.failure_reason,
        approvedAt: payout.approved_at ? payout.approved_at.toISOString() : null,
        paidAt: payout.paid_at ? payout.paid_at.toISOString() : null,
        createdAt: payout.created_at.toISOString(),
      },
      lineItems: lineItems.map((l) => ({
        ledgerEntryId: l.ledgerEntryId,
        bookingId: l.bookingId,
        paymentId: l.paymentId,
        refundId: l.refundId,
        entryType: l.entryType,
        amountPaise: Number(l.amountPaise),
        ticketCode: l.ticketCode,
        passengerName: l.passengerName,
        seatsCount: l.seatsCount,
        serviceDate: l.serviceDate,
        tripStatus: l.tripStatus,
        routeName: l.routeName,
        recordedAt: l.recordedAt.toISOString(),
      })),
      taxTodoNotice:
        'TODO(human): Amounts are pre-tax integer paise. GST / TDS / TCS rules to be confirmed with CA before live payouts.',
    };
  }

  async exportPayoutCsv(payoutId: string, actorUser: AuthUser): Promise<string> {
    const stmt = await this.getPayoutStatement(payoutId, actorUser);
    const lines: string[] = [
      [
        'PayoutId',
        'Operator',
        'PeriodStart',
        'PeriodEnd',
        'ServiceDate',
        'Route',
        'TicketCode',
        'Passenger',
        'Seats',
        'EntryType',
        'AmountPaise',
        'AmountINR',
        'RecordedAt',
      ].join(','),
    ];

    for (const item of stmt.lineItems) {
      lines.push(
        [
          stmt.payout.id,
          stmt.payout.operatorName,
          stmt.payout.periodStart,
          stmt.payout.periodEnd,
          item.serviceDate ?? '',
          item.routeName ?? '',
          item.ticketCode ?? '',
          item.passengerName ?? '',
          item.seatsCount ?? '',
          item.entryType,
          item.amountPaise,
          formatPaiseToInr(item.amountPaise),
          item.recordedAt,
        ]
          .map(csvEscape)
          .join(','),
      );
    }

    lines.push('');
    lines.push(
      `Summary,GrossPaise,${stmt.payout.grossPaise},${formatPaiseToInr(stmt.payout.grossPaise)}`,
    );
    lines.push(
      `Summary,RefundsPaise,-${stmt.payout.refundsPaise},${formatPaiseToInr(-stmt.payout.refundsPaise)}`,
    );
    lines.push(
      `Summary,CommissionPaise,-${stmt.payout.commissionPaise},${formatPaiseToInr(-stmt.payout.commissionPaise)}`,
    );
    lines.push(
      `Summary,GatewayFeePaise,-${stmt.payout.gatewayFeePaise},${formatPaiseToInr(-stmt.payout.gatewayFeePaise)}`,
    );
    lines.push(
      `Summary,CarryForwardInPaise,-${stmt.payout.carryForwardInPaise},${formatPaiseToInr(-stmt.payout.carryForwardInPaise)}`,
    );
    lines.push(
      `Summary,NetPaise,${stmt.payout.netPaise},${formatPaiseToInr(stmt.payout.netPaise)}`,
    );
    lines.push(`Note,"${stmt.taxTodoNotice.replace(/"/g, '""')}"`);

    return lines.join('\r\n');
  }

  async getReconciliationReport(filters: { operatorId?: string; limit: number }) {
    let query = this.db
      .selectFrom('payments as p')
      .innerJoin('booking_groups as bg', 'bg.id', 'p.group_id')
      .innerJoin('bookings as b', 'b.group_id', 'bg.id')
      .innerJoin('operators as o', 'o.id', 'b.operator_id')
      .select([
        'p.id as payment_id',
        'p.razorpay_order_id',
        'p.razorpay_payment_id',
        'p.amount_paise as payment_amount_paise',
        'p.gateway_fee_paise',
        'p.status as payment_status',
        'o.id as operator_id',
        'o.name as operator_name',
        'o.gateway_fee_bearer',
      ])
      .distinctOn('p.id')
      .where('p.status', 'in', ['captured', 'refunded_partial', 'refunded_full']);

    if (filters.operatorId) {
      query = query.where('b.operator_id', '=', filters.operatorId);
    }

    const paymentRows = await query.orderBy('p.id', 'desc').limit(filters.limit).execute();

    const reportItems = [];
    let mismatchCount = 0;

    for (const p of paymentRows) {
      const ledgerSums = await this.db
        .selectFrom('ledger_entries')
        .select(['entry_type', sql<string>`COALESCE(SUM(amount_paise), 0)`.as('sum_paise')])
        .where('payment_id', '=', p.payment_id)
        .groupBy('entry_type')
        .execute();

      const byType = new Map(ledgerSums.map((l) => [l.entry_type, Number(l.sum_paise)]));
      const recordedRevenuePaise = byType.get('booking_revenue') ?? 0;
      const recordedRefundsPaise = -(byType.get('refund') ?? 0);
      const recordedGatewayFeePaise = -(byType.get('gateway_fee') ?? 0);
      const expectedPaymentPaise = Number(p.payment_amount_paise);

      const processedRefundsRow = await this.db
        .selectFrom('refunds')
        .select(sql<string>`COALESCE(SUM(amount_paise), 0)`.as('total_refund_paise'))
        .where('payment_id', '=', p.payment_id)
        .where('status', 'in', ['pending', 'processed'])
        .executeTakeFirstOrThrow();
      const recordedRefundRowsPaise = Number(processedRefundsRow.total_refund_paise);

      const reasons: string[] = [];
      if (recordedRevenuePaise !== expectedPaymentPaise) {
        reasons.push(`revenue_mismatch(${recordedRevenuePaise} vs ${expectedPaymentPaise})`);
      }
      if (recordedRefundsPaise !== recordedRefundRowsPaise) {
        reasons.push(`refund_mismatch(${recordedRefundsPaise} vs ${recordedRefundRowsPaise})`);
      }
      const expectedOpFee =
        p.gateway_fee_bearer === 'operator' ? Number(p.gateway_fee_paise ?? 0) : 0;
      if (recordedGatewayFeePaise !== expectedOpFee) {
        reasons.push(`fee_mismatch(${recordedGatewayFeePaise} vs ${expectedOpFee})`);
      }

      if (reasons.length > 0) mismatchCount += 1;
      reportItems.push({
        paymentId: p.payment_id,
        operatorId: p.operator_id,
        operatorName: p.operator_name,
        razorpayOrderId: p.razorpay_order_id,
        razorpayPaymentId: p.razorpay_payment_id,
        paymentStatus: p.payment_status,
        paymentAmountPaise: expectedPaymentPaise,
        recordedRevenuePaise,
        recordedRefundsPaise,
        recordedGatewayFeePaise,
        matched: reasons.length === 0,
        mismatches: reasons,
      });
    }

    return {
      totalPaymentsChecked: reportItems.length,
      mismatchCount,
      items: reportItems,
    };
  }

  private serializePayout(row: {
    id: string;
    operator_id: string;
    period_start: string;
    period_end: string;
    gross_paise: string;
    refunds_paise: string;
    commission_paise: string;
    gateway_fee_paise: string;
    carry_forward_in_paise: string;
    net_paise: string;
    status: PayoutStatus;
    bank_reference: string | null;
    failure_reason: string | null;
    approved_at: Date | null;
    paid_at: Date | null;
    created_at: Date;
  }) {
    return {
      id: row.id,
      operatorId: row.operator_id,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      grossPaise: Number(row.gross_paise),
      refundsPaise: Number(row.refunds_paise),
      commissionPaise: Number(row.commission_paise),
      gatewayFeePaise: Number(row.gateway_fee_paise),
      carryForwardInPaise: Number(row.carry_forward_in_paise),
      netPaise: Number(row.net_paise),
      status: row.status,
      bankReference: row.bank_reference,
      failureReason: row.failure_reason,
      approvedAt: row.approved_at ? row.approved_at.toISOString() : null,
      paidAt: row.paid_at ? row.paid_at.toISOString() : null,
      createdAt: row.created_at.toISOString(),
    };
  }
}
