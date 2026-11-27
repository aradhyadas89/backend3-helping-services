import { Router, Request, Response, NextFunction } from 'express';
import { validateBody } from '../middlewares/validate';
import {
  toggleDutyStatusSchema,
  updateLocationSchema,
  switchTransportModeSchema,
  appOpenEventSchema,
  livePingSchema,
} from '../schemas/partner.schema';
import { requirePartnerAuth } from '../middlewares/auth.middleware';
import { getPartnerModel } from '../models/Partner';
import { getOrderModel } from '../models/Order';
import { telemetryService } from '../services/telemetry.service';
import { mainBackendClient } from '../services/main-backend-client.service';
import { partnerAuthService } from '../services/partner-auth.service';
import { partnerOrderService } from '../services/partner-order.service';
import { partnerWsDispatcher } from '../websocket/partner-ws.dispatcher';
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
 * @route   PUT /api/v1/partner/location
 * @desc    REST alias for location update
 */
router.put(
  '/location',
  requirePartnerAuth,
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

      return sendSuccess(
        res,
        {
          id: partner._id,
          is_gps_enabled: true,
          location: {
            latitude,
            longitude,
            is_gps_enabled: true,
            address: req.body.address || 'Live Location',
            updated_at: partner.lastLocationUpdate,
          },
        },
        'Delivery partner GPS location updated successfully'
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

/**
 * @route   GET /api/v1/partner/me
 * @desc    Get partner profile with partner_profile object for frontend compatibility
 */
router.get(
  '/me',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const Partner = getPartnerModel();
      const partner = await Partner.findOne({ partnerId, isDeleted: false }).lean();

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      const responseData = {
        ...partner,
        id: partner._id,
        role: 'partner',
        is_gps_enabled: true,
        partner_profile: {
          partner_id: partner.partnerId,
          delivery_mode: partner.transportMode === 'walk' ? 'walking' : 'cycle',
          college: partner.collegeName,
          current_address: partner.address,
          permanent_address: partner.address,
          is_online: partner.isOnline,
          verification_status: partner.approvalStatus || (partner.kycStatus === 'verified' ? 'approved' : partner.kycStatus),
          aadhaar_url: partner.aadharCardPhotoUrl,
          pan_url: partner.panCardPhotoUrl,
          selfie_url: partner.liveCapturePhotoUrl,
        },
      };

      return sendSuccess(res, responseData, 'Partner profile fetched successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PUT /api/v1/partner/me
 * @desc    Update partner profile details
 */
router.put(
  '/me',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const { delivery_mode, transportMode, phone, current_address, permanent_address, address } = req.body;
      const Partner = getPartnerModel();

      const updateData: any = {};
      if (delivery_mode || transportMode) {
        const mode = delivery_mode || transportMode;
        updateData.transportMode = mode === 'walk' || mode === 'walking' ? 'walk' : 'cycle';
      }
      if (phone) updateData.phone = phone;
      if (current_address || address) updateData.address = current_address || address;

      const partner = await Partner.findOneAndUpdate(
        { partnerId, isDeleted: false },
        { $set: updateData },
        { new: true }
      ).lean();

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      return sendSuccess(
        res,
        {
          id: partner._id,
          partner_profile: {
            delivery_mode: partner.transportMode === 'walk' ? 'walking' : 'cycle',
            phone: partner.phone,
            current_address: partner.address,
          },
        },
        'Partner profile updated successfully'
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PATCH /api/v1/partner/toggle-online
 * @desc    Toggle online / offline availability (?is_online=true or body)
 */
router.patch(
  '/toggle-online',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      let isOnline: boolean;
      if (req.query.is_online !== undefined) {
        isOnline = req.query.is_online === 'true';
      } else if (req.body.is_online !== undefined) {
        isOnline = !!req.body.is_online;
      } else if (req.body.isOnline !== undefined) {
        isOnline = !!req.body.isOnline;
      } else {
        isOnline = true;
      }

      const Partner = getPartnerModel();
      const partner = await Partner.findOneAndUpdate(
        { partnerId, isDeleted: false },
        { $set: { isOnline, lastLocationUpdate: new Date() } },
        { new: true }
      );

      if (!partner) {
        throw new NotFoundException(`Partner ${partnerId} not found`);
      }

      return sendSuccess(
        res,
        {
          id: partner._id,
          partner_profile: {
            is_online: partner.isOnline,
          },
        },
        `Partner is now ${partner.isOnline ? 'online' : 'offline'}`
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   PUT /api/v1/partner/change-password
 * @desc    Change password with previous_password & new_password
 */
router.put(
  '/change-password',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const oldPassword = req.body.previous_password || req.body.oldPassword;
      const newPassword = req.body.new_password || req.body.newPassword;

      if (!oldPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          error: { message: 'previous_password and new_password are required' },
        });
      }

      const result = await partnerAuthService.changePassword(partnerId, oldPassword, newPassword);
      return sendSuccess(res, { partnerId, message: result.message }, 'Password changed successfully.');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route   GET /api/v1/partner/ringing-orders
 * @desc    Get active ringing orders within 1 KM radius
 */
router.get(
  '/ringing-orders',
  requirePartnerAuth,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const partnerId = req.user!.partnerId;
      const offers = await partnerOrderService.getIncomingOffers(partnerId);

      // Map to 1KM ringing orders format
      const ringingOrders = offers
        .filter((o) => o.distanceMeters <= 1000)
        .map((o) => ({
          order_id: o.orderId,
          order_type: 'quick_commerce',
          total_amount: o.totalAmount,
          delivery_address: o.deliveryAddress,
          distance_km: Math.round((o.distanceMeters / 1000) * 100) / 100,
          timestamp: o.createdAt,
        }));

      return sendSuccess(res, ringingOrders, 'Active ringing orders fetched successfully');
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Shared Handler: Partner Real-Time Live Ping / Heartbeat
 * Dispatches real-time GPS coordinates, device telemetry, updates duty state,
 * synchronizes active delivery location, streams to Port 8001, and returns nearby ringing orders count.
 */
async function handlePartnerLivePing(req: Request, res: Response, next: NextFunction) {
  try {
    const partnerId = req.user!.partnerId;
    const b = req.body || {};

    const Partner = getPartnerModel();
    const Order = getOrderModel();

    // 1. Fetch Partner
    const partner = await Partner.findOne({ partnerId, isDeleted: false });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    const rawLat = b.latitude ?? b.lat;
    const rawLng = b.longitude ?? b.lng ?? b.lon;
    const hasProvidedCoords = rawLat !== undefined && rawLng !== undefined && !isNaN(Number(rawLat)) && !isNaN(Number(rawLng));

    if (!hasProvidedCoords && (partner.latitude === undefined || partner.longitude === undefined)) {
      return res.status(400).json({
        success: false,
        error: { message: 'latitude and longitude are required numbers' },
      });
    }

    const latitude = hasProvidedCoords ? Number(rawLat) : Number(partner.latitude);
    const longitude = hasProvidedCoords ? Number(rawLng) : Number(partner.longitude);

    const batteryLevel = b.batteryLevel ?? b.batteryPercentage ?? b.battery_level ?? partner.batteryLevel ?? 100;
    const isCharging = b.isCharging ?? b.is_charging ?? partner.isCharging ?? false;
    const speedMps = b.speedMps ?? b.speed ?? 0;
    const heading = b.heading ?? b.bearing ?? 0;
    const accuracy = b.accuracyMeters ?? b.accuracy ?? 5;
    const appState = b.appState ?? b.app_state ?? 'foreground';
    const deviceOs = b.deviceOs ?? b.device_os ?? partner.deviceOs;
    const requestedOrderId = b.activeOrderId ?? b.active_order_id;
    const isOnline = b.isOnline ?? b.is_online;

    // 2. Update Partner fields
    if (hasProvidedCoords) {
      partner.latitude = latitude;
      partner.longitude = longitude;
      partner.currentLocation = {
        type: 'Point',
        coordinates: [longitude, latitude],
      };
    }
    partner.lastLocationUpdate = new Date();
    partner.batteryLevel = batteryLevel;
    partner.isCharging = isCharging;
    partner.lastBatteryPercentage = batteryLevel;
    partner.lastBatteryCharging = isCharging;
    partner.appState = appState;
    if (isOnline !== undefined) {
      partner.isOnline = isOnline;
    }
    if (deviceOs) {
      partner.deviceOs = deviceOs;
    }

    // 3. Discover Active Order if any
    let activeOrder = null;
    if (requestedOrderId) {
      activeOrder = await Order.findOne({ orderId: requestedOrderId });
    }
    if (!activeOrder) {
      activeOrder = await Order.findOne({
        assignedPartnerId: partnerId,
        status: {
          $in: [
            'ASSIGNED',
            'PAID',
            'CASH_COLLECTION_IN_PROGRESS',
            'CASH_COLLECTED',
            'PRODUCT_PICKED_UP',
            'DOCUMENT_PICKED_UP',
            'DELIVERY_IN_PROGRESS',
            'PARTNER_REACHED_DELIVERY',
            'out_for_delivery',
            'picked_up',
          ],
        },
      }).sort({ updatedAt: -1 });
    }

    if (activeOrder) {
      partner.activeOrderId = activeOrder.orderId;
    } else {
      partner.activeOrderId = null;
    }

    await partner.save();

    // 4. Log Telemetry Snapshot
    await telemetryService.recordLivePing({
      partnerId,
      latitude,
      longitude,
      batteryPercentage: batteryLevel,
      isCharging,
      appState,
      speedMps,
      heading,
      accuracy,
      deviceOs,
      activeOrderId: partner.activeOrderId,
    });

    // 5. Stream Location to Telemetry Sub-Backend (Port 8001)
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

    // 6. Broadcast Live Location to WebSocket Subscribers if order in progress
    if (activeOrder) {
      partnerWsDispatcher.broadcastToOnlinePartners('ORDER_LIVE_LOCATION', {
        orderId: activeOrder.orderId,
        order_id: activeOrder.orderId,
        sender_role: 'partner',
        sender_id: partnerId,
        partnerId,
        location: {
          latitude,
          longitude,
          speedMps,
          accuracy,
          heading,
          is_gps_enabled: true,
          updated_at: new Date().toISOString(),
        },
      });
    }

    // 7. Calculate 1 KM Ringing Orders count
    let nearbyRingingOrdersCount = 0;
    try {
      const offers = await partnerOrderService.getIncomingOffers(partnerId, { latitude, longitude });
      nearbyRingingOrdersCount = offers.filter((o) => o.distanceMeters <= 1000).length;
    } catch {
      nearbyRingingOrdersCount = 0;
    }

    const nowIso = new Date().toISOString();
    return sendSuccess(
      res,
      {
        partner_id: partnerId,
        partnerId,
        is_online: partner.isOnline,
        isOnline: partner.isOnline,
        battery_level: batteryLevel,
        batteryLevel,
        is_charging: isCharging,
        isCharging,
        location: {
          latitude,
          longitude,
          accuracy,
          speed_mps: speedMps,
          speedMps,
          heading,
          is_gps_enabled: true,
          address: b.address || partner.address || 'Campus Hub',
          updated_at: nowIso,
        },
        active_order_id: partner.activeOrderId,
        activeOrderId: partner.activeOrderId,
        active_order: activeOrder
          ? {
              order_id: activeOrder.orderId,
              status: activeOrder.status,
              delivery_address: activeOrder.deliveryAddress,
            }
          : null,
        nearby_ringing_orders_count: nearbyRingingOrdersCount,
        nearbyRingingOrdersCount,
        server_time: nowIso,
        serverTime: nowIso,
        acknowledged_at: nowIso,
        acknowledgedAt: nowIso,
      },
      'Live ping acknowledged successfully.'
    );
  } catch (error) {
    next(error);
  }
}

/**
 * @desc Get Live Ping Status for Delivery Partner without requiring body
 */
async function handleGetPartnerLivePingStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const partnerId = req.user!.partnerId;
    const Partner = getPartnerModel();
    const Order = getOrderModel();

    const partner = await Partner.findOne({ partnerId, isDeleted: false });
    if (!partner) {
      throw new NotFoundException(`Partner ${partnerId} not found`);
    }

    let activeOrder = null;
    if (partner.activeOrderId) {
      activeOrder = await Order.findOne({ orderId: partner.activeOrderId });
    }

    let nearbyRingingOrdersCount = 0;
    if (partner.latitude && partner.longitude) {
      try {
        const offers = await partnerOrderService.getIncomingOffers(partnerId, {
          latitude: partner.latitude,
          longitude: partner.longitude,
        });
        nearbyRingingOrdersCount = offers.filter((o) => o.distanceMeters <= 1000).length;
      } catch {
        nearbyRingingOrdersCount = 0;
      }
    }

    const nowIso = new Date().toISOString();
    return sendSuccess(
      res,
      {
        partner_id: partnerId,
        partnerId,
        is_online: partner.isOnline,
        isOnline: partner.isOnline,
        battery_level: partner.batteryLevel,
        batteryLevel: partner.batteryLevel,
        is_charging: partner.isCharging,
        isCharging: partner.isCharging,
        location: {
          latitude: partner.latitude,
          longitude: partner.longitude,
          address: partner.address || 'Campus Hub',
          updated_at: partner.lastLocationUpdate ? partner.lastLocationUpdate.toISOString() : nowIso,
        },
        active_order_id: partner.activeOrderId,
        activeOrderId: partner.activeOrderId,
        active_order: activeOrder
          ? {
              order_id: activeOrder.orderId,
              status: activeOrder.status,
              delivery_address: activeOrder.deliveryAddress,
            }
          : null,
        nearby_ringing_orders_count: nearbyRingingOrdersCount,
        nearbyRingingOrdersCount,
        server_time: nowIso,
        serverTime: nowIso,
        acknowledged_at: nowIso,
        acknowledgedAt: nowIso,
      },
      'Partner live ping status retrieved successfully.'
    );
  } catch (error) {
    next(error);
  }
}

/**
 * @route   GET /api/v1/partner/ping
 * @route   GET /api/v1/partner/live-ping
 * @route   GET /api/v1/partner/heartbeat
 * @desc    Get Current Live Ping Status & Ringing Orders Count
 */
router.get('/ping', requirePartnerAuth, handleGetPartnerLivePingStatus);
router.get('/live-ping', requirePartnerAuth, handleGetPartnerLivePingStatus);
router.get('/heartbeat', requirePartnerAuth, handleGetPartnerLivePingStatus);

/**
 * @route   POST /api/v1/partner/ping
 * @desc    Dedicated Live Ping / Heartbeat for Delivery Partners
 */
router.post('/ping', requirePartnerAuth, handlePartnerLivePing);

/**
 * @route   POST /api/v1/partner/live-ping
 * @desc    Live Ping alias for Delivery Partner mobile clients
 */
router.post('/live-ping', requirePartnerAuth, handlePartnerLivePing);

/**
 * @route   POST /api/v1/partner/heartbeat
 * @desc    Heartbeat alias for background delivery tracking
 */
router.post('/heartbeat', requirePartnerAuth, handlePartnerLivePing);

/**
 * @route   PUT /api/v1/partner/me/location
 * @desc    Live GPS location update matching Mobile App / Admin specification
 */
router.put('/me/location', requirePartnerAuth, handlePartnerLivePing);

export default router;
