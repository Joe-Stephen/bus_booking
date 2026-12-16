import type { FastifyBaseLogger } from 'fastify';
import type { PlatformMetrics } from '../lib/metrics.js';
import type { IntegrityService } from '../modules/integrity/service.js';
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
    integrityService?: IntegrityService;
    metrics?: PlatformMetrics;
  },
  logger: FastifyBaseLogger,
): { stop: () => void } {
  const reportJobError = (jobName: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    logger.error({ err }, `${jobName} job failed`);
    deps.metrics?.recordJobFailure(jobName, msg);
  };

  const expireTimer = setInterval(() => {
    void deps.paymentsService.expireExpiredHolds().catch((err: unknown) => {
      reportJobError('expire-holds', err);
    });
  }, ONE_MINUTE_MS);
  expireTimer.unref();

  const notificationsTimer = deps.notificationsService
    ? setInterval(() => {
        void (async () => {
          await deps.notificationsService!.enqueueUpcomingTripReminders();
          await deps.notificationsService!.processPendingNotifications();
        })().catch((err: unknown) => {
          reportJobError('notifications-worker', err);
        });
      }, ONE_MINUTE_MS)
    : null;
  notificationsTimer?.unref();

  const etaTimer = deps.trackingService
    ? setInterval(() => {
        void deps.trackingService!.computeActiveTripEtas().catch((err: unknown) => {
          reportJobError('compute-etas', err);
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
          reportJobError('tracking-maintenance', err);
        });
      }, ONE_DAY_MS)
    : null;
  purgeSamplesTimer?.unref();

  const payoutDraftsTimer = deps.payoutsService
    ? setInterval(() => {
        void deps.payoutsService!.buildPayoutDrafts().catch((err: unknown) => {
          reportJobError('build-payout-drafts', err);
        });
      }, ONE_DAY_MS)
    : null;
  payoutDraftsTimer?.unref();

  const retryRefundsTimer = deps.refundsService
    ? setInterval(() => {
        void deps.refundsService!.retryPendingRefunds().catch((err: unknown) => {
          reportJobError('retry-failed-refunds', err);
        });
      }, FIVE_MINUTES_MS)
    : null;
  retryRefundsTimer?.unref();

  const reconcileTimer = setInterval(() => {
    void (async () => {
      await deps.paymentsService.reconcilePendingPayments();
      if (deps.integrityService) {
        await deps.integrityService.runAudit();
      }
    })().catch((err: unknown) => {
      reportJobError('reconcile-and-integrity', err);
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
