import { randomUUID } from 'node:crypto';
import type { HealthResponse } from '@bus-booking/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from './config/env.js';
import type { Database } from './db/database.js';
import { createAuthGuards } from './lib/auth-middleware.js';
import { registerErrorHandler } from './lib/errors.js';
import { PlatformMetrics } from './lib/metrics.js';
import { InMemoryRateLimiter } from './lib/rate-limit.js';
import { HttpRazorpayClient, type RazorpayClient } from './lib/razorpay.js';
import { DevConsoleSmsProvider, TwilioSmsProvider, type SmsProvider } from './lib/sms.js';
import { AdminRepository } from './modules/admin/repository.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { AdminService } from './modules/admin/service.js';
import { AuditRepository } from './modules/audit/repository.js';
import { AuditService } from './modules/audit/service.js';
import { AuthRepository } from './modules/auth/repository.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { BookingsRepository } from './modules/bookings/repository.js';
import { registerBookingRoutes } from './modules/bookings/routes.js';
import { BookingsService } from './modules/bookings/service.js';
import { IntegrityService } from './modules/integrity/service.js';
import {
  DevConsoleEmailProvider,
  DevConsolePushProvider,
  FcmWebPushProvider,
  WebhookEmailProvider,
  type EmailProvider,
  type PushProvider,
} from './modules/notifications/channels.js';
import { registerNotificationRoutes } from './modules/notifications/routes.js';
import { NotificationsService } from './modules/notifications/service.js';
import { OperatorRepository } from './modules/operator/repository.js';
import { registerOperatorRoutes } from './modules/operator/routes.js';
import { OperatorService } from './modules/operator/service.js';
import { registerPaymentWebhookRoutes } from './modules/payments/routes.js';
import { PaymentsService, type PaymentsTestHooks } from './modules/payments/service.js';
import { registerPayoutRoutes } from './modules/payouts/routes.js';
import { PayoutsService } from './modules/payouts/service.js';
import { registerQrRoutes } from './modules/qr/routes.js';
import { QrService } from './modules/qr/service.js';
import { RefundsRepository } from './modules/refunds/repository.js';
import { registerRefundRoutes } from './modules/refunds/routes.js';
import { RefundsService, type NotificationHook } from './modules/refunds/service.js';
import {
  OpenRouteServiceRoutingProvider,
  type RoutingProvider,
} from './modules/tracking/routing.js';
import { registerTrackingRoutes } from './modules/tracking/routes.js';
import { TrackingService } from './modules/tracking/service.js';
import { TripsRepository } from './modules/trips/repository.js';
import { registerTripRoutes } from './modules/trips/routes.js';
import {
  NoopRealtimeBroadcaster,
  type RealtimeBroadcaster,
  type SocketTrackingHandlers,
} from './realtime/socket.js';
import { verifyAccessToken } from './lib/crypto.js';

export interface BuildAppDeps {
  env: AppEnv;
  checkDb: () => Promise<boolean>;
  db?: Kysely<Database>;
  smsProvider?: SmsProvider;
  pushProvider?: PushProvider;
  emailProvider?: EmailProvider;
  routingProvider?: RoutingProvider;
  razorpayClient?: RazorpayClient;
  realtime?: RealtimeBroadcaster;
  rateLimiter?: InMemoryRateLimiter;
  nowFn?: () => Date;
  paymentTestHooks?: PaymentsTestHooks;
  notificationHook?: NotificationHook;
}

export interface BuiltAppRuntime {
  app: FastifyInstance;
  operatorService?: OperatorService;
  paymentsService?: PaymentsService;
  refundsService?: RefundsService;
  notificationsService?: NotificationsService;
  trackingService?: TrackingService;
  payoutsService?: PayoutsService;
  integrityService?: IntegrityService;
  metrics: PlatformMetrics;
  registeredRoutes: Array<{ method: string; url: string }>;
  socketTrackingHandlers?: SocketTrackingHandlers;
  realtime: RealtimeBroadcaster;
}

