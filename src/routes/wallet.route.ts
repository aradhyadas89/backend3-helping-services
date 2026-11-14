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
 * @route   GET /api/v1/partner/wallet/transactions
 * @desc    Paginated transaction history & earnings ledger
 */
router.get(
  '/transactions',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { page = '1', limit = '20', type, category } = req.query as any;

      const result = await partnerWalletService.getTransactionHistory(
        partnerId,
        parseInt(page, 10),
        parseInt(limit, 10),
        type,
        category
      );

      return sendSuccess(res, result, 'Wallet transactions retrieved successfully');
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
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const amount = Number(req.body.amount);

      if (isNaN(amount) || amount < 100) {
        return res.status(400).json({
          success: false,
          error: { message: 'Minimum withdrawal amount is ₹100' },
        });
      }

      // If payout method provided in request body, ensure wallet is activated or updated with it
      const PartnerWallet = getPartnerWalletModel();
      let wallet = await PartnerWallet.findOne({ partnerId });
      if (!wallet) {
        wallet = await partnerWalletService.getWallet(partnerId) as any;
      }

      if (req.body.payout_method === 'upi' && req.body.upi_id) {
        await PartnerWallet.updateOne(
          { partnerId },
          { $set: { isActivated: true, activationStatus: 'active', payoutUpiId: req.body.upi_id } },
          { upsert: true }
        );
      } else if (req.body.payout_method === 'bank_transfer' && req.body.bank_account_number) {
        await PartnerWallet.updateOne(
          { partnerId },
          {
            $set: {
              isActivated: true,
              activationStatus: 'active',
              payoutBankAccount: {
                accountNumber: req.body.bank_account_number,
                ifscCode: req.body.ifsc_code || '',
                accountHolderName: req.body.account_holder_name || '',
                bankName: req.body.bank_name || 'Bank',
              },
            },
          },
          { upsert: true }
        );
      }

      const result = await partnerWalletService.requestWithdrawal(partnerId, amount);
      return sendSuccess(
        res,
        {
          ...result,
          request_id: result.transactionId,
          partner_id: partnerId,
          amount,
          payout_method: req.body.payout_method || 'upi',
          upi_id: req.body.upi_id || wallet?.payoutUpiId || null,
          status: 'pending',
        },
        'Withdrawal request submitted successfully. Awaiting Admin manual payout approval.'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/wallet/withdrawals
 * @desc    Get partner withdrawal request history
 */
router.get(
  '/withdrawals',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const history = await partnerWalletService.getWithdrawalRequests(partnerId);
      return sendSuccess(res, history, 'Partner withdrawal requests fetched successfully');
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
