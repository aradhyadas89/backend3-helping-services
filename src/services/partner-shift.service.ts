import { getPartnerShiftModel, IPartnerShift } from '../models/PartnerShift';
import { getPartnerModel } from '../models/Partner';
import { BadRequestException, NotFoundException } from '../middlewares/errorHandler';
import { logger } from '../config/logger';

export class PartnerShiftService {
  /**
   * Start a new duty shift
   */
  async startShift(partnerId: string, input: {
    batteryLevel?: number;
    latitude: number;
    longitude: number;
  }): Promise<IPartnerShift> {
    const PartnerShift = getPartnerShiftModel();
    const Partner = getPartnerModel();

    // Check if there is already an active or paused shift
    const existingActive = await PartnerShift.findOne({
      partnerId,
      status: { $in: ['active', 'break'] },
    });

    if (existingActive) {
      throw new BadRequestException('Partner already has an active duty shift ongoing');
    }

    const shiftId = `SHF-${Date.now()}`;
    const shift = await PartnerShift.create({
      shiftId,
      partnerId,
      startTime: new Date(),
      status: 'active',
      startBatteryLevel: input.batteryLevel,
      startLocation: {
        type: 'Point',
        coordinates: [input.longitude, input.latitude],
      },
    });

    // Mark partner as online and update current location
    await Partner.findOneAndUpdate(
      { partnerId },
      {
        $set: {
          isOnline: true,
          latitude: input.latitude,
          longitude: input.longitude,
          currentLocation: {
            type: 'Point',
            coordinates: [input.longitude, input.latitude],
          },
          lastLocationUpdate: new Date(),
          batteryLevel: input.batteryLevel,
        },
      }
    );

    logger.info(`[SHIFT STARTED] Partner ${partnerId} - Shift ID: ${shift.shiftId}`);
    return shift;
  }

  /**
   * End the current duty shift
   */
  async endShift(partnerId: string, input: {
    batteryLevel?: number;
    latitude?: number;
    longitude?: number;
  }): Promise<IPartnerShift> {
    const PartnerShift = getPartnerShiftModel();
    const Partner = getPartnerModel();

    const partner = await Partner.findOne({ partnerId });
    if (partner?.activeOrderId) {
      throw new BadRequestException('Cannot end shift while an order is actively assigned to you');
    }

    const activeShift = await PartnerShift.findOne({
      partnerId,
      status: { $in: ['active', 'break'] },
    });

    if (!activeShift) {
      throw new NotFoundException('No active duty shift found for partner');
    }

    const now = new Date();
    const durationMinutes = Math.round((now.getTime() - activeShift.startTime.getTime()) / 60000);

    activeShift.endTime = now;
    activeShift.durationMinutes = durationMinutes;
    activeShift.status = 'completed';
    activeShift.endBatteryLevel = input.batteryLevel;

    if (input.latitude !== undefined && input.longitude !== undefined) {
      activeShift.endLocation = {
        type: 'Point',
        coordinates: [input.longitude, input.latitude],
      };
    }

    await activeShift.save();

    // Mark partner offline
    await Partner.findOneAndUpdate(
      { partnerId },
      {
        $set: {
          isOnline: false,
          batteryLevel: input.batteryLevel,
          lastLocationUpdate: new Date(),
        },
      }
    );

    logger.info(`[SHIFT ENDED] Partner ${partnerId} - Shift ID: ${activeShift.shiftId} (${durationMinutes} mins)`);
    return activeShift;
  }

  /**
   * Toggle break state during shift
   */
  async toggleBreak(partnerId: string, action: 'start' | 'end', reason?: string): Promise<IPartnerShift> {
    const PartnerShift = getPartnerShiftModel();
    const Partner = getPartnerModel();

    const shift = await PartnerShift.findOne({
      partnerId,
      status: { $in: ['active', 'break'] },
    });

    if (!shift) {
      throw new NotFoundException('No active duty shift found for partner');
    }

    if (action === 'start') {
      if (shift.status === 'break') {
        throw new BadRequestException('Partner is already on a break');
      }

      const partner = await Partner.findOne({ partnerId });
      if (partner?.activeOrderId) {
        throw new BadRequestException('Cannot take a break while handling an active delivery');
      }

      shift.status = 'break';
      shift.breaks.push({
        startTime: new Date(),
        reason: reason || 'Rest / Meal Break',
      });
      await shift.save();

      // Temporarily mark offline so dispatch skips this partner
      await Partner.findOneAndUpdate({ partnerId }, { $set: { isOnline: false } });
    } else {
      if (shift.status !== 'break') {
        throw new BadRequestException('Partner is not currently on a break');
      }

      shift.status = 'active';
      const lastBreak = shift.breaks[shift.breaks.length - 1];
      if (lastBreak && !lastBreak.endTime) {
        lastBreak.endTime = new Date();
      }
      await shift.save();

      // Resume online availability
      await Partner.findOneAndUpdate({ partnerId }, { $set: { isOnline: true } });
    }

    logger.info(`[BREAK ${action.toUpperCase()}] Partner ${partnerId} - Status: ${shift.status}`);
    return shift;
  }

  /**
   * Get current active shift
   */
  async getActiveShift(partnerId: string): Promise<IPartnerShift | null> {
    const PartnerShift = getPartnerShiftModel();
    return PartnerShift.findOne({
      partnerId,
      status: { $in: ['active', 'break'] },
    });
  }

  /**
   * Get partner shift history
   */
  async getShiftHistory(partnerId: string, limit = 20, page = 1): Promise<{ shifts: IPartnerShift[]; total: number }> {
    const PartnerShift = getPartnerShiftModel();
    const skip = (page - 1) * limit;

    const [shifts, total] = await Promise.all([
      PartnerShift.find({ partnerId }).sort({ createdAt: -1 }).skip(skip).limit(limit),
      PartnerShift.countDocuments({ partnerId }),
    ]);

    return { shifts, total };
  }
}

export const partnerShiftService = new PartnerShiftService();
