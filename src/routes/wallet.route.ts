import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  updatePayoutDetailsSchema,
  requestWithdrawalSchema,
  cashDepositReconciliationSchema,
} from '../schemas/wallet.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { partnerWalletService } from '../services/partner-wallet.service';
import { getPartnerWalletModel } from '../models/PartnerWallet';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

/**
 * @route   GET /api/v1/partner/wallet
 * @desc    Get partner virtual balance, pending cash hold, and transaction ledger
 */
router.get(
  '/',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const wallet = await partnerWalletService.getWallet(partnerId);

      const withdrawableBalance = Math.max(0, wallet.virtualBalance - wallet.pendingCashHold);

      return sendSuccess(
        res,
        {
          partnerId: wallet.partnerId,
          virtualBalance: wallet.virtualBalance,
          pendingCashHold: wallet.pendingCashHold,
          withdrawableBalance,
          totalEarned: wallet.totalEarned,
          payoutUpiId: wallet.payoutUpiId,
          payoutBankAccount: wallet.payoutBankAccount,
          transactions: wallet.transactions.slice(-50).reverse(), // latest 50 txns
        },
        'Partner wallet details retrieved'
      );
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
 * @desc    Configure payout destination (UPI VPA or Bank Account)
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
 * @route   POST /api/v1/partner/wallet/withdraw
 * @desc    Request withdrawal of virtual earnings
 */
router.post(
  '/withdraw',
  requirePartnerAuth,
  validateBody(requestWithdrawalSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { amount, payoutUpiId } = req.body;

      const result = await partnerWalletService.requestWithdrawal(partnerId, amount, payoutUpiId);
      return sendSuccess(res, result, result.message);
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
