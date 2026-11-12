import crypto from 'crypto';
import { getPartnerWalletModel, IPartnerWallet } from '../models/PartnerWallet';
import { getPartnerModel, IPartner } from '../models/Partner';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { BadRequestException, NotFoundException } from '../middlewares/errorHandler';

export class PartnerWalletService {
  /**
   * Helper to generate unique transaction ID
   */
  private generateTxId(): string {
    return `TXN-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  /**
   * Determine base delivery fee based on partner tier
   * Bronze: ₹15
   * Silver: ₹18 (20% boost)
   * Gold: ₹22 (46% boost)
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
   * Credit partner wallet with delivery fee earnings
   */
  async creditDeliveryFee(orderId: string, partnerId: string, customFee?: number): Promise<IPartnerWallet> {
    const Partner = getPartnerModel();
    const PartnerWallet = getPartnerWalletModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const feeToCredit = customFee !== undefined ? customFee : this.calculateTierDeliveryEarnings(partner);
    const txId = this.generateTxId();

    const wallet = await PartnerWallet.findOneAndUpdate(
      { partnerId },
      {
        $inc: {
          virtualBalance: feeToCredit,
          totalEarned: feeToCredit,
        },
        $push: {
          transactions: {
            transactionId: txId,
            orderId,
            amount: feeToCredit,
            type: 'credit',
            category: 'delivery_fee',
            description: `Delivery fee credited for order ${orderId} (${partner.tier.toUpperCase()} Tier)`,
            createdAt: new Date(),
          },
        },
      },
      { new: true, upsert: true }
    );

    logger.info(`[WALLET CREDITED] Partner ${partnerId} +₹${feeToCredit} (Order: ${orderId})`);

    // Broadcast live event over WebSocket
    partnerWsDispatcher.sendToPartner(partnerId, 'WALLET_CREDITED', {
      orderId,
      amount: feeToCredit,
      virtualBalance: wallet.virtualBalance,
    });

    return wallet;
  }

  /**
   * Record physical cash collected in-hand during OFFLINE COD delivery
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
   * Deduct penalty for unexcused delay or rule violation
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
   * Check 5:1 Online-to-Offline Ratio Eligibility
   * To prevent cash hoarding, for every 1 offline order, partner must complete 5 online orders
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

    // Allowed offline orders: 1 initial trial order + (online / 5)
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
   * Settle / Deposit physical cash collected at campus kiosk or admin desk
   */
  async reconcileCashDeposit(partnerId: string, input: {
    amount: number;
    kioskLocation: string;
    receiptReference: string;
  }): Promise<IPartnerWallet> {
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
      description: `Physical cash deposit reconciled at ${input.kioskLocation} (Receipt: ${input.receiptReference})`,
      createdAt: new Date(),
    });

    await wallet.save();
    logger.info(`[CASH DEPOSIT RECONCILED] Partner ${partnerId} deposited ₹${input.amount}. Remaining hold: ₹${wallet.pendingCashHold}`);
    return wallet;
  }

  /**
   * Request withdrawal from virtual balance
   */
  async requestWithdrawal(partnerId: string, amount: number, payoutUpiId?: string): Promise<{
    message: string;
    transactionId: string;
    remainingVirtualBalance: number;
  }> {
    const PartnerWallet = getPartnerWalletModel();
    const wallet = await PartnerWallet.findOne({ partnerId });

    if (!wallet) {
      throw new NotFoundException(`Wallet for partner ${partnerId} not found`);
    }

    const upi = payoutUpiId || wallet.payoutUpiId;
    if (!upi) {
      throw new BadRequestException('Please provide or configure a valid UPI VPA for withdrawal payout');
    }

    // Available withdrawable balance = virtualBalance - pendingCashHold (net settlement buffer)
    const withdrawable = Math.max(0, wallet.virtualBalance - wallet.pendingCashHold);
    if (amount > withdrawable) {
      throw new BadRequestException(
        `Insufficient withdrawable balance. Your withdrawable amount is ₹${withdrawable.toFixed(2)} (Virtual ₹${wallet.virtualBalance.toFixed(2)} minus Pending Cash Hold ₹${wallet.pendingCashHold.toFixed(2)})`
      );
    }

    const txId = this.generateTxId();
    wallet.virtualBalance -= amount;
    wallet.transactions.push({
      transactionId: txId,
      amount,
      type: 'debit',
      category: 'payout_withdrawal',
      description: `Withdrawal payout transfer initiated to ${upi}`,
      createdAt: new Date(),
    });

    await wallet.save();
    logger.info(`[WITHDRAWAL INITIATED] Partner ${partnerId} withdrew ₹${amount} to ${upi}`);

    return {
      message: `Withdrawal request for ₹${amount} initiated successfully to ${upi}`,
      transactionId: txId,
      remainingVirtualBalance: wallet.virtualBalance,
    };
  }

  /**
   * Get wallet and ledger details
   */
  async getWallet(partnerId: string): Promise<IPartnerWallet> {
    const PartnerWallet = getPartnerWalletModel();
    let wallet = await PartnerWallet.findOne({ partnerId });

    if (!wallet) {
      wallet = await PartnerWallet.create({
        partnerId,
        virtualBalance: 0,
        pendingCashHold: 0,
        totalEarned: 0,
        transactions: [],
      });
    }

    return wallet;
  }
}

export const partnerWalletService = new PartnerWalletService();
