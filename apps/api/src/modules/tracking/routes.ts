import type { UserRole } from '@bus-booking/shared';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import {
  requireAuthUser,
  requireOperatorScope,
  type AsyncPreHandler,
} from '../../lib/auth-middleware.js';
import {
  driverLocationPayloadSchema,
  trackingViewerTicketQuerySchema,
  tripIdParamsSchema,
} from './schemas.js';
import type { TrackingService } from './service.js';

function extractTicketToken(request: FastifyRequest): string | undefined {
  const headerToken = request.headers['x-ticket-token'];
  if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const parsed = trackingViewerTicketQuerySchema.safeParse(request.query);
  if (parsed.success && parsed.data.ticketToken) {
    return parsed.data.ticketToken;
  }
  return undefined;
}

export function registerTrackingRoutes(
  app: FastifyInstance,
  deps: {
    trackingService: TrackingService;
    authenticate: AsyncPreHandler;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  const driverOnly = deps.requireRoles('driver');
  const operatorAdminOnly = deps.requireRoles('operator_admin');

  const optionalAuthenticate: AsyncPreHandler = async (request, reply) => {
    if (request.headers.authorization?.startsWith('Bearer ')) {
      await deps.authenticate(request, reply);
    }
  };

  app.get('/driver/trips/today', { preHandler: driverOnly }, async (request) => {
    const user = requireAuthUser(request);
    return { items: await deps.trackingService.listDriverTodayTrips(user.id) };
  });

  app.post('/driver/trips/:id/start', { preHandler: driverOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = tripIdParamsSchema.parse(request.params);
    return deps.trackingService.startTrip(user, id);
  });

  app.post('/driver/trips/:id/end', { preHandler: driverOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = tripIdParamsSchema.parse(request.params);
    return deps.trackingService.endTrip(user, id);
  });

  app.post('/driver/location', { preHandler: driverOnly }, async (request) => {
    const user = requireAuthUser(request);
    const body = driverLocationPayloadSchema.parse(request.body);
    return deps.trackingService.ingestLocation(user, body);
  });

  app.get('/tracking/trips/:id', { preHandler: [optionalAuthenticate] }, async (request) => {
    const { id } = tripIdParamsSchema.parse(request.params);
    const ticketToken = extractTicketToken(request);
    return deps.trackingService.getPassengerTracking(id, request.authUser, ticketToken);
  });

  app.get('/operator/tracking/active', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.trackingService.listOperatorActiveFleet(operatorId) };
  });
}
