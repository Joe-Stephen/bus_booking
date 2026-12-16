import { createHash, timingSafeEqual } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Database } from '../../db/database.js';

export function constantTimeTokenEquals(expectedToken: string, providedToken: string): boolean {
  const a = createHash('sha256').update(expectedToken).digest();
  const b = createHash('sha256').update(providedToken).digest();
  return timingSafeEqual(a, b);
}

export class RefundsRepository {
  private readonly db: Kysely<Database>;

  constructor(db: Kysely<Database>) {
    this.db = db;
  }

  async findBookingForRefundPreview(bookingId: string) {
    return this.db
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .leftJoin('refunds', 'refunds.booking_id', 'bookings.id')
      .select([
        'bookings.id',
        'bookings.group_id',
        'bookings.operator_id',
        'bookings.trip_id',
        'bookings.seats_count',
        'bookings.amount_paise',
        'bookings.status',
        'bookings.refund_policy_snapshot',
        'bookings.ticket_token',
        'booking_groups.user_id',
        'trips.departs_at',
        'refunds.id as refund_id',
        'refunds.amount_paise as refund_amount_paise',
        'refunds.percent_applied as refund_percent_applied',
        'refunds.status as refund_status',
        'refunds.razorpay_refund_id',
      ])
      .where('bookings.id', '=', bookingId)
      .executeTakeFirst();
  }

  async findRefundByBookingId(bookingId: string) {
    return this.db
      .selectFrom('refunds')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .executeTakeFirst();
  }
}
