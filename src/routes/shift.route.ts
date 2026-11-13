import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  startShiftSchema,
  endShiftSchema,
  toggleBreakSchema,
} from '../schemas/shift.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { partnerShiftService } from '../services/partner-shift.service';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

/**
 * @route   POST /api/v1/partner/shift/start
 * @desc    Clock-in and start a new duty shift
 */
router.post(
  '/start',
  requirePartnerAuth,
  validateBody(startShiftSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const shift = await partnerShiftService.startShift(partnerId, req.body);
      return sendSuccess(res, shift, 'Duty shift started successfully. Partner is now ONLINE.', 201);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/shift/end
 * @desc    Clock-out and end the active duty shift
 */
router.post(
  '/end',
  requirePartnerAuth,
  validateBody(endShiftSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const shift = await partnerShiftService.endShift(partnerId, req.body);
      return sendSuccess(res, shift, 'Duty shift ended successfully. Partner is now OFFLINE.');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/shift/break
 * @desc    Pause or resume duty shift break
 */
router.post(
  '/break',
  requirePartnerAuth,
  validateBody(toggleBreakSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { action, reason } = req.body;
      const shift = await partnerShiftService.toggleBreak(partnerId, action, reason);
      return sendSuccess(
        res,
        shift,
        `Shift break ${action === 'start' ? 'started' : 'ended'}. Status: ${shift.status}`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/shift/current
 * @desc    Get current active or on-break duty shift
 */
router.get(
  '/current',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const shift = await partnerShiftService.getActiveShift(partnerId);
      return sendSuccess(
        res,
        shift,
        shift ? 'Active shift retrieved' : 'No active shift found for partner'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/shift/history
 * @desc    Get shift history
 */
router.get(
  '/history',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const limit = parseInt((req.query.limit as string) || '15', 10);
      const page = parseInt((req.query.page as string) || '1', 10);

      const result = await partnerShiftService.getShiftHistory(partnerId, limit, page);
      return sendSuccess(res, result.shifts, 'Shift history retrieved', 200, {
        total: result.total,
        page,
        limit,
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

