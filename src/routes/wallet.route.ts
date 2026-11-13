import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  activateWalletSchema,
  requestWithdrawalSchema,
  updatePayoutDetailsSchema,
  cashDepositReconciliationSchema,
} from '../schemas/wallet.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { partnerWalletService } from '../services/partner-wallet.service';
import { getPartnerWalletModel } from '../models/PartnerWallet';
import { sendSuccess } from '../utils/response.utils';

const router = Router();

/**
 * @route   GET /api/v1/partner/wallet
 * @desc    Get partner wallet summary with online & offline earnings breakdown
 */
router.get(
  '/',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const walletSummary = await partnerWalletService.getWallet(partnerId);

      return sendSuccess(
        res,
        walletSummary,
        walletSummary.isActivated
          ? 'Partner wallet details retrieved'
          : 'Wallet activation required. Please submit your UPI or Bank details.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/wallet/activate
 * @desc    First-time wallet activation: submit UPI or Bank Account details (syncs to Google Sheet & Admin Panel)
 */
router.post(
  '/activate',
  requirePartnerAuth,
  validateBody(activateWalletSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const wallet = await partnerWalletService.activateWallet(partnerId, req.body);
      return sendSuccess(
        res,
        wallet,
        'Wallet activated successfully! Your payout credentials have been verified and synced with administration.',
        200
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/wallet/withdraw
 * @desc    Request withdrawal of virtual earnings (Minimum ₹100, moves balance to pending)
 */
router.post(
  '/withdraw',
  requirePartnerAuth,
  validateBody(requestWithdrawalSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { amount } = req.body;

      const result = await partnerWalletService.requestWithdrawal(partnerId, amount);
      return sendSuccess(res, result, result.message);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/wallet/ratio-status
 * @desc    Check 5:1 Online-to-Offline order fairness ratio eligibility
 */
router.get(
  '/ratio-status',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const status = await partnerWalletService.checkPartnerOfflineRatioEligibility(partnerId);
      return sendSuccess(res, status, 'Payment mode ratio status retrieved');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PUT /api/v1/partner/wallet/payout-details
 * @desc    Configure/Update payout destination (UPI VPA or Bank Account)
 */
router.put(
  '/payout-details',
  requirePartnerAuth,
  validateBody(updatePayoutDetailsSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const PartnerWallet = getPartnerWalletModel();

      const updated = await PartnerWallet.findOneAndUpdate(
        { partnerId },
        {
          $set: {
            ...(req.body.payoutUpiId && { payoutUpiId: req.body.payoutUpiId }),
            ...(req.body.payoutBankAccount && { payoutBankAccount: req.body.payoutBankAccount }),
          },
        },
        { new: true, upsert: true }
      );

      return sendSuccess(res, updated, 'Payout credentials updated successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/wallet/reconcile-cash
 * @desc    Settle physical cash collected at campus kiosk or admin desk
 */
router.post(
  '/reconcile-cash',
  requirePartnerAuth,
  validateBody(cashDepositReconciliationSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const wallet = await partnerWalletService.reconcileCashDeposit(partnerId, req.body);
      return sendSuccess(
        res,
        wallet,
        `Physical cash deposit of ₹${req.body.amount} successfully reconciled`
      );
    } catch (error) {
      next(error);
    }
  }
);

export default router;
