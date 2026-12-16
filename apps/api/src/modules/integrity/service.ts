import { sql, type Kysely } from 'kysely';
import type { Database } from '../../db/database.js';
import type { PlatformMetrics } from '../../lib/metrics.js';

export interface SeatsMismatchIssue {
  tripId: string;
  operatorId: string;
  serviceDate: string;
  seatsTotal: number;
  seatsAvailable: number;
  expectedAvailable: number;
}

export interface OrphanBookingIssue {
  bookingId: string;
  operatorId: string;
  tripId: string;
  status: string;
  reason: 'confirmed_without_captured_payment' | 'stale_expired_hold';
}

export interface LedgerPaymentMismatchIssue {
  paymentId: string;
  groupId: string;
  paymentAmountPaise: number;
  ledgerRevenuePaise: number;
}

export interface LedgerRefundMismatchIssue {
  refundId: string;
  bookingId: string;
  refundAmountPaise: number;
  ledgerRefundPaise: number;
}

export interface FailedWebhookIssue {
  id: string;
  eventId: string;
  eventType: string;
  errorMessage: string | null;
  receivedAt: string;
}

export interface IntegrityAuditReport {
  clean: boolean;
  issueCount: number;
  checkedAt: string;
  checks: {
    seatsMismatches: SeatsMismatchIssue[];
    orphanBookings: OrphanBookingIssue[];
    unledgeredCapturedPayments: LedgerPaymentMismatchIssue[];
    unledgeredProcessedRefunds: LedgerRefundMismatchIssue[];
    failedWebhooks: FailedWebhookIssue[];
  };
}

export class IntegrityService {
  private readonly db: Kysely<Database>;
  private readonly metrics?: PlatformMetrics;
  private readonly nowFn: () => Date;

