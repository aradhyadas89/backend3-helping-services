import { getOrderModel, IOrder } from '../models/Order';
import { getPartnerModel, IPartner } from '../models/Partner';
import { partnerWalletService } from './partner-wallet.service';
import { travelTimerService } from './travel-timer.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
import { lockManager } from '../config/redis';
import { calculateHaversineDistance } from '../utils/geo.utils';
import { crossDatabaseBridge, IEnrichedTripOrder } from './cross-db-bridge.service';
import { googleMapsService } from './google-maps.service';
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

    if (order.cashCollectionOtpExpiresAt && new Date() > order.cashCollectionOtpExpiresAt) {
      throw new BadRequestException('Cash collection OTP has expired. Please ask the user to regenerate.');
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

    if (order.deliveryOtpExpiresAt && new Date() > order.deliveryOtpExpiresAt) {
      throw new BadRequestException('Delivery confirmation OTP has expired.');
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

  /**
   * 10. Get Enriched Order Details with Cross-Database Core Hydration
   */
  async getOrderDetails(partnerId: string, orderId: string): Promise<IEnrichedTripOrder> {
    const Order = getOrderModel();
    const order = await Order.findOne({
      orderId,
      $or: [{ assignedPartnerId: partnerId }, { status: 'SEARCHING_PARTNER' }],
    });

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found or you are not authorized to view it`);
    }

    const enriched = await crossDatabaseBridge.getOrderWithCoreDetails(orderId);
    if (!enriched) {
      throw new NotFoundException(`Order details for ${orderId} could not be hydrated from Core Database`);
    }

    return enriched;
  }

  /**
   * 11. Get Paginated Order History for Partner
   */
  async getOrderHistory(
    partnerId: string,
    page = 1,
    limit = 20,
    status?: string
  ): Promise<{
    orders: IOrder[];
    total: number;
    page: number;
    limit: number;
    totalEarningsInPeriod: number;
  }> {
    const Order = getOrderModel();
    const query: any = { assignedPartnerId: partnerId };

    if (status) {
      query.status = status;
    } else {
      query.status = { $in: ['DELIVERED', 'CANCELLED_BY_USER', 'CANCELLED_PAYMENT_TIMEOUT', 'CANCELLED_SERVICE_UNAVAILABLE'] };
    }

    const skip = (page - 1) * limit;
    const [orders, total] = await Promise.all([
      Order.find(query).sort({ updatedAt: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(query),
    ]);

    const totalEarningsInPeriod = orders
      .filter((o) => o.status === 'DELIVERED')
      .reduce((sum, o) => sum + (o.deliveryFee || 0), 0);

    return {
      orders: orders as unknown as IOrder[],
      total,
      page,
      limit,
      totalEarningsInPeriod,
    };
  }

  /**
   * 12. Find Nearby Eligible Fleet Partners for Order Dispatch
   */
  async findNearbyEligiblePartners(
    coords: { latitude: number; longitude: number },
    paymentMode: 'ONLINE' | 'OFFLINE' = 'ONLINE',
    radiusMeters = 2500
  ): Promise<
    Array<{
      partnerId: string;
      name: string;
      phone: string;
      transportMode: string;
      batteryLevel: number;
      distanceMeters: number;
      estimatedPickupEtaSeconds: number;
      tier: string;
      isEligible: boolean;
      ineligibilityReason?: string;
    }>
  > {
    const Partner = getPartnerModel();
    const activePartners = await Partner.find({
      isOnline: true,
      activeOrderId: null,
      approvalStatus: 'approved',
      isBlocked: false,
      isDeleted: false,
      latitude: { $ne: null },
      longitude: { $ne: null },
    }).lean();

    const candidates: any[] = [];

    for (const partner of activePartners) {
      if (partner.latitude === undefined || partner.longitude === undefined) continue;

      const routeResult = await googleMapsService.calculateDistanceAndDuration(
        partner.latitude,
        partner.longitude,
        coords.latitude,
        coords.longitude,
        partner.transportMode
      );

      if (routeResult.distanceMeters > radiusMeters) {
        continue; // Outside dispatch radius
      }

      // Check battery safety threshold
      if ((partner.batteryLevel || 100) < 15) {
        continue; // Exclude low battery partners for trip safety
      }

      let isEligible = true;
      let ineligibilityReason: string | undefined;

      // Check offline order fairness ratio if cash order
      if (paymentMode === 'OFFLINE') {
        const ratio = await partnerWalletService.checkPartnerOfflineRatioEligibility(partner.partnerId);
        if (!ratio.eligibleForOffline) {
          isEligible = false;
          ineligibilityReason = ratio.cashHoldLimitExceeded
            ? 'Cash hold limit exceeded'
            : '5:1 Online-to-offline order ratio limit reached';
        }
      }

      candidates.push({
        partnerId: partner.partnerId,
        name: partner.name,
        phone: partner.phone,
        transportMode: partner.transportMode,
        batteryLevel: partner.batteryLevel || 100,
        distanceMeters: routeResult.distanceMeters,
        estimatedPickupEtaSeconds: routeResult.durationSeconds,
        tier: partner.tier || 'rookie',
        isEligible,
        ineligibilityReason,
      });
    }

    // Sort eligible partners first, then by shortest ETA
    return candidates.sort((a, b) => {
      if (a.isEligible && !b.isEligible) return -1;
      if (!a.isEligible && b.isEligible) return 1;
      return a.estimatedPickupEtaSeconds - b.estimatedPickupEtaSeconds;
    });
  }

  /**
   * Confirm physical hardcopy document pickup from customer (for Xerox / Print orders)
   */
  async confirmHardcopyDocumentPickup(partnerId: string, orderId: string): Promise<IOrder> {
    const Order = getOrderModel();
    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found or not assigned to partner ${partnerId}`);
    }

    order.isDocumentPickedUp = true;
    order.documentPickedUpAt = new Date();
    order.status = 'DOCUMENT_PICKED_UP';
    await order.save();

    partnerWsDispatcher.sendToPartner(partnerId, 'SYSTEM_ALERT', {
      orderId,
      status: 'DOCUMENT_PICKED_UP',
      message: 'Physical hardcopy document picked up from customer successfully.',
    });

    return order;
  }

  /**
   * View Customer Print Document Specs & Download Link
   */
  async getPrintDocumentDetails(orderId: string, partnerId?: string) {
    const Order = getOrderModel();
    const filter: Record<string, any> = { orderId };
    if (partnerId) {
      filter.assignedPartnerId = partnerId;
    }
    const order = await Order.findOne(filter).lean();
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    const doc = order.printDocument || {
      documentName: `${order.orderId}_document.pdf`,
      fileUrl: `/static/print_documents/${order.orderId}_doc.pdf`,
      downloadUrl: `/api/v1/orders/${order.orderId}/download-document`,
      numPages: 1,
      numCopies: 1,
      colorMode: 'black_and_white',
      paperSize: 'A4',
      isDoubleSided: false,
      bindingType: 'none',
      specialInstructions: 'Standard printing',
    };

    return {
      order_id: order.orderId,
      order_status: order.status,
      document_name: doc.documentName,
      file_url: doc.fileUrl,
      download_url: doc.downloadUrl || `/api/v1/orders/${order.orderId}/download-document`,
      num_pages: doc.numPages || 1,
      num_copies: doc.numCopies || 1,
      color_mode: doc.colorMode || 'black_and_white',
      paper_size: doc.paperSize || 'A4',
      is_double_sided: !!doc.isDoubleSided,
      binding_type: doc.bindingType || 'none',
      special_instructions: doc.specialInstructions || '',
    };
  }

  /**
   * Update delivery status (e.g. out_for_delivery / DELIVERY_IN_PROGRESS)
   */
  async updateDeliveryStatus(partnerId: string, orderId: string, statusInput: string): Promise<IOrder> {
    const Order = getOrderModel();
    const order = await Order.findOne({ orderId, assignedPartnerId: partnerId });
    if (!order) {
      throw new NotFoundException(`Order ${orderId} assigned to partner ${partnerId} not found`);
    }

    const normalized = statusInput.toLowerCase();
    if (normalized === 'out_for_delivery' || normalized === 'delivery_in_progress') {
      order.status = 'DELIVERY_IN_PROGRESS';
    } else if (normalized === 'delivered') {
      if (order.paymentMode === 'OFFLINE' && !order.isCashCollected) {
        throw new BadRequestException('Cannot mark offline order as delivered before cash collection has been verified');
      }
      order.status = 'DELIVERED';
      order.deliveredAt = new Date();
    } else {
      order.status = statusInput as any;
    }

    await order.save();
    return order;
  }

  /**
   * Track live location & distance between partner and customer
   */
  async getLiveLocationTracking(orderId: string, partnerId?: string) {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    const order = await Order.findOne({ orderId }).lean();
    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }

    const assignedPartnerId = partnerId || order.assignedPartnerId;
    let partnerInfo = null;
    let distanceBetweenKm = 0;
    let partnerLocation = null;

    if (assignedPartnerId) {
      const partner = await Partner.findOne({ partnerId: assignedPartnerId }).lean();
      if (partner) {
        partnerInfo = {
          id: partner._id,
          partnerId: partner.partnerId,
          name: partner.name,
          phone: partner.phone,
        };

        if (partner.latitude !== undefined && partner.longitude !== undefined) {
          partnerLocation = {
            latitude: partner.latitude,
            longitude: partner.longitude,
            address: 'In Transit',
            is_gps_enabled: true,
          };
          const meters = calculateHaversineDistance(
            partner.latitude,
            partner.longitude,
            order.latitude,
            order.longitude
          );
          distanceBetweenKm = Math.round((meters / 1000) * 100) / 100;
        }
      }
    }

    return {
      order_id: order.orderId,
      status: order.status,
      partner: partnerInfo,
      partner_location: partnerLocation,
      customer_location: {
        latitude: order.latitude,
        longitude: order.longitude,
        address: order.deliveryAddress,
      },
      distance_between_km: distanceBetweenKm,
    };
  }

  /**
   * Admin Force-Assign or Reassign partner to order
   */
  async assignPartnerToOrder(orderId: string, partnerId: string, force = false): Promise<IOrder> {
    const Order = getOrderModel();
    const Partner = getPartnerModel();

    const [order, partner] = await Promise.all([
      Order.findOne({ orderId }),
      Partner.findOne({ partnerId, isDeleted: false }),
    ]);

    if (!order) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    if (!force && partner.activeOrderId && partner.activeOrderId !== orderId) {
      throw new ConflictException(`Partner ${partnerId} already has active order ${partner.activeOrderId}`);
    }

    order.assignedPartnerId = partner.partnerId;
    order.assignedPartnerName = partner.name;
    order.assignedPartnerPhone = partner.phone;
    order.partnerTransportMode = partner.transportMode;
    order.partnerAcceptedAt = new Date();
    order.status = order.paymentMode === 'OFFLINE' ? 'CASH_COLLECTION_IN_PROGRESS' : 'PRODUCT_PICKED_UP';

    await order.save();

    partner.activeOrderId = order.orderId;
    await partner.save();

    // Broadcast assignment to partner via WebSocket
    partnerWsDispatcher.sendToPartner(partner.partnerId, 'ORDER_ASSIGNED', {
      orderId: order.orderId,
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      totalAmount: order.totalAmount,
      deliveryAddress: order.deliveryAddress,
      assignedByAdmin: true,
      assignedAt: new Date().toISOString(),
    });

    return order;
  }
}

export const partnerOrderService = new PartnerOrderService();
