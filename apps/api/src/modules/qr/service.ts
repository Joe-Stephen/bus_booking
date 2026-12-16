import type { FastifyBaseLogger } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { generateSignedQrToken, hashOpaqueToken, verifySignedQrToken } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { maskPhone } from '../../lib/pii.js';
import type { InMemoryRateLimiter } from '../../lib/rate-limit.js';
import type { AuditService } from '../audit/service.js';
import { constantTimeTokenEquals } from '../refunds/repository.js';
import { TripsRepository } from '../trips/repository.js';

export class QrService {
  private readonly db: Kysely<Database>;
  private readonly tripsRepo: TripsRepository;
  private readonly audit: AuditService;
  private readonly rateLimiter: InMemoryRateLimiter;
  private readonly env: AppEnv;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    tripsRepo: TripsRepository;
    audit: AuditService;
    rateLimiter: InMemoryRateLimiter;
    env: AppEnv;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.tripsRepo = deps.tripsRepo;
    this.audit = deps.audit;
    this.rateLimiter = deps.rateLimiter;
    this.env = deps.env;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  async resolveQrToken(qrToken: string, clientIp: string) {
    const rl = this.rateLimiter.consume(`qr_resolve:${clientIp}`, 60, 60 * 1000);
    if (!rl.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many QR lookup requests');
    }

    if (!verifySignedQrToken(qrToken, this.env.JWT_SECRET)) {
      throw new AppError(404, 'NOT_FOUND', 'QR code is invalid or expired');
    }

    const tokenHash = hashOpaqueToken(qrToken);
    const qrRow = await this.db
      .selectFrom('qr_tokens')
      .innerJoin('operators', 'operators.id', 'qr_tokens.operator_id')
      .select([
        'qr_tokens.id',
        'qr_tokens.operator_id',
        'qr_tokens.target_type',
        'qr_tokens.bus_id',
        'qr_tokens.route_id',
        'operators.name as operator_name',
        'operators.slug as operator_slug',
        'operators.status as operator_status',
      ])
      .where('qr_tokens.token_hash', '=', tokenHash)
      .where('qr_tokens.revoked_at', 'is', null)
      .executeTakeFirst();

    if (!qrRow || qrRow.operator_status !== 'active') {
      throw new AppError(404, 'NOT_FOUND', 'QR code is invalid or revoked');
    }

    const now = this.nowFn();
    let tripsQuery = this.db
      .selectFrom('trips')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .select([
        'trips.id',
        'trips.route_id',
        'trips.service_date',
        'trips.departs_at',
        'trips.seats_total',
        'trips.seats_available',
        'trips.fare_paise',
        'routes.name as route_name',
        'buses.name as bus_name',
      ])
      .where('trips.operator_id', '=', qrRow.operator_id)
      .where('trips.status', '=', 'scheduled')
      .where('routes.status', '=', 'active')
      .where('trips.departs_at', '>=', now)
      .orderBy('trips.departs_at', 'asc')
      .limit(25);

    if (qrRow.target_type === 'bus' && qrRow.bus_id) {
      tripsQuery = tripsQuery.where('trips.bus_id', '=', qrRow.bus_id);
    } else if (qrRow.target_type === 'route' && qrRow.route_id) {
      tripsQuery = tripsQuery.where('trips.route_id', '=', qrRow.route_id);
    }

    const upcomingRows = await tripsQuery.execute();
    const upcomingTrips = await Promise.all(
      upcomingRows.map((row) => this.tripsRepo.findPublicTripById(row.id)),
    );

    return {
      targetType: qrRow.target_type,
      operatorName: qrRow.operator_name,
      operatorSlug: qrRow.operator_slug,
      trips: upcomingTrips.filter((t): t is NonNullable<typeof t> => Boolean(t)),
    };
  }

