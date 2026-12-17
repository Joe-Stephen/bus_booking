import { buildAppWithRuntime } from './app.js';
import { loadEnv } from './config/env.js';
import { checkDbHealth, createDb } from './db/database.js';
import { startBookingJobs } from './jobs/booking-jobs.js';
import { startTripGenerationJob } from './jobs/generate-trips.js';
import { createSocketRealtime, type RealtimeBroadcaster } from './realtime/socket.js';

async function start(): Promise<void> {
  const env = loadEnv();
  const runtimeDatabaseUrl = env.DATABASE_URL_POOLED || env.DATABASE_URL;
  const { db, pool } = createDb(runtimeDatabaseUrl, env.DATABASE_POOL_MAX);

  // Late-binding holder so Fastify routes and Socket.io share the attached HTTP server
  const liveRealtimeRef: { current?: RealtimeBroadcaster } = {};
  const realtimeProxy: RealtimeBroadcaster = {
    emitSeatsUpdate(tripId, seatsAvailable) {
      liveRealtimeRef.current?.emitSeatsUpdate(tripId, seatsAvailable);
    },
    emitTripLocation(pos) {
      liveRealtimeRef.current?.emitTripLocation?.(pos);
    },
    emitTripEta(eta) {
      liveRealtimeRef.current?.emitTripEta?.(eta);
    },
    emitTripStatus(tripId, status) {
      liveRealtimeRef.current?.emitTripStatus?.(tripId, status);
    },
    getTrackingViewerCount(tripId) {
      return liveRealtimeRef.current?.getTrackingViewerCount?.(tripId) ?? 0;
    },
    async close() {
      await liveRealtimeRef.current?.close();
    },
  };

  const {
    app,
    operatorService,
    paymentsService,
    refundsService,
    notificationsService,
    trackingService,
    payoutsService,
    integrityService,
    metrics,
    socketTrackingHandlers,
  } = buildAppWithRuntime({
    env,
    db,
    checkDb: () => checkDbHealth(pool),
    realtime: realtimeProxy,
  });

  const liveRealtime = createSocketRealtime(
    app.server,
    env.APP_BASE_URL,
    app.log,
    socketTrackingHandlers,
  );
  liveRealtimeRef.current = liveRealtime;

  const tripJob = operatorService ? startTripGenerationJob(operatorService, app.log) : null;
  const bookingJobs = paymentsService
    ? startBookingJobs(
        {
          paymentsService,
          refundsService,
          notificationsService,
          trackingService,
          payoutsService,
          integrityService,
          metrics,
        },
        app.log,
      )
    : null;

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'Shutting down API server');
    tripJob?.stop();
    bookingJobs?.stop();
    await liveRealtime.close();
    await app.close();
    await db.destroy();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Startup failed';
  console.error(JSON.stringify({ level: 'fatal', msg: message }));
  process.exit(1);
});
