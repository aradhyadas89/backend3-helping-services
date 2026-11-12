import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  toggleDutyStatusSchema,
  updateLocationSchema,
  switchTransportModeSchema,
} from '../schemas/partner.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { getPartnerModel } from '../models/Partner';
import { mainBackendClient } from '../services/main-backend-client.service';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

/**
 * @route   POST /api/v1/partner/duty/toggle
 * @desc    Toggle partner duty state (Online/Offline) with current GPS coordinate
 */
router.post(
  '/duty/toggle',
  requirePartnerAuth,
  validateBody(toggleDutyStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { isOnline, latitude, longitude, transportMode, batteryLevel } = req.body;
      const Partner = getPartnerModel();

      const updateData: any = {
        isOnline,
        latitude,
        longitude,
        currentLocation: {
          type: 'Point',
          coordinates: [longitude, latitude],
        },
        lastLocationUpdate: new Date(),
      };

      if (transportMode) updateData.transportMode = transportMode;
      if (batteryLevel !== undefined) updateData.batteryLevel = batteryLevel;

      const partner = await Partner.findOneAndUpdate(
        { partnerId },
        { $set: updateData },
        { new: true }
      );

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      // Forward status to telemetry engine
      mainBackendClient.streamLocationPing({
        partnerId,
        latitude,
        longitude,
        role: 'partner',
        batteryLevel,
        transportMode: partner.transportMode,
      });

      return sendSuccess(
        res,
        partner,
        `Partner duty status is now ${isOnline ? 'ONLINE' : 'OFFLINE'}`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   POST /api/v1/partner/location
 * @desc    Update partner real-time GPS coordinates
 */
router.post(
  '/location',
  requirePartnerAuth,
  validateBody(updateLocationSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { latitude, longitude, speedMps, batteryLevel, isCharging, deviceOs } = req.body;
      const Partner = getPartnerModel();

      const partner = await Partner.findOneAndUpdate(
        { partnerId },
        {
          $set: {
            latitude,
            longitude,
            currentLocation: {
              type: 'Point',
              coordinates: [longitude, latitude],
            },
            lastLocationUpdate: new Date(),
            ...(batteryLevel !== undefined && { batteryLevel }),
            ...(isCharging !== undefined && { isCharging }),
            ...(deviceOs && { deviceOs }),
          },
        },
        { new: true }
      );

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      // Stream location to Telemetry Sub-Backend (Port 8001)
      mainBackendClient.streamLocationPing({
        partnerId,
        latitude,
        longitude,
        role: 'partner',
        speedMps,
        batteryLevel,
        isCharging,
        transportMode: partner.transportMode,
      });

      return sendSuccess(
        res,
        {
          partnerId,
          latitude,
          longitude,
          timestamp: partner.lastLocationUpdate,
        },
        'Location updated successfully'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/partner/transport-mode
 * @desc    Switch between cycle and walk transport mode
 */
router.patch(
  '/transport-mode',
  requirePartnerAuth,
  validateBody(switchTransportModeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { transportMode } = req.body;
      const Partner = getPartnerModel();

      const partner = await Partner.findOneAndUpdate(
        { partnerId },
        { $set: { transportMode } },
        { new: true }
      );

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      return sendSuccess(
        res,
        { partnerId, transportMode: partner.transportMode },
        `Transport mode updated to ${transportMode}`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/duty-status
 * @desc    Get partner current online and availability status
 */
router.get(
  '/duty-status',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const Partner = getPartnerModel();
      const partner = await Partner.findOne(
        { partnerId },
        { isOnline: 1, activeOrderId: 1, transportMode: 1, lastLocationUpdate: 1, tier: 1 }
      ).lean();

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      return sendSuccess(res, partner, 'Partner duty status retrieved');
    } catch (error) {
      next(error);
    }
  }
);

export default router;
