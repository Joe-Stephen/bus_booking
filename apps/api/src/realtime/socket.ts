import type { Server as HttpServer } from 'node:http';
import type { AuthUser } from '@bus-booking/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  driverLocationPayloadSchema,
  type DriverLocationInput,
} from '../modules/tracking/schemas.js';
import type { LiveEta, LivePosition } from '../modules/tracking/service.js';

const tripIdSchema = z.string().uuid();
const subscribePayloadSchema = z.object({
  tripId: z.string().uuid(),
  ticketToken: z.string().min(10).max(200).optional(),
});

export interface SocketTrackingHandlers {
  authenticateToken: (token: string) => Promise<AuthUser | null>;
  canTrackTrip: (tripId: string, authUser?: AuthUser, ticketToken?: string) => Promise<boolean>;
  isDriverAssignedToTrip: (driverUserId: string, tripId: string) => Promise<boolean>;
  ingestLocation: (
    driverUser: AuthUser,
    input: DriverLocationInput,
    viewerCount: number,
  ) => Promise<{ accepted: boolean; persistedSample: boolean; intervalMs: number }>;
  getLatestPosition: (tripId: string) => LivePosition | null;
  getLatestEta: (tripId: string) => LiveEta | null;
}

export interface RealtimeBroadcaster {
  emitSeatsUpdate(tripId: string, seatsAvailable: number): void;
  emitTripLocation?(pos: LivePosition): void;
  emitTripEta?(eta: LiveEta): void;
  emitTripStatus?(tripId: string, status: string): void;
  getTrackingViewerCount?(tripId: string): number;
  setTrackingHandlers?(handlers: SocketTrackingHandlers): void;
  close(): Promise<void>;
}

export class NoopRealtimeBroadcaster implements RealtimeBroadcaster {
  emitSeatsUpdate(): void {}
  emitTripLocation(): void {}
  emitTripEta(): void {}
  emitTripStatus(): void {}
  getTrackingViewerCount(): number {
    return 0;
  }
  setTrackingHandlers(): void {}
  async close(): Promise<void> {}
}

