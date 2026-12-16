import type { FastifyBaseLogger } from 'fastify';
import type { NotificationsService } from '../modules/notifications/service.js';
import type { PaymentsService } from '../modules/payments/service.js';
import type { PayoutsService } from '../modules/payouts/service.js';
import type { RefundsService } from '../modules/refunds/service.js';
import type { TrackingService } from '../modules/tracking/service.js';

const THIRTY_SECONDS_MS = 30 * 1000;
const ONE_MINUTE_MS = 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function startBookingJobs(
  deps: {
    paymentsService: PaymentsService;
    refundsService?: RefundsService;
    notificationsService?: NotificationsService;
    trackingService?: TrackingService;
    payoutsService?: PayoutsService;
  },
  logger: FastifyBaseLogger,
): { stop: () => void } {
  const expireTimer = setInterval(() => {
    void deps.paymentsService.expireExpiredHolds().catch((err: unknown) => {
      logger.error({ err }, 'expire-holds job failed');
    });
  }, ONE_MINUTE_MS);
  expireTimer.unref();

  const notificationsTimer = deps.notificationsService
    ? setInterval(() => {
        void (async () => {
          await deps.notificationsService!.enqueueUpcomingTripReminders();
          await deps.notificationsService!.processPendingNotifications();
        })().catch((err: unknown) => {
          logger.error({ err }, 'notifications-worker job failed');
        });
      }, ONE_MINUTE_MS)
    : null;
  notificationsTimer?.unref();

  const etaTimer = deps.trackingService
    ? setInterval(() => {
        void deps.trackingService!.computeActiveTripEtas().catch((err: unknown) => {
          logger.error({ err }, 'compute-etas job failed');
        });
      }, THIRTY_SECONDS_MS)
    : null;
  etaTimer?.unref();

  const purgeSamplesTimer = deps.trackingService
    ? setInterval(() => {
        void (async () => {
          await deps.trackingService!.purgeOldLocationSamples();
          await deps.trackingService!.autoCompleteElapsedTrips();
        })().catch((err: unknown) => {
          logger.error({ err }, 'tracking-maintenance job failed');
        });
      }, ONE_DAY_MS)
    : null;
  purgeSamplesTimer?.unref();

  const payoutDraftsTimer = deps.payoutsService
    ? setInterval(() => {
        void deps.payoutsService!.buildPayoutDrafts().catch((err: unknown) => {
          logger.error({ err }, 'build-payout-drafts job failed');
        });
      }, ONE_DAY_MS)
    : null;
  payoutDraftsTimer?.unref();

  const retryRefundsTimer = deps.refundsService
    ? setInterval(() => {
        void deps.refundsService!.retryPendingRefunds().catch((err: unknown) => {
          logger.error({ err }, 'retry-failed-refunds job failed');
        });
      }, FIVE_MINUTES_MS)
    : null;
  retryRefundsTimer?.unref();

  const reconcileTimer = setInterval(() => {
    void deps.paymentsService.reconcilePendingPayments().catch((err: unknown) => {
      logger.error({ err }, 'reconcile-payments job failed');
    });
  }, ONE_HOUR_MS);
  reconcileTimer.unref();

  return {
    stop: () => {
      clearInterval(expireTimer);
      if (notificationsTimer) clearInterval(notificationsTimer);
      if (etaTimer) clearInterval(etaTimer);
      if (purgeSamplesTimer) clearInterval(purgeSamplesTimer);
      if (payoutDraftsTimer) clearInterval(payoutDraftsTimer);
      if (retryRefundsTimer) clearInterval(retryRefundsTimer);
      clearInterval(reconcileTimer);
    },
  };
}
