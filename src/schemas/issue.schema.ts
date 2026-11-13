import { z } from 'zod';

export const reportIssueSchema = z.object({
  orderId: z.string().optional(),
  type: z.enum([
    'CUSTOMER_UNREACHABLE',
    'WRONG_ADDRESS',
    'ACCIDENT_BREAKDOWN',
    'ITEM_DAMAGED',
    'CAMPUS_GATE_CLOSED',
    'OTHER',
  ]),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  description: z.string().min(5, 'Description must be at least 5 characters').max(1000).trim(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

export const triggerSosSchema = z.object({
  emergencyType: z.enum(['ACCIDENT', 'THREAT', 'MEDICAL', 'VEHICLE_BREAKDOWN', 'OTHER']).default('ACCIDENT'),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  batteryLevel: z.number().min(0).max(100).optional(),
  description: z.string().max(500).optional(),
});

