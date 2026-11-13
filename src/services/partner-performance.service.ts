import { getPartnerModel, IPartner } from '../models/Partner';
import { getOrderModel } from '../models/Order';
import { getPartnerShiftModel } from '../models/PartnerShift';
import { PartnerTier } from '../types';
import { NotFoundException } from '../middlewares/errorHandler';
import { logger } from '../config/logger';

export interface PartnerPerformanceDashboard {
  partnerId: string;
  name: string;
  tier: PartnerTier;
  rating: number;
  ratingCount: number;
  reputationScore: number;
  todayDeliveriesCount: number;
  lifetimeDeliveriesCount: number;
  onTimeDeliveryRatePercent: number;
  unexcusedDelaysCount: number;
  mercyExtensionsUsedCount: number;
  onlineHoursToday: number;
  tierProgress: {
    currentTier: PartnerTier;
    nextTier?: PartnerTier;
    progressPercent: number;
    deliveriesRemaining: number;
  };
}

export class PartnerPerformanceService {
  /**
   * Recalculate partner tier based on lifetime orders, rating, and reputation
   * Bronze: Base
   * Silver: >= 50 deliveries, rating >= 4.5, reputation >= 85
   * Gold: >= 200 deliveries, rating >= 4.8, reputation >= 95
   */
  evaluateTier(totalDeliveries: number, rating: number, reputation: number): PartnerTier {
    if (totalDeliveries >= 200 && rating >= 4.8 && reputation >= 95) {
      return 'gold';
    }
    if (totalDeliveries >= 50 && rating >= 4.5 && reputation >= 85) {
      return 'silver';
    }
    return 'bronze';
  }

  /**
   * Fetch full performance dashboard
   */
  async getPerformanceDashboard(partnerId: string): Promise<PartnerPerformanceDashboard> {
    const Partner = getPartnerModel();
    const Order = getOrderModel();
    const PartnerShift = getPartnerShiftModel();

    const partner = await Partner.findOne({ partnerId });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const [todayOrders, lifetimeOrders, todayShifts] = await Promise.all([
      Order.find({
        assignedPartnerId: partnerId,
        status: 'DELIVERED',
        deliveredAt: { $gte: todayStart },
      }).lean(),
      Order.find({
        assignedPartnerId: partnerId,
        status: 'DELIVERED',
      }).lean(),
      PartnerShift.find({
        partnerId,
        startTime: { $gte: todayStart },
      }).lean(),
    ]);

    const lifetimeCount = lifetimeOrders.length;
    const todayCount = todayOrders.length;

    // Calculate on-time rate
    const penalizedCount = lifetimeOrders.filter((o) => o.deliveryTripPenalized || o.cashTripPenalized).length;
    const onTimeRate =
      lifetimeCount === 0
        ? 100
        : Math.round(((lifetimeCount - penalizedCount) / lifetimeCount) * 100);

    // Calculate online hours today
    let totalOnlineMinutesToday = 0;
    for (const s of todayShifts) {
      if (s.status === 'completed' && s.durationMinutes) {
        totalOnlineMinutesToday += s.durationMinutes;
      } else if (s.status === 'active') {
        const liveMins = Math.round((Date.now() - new Date(s.startTime).getTime()) / 60000);
        totalOnlineMinutesToday += liveMins;
      }
    }
    const onlineHoursToday = parseFloat((totalOnlineMinutesToday / 60).toFixed(1));

    // Dynamic tier check
    const currentTier = this.evaluateTier(lifetimeCount, partner.rating, partner.reputationScore);
    if (partner.tier !== currentTier) {
      partner.tier = currentTier;
      await partner.save();
      logger.info(`[TIER UPDATED] Partner ${partnerId} promoted to ${currentTier.toUpperCase()}`);
    }

    // Tier Progress calculation
    let nextTier: PartnerTier | undefined;
    let progressPercent = 100;
    let deliveriesRemaining = 0;

    if (currentTier === 'bronze') {
      nextTier = 'silver';
      progressPercent = Math.min(100, Math.round((lifetimeCount / 50) * 100));
      deliveriesRemaining = Math.max(0, 50 - lifetimeCount);
    } else if (currentTier === 'silver') {
      nextTier = 'gold';
      progressPercent = Math.min(100, Math.round((lifetimeCount / 200) * 100));
      deliveriesRemaining = Math.max(0, 200 - lifetimeCount);
    }

    return {
      partnerId: partner.partnerId,
      name: partner.name,
      tier: currentTier,
      rating: partner.rating,
      ratingCount: partner.ratingCount,
      reputationScore: partner.reputationScore,
      todayDeliveriesCount: todayCount,
      lifetimeDeliveriesCount: lifetimeCount,
      onTimeDeliveryRatePercent: onTimeRate,
      unexcusedDelaysCount: partner.unexcusedDelaysCount || 0,
      mercyExtensionsUsedCount: partner.mercyExtensionsUsedCount || 0,
      onlineHoursToday,
      tierProgress: {
        currentTier,
        nextTier,
        progressPercent,
        deliveriesRemaining,
      },
    };
  }
}

export const partnerPerformanceService = new PartnerPerformanceService();

