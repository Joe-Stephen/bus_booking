import type { FastifyInstance } from 'fastify';
import { requireAuthUser, type AsyncPreHandler } from '../../lib/auth-middleware.js';
import {
  listNotificationsQuerySchema,
  registerDeviceSchema,
  updateNotificationPreferencesSchema,
} from './schemas.js';
import type { NotificationsService } from './service.js';

export function registerNotificationRoutes(
  app: FastifyInstance,
  deps: {
    notificationsService: NotificationsService;
    authenticate: AsyncPreHandler;
    vapidPublicKey: string;
  },
): void {
  app.get('/notifications/vapid-public-key', async () => {
    return { publicKey: deps.vapidPublicKey || null };
  });

  app.post('/devices', { preHandler: [deps.authenticate] }, async (request, reply) => {
    const user = requireAuthUser(request);
    const body = registerDeviceSchema.parse(request.body);
    const device = await deps.notificationsService.registerDevice(user.id, body);
    return reply.status(201).send({ device });
  });

  app.get('/me/notification-preferences', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    return {
      preferences: await deps.notificationsService.getPreferences(user.id),
    };
  });

  app.put('/me/notification-preferences', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const body = updateNotificationPreferencesSchema.parse(request.body);
    return {
      preferences: await deps.notificationsService.updatePreferences(user.id, body),
    };
  });

  app.get('/me/notifications', { preHandler: [deps.authenticate] }, async (request) => {
    const user = requireAuthUser(request);
    const { page, limit } = listNotificationsQuerySchema.parse(request.query);
    return {
      items: await deps.notificationsService.listMyNotifications(user.id, page, limit),
    };
  });
}
