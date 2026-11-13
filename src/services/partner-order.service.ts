import { getOrderModel, IOrder } from '../models/Order';
import { getPartnerModel, IPartner } from '../models/Partner';
import { partnerWalletService } from './partner-wallet.service';
import { travelTimerService } from './travel-timer.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { lockManager } from '../config/redis';
import { calculateHaversineDistance } from '../utils/geo.utils';
import { logger } from '../config/logger';
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '../middlewares/errorHandler';

export interface IncomingOrderOffer {
  orderId: string;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  deliveryAddress: string;
  latitude: number;
  longitude: number;
  distanceMeters: number;
  estimatedTravelSeconds: number;
  itemsSummary: Array<{ title: string; quantity: number }>;
  createdAt: Date;
  isEligible: boolean;
  ineligibilityReason?: string;
}

export class PartnerOrderService {
  /**
   * Helper to generate 6-digit OTP
   */
  private generate6DigitOtp(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  /**
   * 1. Get Incoming Order Offers for Partner
   */
  async getIncomingOffers(
    partnerId: string,
    coords?: { latitude: number; longitude: number }
  ): Promise<IncomingOrderOffer[]> {
    const Partner = getPartnerModel();
    const Order = getOrderModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    if (!partner.isOnline) {
      return [];
    }

    const partnerLat = coords?.latitude ?? partner.latitude;
    const partnerLon = coords?.longitude ?? partner.longitude;

    // Check offline order eligibility
    const ratioCheck = await partnerWalletService.checkPartnerOfflineRatioEligibility(partnerId);

    // Find orders searching for partners
    const searchingOrders = await Order.find({
      status: 'SEARCHING_PARTNER',
      assignedPartnerId: null,
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const offers: IncomingOrderOffer[] = [];

    for (const order of searchingOrders) {
      let distanceMeters = 1000; // default approximate
      if (partnerLat !== undefined && partnerLon !== undefined) {
        distanceMeters = calculateHaversineDistance(
          partnerLat,
          partnerLon,
          order.latitude,
          order.longitude
        );
      }

      // Check 2.5km dispatch radius
      if (distanceMeters > 2500) {
        continue;
      }

      const etaSeconds = travelTimerService.calculateEta(distanceMeters, partner.transportMode);

      let isEligible = true;
      let ineligibilityReason: string | undefined;

      if (order.paymentMode === 'OFFLINE' && !ratioCheck.eligibleForOffline) {
        isEligible = false;
        ineligibilityReason = ratioCheck.cashHoldLimitExceeded
          ? 'Pending cash hold limit exceeded. Please deposit physical cash to accept cash trips.'
          : '5:1 Online-to-Offline ratio limit reached. Please complete online orders first.';
      }

      offers.push({
        orderId: order.orderId,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        totalAmount: order.totalAmount,
        deliveryAddress: order.deliveryAddress,
        latitude: order.latitude,
        longitude: order.longitude,
        distanceMeters,
        estimatedTravelSeconds: etaSeconds,
        itemsSummary: order.items.map((i) => ({ title: i.title, quantity: i.quantity })),
        createdAt: order.createdAt,
        isEligible,
        ineligibilityReason,
      });
    }

    return offers;
  }

  /**
   * 2. Atomic Order Acceptance using Distributed Mutex Lock
   */
  async acceptOrder(
    partnerId: string,
    orderId: string,
    coords: { latitude: number; longitude: number }
  ): Promise<IOrder> {
    const lockKey = `lock:order:${orderId}`;
    const acquired = await lockManager.acquireLock(lockKey, 15);

    if (!acquired) {
      throw new ConflictException(
        'Order acceptance in progress by another nearby partner. Please try another order.'
      );
    }

    try {
      const Partner = getPartnerModel();
      const Order = getOrderModel();

      const partner = await Partner.findOne({ partnerId });
      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      if (partner.activeOrderId) {
        throw new ConflictException(`You already have an active ongoing order: ${partner.activeOrderId}`);
      }

      if (partner.isBlocked) {
        throw new ForbiddenException('Partner account is currently suspended');
      }

      const order = await Order.findOne({ orderId });
      if (!order) {
        throw new NotFoundException(`Order ${orderId} not found`);
      }

      if (order.status !== 'SEARCHING_PARTNER' || order.assignedPartnerId) {
        throw new ConflictException('This order has already been accepted or is no longer available');
      }

      // Check offline ratio if payment mode is already determined as OFFLINE
      if (order.paymentMode === 'OFFLINE') {
        const ratio = await partnerWalletService.checkPartnerOfflineRatioEligibility(partnerId);
        if (!ratio.eligibleForOffline) {
          throw new ForbiddenException(
            ratio.cashHoldLimitExceeded
              ? 'Pending cash hold limit exceeded (₹500). Please deposit collected cash.'
              : '5:1 ratio limit reached. Complete more online orders to unlock cash deliveries.'
          );
        }
      }

      const now = new Date();
      order.assignedPartnerId = partner.partnerId;
      order.assignedPartnerName = partner.name;
      order.assignedPartnerPhone = partner.phone;
      order.partnerTransportMode = partner.transportMode;
      order.partnerAcceptedAt = now;
      order.status = 'PAYMENT_PENDING';
      order.paymentSelectionExpiresAt = new Date(now.getTime() + 60 * 1000); // 1-minute payment window

      await order.save();

      // Update partner active state
      partner.activeOrderId = order.orderId;
      partner.latitude = coords.latitude;
      partner.longitude = coords.longitude;
      partner.currentLocation = {
        type: 'Point',
        coordinates: [coords.longitude, coords.latitude],
      };
      partner.lastLocationUpdate = now;
      await partner.save();

      logger.info(`[ORDER ACCEPTED] Partner ${partnerId} successfully accepted Order ${orderId}`);

      // Broadcast WS assignment event
      partnerWsDispatcher.sendToPartner(partnerId, 'ORDER_ASSIGNED', {
        orderId: order.orderId,
        paymentSelectionExpiresAt: order.paymentSelectionExpiresAt,
      });

      return order;
    } finally {
      await lockManager.releaseLock(lockKey);
    }
  }

  /**
   * 3. Reject an incoming order offer
   */
  async rejectOrder(partnerId: string, orderId: string, reason: string): Promise<void> {
    const Order = getOrderModel();
    await Order.findOneAndUpdate(
      { orderId },
      { $pull: { notifiedPartnerIds: partnerId } }
    );
    logger.info(`[ORDER REJECTED] Partner ${partnerId} rejected Order ${orderId}. Reason: ${reason}`);
  }

  /**
   * 4. Get active ongoing order for partner
   */
  async getActiveOrder(partnerId: string): Promise<IOrder | null> {
    const Partner = getPartnerModel();
    const Order = getOrderModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner || !partner.activeOrderId) {
      return null;
    }

    return Order.findOne({ orderId: partner.activeOrderId });
  }

  /**
   * 5. Partner marks arrival at User Location
   */
  async markReached(partnerId: string, orderId: string, stage: 'cash' | 'delivery'): Promise<IOrder> {
    const Order = getOrderModel();
    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });

    if (!order) {
      throw new NotFoundException(`Active order ${orderId} not found for this partner`);
    }

    if (stage === 'cash') {
      if (order.status !== 'CASH_COLLECTION_IN_PROGRESS') {
        throw new BadRequestException(`Order is not in cash collection phase (current: ${order.status})`);
      }
      if (!order.cashCollectionOtp) {
        order.cashCollectionOtp = this.generate6DigitOtp();
        order.cashCollectionOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      }
    } else {
      if (order.status !== 'DELIVERY_IN_PROGRESS' && order.status !== 'PARTNER_REACHED_DELIVERY') {
        throw new BadRequestException(`Order is not in delivery phase (current: ${order.status})`);
      }
      order.status = 'PARTNER_REACHED_DELIVERY';
      if (!order.deliveryOtp) {
        order.deliveryOtp = this.generate6DigitOtp();
        order.deliveryOtpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      }
    }

    await order.save();
    logger.info(`[PARTNER REACHED] Partner ${partnerId} arrived at user for Order ${orderId} (${stage} stage)`);
    return order;
  }

