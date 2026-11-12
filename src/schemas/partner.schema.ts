import { z } from 'zod';

export const updateLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).optional(),
  speedMps: z.number().min(0).optional(),
  batteryLevel: z.number().min(0).max(100).optional(),
  isCharging: z.boolean().optional(),
  deviceOs: z.string().optional(),
});

export const toggleDutyStatusSchema = z.object({
  isOnline: z.boolean(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  transportMode: z.enum(['cycle', 'walk']).optional(),
  batteryLevel: z.number().min(0).max(100).optional(),
});

export const switchTransportModeSchema = z.object({
  transportMode: z.enum(['cycle', 'walk']),
});
