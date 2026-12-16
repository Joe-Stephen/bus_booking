import { paginationQuerySchema } from '@bus-booking/shared';
import { z } from 'zod';

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD');

export const publicTripsQuerySchema = paginationQuerySchema.extend({
  from: z.string().trim().min(1).max(120).optional(),
  to: z.string().trim().min(1).max(120).optional(),
  date: dateStringSchema.optional(),
});

export const publicTripIdParamSchema = z.object({
  id: z.string().uuid(),
});

export type PublicTripsQuery = z.infer<typeof publicTripsQuerySchema>;
