import { paginationQuerySchema, payoutStatusSchema } from '@bus-booking/shared';
import { z } from 'zod';

const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const payoutIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const adminListPayoutsQuerySchema = paginationQuerySchema.extend({
  status: payoutStatusSchema.optional(),
  operatorId: z.string().uuid().optional(),
});

export const generatePayoutsBodySchema = z
  .object({
    operatorId: z.string().uuid().optional(),
    periodStart: dateStringSchema.optional(),
    periodEnd: dateStringSchema.optional(),
  })
  .optional();

export const markPayoutPaidSchema = z.object({
  bankReference: z.string().trim().min(3).max(120),
});

export const markPayoutFailedSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const reconciliationQuerySchema = z.object({
  operatorId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
