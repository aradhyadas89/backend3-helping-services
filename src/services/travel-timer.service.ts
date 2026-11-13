import { TransportMode } from '../types';
import { calculateTravelEtaSeconds } from '../utils/geo.utils';

export class TravelTimerService {
  /**
   * Calculate travel ETA in seconds for the given distance and mode
   */
  calculateEta(distanceMeters: number, mode: TransportMode = 'cycle'): number {
    return calculateTravelEtaSeconds(distanceMeters, mode, 60);
  }

  /**
   * Compute mercy extension duration
   * Base 300s (5 mins) + distance-weighted buffer
   */
  calculateMercyExtensionSeconds(remainingDistanceMeters: number, mode: TransportMode = 'cycle'): number {
    const rawSeconds = calculateTravelEtaSeconds(remainingDistanceMeters, mode, 30);
    // Grant between 300 seconds (5 min) and 600 seconds (10 min)
    return Math.min(600, Math.max(300, rawSeconds));
  }
}

export const travelTimerService = new TravelTimerService();

