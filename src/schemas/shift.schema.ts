import { z } from 'zod';

export const startShiftSchema = z.object({
  batteryLevel: z.number().min(0).max(100).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const endShiftSchema = z.object({
  batteryLevel: z.number().min(0).max(100).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export const toggleBreakSchema = z.object({
  action: z.enum(['start', 'end']),
  reason: z.string().max(200).optional(),
});

