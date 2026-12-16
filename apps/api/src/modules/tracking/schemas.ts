import { z } from 'zod';

export const tripIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const driverLocationPayloadSchema = z.object({
  tripId: z.string().uuid(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  speed: z.number().finite().min(0).max(45).nullable().optional(),
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  accuracy: z.number().finite().min(0).max(5000).nullable().optional(),
  ts: z.number().finite().int().positive(),
});

export const trackingViewerTicketQuerySchema = z.object({
  ticketToken: z.string().min(10).max(200).optional(),
});

export type DriverLocationInput = z.infer<typeof driverLocationPayloadSchema>;
