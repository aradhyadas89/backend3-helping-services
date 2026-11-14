import mongoose from 'mongoose';
import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import { adminApprovePartnerSchema, adminRejectPartnerSchema } from '../schemas/auth.schema';
import { adminApprovePayoutSchema, adminRejectPayoutSchema } from '../schemas/wallet.schema';
import { requireAdminAuth } from '../middlewares/auth.middleware';
import { partnerAuthService } from '../services/partner-auth.service';
import { partnerWalletService } from '../services/partner-wallet.service';
import { partnerOrderService } from '../services/partner-order.service';
import { googleIntegrationService } from '../services/google-integration.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { getPartnerModel } from '../models/Partner';
import { getPartnerWalletModel } from '../models/PartnerWallet';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

// Protect all admin endpoints with admin authentication check
router.use(requireAdminAuth);

/**
 * @route   GET /api/v1/admin/partners
 * @desc    List all partners (supports filtering by approvalStatus, kycStatus)
 */
router.get('/partners', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { status, approvalStatus, page = '1', limit = '20' } = req.query as any;
    const filter: Record<string, any> = { isDeleted: false };

    if (approvalStatus) filter.approvalStatus = approvalStatus;
    if (status) filter.kycStatus = status;

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    const Partner = getPartnerModel();

    const [partners, total] = await Promise.all([
      Partner.find(filter).sort({ createdAt: -1 }).skip(skip).limit(parseInt(limit, 10)).lean(),
      Partner.countDocuments(filter),
    ]);

    return sendSuccess(res, partners, 'Partners retrieved successfully', 200, {
      total,
      page: parseInt(page, 10),
      limit: parseInt(limit, 10),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @route   GET /api/v1/admin/partners/:identifier
 * @desc    Get detailed partner profile including Aadhaar, PAN and Live photo URLs
 */
router.get('/partners/:identifier', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const Partner = getPartnerModel();
    const orConditions: any[] = [
      { partnerId: req.params.identifier },
      { email: req.params.identifier.toLowerCase().trim() },
    ];
    if (mongoose.Types.ObjectId.isValid(req.params.identifier)) {
      orConditions.push({ _id: req.params.identifier });
    }

    const partner = await Partner.findOne({
      $or: orConditions,
      isDeleted: false,
    }).lean();

    if (!partner) {
      throw new NotFoundException(`Partner ${req.params.identifier} not found`);
    }

    return sendSuccess(res, partner, 'Partner details retrieved');
  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/v1/admin/partners/:identifier/approve
 * @desc    Approve partner KYC: Generates 6-Digit ID (Pxxxxx) + Password & sends email credentials
 */
router.post(
  '/partners/:identifier/approve',
  validateBody(adminApprovePartnerSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.adminApprovePartner(
        req.params.identifier,
        req.body.initialPassword
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/partners/:identifier/reject
 * @desc    Reject partner KYC application & sends rejection notification email
 */
router.post(
  '/partners/:identifier/reject',
  validateBody(adminRejectPartnerSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerAuthService.adminRejectPartner(
        req.params.identifier,
        req.body.reason
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/admin/partners/:identifier/verify
 * @desc    Unified verification endpoint matching Admin Panel contract (approve or reject)
 */
router.patch(
  '/partners/:identifier/verify',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, rejection_reason, reason, initial_password, initialPassword } = req.body;
      if (status === 'approved') {
        const result = await partnerAuthService.adminApprovePartner(
          req.params.identifier,
          initial_password || initialPassword
        );
        return sendSuccess(
          res,
          {
            partner: {
              id: result.partner._id,
              email: result.partner.email,
              partner_profile: {
                partner_id: result.partnerId,
                verification_status: 'approved',
              },
            },
            partner_profile: {
              partner_id: result.partnerId,
              verification_status: 'approved',
            },
            partner_id: result.partnerId,
            initial_password: result.temporaryPassword,
          },
          `Partner application approved successfully! Partner ID '${result.partnerId}' generated.`
        );
      } else {
        const result = await partnerAuthService.adminRejectPartner(
          req.params.identifier,
          rejection_reason || reason || 'Application documents could not be verified'
        );
        return sendSuccess(res, result, result.message);
      }
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/partners/:identifier/verify
 * @desc    POST alias for unified verification
 */
router.post(
  '/partners/:identifier/verify',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status, rejection_reason, reason, initial_password, initialPassword } = req.body;
      if (status === 'approved') {
        const result = await partnerAuthService.adminApprovePartner(
          req.params.identifier,
          initial_password || initialPassword
        );
        return sendSuccess(
          res,
          {
            partner: {
              id: result.partner._id,
              email: result.partner.email,
              partner_profile: {
                partner_id: result.partnerId,
                verification_status: 'approved',
              },
            },
            partner_profile: {
              partner_id: result.partnerId,
              verification_status: 'approved',
            },
            partner_id: result.partnerId,
            initial_password: result.temporaryPassword,
          },
          `Partner verification status updated to approved`
        );
      } else {
        const result = await partnerAuthService.adminRejectPartner(
          req.params.identifier,
          rejection_reason || reason || 'Application documents could not be verified'
        );
        return sendSuccess(res, result, result.message);
      }
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/admin/partners/:identifier
 * @desc    Patch/Edit Partner details by Admin & sync with Google Sheets
 */
router.patch(
  '/partners/:identifier',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updatedPartner = await partnerAuthService.updatePartnerAdmin(
        req.params.identifier,
        req.body
      );
      return sendSuccess(
        res,
        {
          id: updatedPartner._id,
          name: updatedPartner.name,
          partner: updatedPartner,
        },
        'Partner profile updated successfully by Admin.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/partners/:identifier/suspend
 * @desc    Suspend/Block partner operations
 */
router.post(
  '/partners/:identifier/suspend',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const suspended = await partnerAuthService.suspendPartner(
        req.params.identifier,
        req.body.reason
      );
      return sendSuccess(res, suspended, `Partner ${req.params.identifier} suspended successfully.`);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/partners/:identifier/reactivate
 * @desc    Reactivate suspended partner
 */
router.post(
  '/partners/:identifier/reactivate',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const reactivated = await partnerAuthService.reactivatePartner(req.params.identifier);
      return sendSuccess(res, reactivated, `Partner ${req.params.identifier} reactivated successfully.`);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/orders/:orderId/assign-partner
 * @desc    Force-assign / Reassign partner to order
 */
router.post(
  '/orders/:orderId/assign-partner',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.body.partner_id || req.body.partnerId;
      if (!partnerId) {
        return res.status(400).json({
          success: false,
          error: { message: 'partner_id is required' },
        });
      }

      const order = await partnerOrderService.assignPartnerToOrder(
        req.params.orderId,
        partnerId,
        req.body.force === true
      );

      return sendSuccess(
        res,
        {
          order_id: order.orderId,
          assigned_partner_id: order.assignedPartnerId,
          status: order.status,
        },
        `Partner ${partnerId} successfully assigned to Order ${order.orderId}`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/admin/payouts/pending
 * @desc    View all pending withdrawal payout requests
 */
router.get('/payouts/pending', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const PartnerWallet = getPartnerWalletModel();
    const wallets = await PartnerWallet.find({ 'transactions.status': 'pending' }).lean();

    const pendingPayouts: any[] = [];
    for (const w of wallets) {
      for (const t of w.transactions) {
        if (t.status === 'pending' && t.category === 'payout_withdrawal') {
          pendingPayouts.push({
            partnerId: w.partnerId,
            payoutDetails: w.payoutDetails,
            payoutUpiId: w.payoutUpiId,
            transaction: t,
          });
        }
      }
    }

    return sendSuccess(res, pendingPayouts, `Retrieved ${pendingPayouts.length} pending payout request(s)`);
  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/v1/admin/payouts/:transactionId/approve
 * @desc    Approve withdrawal payout (deducts pending, marks completed, notifies partner)
 */
router.post(
  '/payouts/:transactionId/approve',
  validateBody(adminApprovePayoutSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerWalletService.adminApprovePayout(
        req.params.transactionId,
        req.body.transactionReference
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/admin/payouts/:transactionId/reject
 * @desc    Reject withdrawal payout (refunds amount back to virtual balance)
 */
router.post(
  '/payouts/:transactionId/reject',
  validateBody(adminRejectPayoutSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await partnerWalletService.adminRejectPayout(
        req.params.transactionId,
        req.body.reason
      );
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/admin/google-sync-log
 * @desc    Inspect all synced Google Sheet rows and Google Drive uploaded files
 */
router.get('/google-sync-log', async (req: Request, res: Response) => {
  const sheet = req.query.sheet as string | undefined;
  const sheetRows = googleIntegrationService.getAllSyncedRows(sheet);
  const driveUploads = googleIntegrationService.mockDriveFiles;

  return sendSuccess(
    res,
    {
      sheetRowCount: sheetRows.length,
      driveFileCount: driveUploads.length,
      sheetRows: sheetRows.slice(-50).reverse(),
      driveUploads: driveUploads.slice(-50).reverse(),
    },
    'Google sync ledger retrieved'
  );
});

/**
 * @route   GET /api/v1/admin/fleet/live-map
 * @desc    Live fleet map: returns all online partners, GPS coordinates, battery level, active orders & socket status
 */
router.get('/fleet/live-map', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const Partner = getPartnerModel();
    const onlinePartners = await Partner.find({
      isOnline: true,
      isDeleted: false,
    })
      .select('partnerId name phone transportMode batteryLevel isCharging latitude longitude lastLocationUpdate activeOrderId tier')
      .lean();

    const fleetOverview = onlinePartners.map((p) => ({
      ...p,
      isSocketConnected: partnerWsDispatcher.isPartnerConnected(p.partnerId),
      hasActiveOrder: !!p.activeOrderId,
    }));

    return sendSuccess(
      res,
      {
        totalOnline: fleetOverview.length,
        connectedSockets: partnerWsDispatcher.getConnectedPartnerCount(),
        fleet: fleetOverview,
      },
      'Live fleet telemetry map retrieved'
    );
  } catch (error) {
    next(error);
  }
});

/**
 * @route   POST /api/v1/admin/fleet/broadcast-order
 * @desc    Main Backend / Admin triggers real-time order dispatch broadcast to candidate partners
 */
router.post('/fleet/broadcast-order', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orderId, latitude, longitude, subtotal, deliveryFee, totalAmount, deliveryAddress, paymentMode, items } = req.body;

    if (!orderId || latitude === undefined || longitude === undefined) {
      return res.status(400).json({
        success: false,
        error: { message: 'orderId, latitude, and longitude are required' },
      });
    }

    // 1. Discover nearby candidates
    const candidates = await partnerOrderService.findNearbyEligiblePartners(
      { latitude, longitude },
      paymentMode || 'ONLINE',
      2500
    );

    const eligiblePartners = candidates.filter((c) => c.isEligible);

    // 2. Broadcast WebSocket offer to eligible candidates
    const offerPayload = {
      orderId,
      subtotal,
      deliveryFee,
      totalAmount,
      deliveryAddress,
      latitude,
      longitude,
      paymentMode: paymentMode || 'ONLINE',
      itemsSummary: items || [],
      acceptTimeoutSeconds: 45,
      offeredAt: new Date().toISOString(),
    };

    let dispatchedCount = 0;
    for (const candidate of eligiblePartners) {
      const delivered = partnerWsDispatcher.sendToPartner(candidate.partnerId, 'ORDER_OFFER', {
        ...offerPayload,
        distanceMeters: candidate.distanceMeters,
        estimatedTravelSeconds: candidate.estimatedPickupEtaSeconds,
      });
      if (delivered) dispatchedCount++;
    }

    return sendSuccess(
      res,
      {
        orderId,
        eligibleCandidatesFound: eligiblePartners.length,
        socketsNotified: dispatchedCount,
        candidates: eligiblePartners,
      },
      `Order broadcasted to ${dispatchedCount} active socket connection(s)`
    );
  } catch (error) {
    next(error);
  }
});

export default router;