export function createSocketRealtime(
  httpServer: HttpServer,
  corsOrigin: string,
  logger: FastifyBaseLogger,
  initialHandlers?: SocketTrackingHandlers,
): RealtimeBroadcaster {
  let handlers: SocketTrackingHandlers | undefined = initialHandlers;

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
  });

  function viewerCountFor(tripId: string): number {
    return io.sockets.adapter.rooms.get(`tracking:${tripId}`)?.size ?? 0;
  }

  io.on('connection', (socket) => {
    const authObj = (socket.handshake.auth ?? {}) as { token?: unknown; ticketToken?: unknown };
    const rawToken = typeof authObj.token === 'string' ? authObj.token : undefined;
    const handshakeTicketToken =
      typeof authObj.ticketToken === 'string' ? authObj.ticketToken : undefined;

    let cachedAuthPromise: Promise<AuthUser | null> | null = null;
    const resolveAuthUser = (): Promise<AuthUser | null> => {
      if (!rawToken || !handlers) return Promise.resolve(null);
      if (!cachedAuthPromise) {
        cachedAuthPromise = handlers.authenticateToken(rawToken).catch(() => null);
      }
      return cachedAuthPromise;
    };

    const subscribedTrackingTrips = new Set<string>();

    socket.on('trip:subscribe', (payload: unknown) => {
      const parsed =
        typeof payload === 'string'
          ? tripIdSchema.safeParse(payload)
          : tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) return;
      void socket.join(`trip:${parsed.data}`);
    });

    socket.on('trip:unsubscribe', (payload: unknown) => {
      const parsed =
        typeof payload === 'string'
          ? tripIdSchema.safeParse(payload)
          : tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) return;
      void socket.leave(`trip:${parsed.data}`);
    });

    socket.on('tracking:subscribe', async (payload: unknown) => {
      if (!handlers) return;
      const parsed = subscribePayloadSchema.safeParse(
        typeof payload === 'string' ? { tripId: payload } : payload,
      );
      if (!parsed.success) {
        socket.emit('tracking:error', { code: 'VALIDATION_ERROR', message: 'Invalid tripId' });
        return;
      }

      const authUser = (await resolveAuthUser()) ?? undefined;
      const ticketToken = parsed.data.ticketToken ?? handshakeTicketToken;
      const allowed = await handlers.canTrackTrip(parsed.data.tripId, authUser, ticketToken);
      if (!allowed) {
        socket.emit('tracking:error', {
          code: 'FORBIDDEN',
          message: 'Not authorized to track this trip',
          tripId: parsed.data.tripId,
        });
        return;
      }

      await socket.join(`tracking:${parsed.data.tripId}`);
      subscribedTrackingTrips.add(parsed.data.tripId);

      // Push adaptive 5s interval while at least one viewer watches
      io.to(`driver:${parsed.data.tripId}`).emit('driver:config', {
        tripId: parsed.data.tripId,
        intervalMs: 5000,
      });

      const latestPos = handlers.getLatestPosition(parsed.data.tripId);
      if (latestPos) {
        socket.emit('trip:location', latestPos);
      }
      const latestEta = handlers.getLatestEta(parsed.data.tripId);
      if (latestEta) {
        socket.emit('trip:eta', latestEta);
      }
    });

    socket.on('tracking:unsubscribe', async (payload: unknown) => {
      const parsed =
        typeof payload === 'string'
          ? tripIdSchema.safeParse(payload)
          : tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) return;
      await socket.leave(`tracking:${parsed.data}`);
      subscribedTrackingTrips.delete(parsed.data);
      if (viewerCountFor(parsed.data) === 0) {
        io.to(`driver:${parsed.data}`).emit('driver:config', {
          tripId: parsed.data,
          intervalMs: 30_000,
        });
      }
    });

    socket.on('driver:join', async (payload: unknown) => {
      if (!handlers) return;
      const parsed = tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) {
        socket.emit('driver:error', { code: 'VALIDATION_ERROR', message: 'Invalid tripId' });
        return;
      }
      const user = await resolveAuthUser();
      if (!user || user.role !== 'driver') {
        socket.emit('driver:error', {
          code: 'FORBIDDEN',
          message: 'Driver authentication required',
        });
        return;
      }
      const assigned = await handlers.isDriverAssignedToTrip(user.id, parsed.data);
      if (!assigned) {
        socket.emit('driver:error', { code: 'FORBIDDEN', message: 'Not assigned to this trip' });
        return;
      }

      await socket.join(`driver:${parsed.data}`);
      const count = viewerCountFor(parsed.data);
      socket.emit('driver:config', {
        tripId: parsed.data,
        intervalMs: count > 0 ? 5000 : 30_000,
      });
    });

    socket.on('driver:location', async (payload: unknown) => {
      if (!handlers) return;
      const parsed = driverLocationPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        socket.emit('driver:error', {
          code: 'VALIDATION_ERROR',
          message: 'Invalid location payload',
        });
        return;
      }
      const user = await resolveAuthUser();
      if (!user || user.role !== 'driver') {
        socket.emit('driver:error', {
          code: 'FORBIDDEN',
          message: 'Driver authentication required',
        });
        return;
      }
      try {
        const viewers = viewerCountFor(parsed.data.tripId);
        const res = await handlers.ingestLocation(user, parsed.data, viewers);
        socket.emit('driver:config', {
          tripId: parsed.data.tripId,
          intervalMs: res.intervalMs,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Location rejected';
        socket.emit('driver:error', { code: 'FORBIDDEN', message });
      }
    });

    socket.on('disconnect', () => {
      for (const tripId of subscribedTrackingTrips) {
        // After disconnect leaves rooms asynchronously, recompute safely in next tick
        queueMicrotask(() => {
          if (viewerCountFor(tripId) === 0) {
            io.to(`driver:${tripId}`).emit('driver:config', {
              tripId,
              intervalMs: 30_000,
            });
          }
        });
      }
    });
  });

  return {
    setTrackingHandlers(nextHandlers: SocketTrackingHandlers): void {
      handlers = nextHandlers;
    },
    emitSeatsUpdate(tripId: string, seatsAvailable: number): void {
      io.to(`trip:${tripId}`).emit('seats:update', { tripId, seatsAvailable });
      logger.debug({ tripId, seatsAvailable }, 'Broadcast seats:update');
    },
    emitTripLocation(pos: LivePosition): void {
      io.to(`tracking:${pos.tripId}`).emit('trip:location', pos);
    },
    emitTripEta(eta: LiveEta): void {
      io.to(`tracking:${eta.tripId}`).emit('trip:eta', eta);
    },
    emitTripStatus(tripId: string, status: string): void {
      io.to(`tracking:${tripId}`).emit('trip:status', { tripId, status });
      io.to(`trip:${tripId}`).emit('trip:status', { tripId, status });
    },
    getTrackingViewerCount(tripId: string): number {
      return viewerCountFor(tripId);
    },
    async close(): Promise<void> {
      await io.close();
    },
  };
}