export function buildAppWithRuntime({
  env,
  checkDb,
  db,
  smsProvider,
  pushProvider,
  emailProvider,
  routingProvider,
  razorpayClient,
  realtime,
  rateLimiter,
  nowFn,
  paymentTestHooks,
  notificationHook,
}: BuildAppDeps): BuiltAppRuntime {
  const app = Fastify({
    bodyLimit: 262_144,
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-razorpay-signature"]',
          'req.body.password',
          'req.body.admin.password',
        ],
        censor: '[REDACTED]',
      },
    },
    requestIdHeader: 'x-request-id',
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && incoming.trim().length > 0 && incoming.length <= 128) {
        return incoming.trim();
      }
      return randomUUID();
    },
  });

  const metrics = new PlatformMetrics({
    errorWebhookUrl: env.ERROR_TRACKING_WEBHOOK_URL,
    logger: app.log,
  });
  const registeredRoutes: Array<{ method: string; url: string }> = [];
  const allowedOrigin = new URL(env.APP_BASE_URL).origin;

  app.addHook('onRoute', (routeOptions) => {
    const methods = Array.isArray(routeOptions.method)
      ? routeOptions.method
      : [routeOptions.method];
    for (const m of methods) {
      if (m !== 'HEAD' && m !== 'OPTIONS') {
        registeredRoutes.push({ method: String(m), url: routeOptions.url });
      }
    }
  });

  app.addHook('onRequest', async (request, reply) => {
    metrics.recordRequest();
    const reqOrigin = request.headers.origin;
    if (reqOrigin && reqOrigin === allowedOrigin) {
      reply.header('access-control-allow-origin', allowedOrigin);
      reply.header('access-control-allow-credentials', 'true');
      reply.header('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      reply.header(
        'access-control-allow-headers',
        'Content-Type,Authorization,Idempotency-Key,X-Ticket-Token',
      );
      reply.header('vary', 'Origin');
    }
    if (request.method === 'OPTIONS') {
      return reply.status(204).send();
    }
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    reply.header('permissions-policy', 'geolocation=(self)');
    if (env.NODE_ENV === 'production') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
  });

  registerErrorHandler(app, {
    on5xx: (info) => metrics.record5xx(info),
    onRateLimited: () => metrics.recordRateLimited(),
  });

  app.get('/health', async (_request, reply) => {
    const dbUp = await checkDb();
    const payload: HealthResponse = {
      status: dbUp ? 'ok' : 'error',
      db: dbUp ? 'up' : 'down',
      timestamp: new Date().toISOString(),
    };
    return reply.status(dbUp ? 200 : 503).send(payload);
  });

  app.get('/ready', async (_request, reply) => {
    const dbUp = await checkDb();
    return reply.status(dbUp ? 200 : 503).send({
      status: dbUp ? 'ready' : 'not_ready',
      db: dbUp ? 'up' : 'down',
      uptimeSeconds: metrics.snapshot().uptimeSeconds,
      timestamp: new Date().toISOString(),
    });
  });

  const resolvedRealtime = realtime ?? new NoopRealtimeBroadcaster();

  if (!db) {
    return { app, metrics, registeredRoutes, realtime: resolvedRealtime };
  }

  const resolvedSmsProvider: SmsProvider =
    smsProvider ??
    (env.SMS_PROVIDER === 'twilio'
      ? new TwilioSmsProvider(
          {
            accountSid: env.TWILIO_ACCOUNT_SID,
            authToken: env.TWILIO_AUTH_TOKEN,
            fromNumber: env.TWILIO_FROM_NUMBER,
          },
          app.log,
        )
      : new DevConsoleSmsProvider(app.log, env.NODE_ENV));

  const resolvedRazorpayClient: RazorpayClient =
    razorpayClient ??
    new HttpRazorpayClient(
      { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET },
      app.log,
    );

  const resolvedRateLimiter =
    rateLimiter ?? new InMemoryRateLimiter(nowFn ? () => nowFn().getTime() : undefined);

  const { authenticate, requireRoles } = createAuthGuards(db, env.JWT_SECRET);
  const auditRepo = new AuditRepository(db);
  const auditService = new AuditService(auditRepo);
  const authRepo = new AuthRepository(db);
  const authService = new AuthService({
    db,
    repo: authRepo,
    sms: resolvedSmsProvider,
    rateLimiter: resolvedRateLimiter,
    env,
    nowFn,
  });
  const adminRepo = new AdminRepository(db);
  const adminService = new AdminService({
    db,
    repo: adminRepo,
    audit: auditService,
    env,
  });
  const operatorRepo = new OperatorRepository(db);
  const operatorService = new OperatorService({
    db,
    repo: operatorRepo,
    audit: auditService,
    qrSecret: env.JWT_SECRET,
    nowFn,
  });
  const tripsRepo = new TripsRepository(db);
  const bookingsRepo = new BookingsRepository(db);
  const bookingsService = new BookingsService({
    db,
    repo: bookingsRepo,
    razorpay: resolvedRazorpayClient,
    realtime: resolvedRealtime,
    env,
    logger: app.log,
    nowFn,
  });
  const resolvedPushProvider: PushProvider =
    pushProvider ??
    (env.FCM_CREDENTIALS || env.VAPID_PRIVATE_KEY
      ? new FcmWebPushProvider({
          fcmCredentialsJson: env.FCM_CREDENTIALS,
          vapidPublicKey: env.VAPID_PUBLIC_KEY,
          vapidPrivateKey: env.VAPID_PRIVATE_KEY,
          vapidSubject: env.VAPID_SUBJECT,
          logger: app.log,
        })
      : new DevConsolePushProvider(app.log));

  const resolvedEmailProvider: EmailProvider =
    emailProvider ??
    (env.EMAIL_PROVIDER === 'webhook' && env.EMAIL_WEBHOOK_URL
      ? new WebhookEmailProvider(env.EMAIL_WEBHOOK_URL)
      : new DevConsoleEmailProvider(app.log));

  const notificationsService = new NotificationsService({
    db,
    pushProvider: resolvedPushProvider,
    emailProvider: resolvedEmailProvider,
    smsProvider: resolvedSmsProvider,
    env,
    logger: app.log,
    nowFn,
  });

  const paymentsService = new PaymentsService({
    db,
    razorpay: resolvedRazorpayClient,
    audit: auditService,
    realtime: resolvedRealtime,
    notifications: notificationsService,
    env,
    logger: app.log,
    nowFn,
    testHooks: paymentTestHooks,
  });
  const refundsRepo = new RefundsRepository(db);
  const refundsService = new RefundsService({
    db,
    repo: refundsRepo,
    razorpay: resolvedRazorpayClient,
    audit: auditService,
    realtime: resolvedRealtime,
    notifications: notificationHook ?? notificationsService,
    logger: app.log,
    nowFn,
  });
  const qrService = new QrService({
    db,
    tripsRepo,
    audit: auditService,
    rateLimiter: resolvedRateLimiter,
    env,
    logger: app.log,
    nowFn,
  });

  const resolvedRoutingProvider: RoutingProvider =
    routingProvider ??
    new OpenRouteServiceRoutingProvider({
      baseUrl: env.ROUTING_BASE_URL,
      apiKey: env.ROUTING_API_KEY,
    });

  const trackingService = new TrackingService({
    db,
    routing: resolvedRoutingProvider,
    audit: auditService,
    realtime: resolvedRealtime,
    notifications: notificationsService,
    env,
    logger: app.log,
    nowFn,
  });

  const payoutsService = new PayoutsService({
    db,
    audit: auditService,
    logger: app.log,
    nowFn,
  });

  const integrityService = new IntegrityService({
    db,
    metrics,
    nowFn,
  });

  const socketTrackingHandlers: SocketTrackingHandlers = {
    async authenticateToken(token: string) {
      const claims = verifyAccessToken(token, env.JWT_SECRET);
      if (!claims) return null;
      const user = await db
        .selectFrom('users')
        .select(['id', 'phone', 'name', 'email', 'role', 'operator_id', 'status'])
        .where('id', '=', claims.sub)
        .executeTakeFirst();
      if (!user || user.status !== 'active') return null;
      return {
        id: user.id,
        phone: user.phone,
        name: user.name,
        email: user.email,
        role: user.role,
        operatorId: user.operator_id,
        status: user.status,
      };
    },
    canTrackTrip: (tripId, authUser, ticketToken) =>
      trackingService.canTrackTrip(tripId, authUser, ticketToken),
    isDriverAssignedToTrip: (driverUserId, tripId) =>
      trackingService.isDriverAssignedToTrip(driverUserId, tripId),
    ingestLocation: (driverUser, input, viewerCount) =>
      trackingService.ingestLocation(driverUser, input, viewerCount),
    getLatestPosition: (tripId) => trackingService.getLatestPosition(tripId),
    getLatestEta: (tripId) => trackingService.getLatestEta(tripId),
  };
  resolvedRealtime.setTrackingHandlers?.(socketTrackingHandlers);

  registerAuthRoutes(app, authService, {
    authenticate,
    secureCookies: env.NODE_ENV === 'production',
    allowedOrigin,
  });
  registerAdminRoutes(app, {
    adminService,
    auditService,
    requireRoles,
  });
  registerOperatorRoutes(app, {
    adminRepo,
    operatorService,
    requireRoles,
  });
  registerTripRoutes(app, {
    tripsRepo,
    nowFn,
  });
  registerBookingRoutes(app, {
    bookingsService,
    paymentsService,
    authenticate,
    rateLimiter: resolvedRateLimiter,
    bookingRateLimitMax: env.BOOKING_RATE_LIMIT_MAX,
  });
  registerRefundRoutes(app, {
    refundsService,
    authenticate,
    requireRoles,
    rateLimiter: resolvedRateLimiter,
    cancelRateLimitMax: env.CANCEL_RATE_LIMIT_MAX,
  });
  registerQrRoutes(app, {
    qrService,
    requireRoles,
  });
  registerPaymentWebhookRoutes(app, {
    paymentsService,
    onWebhookFailure: (reason) => metrics.recordWebhookFailure(reason),
  });
  registerNotificationRoutes(app, {
    notificationsService,
    authenticate,
    vapidPublicKey: env.VAPID_PUBLIC_KEY,
  });
  registerTrackingRoutes(app, {
    trackingService,
    authenticate,
    requireRoles,
  });
  registerPayoutRoutes(app, {
    payoutsService,
    requireRoles,
  });

  const superAdminOnly = requireRoles('super_admin');
  app.get('/admin/metrics', { preHandler: superAdminOnly }, async () => metrics.snapshot());
  app.get('/admin/integrity', { preHandler: superAdminOnly }, async () =>
    integrityService.runAudit(),
  );

  return {
    app,
    operatorService,
    paymentsService,
    refundsService,
    notificationsService,
    trackingService,
    payoutsService,
    integrityService,
    metrics,
    registeredRoutes,
    socketTrackingHandlers,
    realtime: resolvedRealtime,
  };
}

export function buildApp(deps: BuildAppDeps): FastifyInstance {
  return buildAppWithRuntime(deps).app;
}