  async resolveTicketToken(ticketToken: string, clientIp: string) {
    const rl = this.rateLimiter.consume(`ticket_view:${clientIp}`, 60, 60 * 1000);
    if (!rl.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many ticket requests');
    }

    const tokenHash = hashOpaqueToken(ticketToken);
    const row = await this.db
      .selectFrom('bookings')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .innerJoin('operators', 'operators.id', 'bookings.operator_id')
      .innerJoin('stops as bs', 'bs.id', 'bookings.boarding_stop_id')
      .innerJoin('stops as als', 'als.id', 'bookings.alighting_stop_id')
      .leftJoin('payments', 'payments.group_id', 'bookings.group_id')
      .leftJoin('refunds', 'refunds.booking_id', 'bookings.id')
      .select([
        'bookings.id',
        'bookings.trip_id',
        'bookings.passenger_name',
        'bookings.passenger_phone',
        'bookings.seats_count',
        'bookings.amount_paise',
        'bookings.status',
        'bookings.hold_expires_at',
        'bookings.ticket_code',
        'bookings.ticket_token',
        'bookings.created_at',
        'trips.service_date',
        'trips.departs_at',
        'trips.status as trip_status',
        'routes.name as route_name',
        'buses.name as bus_name',
        'buses.reg_no as bus_reg_no',
        'operators.name as operator_name',
        'bs.name as boarding_stop_name',
        'als.name as alighting_stop_name',
        'payments.razorpay_order_id',
        'payments.status as payment_status',
        'refunds.amount_paise as refund_amount_paise',
        'refunds.percent_applied as refund_percent_applied',
        'refunds.status as refund_status',
      ])
      .where('bookings.ticket_token_hash', '=', tokenHash)
      .executeTakeFirst();

    if (!row || !constantTimeTokenEquals(row.ticket_token, ticketToken)) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }

