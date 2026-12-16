import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser } from '../../lib/auth-middleware.js';
import type { PaymentsService } from '../payments/service.js';
import { bookingIdParamSchema, createBookingSchema, myBookingsQuerySchema } from './schemas.js';
import type { BookingsService } from './service.js';

export function registerBookingRoutes(
  app: FastifyInstance,
  deps: {
    bookingsService: BookingsService;
    paymentsService: PaymentsService;
    authenticate: preHandlerHookHandler;
  },
): void {
  app.post('/bookings', { preHandler: [deps.authenticate] }, async (request, reply) => {
    const user = requireAuthUser(request);
    const body = createBookingSchema.parse(request.body);
    const rawKey = request.headers['idempotency-key'];
    const idempotencyKey = typeof rawKey === 'string' ? rawKey : undefined;
    const result = await deps.bookingsService.createBooking(user, body, {
      idempotencyKey,
      clientIp: request.ip,
    });
    return reply.status(201).send(result);
  });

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
