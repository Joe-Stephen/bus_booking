import { paginationQuerySchema } from '@bus-booking/shared';
import { z } from 'zod';

export const registerDeviceSchema = z.object({
  token: z.string().trim().min(10).max(4096),
  platform: z.enum(['web', 'android', 'ios']).default('web'),
  subscriptionJson: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const updateNotificationPreferencesSchema = z.object({
  pushEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  emailAddress: z.string().trim().email().max(255).nullable().optional(),
  locale: z.enum(['en', 'ml', 'hi']).optional(),
});

export const listNotificationsQuerySchema = paginationQuerySchema;

export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;
