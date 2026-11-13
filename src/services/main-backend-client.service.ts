import axios from 'axios';
import { env } from '../config/env';
import { logger } from '../config/logger';

export class MainBackendClientService {
  /**
   * Forward partner real-time location ping to Telemetry Sub-Backend (Port 8001)
   */
  async streamLocationPing(payload: {
    partnerId: string;
    latitude: number;
    longitude: number;
    role: 'partner';
    speedMps?: number;
    batteryLevel?: number;
    isCharging?: boolean;
    transportMode?: string;
  }): Promise<void> {
    try {
      if (!env.TELEMETRY_SUB_BACKEND_URL) return;

      await axios.post(
        `${env.TELEMETRY_SUB_BACKEND_URL}/api/v1/internal/locations/stream`,
        {
          userId: payload.partnerId,
          role: 'partner',
          latitude: payload.latitude,
          longitude: payload.longitude,
          speedMps: payload.speedMps || 0,
          batteryLevel: payload.batteryLevel,
          isCharging: payload.isCharging,
          transportMode: payload.transportMode,
          timestamp: new Date().toISOString(),
        },
        {
          headers: {
            'x-admin-sub-backend-secret': env.ADMIN_SUB_BACKEND_SECRET,
            'Content-Type': 'application/json',
          },
          timeout: 2000,
        }
      );
    } catch (err: any) {
      // Non-blocking telemetry forwarding: warn but do not throw
      logger.debug(`Telemetry stream notification non-critical error: ${err.message}`);
    }
  }

  /**
   * Notify Main Backend of critical emergency or status
   */
  async notifyMainBackend(endpoint: string, data: any): Promise<void> {
    try {
      if (!env.MAIN_BACKEND_URL) return;

      await axios.post(`${env.MAIN_BACKEND_URL}${endpoint}`, data, {
        headers: {
          'x-admin-sub-backend-secret': env.ADMIN_SUB_BACKEND_SECRET,
        },
        timeout: 3000,
      });
    } catch (err: any) {
      logger.warn(`Could not notify main backend at ${endpoint}: ${err.message}`);
    }
  }
}

export const mainBackendClient = new MainBackendClientService();