    return {
      ticket: {
        id: row.id,
        tripId: row.trip_id,
        operatorName: row.operator_name,
        routeName: row.route_name,
        busName: row.bus_name,
        busRegNo: row.bus_reg_no,
        serviceDate: row.service_date,
        departsAt: row.departs_at.toISOString(),
        tripStatus: row.trip_status,
        boardingStopName: row.boarding_stop_name,
        alightingStopName: row.alighting_stop_name,
        passengerName: row.passenger_name,
        passengerPhoneMasked: maskPhone(row.passenger_phone),
        seatsCount: row.seats_count,
        amountPaise: Number(row.amount_paise),
        status: row.status,
        holdExpiresAt: row.hold_expires_at.toISOString(),
        ticketCode: row.ticket_code,
        ticketToken: row.ticket_token,
        razorpayOrderId: row.razorpay_order_id,
        razorpayKeyId: this.env.RAZORPAY_KEY_ID,
        paymentStatus: row.payment_status,
        refund: row.refund_status
          ? {
              amountPaise: Number(row.refund_amount_paise),
              percentApplied: row.refund_percent_applied,
              status: row.refund_status,
            }
          : null,
        trackingAvailable: row.status === 'confirmed' || row.status === 'completed',
        createdAt: row.created_at.toISOString(),
      },
    };
  }

  async listOperatorQrTokens(operatorId: string) {
    const rows = await this.db
      .selectFrom('qr_tokens')
      .leftJoin('buses', 'buses.id', 'qr_tokens.bus_id')
      .leftJoin('routes', 'routes.id', 'qr_tokens.route_id')
      .select([
        'qr_tokens.id',
        'qr_tokens.target_type',
        'qr_tokens.bus_id',
        'qr_tokens.route_id',
        'qr_tokens.token_value',
        'qr_tokens.created_at',
        'buses.reg_no as bus_reg_no',
        'buses.name as bus_name',
        'routes.name as route_name',
      ])
      .where('qr_tokens.operator_id', '=', operatorId)
      .where('qr_tokens.revoked_at', 'is', null)
      .orderBy('qr_tokens.created_at', 'desc')
      .execute();

    return rows.map((r) => ({
      id: r.id,
      targetType: r.target_type,
      busId: r.bus_id,
      busLabel: r.bus_reg_no ? `${r.bus_reg_no} (${r.bus_name})` : null,
      routeId: r.route_id,
      routeName: r.route_name,
      qrToken: r.token_value,
      qrPath: r.token_value ? `/q/${r.token_value}` : null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async rotateQrToken(
    operatorId: string,
    actorUserId: string,
    targetType: 'bus' | 'route',
    targetId: string,
  ) {
    const now = this.nowFn();
    const newToken = generateSignedQrToken(this.env.JWT_SECRET);
    const newHash = hashOpaqueToken(newToken);

    const created = await this.db.transaction().execute(async (trx) => {
      if (targetType === 'bus') {
        const bus = await trx
          .selectFrom('buses')
          .select(['id'])
          .where('id', '=', targetId)
          .where('operator_id', '=', operatorId)
          .executeTakeFirst();
        if (!bus) {
          throw new AppError(404, 'NOT_FOUND', 'Bus not found');
        }
        await trx
          .updateTable('qr_tokens')
          .set({ revoked_at: now, token_value: null })
          .where('operator_id', '=', operatorId)
          .where('bus_id', '=', targetId)
          .where('revoked_at', 'is', null)
          .execute();
        await trx
          .updateTable('buses')
          .set({ qr_token: newToken, updated_at: now })
          .where('id', '=', targetId)
          .execute();
      } else {
        const route = await trx
          .selectFrom('routes')
          .select(['id'])
          .where('id', '=', targetId)
          .where('operator_id', '=', operatorId)
          .executeTakeFirst();
        if (!route) {
          throw new AppError(404, 'NOT_FOUND', 'Route not found');
        }
        await trx
          .updateTable('qr_tokens')
          .set({ revoked_at: now, token_value: null })
          .where('operator_id', '=', operatorId)
          .where('route_id', '=', targetId)
          .where('revoked_at', 'is', null)
          .execute();
      }

      const row = await trx
        .insertInto('qr_tokens')
        .values({
          operator_id: operatorId,
          target_type: targetType,
          bus_id: targetType === 'bus' ? targetId : null,
          route_id: targetType === 'route' ? targetId : null,
          token_hash: newHash,
          token_value: newToken,
        })
        .returning(['id', 'target_type', 'bus_id', 'route_id', 'created_at'])
        .executeTakeFirstOrThrow();

      await this.audit.record(
        {
          actorUserId,
          action: 'qr_token.rotated',
          entity: targetType,
          entityId: targetId,
          meta: { qrTokenId: row.id },
        },
        trx,
      );

      return row;
    });

    this.logger.info(
      { operatorId, targetType, targetId, qrTokenId: created.id },
      'Rotated signed QR token',
    );

    return {
      id: created.id,
      targetType: created.target_type,
      busId: created.bus_id,
      routeId: created.route_id,
      qrToken: newToken,
      qrPath: `/q/${newToken}`,
      createdAt: created.created_at.toISOString(),
    };
  }

  async verifyConductorTicket(operatorId: string, ticketCode: string) {
    const row = await this.db
      .selectFrom('bookings')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('buses', 'buses.id', 'trips.bus_id')
      .innerJoin('stops as bs', 'bs.id', 'bookings.boarding_stop_id')
      .innerJoin('stops as als', 'als.id', 'bookings.alighting_stop_id')
      .select([
        'bookings.id',
        'bookings.ticket_code',
        'bookings.passenger_name',
        'bookings.passenger_phone',
        'bookings.seats_count',
        'bookings.amount_paise',
        'bookings.status',
        'trips.service_date',
        'trips.departs_at',
        'routes.name as route_name',
        'buses.reg_no as bus_reg_no',
        'bs.name as boarding_stop_name',
        'als.name as alighting_stop_name',
      ])
      .where('bookings.operator_id', '=', operatorId)
      .where('bookings.ticket_code', '=', ticketCode)
      .executeTakeFirst();

    if (!row) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }

    return {
      ticket: {
        bookingId: row.id,
        ticketCode: row.ticket_code,
        status: row.status,
        validForBoarding: row.status === 'confirmed',
        passengerName: row.passenger_name,
        passengerPhoneMasked: maskPhone(row.passenger_phone),
        seatsCount: row.seats_count,
        amountPaise: Number(row.amount_paise),
        serviceDate: row.service_date,
        departsAt: row.departs_at.toISOString(),
        routeName: row.route_name,
        busRegNo: row.bus_reg_no,
        boardingStopName: row.boarding_stop_name,
        alightingStopName: row.alighting_stop_name,
      },
    };
  }
}
