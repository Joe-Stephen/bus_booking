import { indianPhoneSchema } from '@bus-booking/shared';
import { z } from 'zod';

export const otpRequestSchema = z.object({
  phone: indianPhoneSchema,
  purpose: z.enum(['auth', 'guest_checkout']).default('auth'),
});

export const otpVerifySchema = z.object({
  phone: indianPhoneSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  name: z.string().trim().min(1).max(100).optional(),
});

export const staffLoginSchema = z.object({
  phone: indianPhoneSchema,
  password: z.string().min(8).max(128),
});

export const refreshTokenBodySchema = z
  .object({
    refreshToken: z.string().min(10).optional(),
  })
  .optional();

export type OtpRequestInput = z.infer<typeof otpRequestSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type StaffLoginInput = z.infer<typeof staffLoginSchema>;
