import crypto from 'crypto';
import { getPartnerWalletModel, IPartnerWallet } from '../models/PartnerWallet';
import { getPartnerModel, IPartner } from '../models/Partner';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { googleIntegrationService } from './google-integration.service';
import { emailService } from './email.service';
import { lockManager } from '../config/redis';
import { BadRequestException, NotFoundException, ConflictException } from '../middlewares/errorHandler';

export class PartnerWalletService {
  private generateTxId(): string {
    return `TXN-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  /**
   * Determine base delivery fee based on partner tier
   * Bronze: ₹15
   * Silver: ₹18
   * Gold: ₹22
   */
  calculateTierDeliveryEarnings(partner: IPartner, baseDeliveryFee = 15.0): number {
    switch (partner.tier) {
      case 'gold':
        return Math.max(baseDeliveryFee, 22.0);
      case 'silver':
        return Math.max(baseDeliveryFee, 18.0);
      case 'bronze':
      default:
        return Math.max(baseDeliveryFee, 15.0);
    }
  }

  /**
   * 1. Activate Partner Wallet with UPI or Bank Account details
   */
  async activateWallet(
    partnerId: string,
    payoutDetails: {
      payoutType: 'upi' | 'bank_account';
      upiId?: string;
      bankAccount?: {
        accountNumber: string;
        ifscCode: string;
        accountHolderName: string;
        bankName?: string;
      };
    }
  ): Promise<IPartnerWallet> {
    const PartnerWallet = getPartnerWalletModel();
    const Partner = getPartnerModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    let wallet = await PartnerWallet.findOne({ partnerId });
    if (!wallet) {
      wallet = new PartnerWallet({
        partnerId,
        virtualBalance: 0,
        pendingWithdrawal: 0,
        pendingCashHold: 0,
        onlineEarnings: 0,
        offlineEarnings: 0,
        combinedTotalEarnings: 0,
        totalEarned: 0,
        transactions: [],
      });
    }

    if (payoutDetails.payoutType === 'upi') {
      if (!payoutDetails.upiId || !/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z]{2,64}$/.test(payoutDetails.upiId)) {
        throw new BadRequestException('Invalid UPI ID format. Example: user@oksbi');
      }
    } else if (payoutDetails.payoutType === 'bank_account') {
      if (!payoutDetails.bankAccount || !payoutDetails.bankAccount.accountNumber || !payoutDetails.bankAccount.ifscCode) {
        throw new BadRequestException('accountNumber and ifscCode are required for bank payout');
      }
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(payoutDetails.bankAccount.ifscCode.toUpperCase())) {
        throw new BadRequestException('Invalid IFSC code format (e.g. SBIN0001234)');
      }
    }

    wallet.isActivated = true;
    wallet.activationStatus = 'active';
    wallet.payoutDetails = {
      type: payoutDetails.payoutType,
      upiId: payoutDetails.upiId,
      bankAccount: payoutDetails.bankAccount,
    };

    // Backward compatibility fields
    if (payoutDetails.upiId) wallet.payoutUpiId = payoutDetails.upiId;
    if (payoutDetails.bankAccount) wallet.payoutBankAccount = payoutDetails.bankAccount;

    await wallet.save();

    // Sync to Google Sheet and Admin Panel
    await googleIntegrationService.syncWalletActivationToSheet({
      partnerId,
      partnerName: partner.name,
      payoutType: payoutDetails.payoutType,
      upiId: payoutDetails.upiId,
      bankAccount: payoutDetails.bankAccount,
    });

    logger.info(`[WALLET ACTIVATED] Partner ${partnerId} wallet successfully activated with ${payoutDetails.payoutType}`);
    return wallet;
  }

  /**
   * 2. Credit delivery fee earnings separating Online vs Offline earnings
   */
  async creditDeliveryFee(
    orderId: string,
    partnerId: string,
    customFee?: number,
    paymentMode: 'ONLINE' | 'OFFLINE' = 'ONLINE'
  ): Promise<IPartnerWallet> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const feeToCredit = customFee !== undefined ? customFee : this.calculateTierDeliveryEarnings(partner);
    const txId = this.generateTxId();
    const isOnline = paymentMode === 'ONLINE';

    const wallet = await PartnerWallet.findOneAndUpdate(
      { partnerId },
      {
        $inc: {
          virtualBalance: feeToCredit,
          totalEarned: feeToCredit,
          combinedTotalEarnings: feeToCredit,
          ...(isOnline ? { onlineEarnings: feeToCredit } : { offlineEarnings: feeToCredit }),
        },
        $push: {
          transactions: {
            transactionId: txId,
            orderId,
            amount: feeToCredit,
            type: 'credit',
            category: isOnline ? 'delivery_fee_online' : 'delivery_fee_offline',
            status: 'completed',
            description: `Delivery fee credited (${paymentMode} Order ${orderId})`,
            createdAt: new Date(),
          },
        },
      },
      { new: true, upsert: true }
    );

    logger.info(`[WALLET CREDITED] Partner ${partnerId} +₹${feeToCredit} (${paymentMode} Order: ${orderId})`);

    // Broadcast live event over WebSocket
    partnerWsDispatcher.sendToPartner(partnerId, 'WALLET_CREDITED', {
      orderId,
      amount: feeToCredit,
      virtualBalance: wallet.virtualBalance,
      onlineEarnings: wallet.onlineEarnings,
      offlineEarnings: wallet.offlineEarnings,
      combinedTotalEarnings: wallet.combinedTotalEarnings,
    });

    return wallet;
  }

  /**
   * 3. Record physical cash collected in-hand during OFFLINE COD delivery
   */
  async recordCashCollection(orderId: string, partnerId: string, amount: number): Promise<IPartnerWallet> {
    const PartnerWallet = getPartnerWalletModel();
    const txId = this.generateTxId();

    const wallet = await PartnerWallet.findOneAndUpdate(
      { partnerId },
      {
        $inc: { pendingCashHold: amount },
        $push: {
          transactions: {
            transactionId: txId,
            orderId,
            amount,
            type: 'credit',
            category: 'cash_settlement',
            status: 'completed',
            description: `Physical cash collected from customer for Order ${orderId}`,
            createdAt: new Date(),
          },
        },
      },
      { new: true, upsert: true }
    );

    logger.info(`[CASH RECORDED] Partner ${partnerId} collected ₹${amount} cash for ${orderId}. Current pending hold: ₹${wallet.pendingCashHold}`);
    return wallet;
  }

  /**
   * 4. Deduct penalty for unexcused delay or violation
   */
  async deductPenalty(partnerId: string, amount: number, reason: string): Promise<IPartnerWallet> {
    const PartnerWallet = getPartnerWalletModel();
    const txId = this.generateTxId();

    const wallet = await PartnerWallet.findOneAndUpdate(
      { partnerId },
      {
        $inc: { virtualBalance: -amount },
        $push: {
          transactions: {
            transactionId: txId,
            amount,
            type: 'debit',
            category: 'penalty_deduction',
            status: 'completed',
            description: `Penalty deducted: ${reason}`,
            createdAt: new Date(),
          },
        },
      },
      { new: true, upsert: true }
    );

    logger.warn(`[PENALTY DEDUCTED] Partner ${partnerId} -₹${amount}. Reason: ${reason}`);
    return wallet;
  }

  /**
   * 5. Check 5:1 Online-to-Offline Ratio Eligibility
   */
  async checkPartnerOfflineRatioEligibility(partnerId: string): Promise<{
    eligibleForOffline: boolean;
    onlineOrdersCompleted: number;
    offlineOrdersCompleted: number;
    allowedOfflineOrders: number;
    currentPendingCashHold: number;
    cashHoldLimitExceeded: boolean;
  }> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const wallet = await PartnerWallet.findOne({ partnerId });
    const currentPendingCashHold = wallet ? wallet.pendingCashHold : 0;
    const cashHoldLimitExceeded = currentPendingCashHold >= env.OFFLINE_CASH_HOLD_MAX_INR;

    const online = partner.onlineOrdersCompleted || 0;
    const offline = partner.offlineOrdersCompleted || 0;

    const allowedOffline = 1 + Math.floor(online / env.ONLINE_TO_OFFLINE_RATIO_TARGET);
    const eligibleForOffline = offline < allowedOffline && !cashHoldLimitExceeded;

    return {
      eligibleForOffline,
      onlineOrdersCompleted: online,
      offlineOrdersCompleted: offline,
      allowedOfflineOrders: allowedOffline,
      currentPendingCashHold,
      cashHoldLimitExceeded,
    };
  }

  /**
   * 6. Reconcile physical cash deposit at campus kiosk
   */
  async reconcileCashDeposit(
    partnerId: string,
    input: {
      amount: number;
      kioskLocation: string;
      receiptReference: string;
    }
  ): Promise<IPartnerWallet> {
    const PartnerWallet = getPartnerWalletModel();
    const wallet = await PartnerWallet.findOne({ partnerId });

    if (!wallet) {
      throw new NotFoundException(`Wallet for partner ${partnerId} not found`);
    }

    if (input.amount > wallet.pendingCashHold) {
      throw new BadRequestException(
        `Deposit amount (₹${input.amount}) exceeds current pending cash hold (₹${wallet.pendingCashHold})`
      );
    }

    const txId = this.generateTxId();
    wallet.pendingCashHold -= input.amount;
    wallet.transactions.push({
      transactionId: txId,
      amount: input.amount,
      type: 'debit',
      category: 'cash_settlement',
      status: 'completed',
      description: `Physical cash deposit reconciled at ${input.kioskLocation} (Receipt: ${input.receiptReference})`,
      createdAt: new Date(),
    });

    await wallet.save();
    logger.info(`[CASH DEPOSIT RECONCILED] Partner ${partnerId} deposited ₹${input.amount}. Remaining hold: ₹${wallet.pendingCashHold}`);
    return wallet;
  }

  /**
   * 7. Request Withdrawal (Minimum ₹100, Deducts from Balance & Moves to Pending)
   */
  async requestWithdrawal(
    partnerId: string,
    amount: number
  ): Promise<{
    message: string;
    transactionId: string;
    requestedAmount: number;
    remainingVirtualBalance: number;
    pendingWithdrawal: number;
  }> {
    const lockKey = `lock:wallet:${partnerId}`;
    const acquired = await lockManager.acquireLock(lockKey, 10);
    if (!acquired) {
      throw new ConflictException('Another wallet operation is currently in progress. Please retry.');
    }

    try {
      const PartnerWallet = getPartnerWalletModel();
      const Partner = getPartnerModel();

      const [wallet, partner] = await Promise.all([
        PartnerWallet.findOne({ partnerId }),
        Partner.findOne({ partnerId }),
      ]);

      if (!wallet) {
        throw new NotFoundException(`Wallet for partner ${partnerId} not found`);
      }

      if (!wallet.isActivated) {
        throw new BadRequestException(
          'Wallet is not activated yet. Please activate your wallet by submitting your UPI or Bank Account details first.'
        );
      }

      if (amount < env.MIN_WITHDRAWAL_INR) {
        throw new BadRequestException(`Minimum withdrawal amount is ₹${env.MIN_WITHDRAWAL_INR.toFixed(2)}`);
      }

      // Available withdrawable balance = virtualBalance - pendingCashHold
      const withdrawable = Math.max(0, wallet.virtualBalance - wallet.pendingCashHold);
      if (amount > withdrawable) {
        throw new BadRequestException(
          `Insufficient withdrawable balance. Your withdrawable amount is ₹${withdrawable.toFixed(2)} (Available ₹${wallet.virtualBalance.toFixed(2)} minus Pending Cash Hold ₹${wallet.pendingCashHold.toFixed(2)})`
        );
      }

      const destination =
        wallet.payoutDetails?.type === 'upi'
          ? `UPI: ${wallet.payoutDetails.upiId}`
          : wallet.payoutDetails?.bankAccount
          ? `Bank A/C: ${wallet.payoutDetails.bankAccount.accountNumber} (${wallet.payoutDetails.bankAccount.ifscCode})`
          : wallet.payoutUpiId || 'Primary Payout Method';

      const txId = this.generateTxId();

      // Deduct from virtual balance, add to pendingWithdrawal
      wallet.virtualBalance -= amount;
      wallet.pendingWithdrawal += amount;

      wallet.transactions.push({
        transactionId: txId,
        amount,
        type: 'debit',
        category: 'payout_withdrawal',
        status: 'pending',
        description: `Withdrawal payout request submitted (${destination}) - Pending Admin Approval`,
        createdAt: new Date(),
      });

      await wallet.save();

      // Sync to Google Sheet for Admin Payouts Queue
      await googleIntegrationService.syncWithdrawalRequestToSheet({
        transactionId: txId,
        partnerId,
        amount,
        destination,
        status: 'PENDING_APPROVAL',
      });

      logger.info(`[WITHDRAWAL REQUESTED] Partner ${partnerId} requested ₹${amount}. Moved to pending.`);

      return {
        message: `Withdrawal request for ₹${amount} submitted successfully and is pending admin approval.`,
        transactionId: txId,
        requestedAmount: amount,
        remainingVirtualBalance: wallet.virtualBalance,
        pendingWithdrawal: wallet.pendingWithdrawal,
      };
    } finally {
      await lockManager.releaseLock(lockKey);
    }
  }

  /**
   * 8. Admin Approves Payout Request
   */
  async adminApprovePayout(
    transactionId: string,
    transactionReference?: string
  ): Promise<{ message: string; transaction: any }> {
    const PartnerWallet = getPartnerWalletModel();
    const Partner = getPartnerModel();

    const wallet = await PartnerWallet.findOne({ 'transactions.transactionId': transactionId });
    if (!wallet) {
      throw new NotFoundException(`Payout transaction ${transactionId} not found`);
    }

    const tx = wallet.transactions.find((t) => t.transactionId === transactionId);
    if (!tx) {
      throw new NotFoundException(`Transaction ${transactionId} not found`);
    }

    if (tx.status !== 'pending') {
      throw new BadRequestException(`Transaction is already ${tx.status}`);
    }

    tx.status = 'completed';
    tx.description = `${tx.description.replace(' - Pending Admin Approval', '')} - Approved & Transferred${transactionReference ? ` (Ref: ${transactionReference})` : ''}`;

    // Clear from pending withdrawal
    wallet.pendingWithdrawal = Math.max(0, wallet.pendingWithdrawal - tx.amount);
    await wallet.save();

    // Send email confirmation
    const partner = await Partner.findOne({ partnerId: wallet.partnerId });
    if (partner) {
      const dest = wallet.payoutDetails?.upiId || wallet.payoutUpiId || 'Bank Account';
      await emailService.sendPayoutProcessedNotification(
        partner.email,
        partner.name,
        tx.amount,
        dest,
        transactionReference || tx.transactionId
      );
    }

    logger.info(`[PAYOUT APPROVED] Transaction ${transactionId} approved. ₹${tx.amount} settled.`);

    return {
      message: `Payout of ₹${tx.amount} approved and settled successfully.`,
      transaction: tx,
    };
  }

  /**
   * 9. Admin Rejects Payout Request (Refunds Amount back to Virtual Balance)
   */
  async adminRejectPayout(transactionId: string, reason: string): Promise<{ message: string; transaction: any }> {
    const PartnerWallet = getPartnerWalletModel();

    const wallet = await PartnerWallet.findOne({ 'transactions.transactionId': transactionId });
    if (!wallet) {
      throw new NotFoundException(`Payout transaction ${transactionId} not found`);
    }

    const tx = wallet.transactions.find((t) => t.transactionId === transactionId);
    if (!tx) {
      throw new NotFoundException(`Transaction ${transactionId} not found`);
    }

    if (tx.status !== 'pending') {
      throw new BadRequestException(`Transaction is already ${tx.status}`);
    }

    tx.status = 'rejected';
    tx.rejectionReason = reason;

    // Refund pending amount back to virtual balance
    wallet.pendingWithdrawal = Math.max(0, wallet.pendingWithdrawal - tx.amount);
    wallet.virtualBalance += tx.amount;

    wallet.transactions.push({
      transactionId: this.generateTxId(),
      amount: tx.amount,
      type: 'credit',
      category: 'payout_refund',
      status: 'completed',
      description: `Refund for rejected payout ${transactionId}. Reason: ${reason}`,
      createdAt: new Date(),
    });

    await wallet.save();
    logger.warn(`[PAYOUT REJECTED] Transaction ${transactionId} rejected. ₹${tx.amount} refunded to partner ${wallet.partnerId}`);

    return {
      message: `Payout request rejected and ₹${tx.amount} refunded to partner wallet.`,
      transaction: tx,
    };
  }

  /**
   * 10. Get Wallet Summary
   */
  async getWallet(partnerId: string): Promise<{
    partnerId: string;
    isActivated: boolean;
    activationStatus: string;
    virtualBalance: number;
    pendingWithdrawal: number;
    pendingCashHold: number;
    withdrawableBalance: number;
    onlineEarnings: number;
    offlineEarnings: number;
    combinedTotalEarnings: number;
    totalEarned: number;
    payoutDetails?: any;
    transactions: any[];
    activationMessage?: string;
    [key: string]: any;
  }> {
    const PartnerWallet = getPartnerWalletModel();
    let wallet = await PartnerWallet.findOne({ partnerId });

    if (!wallet) {
      wallet = await PartnerWallet.create({
        partnerId,
        isActivated: false,
        activationStatus: 'inactive',
        virtualBalance: 0,
        pendingWithdrawal: 0,
        pendingCashHold: 0,
        onlineEarnings: 0,
        offlineEarnings: 0,
        combinedTotalEarnings: 0,
        totalEarned: 0,
        transactions: [],
      });
    }

    const withdrawableBalance = Math.max(0, wallet.virtualBalance - wallet.pendingCashHold);

    return {
      partnerId: wallet.partnerId,
      isActivated: wallet.isActivated,
      activationStatus: wallet.activationStatus,
      virtualBalance: wallet.virtualBalance,
      pendingWithdrawal: wallet.pendingWithdrawal,
      pendingCashHold: wallet.pendingCashHold,
      withdrawableBalance,
      onlineEarnings: wallet.onlineEarnings,
      offlineEarnings: wallet.offlineEarnings,
      combinedTotalEarnings: wallet.onlineEarnings + wallet.offlineEarnings,
      totalEarned: wallet.totalEarned,
      payoutDetails: wallet.payoutDetails,
      transactions: wallet.transactions.slice(-50).reverse(),
      // Backward compatibility fields
      total_balance: wallet.virtualBalance,
      withdrawable_balance: withdrawableBalance,
      pending_withdrawal_balance: wallet.pendingWithdrawal,
      total_withdrawn: Math.max(0, wallet.totalEarned - wallet.virtualBalance),
      holding_period_hours: 48,
      recent_transactions: wallet.transactions.slice(-50).reverse(),
      ...(!wallet.isActivated && {
        activationMessage:
          'Your wallet is not activated yet. Please submit your UPI or Bank Account details to activate your wallet and start withdrawing real earnings.',
      }),
    };
  }

  /**
   * 11. Get Paginated Wallet Transactions with Category / Type Filtering
   */
  async getTransactionHistory(
    partnerId: string,
    page = 1,
    limit = 20,
    type?: 'credit' | 'debit',
    category?: string
  ): Promise<{
    transactions: any[];
    total: number;
    page: number;
    limit: number;
  }> {
    const PartnerWallet = getPartnerWalletModel();
    const wallet = await PartnerWallet.findOne({ partnerId });

    if (!wallet) {
      return { transactions: [], total: 0, page, limit };
    }

    let list = [...wallet.transactions].reverse();

    if (type) {
      list = list.filter((t) => t.type === type);
    }
    if (category) {
      list = list.filter((t) => t.category === category);
    }

    const total = list.length;
    const startIndex = (page - 1) * limit;
    const paginated = list.slice(startIndex, startIndex + limit);

    return {
      transactions: paginated,
      total,
      page,
      limit,
    };
  }

  /**
   * 12. Get Partner Withdrawal Request History
   */
  async getWithdrawalRequests(partnerId: string) {
    const PartnerWallet = getPartnerWalletModel();
    const wallet = await PartnerWallet.findOne({ partnerId }).lean();
    if (!wallet) {
      return [];
    }

    const withdrawals = (wallet.transactions || [])
      .filter((t: any) => t.category === 'payout_withdrawal')
      .map((t: any) => ({
        request_id: t.transactionId || `WTH-${t._id}`,
        partner_id: wallet.partnerId,
        amount: Math.abs(t.amount),
        payout_method: wallet.payoutUpiId ? 'upi' : 'bank_transfer',
        upi_id: wallet.payoutUpiId || null,
        bank_account_number: wallet.payoutBankAccount?.accountNumber || null,
        ifsc_code: wallet.payoutBankAccount?.ifscCode || null,
        account_holder_name: wallet.payoutBankAccount?.accountHolderName || null,
        status: t.status,
        admin_notes: t.rejectionReason || null,
        transaction_reference: t.transactionReference || null,
        created_at: t.timestamp,
        updated_at: t.timestamp,
      }));

    return withdrawals.reverse();
  }
}

export const partnerWalletService = new PartnerWalletService();
