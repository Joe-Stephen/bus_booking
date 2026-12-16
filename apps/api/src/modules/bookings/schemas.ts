import { indianPhoneSchema, MAX_RECURRING_DATES, paginationQuerySchema } from '@bus-booking/shared';
import { z } from 'zod';

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date string');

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

const recurringDatesSchema = z
  .array(dateStringSchema)
  .min(1, 'At least one date is required')
  .max(MAX_RECURRING_DATES, `Cannot book more than ${MAX_RECURRING_DATES} dates at once`)
  .transform((dates) => [...new Set(dates)].sort());

export const recurringPreviewSchema = z
  .object({
    baseTripId: z.string().uuid(),
    boardingStopId: z.string().uuid(),
    alightingStopId: z.string().uuid(),
    seatsCount: z.number().int().min(1).max(20),
    dates: recurringDatesSchema,
  })
  .refine((data) => data.boardingStopId !== data.alightingStopId, {
    message: 'Boarding and alighting stops must be different',
    path: ['alightingStopId'],
  });

export const createRecurringBookingSchema = z
  .object({
    baseTripId: z.string().uuid(),
    boardingStopId: z.string().uuid(),
    alightingStopId: z.string().uuid(),
    seatsCount: z.number().int().min(1).max(20),
    passengerName: z.string().trim().min(2).max(120),
    passengerPhone: indianPhoneSchema,
    dates: recurringDatesSchema,
  })
  .refine((data) => data.boardingStopId !== data.alightingStopId, {
    message: 'Boarding and alighting stops must be different',
    path: ['alightingStopId'],
  });

export const bookingIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const groupIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const myBookingsQuerySchema = paginationQuerySchema;

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type RecurringPreviewInput = z.infer<typeof recurringPreviewSchema>;
export type CreateRecurringBookingInput = z.infer<typeof createRecurringBookingSchema>;
