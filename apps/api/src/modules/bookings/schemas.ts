import { indianPhoneSchema, paginationQuerySchema } from '@bus-booking/shared';
import { z } from 'zod';

export const createBookingSchema = z
  .object({
    tripId: z.string().uuid(),
    boardingStopId: z.string().uuid(),
    alightingStopId: z.string().uuid(),
    seatsCount: z.number().int().min(1).max(20),
    passengerName: z.string().trim().min(2).max(120),
    passengerPhone: indianPhoneSchema,
  })
  .refine((data) => data.boardingStopId !== data.alightingStopId, {
    message: 'Boarding and alighting stops must be different',
    path: ['alightingStopId'],
  });

export const bookingIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const myBookingsQuerySchema = paginationQuerySchema;

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
