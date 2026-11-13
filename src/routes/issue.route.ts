import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import { reportIssueSchema, triggerSosSchema } from '../schemas/issue.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { partnerSosService } from '../services/partner-sos.service';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

/**
 * @route   POST /api/v1/partner/issues
 * @desc    Report an operational issue during delivery
 */
router.post(
  '/',
  requirePartnerAuth,
  validateBody(reportIssueSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const issue = await partnerSosService.reportIssue(partnerId, req.body);
      return sendSuccess(res, issue, 'Issue reported to operations hub successfully', 201);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/sos
 * @desc    Trigger emergency SOS broadcast with GPS coordinates
 */
router.post(
  '/sos',
  requirePartnerAuth,
  validateBody(triggerSosSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const sosIssue = await partnerSosService.triggerSos(partnerId, req.body);
      return sendSuccess(
        res,
        sosIssue,
        'CRITICAL SOS BROADCASTED. Dispatchers and emergency contacts notified.',
        201
      );
    } catch (error) {
      next(error);
    }
  }
);

export default router;

