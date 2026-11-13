import { Router, Request, Response, NextFunction } from 'express';
import { validateBody, validateQuery } from '../middlewares/validate';
import {
  acceptOrderSchema,
  rejectOrderSchema,
  verifyOtpSchema,
  requestMercyExtensionSchema,
  queryIncomingOffersSchema,
} from '../schemas/order.schema';
import { requirePartnerAuth, requirePartnerWithGps } from '../middlewares/auth.middleware';
import { partnerOrderService } from '../services/partner-order.service';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

/**
 * @route   GET /api/v1/partner/orders/incoming
 * @desc    View all incoming order offers for the partner
 */
router.get(
  '/incoming',
  requirePartnerAuth,
  validateQuery(queryIncomingOffersSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { latitude, longitude } = req.query as any;

      const coords =
        latitude !== undefined && longitude !== undefined
          ? { latitude: Number(latitude), longitude: Number(longitude) }
          : undefined;

      const offers = await partnerOrderService.getIncomingOffers(partnerId, coords);
      return sendSuccess(res, offers, `Retrieved ${offers.length} incoming order offer(s)`);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/accept
 * @desc    Accept order with atomic distributed mutex lock
 */
router.post(
  '/:orderId/accept',
  requirePartnerAuth,
  validateBody(acceptOrderSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { latitude, longitude } = req.body;

      const order = await partnerOrderService.acceptOrder(partnerId, req.params.orderId, {
        latitude,
        longitude,
      });

      return sendSuccess(
        res,
        order,
        'Order accepted successfully. Customer payment countdown started.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/reject
 * @desc    Reject incoming order offer
 */
router.post(
  '/:orderId/reject',
  requirePartnerAuth,
  validateBody(rejectOrderSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      await partnerOrderService.rejectOrder(partnerId, req.params.orderId, req.body.reason);
      return sendSuccess(res, null, 'Order offer rejected');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/orders/active
 * @desc    Get currently active assigned order for the partner
 */
router.get(
  '/active',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const order = await partnerOrderService.getActiveOrder(partnerId);

      return sendSuccess(
        res,
        order,
        order ? 'Active order retrieved' : 'No active order currently assigned'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/reached
 * @desc    Mark partner arrival at user location (stage: "cash" | "delivery")
 */
router.post(
  '/:orderId/reached',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const stage = (req.body.stage as 'cash' | 'delivery') || 'delivery';

      const order = await partnerOrderService.markReached(partnerId, req.params.orderId, stage);
      return sendSuccess(
        res,
        order,
        `Arrival marked for ${stage} stage. Customer verification code dispatched.`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/verify-cash-otp
 * @desc    Partner verifies the 6-digit cash collection OTP provided by customer
 */
router.post(
  '/:orderId/verify-cash-otp',
  requirePartnerAuth,
  validateBody(verifyOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const order = await partnerOrderService.verifyCashCollectionOtp(
        partnerId,
        req.params.orderId,
        req.body.otp
      );

      return sendSuccess(
        res,
        order,
        'Cash collection verified successfully. Proceed to pickup product.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/confirm-pickup
 * @desc    Partner confirms physical product pickup from campus hub
 */
router.post(
  '/:orderId/confirm-pickup',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const order = await partnerOrderService.confirmProductPickup(partnerId, req.params.orderId);

      return sendSuccess(
        res,
        order,
        'Product pickup confirmed. Transit timer to customer initiated.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/verify-delivery-otp
 * @desc    Partner verifies customer 6-digit delivery OTP to finalize delivery
 */
router.post(
  '/:orderId/verify-delivery-otp',
  requirePartnerAuth,
  validateBody(verifyOtpSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const order = await partnerOrderService.verifyDeliveryOtp(
        partnerId,
        req.params.orderId,
        req.body.otp
      );

      return sendSuccess(
        res,
        order,
        'Order delivered successfully! Partner earnings credited to virtual wallet.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/orders/:orderId/mercy-extension
 * @desc    Request one-time travel timer mercy extension
 */
router.post(
  '/:orderId/mercy-extension',
  requirePartnerAuth,
  validateBody(requestMercyExtensionSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { stage, remainingDistanceMeters } = req.body;

      const result = await partnerOrderService.requestMercyExtension(
        partnerId,
        req.params.orderId,
        stage,
        remainingDistanceMeters
      );

      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

export default router;

