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

export default router;
