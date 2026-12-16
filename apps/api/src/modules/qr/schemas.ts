import { z } from 'zod';

export const qrTokenParamsSchema = z.object({
  qrToken: z.string().min(20).max(200),
});

export const ticketTokenParamsSchema = z.object({
  ticketToken: z.string().min(20).max(200),
});

export const verifyTicketQuerySchema = z.object({
  code: z
    .string()
    .trim()
    .min(4)
    .max(20)
    .transform((v) => v.toUpperCase()),
});

export const rotateTargetParamsSchema = z.object({
  id: z.string().uuid(),
});