  constructor(deps: { db: Kysely<Database>; metrics?: PlatformMetrics; nowFn?: () => Date }) {
    this.db = deps.db;
    this.metrics = deps.metrics;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  async runAudit(): Promise<IntegrityAuditReport> {
    const now = this.nowFn();
    const staleHoldCutoff = new Date(now.getTime() - 15 * 60_000);

    const [
      seatsMismatchRes,
      confirmedNoPaymentRes,
      staleHoldsRes,
      paymentLedgerRes,
      refundLedgerRes,
      failedWebhooksRes,
    ] = await Promise.all([
      sql<{
        trip_id: string;
        operator_id: string;
        service_date: string;
        seats_total: number;
        seats_available: number;
        expected_available: string;
      }>`
        SELECT
          t.id AS trip_id,
          t.operator_id,
          t.service_date::text AS service_date,
          t.seats_total,
          t.seats_available,
          (t.seats_total - COALESCE(SUM(b.seats_count) FILTER (WHERE b.status IN ('pending_payment', 'confirmed')), 0))::bigint AS expected_available
        FROM trips t
        LEFT JOIN bookings b ON b.trip_id = t.id
        GROUP BY t.id
        HAVING t.seats_available < 0
            OR t.seats_available > t.seats_total
            OR t.seats_available <> (
              t.seats_total - COALESCE(SUM(b.seats_count) FILTER (WHERE b.status IN ('pending_payment', 'confirmed')), 0)
            )
        ORDER BY t.service_date DESC
        LIMIT 100
      `.execute(this.db),

      sql<{
        booking_id: string;
        operator_id: string;
        trip_id: string;
        status: string;
      }>`
        SELECT
          b.id AS booking_id,
          b.operator_id,
          b.trip_id,
          b.status
        FROM bookings b
        WHERE b.status = 'confirmed'
          AND NOT EXISTS (
            SELECT 1 FROM payments p
            WHERE p.group_id = b.group_id AND p.status = 'captured'
          )
        ORDER BY b.created_at DESC
        LIMIT 100
      `.execute(this.db),

      this.db
        .selectFrom('bookings')
        .select(['id', 'operator_id', 'trip_id', 'status'])
        .where('status', '=', 'pending_payment')
        .where('hold_expires_at', '<', staleHoldCutoff)
        .limit(100)
        .execute(),

      sql<{
        payment_id: string;
        group_id: string;
        payment_amount_paise: string;
        ledger_revenue_paise: string;
      }>`
        SELECT
          p.id AS payment_id,
          p.group_id,
          p.amount_paise::bigint AS payment_amount_paise,
          COALESCE(SUM(le.amount_paise) FILTER (WHERE le.entry_type = 'booking_revenue'), 0)::bigint AS ledger_revenue_paise
        FROM payments p
        LEFT JOIN ledger_entries le ON le.payment_id = p.id
        WHERE p.status = 'captured'
        GROUP BY p.id
        HAVING COALESCE(SUM(le.amount_paise) FILTER (WHERE le.entry_type = 'booking_revenue'), 0) <> p.amount_paise
        ORDER BY p.created_at DESC
        LIMIT 100
      `.execute(this.db),

      sql<{
        refund_id: string;
        booking_id: string;
        refund_amount_paise: string;
        ledger_refund_paise: string;
      }>`
        SELECT
          r.id AS refund_id,
          r.booking_id,
          r.amount_paise::bigint AS refund_amount_paise,
          COALESCE(SUM(le.amount_paise) FILTER (WHERE le.entry_type = 'refund'), 0)::bigint AS ledger_refund_paise
        FROM refunds r
        LEFT JOIN ledger_entries le ON le.refund_id = r.id
        WHERE r.status = 'processed' AND r.amount_paise > 0
        GROUP BY r.id
        HAVING COALESCE(SUM(le.amount_paise) FILTER (WHERE le.entry_type = 'refund'), 0) <> -r.amount_paise
        ORDER BY r.created_at DESC
        LIMIT 100
      `.execute(this.db),

      this.db
        .selectFrom('webhook_events')
        .select(['id', 'event_id', 'event_type', 'error_message', 'received_at'])
        .where('status', '=', 'failed')
        .orderBy('received_at', 'desc')
        .limit(100)
        .execute(),
    ]);

    const seatsMismatches: SeatsMismatchIssue[] = seatsMismatchRes.rows.map((r) => ({
      tripId: r.trip_id,
      operatorId: r.operator_id,
      serviceDate: r.service_date,
      seatsTotal: r.seats_total,
      seatsAvailable: r.seats_available,
      expectedAvailable: Number(r.expected_available),
    }));

    const orphanBookings: OrphanBookingIssue[] = [
      ...confirmedNoPaymentRes.rows.map((r) => ({
        bookingId: r.booking_id,
        operatorId: r.operator_id,
        tripId: r.trip_id,
        status: r.status,
        reason: 'confirmed_without_captured_payment' as const,
      })),
      ...staleHoldsRes.map((r) => ({
        bookingId: r.id,
        operatorId: r.operator_id,
        tripId: r.trip_id,
        status: r.status,
        reason: 'stale_expired_hold' as const,
      })),
    ];

    const unledgeredCapturedPayments: LedgerPaymentMismatchIssue[] = paymentLedgerRes.rows.map(
      (r) => ({
        paymentId: r.payment_id,
        groupId: r.group_id,
        paymentAmountPaise: Number(r.payment_amount_paise),
        ledgerRevenuePaise: Number(r.ledger_revenue_paise),
      }),
    );

    const unledgeredProcessedRefunds: LedgerRefundMismatchIssue[] = refundLedgerRes.rows.map(
      (r) => ({
        refundId: r.refund_id,
        bookingId: r.booking_id,
        refundAmountPaise: Number(r.refund_amount_paise),
        ledgerRefundPaise: Number(r.ledger_refund_paise),
      }),
    );

    const failedWebhooks: FailedWebhookIssue[] = failedWebhooksRes.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      eventType: r.event_type,
      errorMessage: r.error_message,
      receivedAt: r.received_at.toISOString(),
    }));

    const issueCount =
      seatsMismatches.length +
      orphanBookings.length +
      unledgeredCapturedPayments.length +
      unledgeredProcessedRefunds.length +
      failedWebhooks.length;

    this.metrics?.recordIntegrityAudit(issueCount);

    return {
      clean: issueCount === 0,
      issueCount,
      checkedAt: now.toISOString(),
      checks: {
        seatsMismatches,
        orphanBookings,
        unledgeredCapturedPayments,
        unledgeredProcessedRefunds,
        failedWebhooks,
      },
    };
  }
}
