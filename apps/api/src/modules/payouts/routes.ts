import { paginationQuerySchema, type UserRole } from '@bus-booking/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser, requireOperatorScope } from '../../lib/auth-middleware.js';
import {
  adminListPayoutsQuerySchema,
  generatePayoutsBodySchema,
  markPayoutFailedSchema,
  markPayoutPaidSchema,
  payoutIdParamSchema,
  reconciliationQuerySchema,
} from './schemas.js';
import type { PayoutsService } from './service.js';

export function registerPayoutRoutes(
  app: FastifyInstance,
  deps: {
    payoutsService: PayoutsService;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  const operatorAdminOnly = deps.requireRoles('operator_admin');
  const superAdminOnly = deps.requireRoles('super_admin');

  app.get('/operator/payouts', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { page, limit } = paginationQuerySchema.parse(request.query);
    return deps.payoutsService.listOperatorPayouts(operatorId, page, limit);
  });

  app.get('/operator/payouts/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    requireOperatorScope(user);
    const { id } = payoutIdParamSchema.parse(request.params);
    return deps.payoutsService.getPayoutStatement(id, user);
  });

  app.get(
    '/operator/payouts/:id/statement.csv',
    { preHandler: operatorAdminOnly },
    async (request, reply) => {
      const user = requireAuthUser(request);
      requireOperatorScope(user);
      const { id } = payoutIdParamSchema.parse(request.params);
      const csv = await deps.payoutsService.exportPayoutCsv(id, user);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="payout-${id}.csv"`)
        .send(csv);
    },
  );

  app.get('/admin/payouts', { preHandler: superAdminOnly }, async (request) => {
    const query = adminListPayoutsQuerySchema.parse(request.query);
    return deps.payoutsService.listAdminPayouts(query);
  });

  app.post('/admin/payouts/generate', { preHandler: superAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const body = generatePayoutsBodySchema.parse(request.body);
    return deps.payoutsService.buildPayoutDrafts({
      operatorId: body?.operatorId,
      periodStart: body?.periodStart,
      periodEnd: body?.periodEnd,
      actorUserId: user.id,
    });
  });

  app.get('/admin/payouts/:id', { preHandler: superAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = payoutIdParamSchema.parse(request.params);
    return deps.payoutsService.getPayoutStatement(id, user);
  });

  app.get(
    '/admin/payouts/:id/statement.csv',
    { preHandler: superAdminOnly },
    async (request, reply) => {
      const user = requireAuthUser(request);
      const { id } = payoutIdParamSchema.parse(request.params);
      const csv = await deps.payoutsService.exportPayoutCsv(id, user);
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="payout-${id}.csv"`)
        .send(csv);
    },
  );

  app.post('/admin/payouts/:id/approve', { preHandler: superAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = payoutIdParamSchema.parse(request.params);
    return deps.payoutsService.approvePayout(id, user);
  });

  app.post('/admin/payouts/:id/mark-paid', { preHandler: superAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = payoutIdParamSchema.parse(request.params);
    const { bankReference } = markPayoutPaidSchema.parse(request.body);
    return deps.payoutsService.markPayoutPaid(id, user, bankReference);
  });

  app.post('/admin/payouts/:id/mark-failed', { preHandler: superAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const { id } = payoutIdParamSchema.parse(request.params);
    const { reason } = markPayoutFailedSchema.parse(request.body);
    return deps.payoutsService.markPayoutFailed(id, user, reason);
  });

  app.get('/admin/reconciliation', { preHandler: superAdminOnly }, async (request) => {
    const query = reconciliationQuerySchema.parse(request.query);
    return deps.payoutsService.getReconciliationReport(query);
  });
}
