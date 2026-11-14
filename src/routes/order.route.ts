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
 * @route   GET /api/v1/partner/orders/history
 * @desc    View paginated order delivery history for partner
 */
router.get(
  '/history',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { page = '1', limit = '20', status } = req.query as any;

      const history = await partnerOrderService.getOrderHistory(
        partnerId,
        parseInt(page, 10),
        parseInt(limit, 10),
        status
      );

      return sendSuccess(res, history, 'Order history retrieved successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/orders/nearby
 * @desc    Find nearby eligible candidate partners for order dispatch
 */
router.get(
  '/nearby',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { latitude, longitude, paymentMode = 'ONLINE', radiusMeters = '2500' } = req.query as any;

      if (!latitude || !longitude) {
        return res.status(400).json({
          success: false,
          error: { message: 'Latitude and longitude are required query parameters' },
        });
      }

      const candidates = await partnerOrderService.findNearbyEligiblePartners(
        { latitude: Number(latitude), longitude: Number(longitude) },
        paymentMode as 'ONLINE' | 'OFFLINE',
        Number(radiusMeters)
      );

      return sendSuccess(res, candidates, `Found ${candidates.length} candidate partner(s) in range`);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/orders/:orderId
 * @desc    Get detailed order view enriched with Core DB items, customer info & hub pickup details
 */
router.get(
  '/:orderId',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const enrichedOrder = await partnerOrderService.getOrderDetails(partnerId, req.params.orderId);
      return sendSuccess(res, enrichedOrder, 'Order details retrieved successfully');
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

/**
 * @route   GET /api/v1/orders/available
 * @desc    Alias to fetch available orders for delivery partner
 */
router.get(
  '/available',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { latitude, longitude } = req.query as any;

      const coords =
        latitude !== undefined && longitude !== undefined
          ? { latitude: Number(latitude), longitude: Number(longitude) }
          : undefined;

      const offers = await partnerOrderService.getIncomingOffers(partnerId, coords);
      const formatted = offers.map((o) => ({
        order_id: o.orderId,
        order_type: 'quick_commerce',
        status: 'pending',
        total_amount: o.totalAmount,
        delivery_address: o.deliveryAddress,
        items_total: o.subtotal,
        delivery_fee: o.deliveryFee,
        created_at: o.createdAt,
      }));

      return sendSuccess(res, formatted, 'Available orders fetched for delivery partner');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/orders/:orderId/accept
 * @desc    PATCH alias to accept order
 */
router.patch(
  '/:orderId/accept',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const latitude = Number(req.body.latitude || 28.5355);
      const longitude = Number(req.body.longitude || 77.391);

      const order = await partnerOrderService.acceptOrder(partnerId, req.params.orderId, {
        latitude,
        longitude,
      });

      return sendSuccess(
        res,
        {
          order_id: order.orderId,
          partner_id: partnerId,
          status: 'accepted',
          total_amount: order.totalAmount,
        },
        'Order accepted successfully by partner'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/orders/partner/my-deliveries
 * @desc    Fetch partner deliveries (active if is_active=true, history if is_active=false)
 */
router.get(
  '/partner/my-deliveries',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const isActive = req.query.is_active === 'true';

      if (isActive) {
        const activeOrder = await partnerOrderService.getActiveOrder(partnerId);
        const data = activeOrder
          ? [
              {
                order_id: activeOrder.orderId,
                order_type: 'quick_commerce',
                status: activeOrder.status,
                delivery_address: activeOrder.deliveryAddress,
                customer_phone: activeOrder.userPhone,
                total_amount: activeOrder.totalAmount,
                payment_method: activeOrder.paymentMode === 'OFFLINE' ? 'cash' : 'online',
                payment_status: activeOrder.isPaid ? 'paid' : 'pending',
              },
            ]
          : [];
        return sendSuccess(res, data, 'Partner active deliveries fetched successfully');
      } else {
        const history = await partnerOrderService.getOrderHistory(partnerId, 1, 100);
        return sendSuccess(res, history.orders, 'Partner delivery history fetched successfully');
      }
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/orders/:orderId/pickup-document
 * @desc    Confirm hardcopy document pickup from customer (Xerox / Print service orders)
 */
router.patch(
  '/:orderId/pickup-document',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const order = await partnerOrderService.confirmHardcopyDocumentPickup(partnerId, req.params.orderId);

      return sendSuccess(
        res,
        {
          order_id: order.orderId,
          order_type: 'print_service',
          status: 'document_picked_up',
        },
        'Physical hardcopy document picked up from customer successfully! Order status set to DOCUMENT_PICKED_UP.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/orders/:orderId/document
 * @desc    View customer print document specs and download link
 */
router.get(
  '/:orderId/document',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const doc = await partnerOrderService.getPrintDocumentDetails(req.params.orderId, partnerId);
      return sendSuccess(res, doc, 'Print document details fetched successfully.');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/orders/:orderId/download-document
 * @desc    Download customer print document file
 */
router.get(
  '/:orderId/download-document',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const doc = await partnerOrderService.getPrintDocumentDetails(req.params.orderId, partnerId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${doc.document_name}"`);
      return res.send(Buffer.from('%PDF-1.4 Mock PDF Content For Print Service'));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/orders/:orderId/live-location
 * @desc    Track live location & distance between partner and customer
 */
router.get(
  '/:orderId/live-location',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const liveData = await partnerOrderService.getLiveLocationTracking(req.params.orderId, partnerId);
      return sendSuccess(res, liveData, 'Live location fetched successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/orders/:orderId/status
 * @desc    Update delivery status (e.g. out_for_delivery / delivered)
 */
router.patch(
  '/:orderId/status',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { status } = req.body;
      if (!status) {
        return res.status(400).json({
          success: false,
          error: { message: 'status is required' },
        });
      }

      const order = await partnerOrderService.updateDeliveryStatus(partnerId, req.params.orderId, status);
      return sendSuccess(
        res,
        {
          order_id: order.orderId,
          status: order.status,
        },
        `Order status updated to ${status}`
      );
    } catch (error) {
      next(error);
    }
  }
);

export default router;

