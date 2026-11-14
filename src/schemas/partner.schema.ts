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

export const livePingSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).optional(),
  accuracy: z.number().min(0).optional(),
  speedMps: z.number().min(0).optional(),
  speed: z.number().min(0).optional(),
  heading: z.number().min(0).max(360).optional(),
  bearing: z.number().min(0).max(360).optional(),
  batteryLevel: z.number().min(0).max(100).optional(),
  batteryPercentage: z.number().min(0).max(100).optional(),
  battery_level: z.number().min(0).max(100).optional(),
  isCharging: z.boolean().optional(),
  is_charging: z.boolean().optional(),
  isOnline: z.boolean().optional(),
  is_online: z.boolean().optional(),
  appState: z.enum(['foreground', 'background', 'closed']).optional().default('foreground'),
  app_state: z.enum(['foreground', 'background', 'closed']).optional(),
  deviceOs: z.string().optional(),
  device_os: z.string().optional(),
  activeOrderId: z.string().optional(),
  active_order_id: z.string().optional(),
  address: z.string().optional(),
});

export const appOpenEventSchema = z.object({
  eventType: z.enum(['app_open', 'app_background', 'app_close', 'location_ping', 'duty_toggle']).default('app_open'),
  batteryPercentage: z.number().min(0).max(100),
  isCharging: z.boolean().optional().default(false),
  isOnline: z.boolean().optional(),
  appState: z.enum(['foreground', 'background', 'closed']).default('foreground'),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  deviceOs: z.string().optional(),
});
