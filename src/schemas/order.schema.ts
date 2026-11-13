import { z } from 'zod';

export const acceptOrderSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const rejectOrderSchema = z.object({
  reason: z.string().min(3, 'Please provide rejection reason').max(300).trim(),
});

export const verifyOtpSchema = z.object({
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit numeric code'),
});

export const requestMercyExtensionSchema = z.object({
  stage: z.enum(['cash', 'delivery']),
  remainingDistanceMeters: z.number().min(1).default(500),
  reason: z.string().max(300).optional(),
});

export const queryIncomingOffersSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  radiusMeters: z.coerce.number().min(100).max(10000).default(2500),
});

