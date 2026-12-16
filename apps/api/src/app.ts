import { randomUUID } from 'node:crypto';
import type { HealthResponse } from '@bus-booking/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { AppEnv } from './config/env.js';
import type { Database } from './db/database.js';
import { createAuthGuards } from './lib/auth-middleware.js';
import { registerErrorHandler } from './lib/errors.js';
import { InMemoryRateLimiter } from './lib/rate-limit.js';
import { DevConsoleSmsProvider, TwilioSmsProvider, type SmsProvider } from './lib/sms.js';
import { AdminRepository } from './modules/admin/repository.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { AdminService } from './modules/admin/service.js';
import { AuditRepository } from './modules/audit/repository.js';
import { AuditService } from './modules/audit/service.js';
import { AuthRepository } from './modules/auth/repository.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { OperatorRepository } from './modules/operator/repository.js';
import { registerOperatorRoutes } from './modules/operator/routes.js';
import { OperatorService } from './modules/operator/service.js';
import { TripsRepository } from './modules/trips/repository.js';
import { registerTripRoutes } from './modules/trips/routes.js';

export interface BuildAppDeps {
  env: AppEnv;
  checkDb: () => Promise<boolean>;
  db?: Kysely<Database>;
  smsProvider?: SmsProvider;
  rateLimiter?: InMemoryRateLimiter;
  nowFn?: () => Date;
}

export interface AppContext {
  operatorService?: OperatorService;
}

export function buildApp({
  env,
  checkDb,
  db,
  smsProvider,
  rateLimiter,
  nowFn,
}: BuildAppDeps): FastifyInstance {
  const app = Fastify({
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

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  registerErrorHandler(app);

  app.get('/health', async (_request, reply) => {
    const dbUp = await checkDb();
    const payload: HealthResponse = {
      status: dbUp ? 'ok' : 'error',
      db: dbUp ? 'up' : 'down',
      timestamp: new Date().toISOString(),
    };
    return reply.status(dbUp ? 200 : 503).send(payload);
  });

  if (db) {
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
      nowFn,
    });
    const tripsRepo = new TripsRepository(db);

    registerAuthRoutes(app, authService, {
      authenticate,
      secureCookies: env.NODE_ENV === 'production',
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
  }

  return app;
}
