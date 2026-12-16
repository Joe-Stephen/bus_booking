import type { FastifyBaseLogger } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from '../../config/env.js';
import type { Database } from '../../db/database.js';
import { maskPhone } from '../../lib/pii.js';
import type { SmsProvider } from '../../lib/sms.js';
import type { NotificationHook } from '../refunds/service.js';
import type { EmailProvider, PushProvider } from './channels.js';
import type { RegisterDeviceInput, UpdateNotificationPreferencesInput } from './schemas.js';
import {
  formatUtcAsIstDisplay,
  renderNotificationTemplate,
  type NotificationTemplateKey,
} from './templates.js';

export class NotificationsService implements NotificationHook {
  private readonly db: Kysely<Database>;
  private readonly pushProvider: PushProvider;
  private readonly emailProvider: EmailProvider;
  private readonly smsProvider: SmsProvider;
  private readonly env: AppEnv;
  private readonly logger: FastifyBaseLogger;
  private readonly nowFn: () => Date;

  constructor(deps: {
    db: Kysely<Database>;
    pushProvider: PushProvider;
    emailProvider: EmailProvider;
    smsProvider: SmsProvider;
    env: AppEnv;
    logger: FastifyBaseLogger;
    nowFn?: () => Date;
  }) {
    this.db = deps.db;
    this.pushProvider = deps.pushProvider;
    this.emailProvider = deps.emailProvider;
    this.smsProvider = deps.smsProvider;
    this.env = deps.env;
    this.logger = deps.logger;
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  async registerDevice(userId: string, input: RegisterDeviceInput) {
    const now = this.nowFn();
    const row = await this.db
      .insertInto('device_tokens')
      .values({
        user_id: userId,
        token: input.token,
        platform: input.platform,
        subscription_json: input.subscriptionJson ?? null,
        last_seen_at: now,
      })
      .onConflict((oc) =>
        oc.column('token').doUpdateSet({
          user_id: userId,
          platform: input.platform,
          subscription_json: input.subscriptionJson ?? null,
          last_seen_at: now,
        }),
      )
      .returning(['id', 'platform', 'last_seen_at', 'created_at'])
      .executeTakeFirstOrThrow();

    return {
      id: row.id,
      platform: row.platform,
      lastSeenAt: row.last_seen_at.toISOString(),
    };
  }

  async getPreferences(userId: string) {
    const existing = await this.db
      .selectFrom('notification_preferences')
      .selectAll()
      .where('user_id', '=', userId)
      .executeTakeFirst();

    return {
      pushEnabled: existing?.push_enabled ?? true,
      emailEnabled: existing?.email_enabled ?? false,
      smsEnabled: existing?.sms_enabled ?? true,
      emailAddress: existing?.email_address ?? null,
      locale: existing?.locale ?? 'en',
    };
  }

  async updatePreferences(userId: string, input: UpdateNotificationPreferencesInput) {
    const now = this.nowFn();
    const current = await this.getPreferences(userId);
    const next = {
      push_enabled: input.pushEnabled ?? current.pushEnabled,
      email_enabled: input.emailEnabled ?? current.emailEnabled,
      sms_enabled: input.smsEnabled ?? current.smsEnabled,
      email_address: input.emailAddress !== undefined ? input.emailAddress : current.emailAddress,
      locale: input.locale ?? current.locale,
      updated_at: now,
    };

    const row = await this.db
      .insertInto('notification_preferences')
      .values({ user_id: userId, ...next })
      .onConflict((oc) => oc.column('user_id').doUpdateSet(next))
      .returningAll()
      .executeTakeFirstOrThrow();

    return {
      pushEnabled: row.push_enabled,
      emailEnabled: row.email_enabled,
      smsEnabled: row.sms_enabled,
      emailAddress: row.email_address,
      locale: row.locale,
    };
  }

  async listMyNotifications(userId: string, page: number, limit: number) {
    const offset = (page - 1) * limit;
    const rows = await this.db
      .selectFrom('notifications')
      .select([
        'id',
        'channel',
        'template_key',
        'locale',
        'payload',
        'status',
        'attempts',
        'last_error',
        'sent_at',
        'created_at',
      ])
      .where('user_id', '=', userId)
      .orderBy('created_at', 'desc')
      .limit(limit)
      .offset(offset)
      .execute();

    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      templateKey: r.template_key,
      locale: r.locale,
      payload: r.payload,
      status: r.status,
      attempts: r.attempts,
      lastError: r.last_error,
      sentAt: r.sent_at ? r.sent_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  private async enqueueForRecipient(input: {
    userId: string;
    operatorId: string | null;
    recipientPhone?: string | null;
    templateKey: NotificationTemplateKey;
    eventId: string;
    payload: Record<string, unknown>;
    allowSmsConfirmation?: boolean;
  }): Promise<void> {
    const prefs = await this.getPreferences(input.userId);
    const now = this.nowFn();

    if (prefs.pushEnabled) {
      const devices = await this.db
        .selectFrom('device_tokens')
        .select(['id'])
        .where('user_id', '=', input.userId)
        .execute();

      for (const dev of devices) {
        await this.db
          .insertInto('notifications')
          .values({
            user_id: input.userId,
            operator_id: input.operatorId,
            device_token_id: dev.id,
            channel: 'push',
            template_key: input.templateKey,
            locale: prefs.locale,
            recipient_hint: `device:${dev.id.slice(0, 8)}`,
            payload: input.payload,
            dedupe_key: `${input.templateKey}:${input.eventId}:${input.userId}:push:${dev.id}`,
            next_attempt_at: now,
          })
          .onConflict((oc) => oc.column('dedupe_key').doNothing())
          .execute();
      }
    }

    if (prefs.emailEnabled && prefs.emailAddress) {
      await this.db
        .insertInto('notifications')
        .values({
          user_id: input.userId,
          operator_id: input.operatorId,
          device_token_id: null,
          channel: 'email',
          template_key: input.templateKey,
          locale: prefs.locale,
          recipient_hint: prefs.emailAddress,
          payload: { ...input.payload, recipientEmail: prefs.emailAddress },
          dedupe_key: `${input.templateKey}:${input.eventId}:${input.userId}:email`,
          next_attempt_at: now,
        })
        .onConflict((oc) => oc.column('dedupe_key').doNothing())
        .execute();
    }

    // Strict scope rule: SMS is sent ONLY for OTP (AuthService) and booking_confirmed
    if (
      input.allowSmsConfirmation &&
      input.templateKey === 'booking_confirmed' &&
      prefs.smsEnabled &&
      input.recipientPhone
    ) {
      await this.db
        .insertInto('notifications')
        .values({
          user_id: input.userId,
          operator_id: input.operatorId,
          device_token_id: null,
          channel: 'sms',
          template_key: input.templateKey,
          locale: prefs.locale,
          recipient_hint: maskPhone(input.recipientPhone),
          payload: { ...input.payload, recipientPhone: input.recipientPhone },
          dedupe_key: `${input.templateKey}:${input.eventId}:${input.userId}:sms`,
          next_attempt_at: now,
        })
        .onConflict((oc) => oc.column('dedupe_key').doNothing())
        .execute();
    }
  }

  async onBookingGroupConfirmed(groupId: string): Promise<void> {
    try {
      const bookings = await this.db
        .selectFrom('bookings')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .innerJoin('trips', 'trips.id', 'bookings.trip_id')
        .innerJoin('routes', 'routes.id', 'trips.route_id')
        .select([
          'bookings.id',
          'booking_groups.user_id',
          'bookings.operator_id',
          'bookings.passenger_phone',
          'bookings.seats_count',
          'bookings.amount_paise',
          'bookings.ticket_code',
          'bookings.ticket_token',
          'trips.service_date',
          'trips.departs_at',
          'routes.name as route_name',
        ])
        .where('bookings.group_id', '=', groupId)
        .where('bookings.status', '=', 'confirmed')
        .execute();

      for (const b of bookings) {
        await this.enqueueForRecipient({
          userId: b.user_id,
          operatorId: b.operator_id,
          recipientPhone: b.passenger_phone,
          templateKey: 'booking_confirmed',
          eventId: b.id,
          allowSmsConfirmation: true,
          payload: {
            bookingId: b.id,
            ticketCode: b.ticket_code,
            ticketPath: `/t/${b.ticket_token}`,
            routeName: b.route_name,
            serviceDate: b.service_date,
            departsAtIst: formatUtcAsIstDisplay(b.departs_at),
            seatsCount: b.seats_count,
            amountPaise: Number(b.amount_paise),
          },
        });
      }
    } catch (err) {
      this.logger.error({ err, groupId }, 'Failed to enqueue booking_confirmed notifications');
    }
  }

  async onPaymentFailed(groupId: string): Promise<void> {
    try {
      const row = await this.db
        .selectFrom('bookings')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .innerJoin('trips', 'trips.id', 'bookings.trip_id')
        .innerJoin('routes', 'routes.id', 'trips.route_id')
        .select([
          'booking_groups.user_id',
          'bookings.operator_id',
          'trips.service_date',
          'routes.name as route_name',
        ])
        .where('bookings.group_id', '=', groupId)
        .limit(1)
        .executeTakeFirst();

      if (!row) return;

      await this.enqueueForRecipient({
        userId: row.user_id,
        operatorId: row.operator_id,
        templateKey: 'payment_failed',
        eventId: groupId,
        payload: {
          groupId,
          routeName: row.route_name,
          serviceDate: row.service_date,
        },
      });
    } catch (err) {
      this.logger.error({ err, groupId }, 'Failed to enqueue payment_failed notifications');
    }
  }

  async onRefundProcessed(refundId: string): Promise<void> {
    try {
      const row = await this.db
        .selectFrom('refunds')
        .innerJoin('bookings', 'bookings.id', 'refunds.booking_id')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .select([
          'refunds.id',
          'refunds.amount_paise',
          'booking_groups.user_id',
          'bookings.operator_id',
          'bookings.ticket_code',
        ])
        .where('refunds.id', '=', refundId)
        .executeTakeFirst();

      if (!row) return;

      await this.enqueueForRecipient({
        userId: row.user_id,
        operatorId: row.operator_id,
        templateKey: 'refund_processed',
        eventId: row.id,
        payload: {
          refundId: row.id,
          refundPaise: Number(row.amount_paise),
          ticketCode: row.ticket_code,
        },
      });
    } catch (err) {
      this.logger.error({ err, refundId }, 'Failed to enqueue refund_processed notifications');
    }
  }

  async onTripCancelled(input: {
    tripId: string;
    operatorId: string;
    reason: string;
    affectedBookingIds: string[];
  }): Promise<void> {
    try {
      if (input.affectedBookingIds.length === 0) return;
      const rows = await this.db
        .selectFrom('bookings')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .innerJoin('trips', 'trips.id', 'bookings.trip_id')
        .innerJoin('routes', 'routes.id', 'trips.route_id')
        .select([
          'bookings.id',
          'booking_groups.user_id',
          'bookings.ticket_code',
          'trips.service_date',
          'routes.name as route_name',
        ])
        .where('bookings.id', 'in', input.affectedBookingIds)
        .execute();

      for (const row of rows) {
        await this.enqueueForRecipient({
          userId: row.user_id,
          operatorId: input.operatorId,
          templateKey: 'trip_cancelled',
          eventId: `${input.tripId}:${row.id}`,
          payload: {
            tripId: input.tripId,
            bookingId: row.id,
            ticketCode: row.ticket_code,
            routeName: row.route_name,
            serviceDate: row.service_date,
            reason: input.reason,
          },
        });
      }
    } catch (err) {
      this.logger.error(
        { err, tripId: input.tripId },
        'Failed to enqueue trip_cancelled notifications',
      );
    }
  }

  async onTripLifecycle(tripId: string, status: 'live' | 'completed'): Promise<void> {
    try {
      const templateKey: NotificationTemplateKey =
        status === 'live' ? 'trip_started' : 'trip_ended';
      const rows = await this.db
        .selectFrom('bookings')
        .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
        .innerJoin('trips', 'trips.id', 'bookings.trip_id')
        .innerJoin('routes', 'routes.id', 'trips.route_id')
        .select([
          'bookings.id',
          'booking_groups.user_id',
          'bookings.operator_id',
          'routes.name as route_name',
        ])
        .where('bookings.trip_id', '=', tripId)
        .where('bookings.status', '=', 'confirmed')
        .execute();

      for (const row of rows) {
        await this.enqueueForRecipient({
          userId: row.user_id,
          operatorId: row.operator_id,
          templateKey,
          eventId: `${tripId}:${status}:${row.id}`,
          payload: { tripId, bookingId: row.id, routeName: row.route_name },
        });
      }
    } catch (err) {
      this.logger.error({ err, tripId, status }, 'Failed to enqueue trip lifecycle notifications');
    }
  }

  async onBusApproaching(input: {
    tripId: string;
    bookingId: string;
    userId: string;
    operatorId: string;
    boardingStopId: string;
    boardingStopName: string;
    etaMinutes: number;
  }): Promise<void> {
    try {
      await this.enqueueForRecipient({
        userId: input.userId,
        operatorId: input.operatorId,
        templateKey: 'bus_approaching',
        eventId: `${input.tripId}:${input.boardingStopId}:${input.bookingId}`,
        payload: {
          tripId: input.tripId,
          bookingId: input.bookingId,
          boardingStopName: input.boardingStopName,
          etaMinutes: input.etaMinutes,
        },
      });
    } catch (err) {
      this.logger.error(
        { err, tripId: input.tripId, bookingId: input.bookingId },
        'Failed to enqueue bus_approaching notification',
      );
    }
  }

  async enqueueUpcomingTripReminders(): Promise<number> {
    const now = this.nowFn();
    const horizon = new Date(now.getTime() + this.env.TRIP_REMINDER_HOURS_BEFORE * 60 * 60 * 1000);

    const rows = await this.db
      .selectFrom('bookings')
      .innerJoin('booking_groups', 'booking_groups.id', 'bookings.group_id')
      .innerJoin('trips', 'trips.id', 'bookings.trip_id')
      .innerJoin('routes', 'routes.id', 'trips.route_id')
      .innerJoin('stops', 'stops.id', 'bookings.boarding_stop_id')
      .select([
        'bookings.id',
        'booking_groups.user_id',
        'bookings.operator_id',
        'bookings.ticket_code',
        'trips.id as trip_id',
        'trips.departs_at',
        'routes.name as route_name',
        'stops.name as boarding_stop_name',
      ])
      .where('bookings.status', '=', 'confirmed')
      .where('trips.status', '=', 'scheduled')
      .where('trips.departs_at', '>', now)
      .where('trips.departs_at', '<=', horizon)
      .execute();

    for (const row of rows) {
      await this.enqueueForRecipient({
        userId: row.user_id,
        operatorId: row.operator_id,
        templateKey: 'trip_reminder',
        eventId: `${row.trip_id}:${row.id}`,
        payload: {
          tripId: row.trip_id,
          bookingId: row.id,
          ticketCode: row.ticket_code,
          routeName: row.route_name,
          boardingStopName: row.boarding_stop_name,
          departsAtIst: formatUtcAsIstDisplay(row.departs_at),
        },
      });
    }

    return rows.length;
  }

  async processPendingNotifications(limit = 50): Promise<{
    sent: number;
    retried: number;
    deadLettered: number;
  }> {
    const now = this.nowFn();
    let sent = 0;
    let retried = 0;
    let deadLettered = 0;

    const dueRows = await this.db.transaction().execute(async (trx) => {
      return trx
        .selectFrom('notifications')
        .selectAll()
        .where('status', '=', 'pending')
        .where('next_attempt_at', '<=', now)
        .orderBy('next_attempt_at', 'asc')
        .limit(limit)
        .forUpdate()
        .skipLocked()
        .execute();
    });

    for (const row of dueRows) {
      const attemptNo = row.attempts + 1;
      const rendered = renderNotificationTemplate(row.template_key, row.locale, row.payload);
      let ok = false;
      let permanentFailure = false;
      let errorMsg: string | undefined;

      try {
        if (row.channel === 'push') {
          if (!row.device_token_id) {
            permanentFailure = true;
            errorMsg = 'Missing device token reference';
          } else {
            const dev = await this.db
              .selectFrom('device_tokens')
              .select(['id', 'token', 'platform', 'subscription_json'])
              .where('id', '=', row.device_token_id)
              .executeTakeFirst();

            if (!dev) {
              permanentFailure = true;
              errorMsg = 'Device token no longer registered';
            } else {
              const pushRes = await this.pushProvider.send({
                token: dev.token,
                platform: dev.platform,
                subscriptionJson: dev.subscription_json,
                title: rendered.title,
                body: rendered.body,
                data: { templateKey: row.template_key },
              });
              if (pushRes.ok) {
                ok = true;
              } else {
                errorMsg = pushRes.error ?? 'Push delivery failed';
                if (pushRes.invalidToken) {
                  permanentFailure = true;
                  await this.db.deleteFrom('device_tokens').where('id', '=', dev.id).execute();
                }
              }
            }
          }
        } else if (row.channel === 'email') {
          const to =
            typeof row.payload.recipientEmail === 'string' ? row.payload.recipientEmail : '';
          if (!to) {
            permanentFailure = true;
            errorMsg = 'Missing recipient email address';
          } else {
            const emailRes = await this.emailProvider.send({
              to,
              subject: rendered.title,
              text: rendered.body,
            });
            ok = emailRes.ok;
            errorMsg = emailRes.error;
          }
        } else if (row.channel === 'sms') {
          // Enforce rule: SMS adapter may ONLY send OTP (AuthService) and booking_confirmed
          if (row.template_key !== 'booking_confirmed') {
            permanentFailure = true;
            errorMsg = `SMS disallowed for template ${row.template_key}`;
          } else {
            const phone =
              typeof row.payload.recipientPhone === 'string' ? row.payload.recipientPhone : '';
            if (!phone) {
              permanentFailure = true;
              errorMsg = 'Missing recipient phone';
            } else {
              await this.smsProvider.sendTransactional(phone, rendered.smsBody ?? rendered.body);
              ok = true;
            }
          }
        }
      } catch (err) {
        ok = false;
        errorMsg = err instanceof Error ? err.message : 'Notification dispatch exception';
      }

      if (ok) {
        await this.db
          .updateTable('notifications')
          .set({
            status: 'sent',
            attempts: attemptNo,
            last_error: null,
            sent_at: this.nowFn(),
            updated_at: this.nowFn(),
          })
          .where('id', '=', row.id)
          .execute();
        sent += 1;
      } else if (permanentFailure || attemptNo >= row.max_attempts) {
        await this.db
          .updateTable('notifications')
          .set({
            status: 'dead_letter',
            attempts: attemptNo,
            last_error: (errorMsg ?? 'Delivery failed').slice(0, 500),
            updated_at: this.nowFn(),
          })
          .where('id', '=', row.id)
          .execute();
        deadLettered += 1;
      } else {
        const backoffMs = Math.pow(2, attemptNo) * 30_000;
        await this.db
          .updateTable('notifications')
          .set({
            attempts: attemptNo,
            last_error: (errorMsg ?? 'Transient error').slice(0, 500),
            next_attempt_at: new Date(this.nowFn().getTime() + backoffMs),
            updated_at: this.nowFn(),
          })
          .where('id', '=', row.id)
          .execute();
        retried += 1;
      }
    }

    return { sent, retried, deadLettered };
  }
}
