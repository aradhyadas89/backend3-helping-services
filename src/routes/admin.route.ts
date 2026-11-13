import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import { adminApprovePartnerSchema, adminRejectPartnerSchema } from '../schemas/auth.schema';
import { adminApprovePayoutSchema, adminRejectPayoutSchema } from '../schemas/wallet.schema';
import { requireAdminAuth } from '../middlewares/auth.middleware';
import { partnerAuthService } from '../services/partner-auth.service';
import { partnerWalletService } from '../services/partner-wallet.service';
import { googleIntegrationService } from '../services/google-integration.service';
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
    const partner = await Partner.findOne({
      $or: [{ partnerId: req.params.identifier }, { email: req.params.identifier.toLowerCase().trim() }],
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

export default router;

