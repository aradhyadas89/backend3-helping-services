import { getPartnerTelemetryModel, IPartnerTelemetry } from '../models/PartnerTelemetry';
import { getPartnerModel } from '../models/Partner';
import { logger } from '../config/logger';

export class TelemetryService {
  /**
   * Record App Open or Foreground Lifecycle Event
   */
  async recordAppEvent(input: {
    partnerId: string;
    eventType: 'app_open' | 'app_background' | 'app_close' | 'location_ping' | 'duty_toggle';
    isOnline?: boolean;
    batteryPercentage: number;
    isCharging?: boolean;
    appState?: 'foreground' | 'background' | 'closed';
    latitude?: number;
    longitude?: number;
    deviceOs?: string;
  }): Promise<IPartnerTelemetry> {
    const Partner = getPartnerModel();
    const Telemetry = getPartnerTelemetryModel();

    // Check partner current state
    const partner = await Partner.findOne({ partnerId: input.partnerId });
    const isOnline = input.isOnline !== undefined ? input.isOnline : (partner?.isOnline ?? false);

    const telemetry = await Telemetry.create({
      partnerId: input.partnerId,
      eventType: input.eventType,
      isOnline,
      batteryPercentage: input.batteryPercentage,
      isCharging: input.isCharging ?? false,
      appState: input.appState || 'foreground',
      latitude: input.latitude,
      longitude: input.longitude,
      location:
        input.latitude !== undefined && input.longitude !== undefined
          ? {
              type: 'Point',
              coordinates: [input.longitude, input.latitude],
            }
          : undefined,
      deviceOs: input.deviceOs,
      timestamp: new Date(),
    });

    // Update partner snapshot
    if (partner) {
      partner.lastAppOpen = new Date();
      partner.lastBatteryPercentage = input.batteryPercentage;
      partner.lastBatteryCharging = input.isCharging ?? false;
      partner.appState = input.appState || 'foreground';
      if (input.latitude !== undefined && input.longitude !== undefined) {
        partner.latitude = input.latitude;
        partner.longitude = input.longitude;
        partner.currentLocation = {
          type: 'Point',
          coordinates: [input.longitude, input.latitude],
        };
        partner.lastLocationUpdate = new Date();
      }
      await partner.save();
    }

    logger.debug(`[TELEMETRY] Partner ${input.partnerId} - ${input.eventType} (Online: ${isOnline}, Battery: ${input.batteryPercentage}%)`);
    return telemetry;
  }

  /**
   * Record Live GPS & Heartbeat Ping
   */
  async recordLivePing(input: {
    partnerId: string;
    latitude: number;
    longitude: number;
    batteryPercentage?: number;
    isCharging?: boolean;
    appState?: 'foreground' | 'background' | 'closed';
    speedMps?: number;
    heading?: number;
    accuracy?: number;
    deviceOs?: string;
    activeOrderId?: string | null;
  }): Promise<IPartnerTelemetry> {
    return this.recordAppEvent({
      partnerId: input.partnerId,
      eventType: 'location_ping',
      isOnline: true,
      batteryPercentage: input.batteryPercentage ?? 100,
      isCharging: input.isCharging ?? false,
      appState: input.appState || 'foreground',
      latitude: input.latitude,
      longitude: input.longitude,
      deviceOs: input.deviceOs,
    });
  }

  /**
   * Query partner app sessions & telemetry history
   */
  async getPartnerTelemetryHistory(partnerId: string, limit = 50): Promise<IPartnerTelemetry[]> {
    const Telemetry = getPartnerTelemetryModel();
    return Telemetry.find({ partnerId }).sort({ timestamp: -1 }).limit(limit);
  }
}

export const telemetryService = new TelemetryService();
