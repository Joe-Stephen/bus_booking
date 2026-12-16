import { z } from 'zod';

export const cancelBookingParamsSchema = z.object({
  id: z.string().uuid(),
});

export const cancelBookingBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .optional();

export const cancelTripParamsSchema = z.object({
  id: z.string().uuid(),
});

export const cancelTripBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(240).optional(),
  })
  .optional();

export const ticketTokenQuerySchema = z.object({
  ticketToken: z.string().min(10).max(200).optional(),
});
