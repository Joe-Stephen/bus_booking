import type { FastifyBaseLogger } from 'fastify';
import type { PaymentsService } from '../modules/payments/service.js';

const ONE_MINUTE_MS = 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

export function startBookingJobs(
  paymentsService: PaymentsService,
  logger: FastifyBaseLogger,
): { stop: () => void } {
  const expireTimer = setInterval(() => {
    void paymentsService.expireExpiredHolds().catch((err: unknown) => {
      logger.error({ err }, 'expire-holds job failed');
    });
  }, ONE_MINUTE_MS);
  expireTimer.unref();

  const reconcileTimer = setInterval(() => {
    void paymentsService.reconcilePendingPayments().catch((err: unknown) => {
      logger.error({ err }, 'reconcile-payments job failed');
    });
  }, ONE_HOUR_MS);
  reconcileTimer.unref();

  return {
    stop: () => {
      clearInterval(expireTimer);
      clearInterval(reconcileTimer);
    },
  };
}
