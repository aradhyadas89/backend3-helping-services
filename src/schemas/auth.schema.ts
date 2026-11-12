import { z } from 'zod';

export const registerPartnerSchema = z.object({
  partnerId: z.string().trim().optional(),
  name: z.string().min(2, 'Name must be at least 2 characters').trim(),
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  phone: z.string().regex(/^[0-9]{10}$/, 'Phone number must be a 10-digit number').trim(),
  transportMode: z.enum(['cycle', 'walk']).default('cycle'),
  collegeRollNumber: z.string().trim().optional(),
  department: z.string().trim().optional(),
  emergencyContactName: z.string().trim().optional(),
  emergencyContactPhone: z.string().regex(/^[0-9]{10}$/, 'Emergency phone must be 10 digits').optional(),
});

export const requestLoginOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
});

export const verifyLoginOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit numeric code'),
});

export const updatePartnerProfileSchema = z.object({
  name: z.string().min(2).trim().optional(),
  phone: z.string().regex(/^[0-9]{10}$/).trim().optional(),
  emergencyContactName: z.string().trim().optional(),
  emergencyContactPhone: z.string().regex(/^[0-9]{10}$/).optional(),
  collegeRollNumber: z.string().trim().optional(),
  department: z.string().trim().optional(),
});
