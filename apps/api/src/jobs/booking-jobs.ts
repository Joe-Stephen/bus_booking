import type { FastifyBaseLogger } from 'fastify';
import type { PaymentsService } from '../modules/payments/service.js';
import type { RefundsService } from '../modules/refunds/service.js';

const ONE_MINUTE_MS = 60 * 1000;
const FIVE_MINUTES_MS = 5 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

export function startBookingJobs(
  deps: { paymentsService: PaymentsService; refundsService?: RefundsService },
  logger: FastifyBaseLogger,
): { stop: () => void } {
  const expireTimer = setInterval(() => {
    void deps.paymentsService.expireExpiredHolds().catch((err: unknown) => {
      logger.error({ err }, 'expire-holds job failed');
    });
  }, ONE_MINUTE_MS);
  expireTimer.unref();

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
      if (retryRefundsTimer) clearInterval(retryRefundsTimer);
      clearInterval(reconcileTimer);
    },
  };
}
