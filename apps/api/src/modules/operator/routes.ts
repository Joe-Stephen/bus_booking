import type { UserRole } from '@bus-booking/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser, requireOperatorScope } from '../../lib/auth-middleware.js';
import { AppError } from '../../lib/errors.js';
import type { AdminRepository } from '../admin/repository.js';
import { serializeOperator } from '../admin/service.js';

export function registerOperatorProbeRoutes(
  app: FastifyInstance,
  deps: {
    adminRepo: AdminRepository;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  app.get(
    '/operator/me',
    { preHandler: deps.requireRoles('operator_admin', 'driver') },
    async (request) => {
      const user = requireAuthUser(request);
      const operatorId = requireOperatorScope(user);
      const operator = await deps.adminRepo.findOperatorById(operatorId);
      if (!operator) {
        throw new AppError(404, 'NOT_FOUND', 'Operator not found');
      }
      return { operator: serializeOperator(operator) };
    },
  );
}
