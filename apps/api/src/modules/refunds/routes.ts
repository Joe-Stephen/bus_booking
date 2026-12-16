import type { UserRole } from '@bus-booking/shared';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import {
  requireAuthUser,
  requireOperatorScope,
  type AsyncPreHandler,
} from '../../lib/auth-middleware.js';
import { AppError } from '../../lib/errors.js';
import type { InMemoryRateLimiter } from '../../lib/rate-limit.js';
import {
  cancelBookingBodySchema,
  cancelBookingParamsSchema,
  cancelTripBodySchema,
  cancelTripParamsSchema,
  ticketTokenQuerySchema,
} from './schemas.js';
import type { RefundsService } from './service.js';

function extractOptionalTicketToken(request: FastifyRequest): string | undefined {
  const headerToken = request.headers['x-ticket-token'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const query = ticketTokenQuerySchema.safeParse(request.query);
  if (query.success && query.data.ticketToken) {
    return query.data.ticketToken;
  }
  return undefined;
}

export function registerRefundRoutes(
  app: FastifyInstance,
  deps: {
    refundsService: RefundsService;
    authenticate: AsyncPreHandler;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
    rateLimiter?: InMemoryRateLimiter;
    cancelRateLimitMax?: number;
  },
): void {
  // Optional auth: allows either Bearer JWT OR ticketToken for guest ticket cancel/preview
  const optionalAuthenticate: AsyncPreHandler = async (request, reply) => {
    if (request.headers.authorization?.startsWith('Bearer ')) {
      await deps.authenticate(request, reply);
    }
  };

  app.get(
    '/bookings/:id/refund-preview',
    { preHandler: [optionalAuthenticate] },
    async (request) => {
      const { id } = cancelBookingParamsSchema.parse(request.params);
      const ticketToken = extractOptionalTicketToken(request);
      return deps.refundsService.getRefundPreview(id, request.authUser, ticketToken);
    },
  );

  app.post('/bookings/:id/cancel', { preHandler: [optionalAuthenticate] }, async (request) => {
    if (deps.rateLimiter) {
      const decision = deps.rateLimiter.consume(
        `cancel:ip:${request.ip}`,
        deps.cancelRateLimitMax ?? 60,
        60_000,
      );
      if (!decision.allowed) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many cancellation requests. Wait briefly.', {
          retryAfterSeconds: decision.retryAfterSeconds,
        });
      }
    }
    const { id } = cancelBookingParamsSchema.parse(request.params);
    const body = cancelBookingBodySchema.parse(request.body);
    const ticketToken = extractOptionalTicketToken(request);
    const rawKey = request.headers['idempotency-key'];
    const idempotencyKey = typeof rawKey === 'string' ? rawKey : undefined;

    return deps.refundsService.cancelBooking(id, {
      authUser: request.authUser,
      ticketToken,
      reason: body?.reason,
      idempotencyKey,
    });
  });

  app.post(
    '/operator/trips/:id/cancel',
    { preHandler: deps.requireRoles('operator_admin') },
    async (request) => {
      const user = requireAuthUser(request);
      const operatorId = requireOperatorScope(user);
      const { id } = cancelTripParamsSchema.parse(request.params);
      const body = cancelTripBodySchema.parse(request.body);
      return deps.refundsService.cancelTripByOperator(operatorId, user.id, id, body?.reason);
    },
  );
}
