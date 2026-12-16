import type { Server as HttpServer } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';

const tripIdSchema = z.string().uuid();

export interface RealtimeBroadcaster {
  emitSeatsUpdate(tripId: string, seatsAvailable: number): void;
  close(): Promise<void>;
}

export class NoopRealtimeBroadcaster implements RealtimeBroadcaster {
  emitSeatsUpdate(_tripId: string, _seatsAvailable: number): void {
    // No-op in unit tests without attached Socket.io server
  }

  async close(): Promise<void> {
    // No-op
  }
}

export function createSocketRealtime(
  httpServer: HttpServer,
  corsOrigin: string,
  logger: FastifyBaseLogger,
): RealtimeBroadcaster {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
  });

  io.on('connection', (socket) => {
    socket.on('trip:subscribe', (payload: unknown) => {
      const parsed =
        typeof payload === 'string'
          ? tripIdSchema.safeParse(payload)
          : tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) {
        return;
      }
      void socket.join(`trip:${parsed.data}`);
    });

    socket.on('trip:unsubscribe', (payload: unknown) => {
      const parsed =
        typeof payload === 'string'
          ? tripIdSchema.safeParse(payload)
          : tripIdSchema.safeParse((payload as { tripId?: unknown } | null)?.tripId);
      if (!parsed.success) {
        return;
      }
      void socket.leave(`trip:${parsed.data}`);
    });
  });

  return {
    emitSeatsUpdate(tripId: string, seatsAvailable: number): void {
      io.to(`trip:${tripId}`).emit('seats:update', { tripId, seatsAvailable });
      logger.debug({ tripId, seatsAvailable }, 'Broadcast seats:update');
    },
    async close(): Promise<void> {
      await io.close();
    },
  };
}
