import type { FastifyInstance } from 'fastify';
import type { PaymentsService } from './service.js';

export function registerPaymentWebhookRoutes(
  app: FastifyInstance,
  deps: { paymentsService: PaymentsService; onWebhookFailure?: (reason: string) => void },
): void {
  void app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_req, body, done) => {
        done(null, body);
      },
    );

    webhookApp.post('/payments/webhook/razorpay', async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(
            typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {}),
          );
      const sigHeader = request.headers['x-razorpay-signature'];
      const eventIdHeader = request.headers['x-razorpay-event-id'];

      const signature = typeof sigHeader === 'string' ? sigHeader : undefined;
      const eventId = typeof eventIdHeader === 'string' ? eventIdHeader : undefined;

      try {
        const result = await deps.paymentsService.handleRazorpayWebhook(
          rawBody,
          signature,
          eventId,
        );
        return reply.status(200).send(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Webhook processing failed';
        deps.onWebhookFailure?.(msg);
        throw err;
      }
    });
  });
}
