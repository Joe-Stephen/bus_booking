import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser } from '../../lib/auth-middleware.js';
import { AppError } from '../../lib/errors.js';
import type { InMemoryRateLimiter } from '../../lib/rate-limit.js';
import type { PaymentsService } from '../payments/service.js';
import {
  bookingIdParamSchema,
  createBookingSchema,
  createRecurringBookingSchema,
  groupIdParamSchema,
  myBookingsQuerySchema,
  recurringPreviewSchema,
} from './schemas.js';
import type { BookingsService } from './service.js';

export function registerBookingRoutes(
  app: FastifyInstance,
  deps: {
    bookingsService: BookingsService;
    paymentsService: PaymentsService;
    authenticate: preHandlerHookHandler;
    rateLimiter?: InMemoryRateLimiter;
    bookingRateLimitMax?: number;
  },
): void {
  const enforceBookingRateLimit: preHandlerHookHandler = async (request) => {
    if (!deps.rateLimiter) return;
    const max = deps.bookingRateLimitMax ?? 120;
    const key = `booking:ip:${request.ip}`;
    const decision = deps.rateLimiter.consume(key, max, 60_000);
    if (!decision.allowed) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many booking attempts. Please wait briefly.', {
        retryAfterSeconds: decision.retryAfterSeconds,
      });
    }
  };
  app.post('/bookings/recurring/preview', async (request) => {
    const body = recurringPreviewSchema.parse(request.body);
    return deps.bookingsService.previewRecurringBooking(body);
  });

  app.post(
    '/bookings/recurring',
    { preHandler: [deps.authenticate, enforceBookingRateLimit] },
    async (request, reply) => {
      const user = requireAuthUser(request);
      const body = createRecurringBookingSchema.parse(request.body);
      const rawKey = request.headers['idempotency-key'];
      const idempotencyKey = typeof rawKey === 'string' ? rawKey : undefined;
      const result = await deps.bookingsService.createRecurringBooking(user, body, {
        idempotencyKey,
        clientIp: request.ip,
      });
      return reply.status(201).send(result);
    },
  );

  app.get('/booking-groups/:id', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = groupIdParamSchema.parse(request.params);
    return deps.bookingsService.getBookingGroupById(user, id);
  });

  app.post(
    '/booking-groups/:id/sync-payment',
    { preHandler: [deps.authenticate] },
    async (request) => {
      const user = requireAuthUser(request);
      const { id } = groupIdParamSchema.parse(request.params);
      const current = await deps.bookingsService.getBookingGroupById(user, id);
      if (current.group.razorpayOrderId && current.group.status === 'pending_payment') {
        await deps.paymentsService.syncOrderFromRazorpay(current.group.razorpayOrderId);
      }
      return deps.bookingsService.getBookingGroupById(user, id);
    },
  );

  app.post(
    '/bookings',
    { preHandler: [deps.authenticate, enforceBookingRateLimit] },
    async (request, reply) => {
      const user = requireAuthUser(request);
      const body = createBookingSchema.parse(request.body);
      const rawKey = request.headers['idempotency-key'];
      const idempotencyKey = typeof rawKey === 'string' ? rawKey : undefined;
      const result = await deps.bookingsService.createBooking(user, body, {
        idempotencyKey,
        clientIp: request.ip,
      });
      return reply.status(201).send(result);
    },
  );

  app.get('/bookings/:id', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = bookingIdParamSchema.parse(request.params);
    const booking = await deps.bookingsService.getBookingById(user, id);
    return { booking };
  });

  app.post('/bookings/:id/sync-payment', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = bookingIdParamSchema.parse(request.params);
    const booking = await deps.bookingsService.getBookingById(user, id);
    if (booking.razorpayOrderId && booking.status === 'pending_payment') {
      await deps.paymentsService.syncOrderFromRazorpay(booking.razorpayOrderId);
    }
    const refreshed = await deps.bookingsService.getBookingById(user, id);
    return { booking: refreshed };
  });

  app.get('/me/bookings', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const query = myBookingsQuerySchema.parse(request.query);
    return deps.bookingsService.listMyBookings(user.id, query.page, query.limit);
  });
}
