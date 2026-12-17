import type { UserRole } from '@bus-booking/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { requireAuthUser, requireOperatorScope } from '../../lib/auth-middleware.js';
import { AppError } from '../../lib/errors.js';
import type { AdminRepository } from '../admin/repository.js';
import { serializeOperator } from '../admin/service.js';
import {
  createBusSchema,
  createDriverAssignmentSchema,
  createDriverSchema,
  createRefundPolicySchema,
  createRouteSchema,
  createScheduleSchema,
  createStopSchema,
  generateTripsBodySchema,
  idParamSchema,
  operatorBookingsQuerySchema,
  operatorTripsQuerySchema,
  updateBusSchema,
  updateDriverSchema,
  updateRefundPolicySchema,
  updateRouteSchema,
  updateScheduleSchema,
  updateStopSchema,
} from './schemas.js';
import type { OperatorService } from './service.js';

export function registerOperatorRoutes(
  app: FastifyInstance,
  deps: {
    adminRepo: AdminRepository;
    operatorService: OperatorService;
    requireRoles: (...roles: UserRole[]) => preHandlerHookHandler[];
  },
): void {
  const operatorStaff = deps.requireRoles('operator_admin', 'driver');
  const operatorAdminOnly = deps.requireRoles('operator_admin');

  app.get('/operator/me', { preHandler: operatorStaff }, async (request) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const operator = await deps.adminRepo.findOperatorById(operatorId);
    if (!operator) {
      throw new AppError(404, 'NOT_FOUND', 'Operator not found');
    }
    return { operator: serializeOperator(operator) };
  });

  // Stops
  app.get('/operator/stops', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listStops(operatorId) };
  });

  app.post('/operator/stops', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const body = createStopSchema.parse(request.body);
    const stop = await deps.operatorService.createStop(operatorId, body);
    return reply.status(201).send({ stop });
  });

  app.patch('/operator/stops/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    const body = updateStopSchema.parse(request.body);
    const stop = await deps.operatorService.updateStop(operatorId, id, body);
    return { stop };
  });

  // Routes + Integrated Stops & Stop-to-Stop Fares
  app.get('/operator/routes', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listRoutes(operatorId) };
  });

  app.get('/operator/routes/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    return { route: await deps.operatorService.getRoute(operatorId, id) };
  });

  app.post('/operator/routes', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const body = createRouteSchema.parse(request.body);
    const route = await deps.operatorService.createRoute(operatorId, body);
    return reply.status(201).send({ route });
  });

  app.patch('/operator/routes/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    const body = updateRouteSchema.parse(request.body);
    const route = await deps.operatorService.updateRoute(operatorId, id, body);
    return { route };
  });

  // Buses
  app.get('/operator/buses', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listBuses(operatorId) };
  });

  app.post('/operator/buses', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const body = createBusSchema.parse(request.body);
    const bus = await deps.operatorService.createBus(operatorId, body);
    return reply.status(201).send({ bus });
  });

  app.patch('/operator/buses/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    const body = updateBusSchema.parse(request.body);
    const bus = await deps.operatorService.updateBus(operatorId, id, body);
    return { bus };
  });

  // Drivers & Assignments
  app.get('/operator/drivers', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listDrivers(operatorId) };
  });

  app.post('/operator/drivers', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const body = createDriverSchema.parse(request.body);
    const driver = await deps.operatorService.createDriver(operatorId, user.id, body);
    return reply.status(201).send({ driver });
  });

  app.patch('/operator/drivers/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    const body = updateDriverSchema.parse(request.body);
    const driver = await deps.operatorService.updateDriver(operatorId, id, body);
    return { driver };
  });

  app.get('/operator/driver-assignments', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listDriverAssignments(operatorId) };
  });

  app.post(
    '/operator/driver-assignments',
    { preHandler: operatorAdminOnly },
    async (request, reply) => {
      const operatorId = requireOperatorScope(requireAuthUser(request));
      const body = createDriverAssignmentSchema.parse(request.body);
      const assignment = await deps.operatorService.createDriverAssignment(operatorId, body);
      return reply.status(201).send({ assignment });
    },
  );

  // Refund policies
  app.get('/operator/refund-policy', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listRefundPolicies(operatorId) };
  });

  app.post('/operator/refund-policy', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const body = createRefundPolicySchema.parse(request.body);
    const policy = await deps.operatorService.createRefundPolicy(operatorId, user.id, body);
    return reply.status(201).send({ policy });
  });

  app.patch('/operator/refund-policy/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const user = requireAuthUser(request);
    const operatorId = requireOperatorScope(user);
    const { id } = idParamSchema.parse(request.params);
    const body = updateRefundPolicySchema.parse(request.body);
    const policy = await deps.operatorService.updateRefundPolicy(operatorId, id, user.id, body);
    return { policy };
  });

  // Schedules & Trips
  app.get('/operator/schedules', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    return { items: await deps.operatorService.listSchedules(operatorId) };
  });

  app.post('/operator/schedules', { preHandler: operatorAdminOnly }, async (request, reply) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const body = createScheduleSchema.parse(request.body);
    const schedule = await deps.operatorService.createSchedule(operatorId, body);
    return reply.status(201).send({ schedule });
  });

  app.patch('/operator/schedules/:id', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const { id } = idParamSchema.parse(request.params);
    const body = updateScheduleSchema.parse(request.body);
    const schedule = await deps.operatorService.updateSchedule(operatorId, id, body);
    return { schedule };
  });

  app.get('/operator/trips', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const query = operatorTripsQuerySchema.parse(request.query);
    return deps.operatorService.listTrips(operatorId, query);
  });

  app.post('/operator/trips/generate', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const body = generateTripsBodySchema.parse(request.body);
    return deps.operatorService.generateTripsForWindow({
      operatorId,
      windowDays: body?.windowDays,
    });
  });

  app.get('/operator/bookings', { preHandler: operatorAdminOnly }, async (request) => {
    const operatorId = requireOperatorScope(requireAuthUser(request));
    const query = operatorBookingsQuerySchema.parse(request.query);
    return deps.operatorService.listBookings(operatorId, query);
  });
}
