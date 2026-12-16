import type { FastifyInstance } from 'fastify';
import { AppError } from '../../lib/errors.js';
import type { TripsRepository } from './repository.js';
import { publicTripIdParamSchema, publicTripsQuerySchema } from './schemas.js';

export function registerTripRoutes(
  app: FastifyInstance,
  deps: { tripsRepo: TripsRepository; nowFn?: () => Date },
): void {
  const nowFn = deps.nowFn ?? (() => new Date());

  app.get('/trips', async (request) => {
    const query = publicTripsQuerySchema.parse(request.query);
    const offset = (query.page - 1) * query.limit;
    const { items, total } = await deps.tripsRepo.searchPublicTrips({
      from: query.from,
      to: query.to,
      date: query.date,
      now: nowFn(),
      offset,
      limit: query.limit,
    });
    return { items, page: query.page, limit: query.limit, total };
  });

  app.get('/trips/:id', async (request) => {
    const { id } = publicTripIdParamSchema.parse(request.params);
    const trip = await deps.tripsRepo.findPublicTripById(id);
    if (!trip) {
      throw new AppError(404, 'NOT_FOUND', 'Trip not found');
    }
    return { trip };
  });
}
