import { z } from 'zod';

export const sendRegistrationEmailOtpSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').trim(),
  email: z.string().email('Invalid email address').toLowerCase().trim(),
});

export const verifyRegistrationEmailOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit numeric code'),
});

export const submitPartnerKycSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').trim(),
  gender: z.enum(['male', 'female', 'other'], {
    errorMap: () => ({ message: 'Gender must be male, female, or other' }),
  }),
  phone: z.string().regex(/^[0-9]{10}$/, 'Phone number must be a 10-digit number').trim(),
  address: z.string().min(5, 'Address must be at least 5 characters').trim(),
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  aadharNumber: z
    .string()
    .regex(/^[0-9]{12}$/, 'Aadhaar number must be exactly 12 numeric digits')
    .trim(),
  panCardNumber: z
    .string()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'PAN card number must follow format ABCDE1234F')
    .toUpperCase()
    .trim(),
  collegeName: z.string().min(2, 'College name must be at least 2 characters').trim(),
  collegeRollNumber: z.string().trim().optional(),
  department: z.string().trim().optional(),

  // Photos & Documents
  aadharCardPhoto: z.string().min(10, 'Aadhaar card photo is required'),
  panCardPhoto: z.string().min(10, 'PAN card photo is required'),
  liveCapturePhoto: z.string().min(10, 'Live capture face photo is required'),

  transportMode: z.enum(['cycle', 'walk']).default('cycle'),
  emergencyContactName: z.string().trim().optional(),
  emergencyContactPhone: z.string().regex(/^[0-9]{10}$/, 'Emergency phone must be 10 digits').optional(),
});

export const partnerLoginSchema = z.object({
  identifier: z
    .string()
    .min(3, 'Identifier must be your 6-digit Partner ID (Pxxxxx) or registered email')
    .trim(),
  password: z.string().min(4, 'Password is required'),
});

export const forgotPasswordRequestOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
});

export const forgotPasswordResetSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit numeric code'),
  newPassword: z.string().min(6, 'New password must be at least 6 characters'),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(4, 'Old password is required'),
  newPassword: z.string().min(6, 'New password must be at least 6 characters'),
});

export const updatePartnerProfileSchema = z.object({
  name: z.string().min(2).trim().optional(),
  phone: z.string().regex(/^[0-9]{10}$/).trim().optional(),
  address: z.string().min(5).trim().optional(),
  emergencyContactName: z.string().trim().optional(),
  emergencyContactPhone: z.string().regex(/^[0-9]{10}$/).optional(),
  collegeRollNumber: z.string().trim().optional(),
  department: z.string().trim().optional(),
});

export const adminApprovePartnerSchema = z.object({
  initialPassword: z.string().min(6).optional(),
});

export const adminRejectPartnerSchema = z.object({
  reason: z.string().min(3, 'Rejection reason is required').max(500),
});

// Legacy backward-compatible schemas
export const registerPartnerSchema = z.object({
  partnerId: z.string().trim().optional(),
  name: z.string().min(2, 'Name must be at least 2 characters').trim(),
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  phone: z.string().regex(/^[0-9]{10}$/, 'Phone number must be a 10-digit number').trim(),
  transportMode: z.enum(['cycle', 'walk']).default('cycle'),
  collegeRollNumber: z.string().trim().optional(),
  department: z.string().trim().optional(),
  emergencyContactName: z.string().trim().optional(),
  emergencyContactPhone: z.string().regex(/^[0-9]{10}$/).optional(),
});

export const requestLoginOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
});

export const verifyLoginOtpSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be a 6-digit numeric code'),
});
