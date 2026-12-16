import {
  gatewayFeeBearerSchema,
  indianPhoneSchema,
  payoutFrequencySchema,
} from '@bus-booking/shared';
import { z } from 'zod';

export const createOperatorSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase alphanumeric with hyphens')
    .min(2)
    .max(64),
  commissionBps: z.number().int().min(0).max(10000).optional(),
  payoutFrequency: payoutFrequencySchema.optional(),
  payoutDay: z.number().int().min(0).max(31).optional(),
  gatewayFeeBearer: gatewayFeeBearerSchema.optional(),
  minFarePaise: z.number().int().min(0).max(10_000_000).optional(),
  admin: z.object({
    name: z.string().trim().min(2).max(120),
    phone: indianPhoneSchema,
    email: z.string().trim().email().optional(),
    password: z.string().min(8).max(128),
  }),
});

export type CreateOperatorInput = z.infer<typeof createOperatorSchema>;
