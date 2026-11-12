import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  registerPartnerSchema,
  requestLoginOtpSchema,
  verifyLoginOtpSchema,
  updatePartnerProfileSchema,
} from '../schemas/auth.schema';
import { partnerAuthService } from '../services/partner-auth.service';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { getPartnerModel } from '../models/Partner';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

/**
 * @route   POST /api/v1/auth/register
 * @desc    Register a new delivery partner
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
 * @desc    Request passwordless login OTP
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
 * @desc    Verify login OTP & receive JWT token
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
 * @desc    Invalidate current session & blacklist token
 */
router.post(
  '/logout',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = req.headers.authorization!.split(' ')[1];
      await partnerAuthService.logout(token);
      return sendSuccess(res, null, 'Logged out successfully. Session invalidated.');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/auth/me
 * @desc    Get authenticated partner profile
 */
router.get(
  '/me',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const Partner = getPartnerModel();
      const partner = await Partner.findOne({ partnerId }).lean();

      if (!partner) {
        throw new NotFoundException('Partner account not found');
      }

      return sendSuccess(res, partner, 'Partner profile retrieved successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/auth/profile
 * @desc    Update allowed partner profile fields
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
        { partnerId },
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
