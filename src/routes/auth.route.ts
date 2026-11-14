import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  sendRegistrationEmailOtpSchema,
  verifyRegistrationEmailOtpSchema,
  submitPartnerKycSchema,
  partnerLoginSchema,
  forgotPasswordRequestOtpSchema,
  forgotPasswordResetSchema,
  changePasswordSchema,
  updatePartnerProfileSchema,
  registerPartnerSchema,
  requestLoginOtpSchema,
  verifyLoginOtpSchema,
} from '../schemas/auth.schema';
import { partnerAuthService } from '../services/partner-auth.service';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { getPartnerModel } from '../models/Partner';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

/**
 * @route   POST /api/v1/auth/register/send-otp
 * @desc    Send email verification OTP before submitting partner registration
 */
router.post(
  '/register/send-otp',
  validateBody(sendRegistrationEmailOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.sendRegistrationEmailOtp(req.body.email, req.body.name);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/register/verify-email-otp
 * @desc    Verify partner email OTP
 */
router.post(
  '/register/verify-email-otp',
  validateBody(verifyRegistrationEmailOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.verifyRegistrationEmailOtp(req.body.email, req.body.otp);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/register/submit-kyc
 * @desc    Submit full Partner KYC (Uploads Aadhaar, PAN & Live photo to Google Drive, syncs to Google Sheet, notifies Admin)
 */
router.post(
  '/register/submit-kyc',
  validateBody(submitPartnerKycSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.submitPartnerKyc(req.body);
      return sendSuccess(res, result, result.message, 201);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/auth/application-status
 * @desc    Check KYC onboarding review status using email, phone or draft/partner ID
 */
router.get(
  '/application-status',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identifier = (req.query.identifier || req.query.email || req.query.partnerId || req.query.phone) as string;
      if (!identifier) {
        return res.status(400).json({
          success: false,
          error: { message: 'Please provide email, phone, or partnerId as query parameter.' },
        });
      }
      const result = await partnerAuthService.getApplicationStatus(identifier);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/login
 * @desc    Partner login using 6-Digit ID (Pxxxxx) or registered email and Password
 */
router.post(
  '/login',
  validateBody(partnerLoginSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.loginWithIdAndPassword(req.body.identifier, req.body.password);
      return sendSuccess(res, result, 'Partner authenticated successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/forgot-password/request-otp
 * @desc    Request password reset OTP via email
 */
router.post(
  '/forgot-password/request-otp',
  validateBody(forgotPasswordRequestOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.forgotPasswordRequestOtp(req.body.email);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/forgot-password/reset
 * @desc    Reset password using email OTP
 */
router.post(
  '/forgot-password/reset',
  validateBody(forgotPasswordResetSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.forgotPasswordReset(
        req.body.email,
        req.body.otp,
        req.body.newPassword
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/change-password
 * @desc    Change password for logged-in partner
 */
router.post(
  '/change-password',
  requirePartnerAuth,
  validateBody(changePasswordSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const result = await partnerAuthService.changePassword(
        partnerId,
        req.body.oldPassword,
        req.body.newPassword
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   DELETE /api/v1/auth/delete-account
 * @desc    Partner can delete their account (clean soft delete)
 */
router.delete(
  '/delete-account',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const result = await partnerAuthService.deleteAccount(partnerId);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * ==========================================
 * Legacy Backward Compatibility Endpoints
 * ==========================================
 */

/**
 * @route   POST /api/v1/auth/register
 * @desc    Legacy register endpoint
 */
router.post(
  '/register',
  validateBody(registerPartnerSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.registerPartner(req.body);
      return sendSuccess(res, result, 'Partner registered successfully', 201);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/login/request-otp
 * @desc    Legacy passwordless OTP request
 */
router.post(
  '/login/request-otp',
  validateBody(requestLoginOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.requestLoginOtp(req.body.email);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/login/verify-otp
 * @desc    Legacy passwordless OTP verify
 */
router.post(
  '/login/verify-otp',
  validateBody(verifyLoginOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.verifyLoginOtp(req.body.email, req.body.otp);
      return sendSuccess(res, result, 'Partner authenticated successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/logout
 * @desc    Logout & blacklist token
 */
router.post('/logout', requirePartnerAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = req.headers.authorization!.split(' ')[1];
    await partnerAuthService.logout(token);
    return sendSuccess(res, null, 'Logged out successfully. Session invalidated.');
  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/v1/auth/me
 * @desc    Get current partner profile
 */
router.get('/me', requirePartnerAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const partnerId = req.user!.partnerId;
    const Partner = getPartnerModel();
    const partner = await Partner.findOne({ partnerId, isDeleted: false }).lean();

    if (!partner) {
      throw new NotFoundException('Partner account not found');
    }

    return sendSuccess(res, partner, 'Partner profile retrieved successfully');
  } catch (error) {
    next(error);
  }
});

/**
 * @route   PATCH /api/v1/auth/profile
 * @desc    Update partner profile fields
 */
router.patch(
  '/profile',
  requirePartnerAuth,
  validateBody(updatePartnerProfileSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const Partner = getPartnerModel();

      const updated = await Partner.findOneAndUpdate(
        { partnerId, isDeleted: false },
        { $set: req.body },
        { new: true }
      ).lean();

      return sendSuccess(res, updated, 'Partner profile updated successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/signup/partner
 * @desc    Delivery Partner Signup Application (accepts snake_case & camelCase)
 */
router.post(
  '/signup/partner',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const b = req.body;
      const kycInput = {
        name: b.name || b.full_name || '',
        gender: b.gender || 'other',
        phoneNumber: b.phone || b.phoneNumber || '',
        address: b.current_address || b.address || b.permanent_address || '',
        email: b.email || '',
        aadharNumber: b.aadhaar_number || b.aadharNumber || '',
        panCardNumber: b.pan_number || b.panCardNumber || '',
        collegeName: b.college || b.collegeName || '',
        transportMode: b.delivery_mode === 'walk' || b.delivery_mode === 'walking' ? 'walk' : 'cycle',
        aadhaarCardImage: b.aadhaar_url || b.aadhaarCardImage || b.aadhaar_file || '',
        panCardImage: b.pan_url || b.panCardImage || b.pan_file || '',
        livePhoto: b.selfie_url || b.livePhoto || b.selfie_file || '',
      };

      const result = await partnerAuthService.submitPartnerKyc(kycInput as any);

      return sendSuccess(
        res,
        {
          id: result.draftId,
          email: kycInput.email,
          name: kycInput.name,
          role: 'partner',
          partner_profile: {
            partner_id: null,
            delivery_mode: kycInput.transportMode === 'walk' ? 'walking' : 'cycle',
            college: kycInput.collegeName,
            verification_status: 'pending',
            application_fee_paid: true,
            application_fee_amount: 1.0,
          },
        },
        'Delivery partner application submitted successfully with documents. Awaiting Admin review.',
        201
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/partner/login
 * @desc    Partner Login alias using partner_id_or_email or identifier
 */
router.post(
  '/partner/login',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identifier = req.body.partner_id_or_email || req.body.identifier;
      const password = req.body.password;

      if (!identifier || !password) {
        return res.status(400).json({
          success: false,
          error: { message: 'partner_id_or_email and password are required' },
        });
      }

      const result = await partnerAuthService.loginWithIdAndPassword(identifier, password);
      return sendSuccess(
        res,
        {
          access_token: result.token,
          token_type: 'bearer',
          partner: result.partner,
        },
        'Delivery partner login successful.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/resend-otp
 * @desc    Resend verification or login OTP
 */
router.post(
  '/resend-otp',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = req.body.email;
      const purpose = (req.query.purpose as any) || req.body.purpose || 'verification';

      if (!email) {
        return res.status(400).json({
          success: false,
          error: { message: 'email is required' },
        });
      }

      const result = await partnerAuthService.resendOtp(email, purpose);
      return sendSuccess(
        res,
        {
          email,
          message: result.message,
          ...(result.dev_otp && { dev_otp: result.dev_otp }),
        },
        'A new OTP code has been sent.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/auth/verify-otp
 * @desc    Verify Registration OTP alias
 */
router.post(
  '/verify-otp',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { email, otp } = req.body;
      if (!email || !otp) {
        return res.status(400).json({
          success: false,
          error: { message: 'email and otp are required' },
        });
      }

      const result = await partnerAuthService.verifyRegistrationEmailOtp(email, otp);
      return sendSuccess(res, result, 'Email verified successfully.');
    } catch (error) {
      next(error);
    }
  }
);

export default router;
