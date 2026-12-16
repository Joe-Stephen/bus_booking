import { paginationQuerySchema, type UserRole } from '@bus-booking/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser } from '../../lib/auth-middleware.js';
import type { AuditService } from '../audit/service.js';
import { createOperatorSchema } from './schemas.js';
import type { AdminService } from './service.js';

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: {
    adminService: AdminService;
    auditService: AuditService;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  const superAdminOnly = deps.requireRoles('super_admin');

  app.post('/admin/operators', { preHandler: superAdminOnly }, async (request, reply) => {
    const actor = requireAuthUser(request);
    const body = createOperatorSchema.parse(request.body);
    const result = await deps.adminService.createOperatorWithAdmin(actor.id, body);
    return reply.status(201).send(result);
  });

  app.get('/admin/operators', { preHandler: superAdminOnly }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return deps.adminService.listOperators(query.page, query.limit);
  });

  app.get('/admin/audit-log', { preHandler: superAdminOnly }, async (request) => {
    const query = paginationQuerySchema.parse(request.query);
    return deps.auditService.list(query.page, query.limit);
  });
}
