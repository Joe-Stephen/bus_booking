import type { UserRole } from '@bus-booking/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser, requireOperatorScope } from '../../lib/auth-middleware.js';
import {
  qrTokenParamsSchema,
  rotateTargetParamsSchema,
  ticketTokenParamsSchema,
  verifyTicketQuerySchema,
} from './schemas.js';
import type { QrService } from './service.js';

export function registerQrRoutes(
  app: FastifyInstance,
  deps: {
    qrService: QrService;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  const operatorAdminOnly = deps.requireRoles('operator_admin');
  const operatorOrDriver = deps.requireRoles('operator_admin', 'driver');

  app.get('/q/:qrToken', async (request) => {
    const { qrToken } = qrTokenParamsSchema.parse(request.params);
    return deps.qrService.resolveQrToken(qrToken, request.ip);
  });

  app.get('/t/:ticketToken', async (request) => {
    const { ticketToken } = ticketTokenParamsSchema.parse(request.params);
    return deps.qrService.resolveTicketToken(ticketToken, request.ip);
  });

  app.get('/operator/qr-tokens', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.qrService.listOperatorQrTokens(operatorId) };
  });

  app.post('/operator/buses/:id/qr/rotate', { preHandler: operatorAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const { id } = rotateTargetParamsSchema.parse(request.params);
    return { qrToken: await deps.qrService.rotateQrToken(operatorId, user.id, 'bus', id) };
  });

  app.post('/operator/routes/:id/qr/rotate', { preHandler: operatorAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const { id } = rotateTargetParamsSchema.parse(request.params);
    return { qrToken: await deps.qrService.rotateQrToken(operatorId, user.id, 'route', id) };
  });

  app.get('/operator/tickets/verify', { preHandler: operatorOrDriver }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { code } = verifyTicketQuerySchema.parse(request.query);
    return deps.qrService.verifyConductorTicket(operatorId, code);
  });
}