  /**
   * 6. Verify 6-digit Cash Collection OTP
   */
  async verifyCashCollectionOtp(partnerId: string, orderId: string, otp: string): Promise<IOrder> {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found for this partner`);
    }

    if (order.isCashCollected) {
      throw new ConflictException('Cash for this order has already been collected and verified');
    }

    if (order.cashCollectionOtp !== otp) {
      throw new BadRequestException('Invalid cash collection OTP code provided by user');
    }

    const now = new Date();
    order.isCashCollected = true;
    order.cashCollectedAt = now;
    order.status = 'CASH_COLLECTED';

    await order.save();

    // Record cash collected in Partner Wallet
    await partnerWalletService.recordCashCollection(orderId, partnerId, order.totalAmount);

    // Increment partner offline completed count
    await Partner.findOneAndUpdate(
      { partnerId },
      { $inc: { offlineOrdersCompleted: 1 } }
    );

    logger.info(`[CASH OTP VERIFIED] Order ${orderId} verified. ₹${order.totalAmount} recorded in partner hold.`);
    return order;
  }

  /**
   * 7. Confirm Product Pickup from Campus Hub / Vendor
   */
  async confirmProductPickup(partnerId: string, orderId: string): Promise<IOrder> {
    const Order = getOrderModel();
    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found for this partner`);
    }

    if (order.status !== 'CASH_COLLECTED' && order.status !== 'PAID') {
      throw new BadRequestException(
        `Cannot pickup product. Order must be PAID or CASH_COLLECTED (Current: ${order.status})`
      );
    }

    const now = new Date();
    const etaSeconds = travelTimerService.calculateEta(1000, order.partnerTransportMode);

    order.isProductPickedUp = true;
    order.productPickedUpAt = now;
    order.status = 'DELIVERY_IN_PROGRESS';
    order.deliveryTripEtaSeconds = etaSeconds;
    order.deliveryTripExpiresAt = new Date(now.getTime() + etaSeconds * 1000);

    // Pre-generate delivery OTP
    order.deliveryOtp = this.generate6DigitOtp();
    order.deliveryOtpExpiresAt = new Date(now.getTime() + 30 * 60 * 1000);

    await order.save();
    logger.info(`[PRODUCT PICKED UP] Partner ${partnerId} picked up product for Order ${orderId}`);
    return order;
  }

  /**
   * 8. Verify 6-digit Delivery OTP and Finalize Order
   */
  async verifyDeliveryOtp(partnerId: string, orderId: string, otp: string): Promise<IOrder> {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found for this partner`);
    }

    if (order.status === 'DELIVERED') {
      throw new ConflictException('This order has already been delivered');
    }

    if (order.deliveryOtp !== otp) {
      throw new BadRequestException('Invalid delivery confirmation OTP code provided by user');
    }

    const now = new Date();

    // Check timer delay and penalize if unexcused
    let isPenalized = false;
    if (order.deliveryTripExpiresAt && now > order.deliveryTripExpiresAt && !order.deliveryTripMercyUsed) {
      isPenalized = true;
      order.deliveryTripPenalized = true;

      // Penalize partner reputation and unexcused delays
      await Partner.findOneAndUpdate(
        { partnerId },
        {
          $inc: { unexcusedDelaysCount: 1, reputationScore: -5 },
        }
      );
    }

    order.status = 'DELIVERED';
    order.deliveredAt = now;
    await order.save();

    // Release partner active order lock
    const partner = await Partner.findOneAndUpdate(
      { partnerId },
      {
        $set: { activeOrderId: null },
        ...(order.paymentMode === 'ONLINE' ? { $inc: { onlineOrdersCompleted: 1 } } : {}),
      },
      { new: true }
    );

    // Credit delivery fee to Partner Wallet
    if (partner) {
      await partnerWalletService.creditDeliveryFee(
        orderId,
        partnerId,
        order.deliveryFee,
        order.paymentMode || 'ONLINE'
      );
    }

    logger.info(`[ORDER DELIVERED] Order ${orderId} delivered by ${partnerId}. Penalized: ${isPenalized}`);
    return order;
  }

  /**
   * 9. Request One-Time Mercy Extension
   */
  async requestMercyExtension(
    partnerId: string,
    orderId: string,
    stage: 'cash' | 'delivery',
    remainingDistanceMeters = 500
  ): Promise<{ message: string; grantedSeconds: number; newExpiresAt: Date }> {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found for this partner`);
    }

    const partner = await Partner.findOne({ partnerId });
    const mode = partner?.transportMode || 'cycle';
    const extensionSeconds = travelTimerService.calculateMercyExtensionSeconds(
      remainingDistanceMeters,
      mode
    );

    if (stage === 'cash') {
      if (order.cashTripMercyUsed) {
        throw new BadRequestException('One-time mercy extension already utilized for cash trip');
      }
      order.cashTripMercyUsed = true;
      const currentExpiry = order.cashTripExpiresAt || new Date();
      order.cashTripExpiresAt = new Date(currentExpiry.getTime() + extensionSeconds * 1000);
      await order.save();
    } else {
      if (order.deliveryTripMercyUsed) {
        throw new BadRequestException('One-time mercy extension already utilized for delivery trip');
      }
      order.deliveryTripMercyUsed = true;
      const currentExpiry = order.deliveryTripExpiresAt || new Date();
      order.deliveryTripExpiresAt = new Date(currentExpiry.getTime() + extensionSeconds * 1000);
      await order.save();
    }

    await Partner.findOneAndUpdate(
      { partnerId },
      { $inc: { mercyExtensionsUsedCount: 1 } }
    );

    logger.info(`[MERCY EXTENSION] Partner ${partnerId} granted +${extensionSeconds}s on Order ${orderId}`);

    return {
      message: `Mercy extension granted (+${Math.round(extensionSeconds / 60)} minutes)`,
      grantedSeconds: extensionSeconds,
      newExpiresAt: stage === 'cash' ? order.cashTripExpiresAt! : order.deliveryTripExpiresAt!,
    };
  }
}

export const partnerOrderService = new PartnerOrderService();
