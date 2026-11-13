import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  toggleDutyStatusSchema,
  updateLocationSchema,
  switchTransportModeSchema,
  appOpenEventSchema,
} from '../schemas/partner.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { getPartnerModel } from '../models/Partner';
import { telemetryService } from '../services/telemetry.service';
import { mainBackendClient } from '../services/main-backend-client.service';
import { sendSuccess } from '../utils/response.utils';
import { NotFoundException } from '../middlewares/errorHandler';

const router = Router();

/**
 * @route   POST /api/v1/partner/app-event
 * @desc    Log app open / lifecycle event with offline/online state, battery %, and background GPS
 */
router.post(
  '/app-event',
  requirePartnerAuth,
  validateBody(appOpenEventSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { eventType, batteryPercentage, isCharging, isOnline, appState, latitude, longitude, deviceOs } = req.body;

      const telemetry = await telemetryService.recordAppEvent({
        partnerId,
        eventType,
        batteryPercentage,
        isCharging,
        isOnline,
        appState,
        latitude,
        longitude,
        deviceOs,
      });

      // Forward to Telemetry Sub-Backend if coordinates exist
      if (latitude !== undefined && longitude !== undefined) {
        mainBackendClient.streamLocationPing({
          partnerId,
          latitude,
          longitude,
          role: 'partner',
          batteryLevel: batteryPercentage,
          isCharging,
        });
      }

      return sendSuccess(res, telemetry, 'App lifecycle telemetry event logged successfully', 201);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/telemetry-history
 * @desc    View partner telemetry and app session history
 */
router.get(
  '/telemetry-history',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const history = await telemetryService.getPartnerTelemetryHistory(partnerId);
      return sendSuccess(res, history, 'Partner telemetry history retrieved');
    } catch (error) {
      next(error);
    }
  }
);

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
        { partnerId, isDeleted: false },
        { $set: updateData },
        { new: true }
      );

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      // Record duty toggle event in telemetry
      await telemetryService.recordAppEvent({
        partnerId,
        eventType: 'duty_toggle',
        isOnline,
        batteryPercentage: batteryLevel || partner.batteryLevel || 100,
        latitude,
        longitude,
      });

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
        { partnerId, isDeleted: false },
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
        { partnerId, isDeleted: false },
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
        { partnerId, isDeleted: false },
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
