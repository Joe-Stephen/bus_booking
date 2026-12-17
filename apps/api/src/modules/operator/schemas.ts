import {
  bookingStatusSchema,
  busStatusSchema,
  indianPhoneSchema,
  paginationQuerySchema,
  refundRulesSchema,
  routeStatusSchema,
  scheduleStatusSchema,
} from '@bus-booking/shared';
import { z } from 'zod';

const uuidSchema = z.string().uuid();
const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const createStopSchema = z.object({
  name: z.string().trim().min(2).max(120),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const updateStopSchema = createStopSchema.partial();

export const routeStopInputSchema = z.object({
  stopId: uuidSchema,
  seq: z.number().int().min(1),
  offsetMinutesFromStart: z
    .number()
    .int()
    .min(0)
    .max(24 * 60),
});

export const routeStopFareInputSchema = z.object({
  fromStopId: uuidSchema,
  toStopId: uuidSchema,
  farePaise: z.number().int().min(0).max(10_000_000),
});

export const createRouteSchema = z.object({
  name: z.string().trim().min(2).max(160),
  minFarePaise: z.number().int().min(0).max(10_000_000).nullable().optional(),
  status: routeStatusSchema.optional(),
  stops: z.array(routeStopInputSchema).min(2, 'A route must have at least 2 stops'),
  stopFares: z.array(routeStopFareInputSchema).default([]),
});

export const updateRouteSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  minFarePaise: z.number().int().min(0).max(10_000_000).nullable().optional(),
  status: routeStatusSchema.optional(),
  stops: z.array(routeStopInputSchema).min(2).optional(),
  stopFares: z.array(routeStopFareInputSchema).optional(),
});

export const createBusSchema = z.object({
  regNo: z.string().trim().min(3).max(32).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  seatsTotal: z.number().int().min(1).max(200),
});

export const updateBusSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  seatsTotal: z.number().int().min(1).max(200).optional(),
  status: busStatusSchema.optional(),
});

export const createDriverSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: indianPhoneSchema,
  email: z.string().trim().email().optional(),
  password: z.string().min(8).max(128),
});

export const updateDriverSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

export const createDriverAssignmentSchema = z.object({
  driverUserId: uuidSchema,
  busId: uuidSchema,
  activeFrom: z.string().datetime({ offset: true }),
  activeTo: z.string().datetime({ offset: true }).nullable().optional(),
});

export const createRefundPolicySchema = z.object({
  name: z.string().trim().min(2).max(120),
  rules: refundRulesSchema,
  isDefault: z.boolean().default(false),
});

export const updateRefundPolicySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  rules: refundRulesSchema.optional(),
  isDefault: z.boolean().optional(),
});

export const createScheduleSchema = z.object({
  routeId: uuidSchema,
  busId: uuidSchema,
  departureTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'departureTime must be HH:MM in 24-hour IST'),
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  farePaise: z.number().int().min(0).max(10_000_000),
  activeFrom: dateStringSchema,
  activeTo: dateStringSchema.nullable().optional(),
  status: scheduleStatusSchema.optional(),
});

export const updateScheduleSchema = z.object({
  busId: uuidSchema.optional(),
  departureTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'departureTime must be HH:MM in 24-hour IST')
    .optional(),
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .transform((days) => [...new Set(days)].sort((a, b) => a - b))
    .optional(),
  farePaise: z.number().int().min(0).max(10_000_000).optional(),
  activeFrom: dateStringSchema.optional(),
  activeTo: dateStringSchema.nullable().optional(),
  status: scheduleStatusSchema.optional(),
});

export const operatorTripsQuerySchema = paginationQuerySchema.extend({
  date: dateStringSchema.optional(),
  routeId: uuidSchema.optional(),
});

export const operatorBookingsQuerySchema = paginationQuerySchema.extend({
  status: bookingStatusSchema.optional(),
  tripId: uuidSchema.optional(),
});

export const generateTripsBodySchema = z
  .object({
    windowDays: z.number().int().min(1).max(60).default(30),
  })
  .optional();

export const idParamSchema = z.object({
  id: uuidSchema,
});

export type CreateStopInput = z.infer<typeof createStopSchema>;
export type UpdateStopInput = z.infer<typeof updateStopSchema>;
export type CreateRouteInput = z.infer<typeof createRouteSchema>;
export type UpdateRouteInput = z.infer<typeof updateRouteSchema>;
export type CreateBusInput = z.infer<typeof createBusSchema>;
export type UpdateBusInput = z.infer<typeof updateBusSchema>;
export type CreateDriverInput = z.infer<typeof createDriverSchema>;
export type UpdateDriverInput = z.infer<typeof updateDriverSchema>;
export type CreateDriverAssignmentInput = z.infer<typeof createDriverAssignmentSchema>;
export type CreateRefundPolicyInput = z.infer<typeof createRefundPolicySchema>;
export type UpdateRefundPolicyInput = z.infer<typeof updateRefundPolicySchema>;
export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>;
