import { Router, Request, Response, NextFunction } from 'express';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { partnerPerformanceService } from '../services/partner-performance.service';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

/**
 * @route   GET /api/v1/partner/performance
 * @desc    Get partner performance metrics, ratings, on-time rate, and tier progression
 */
router.get(
  '/',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const dashboard = await partnerPerformanceService.getPerformanceDashboard(partnerId);
      return sendSuccess(res, dashboard, 'Performance analytics retrieved successfully');
    } catch (error) {
      next(error);
    }
  }
);

export default router;

