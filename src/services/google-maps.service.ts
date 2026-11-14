import axios from 'axios';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { TransportMode } from '../types';
import { calculateHaversineDistance, calculateTravelEtaSeconds } from '../utils/geo.utils';

export interface RouteCalculationResult {
  distanceMeters: number;
  durationSeconds: number;
  source: 'google_maps' | 'haversine_fallback';
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  formattedAddress: string;
}

class GoogleMapsService {
  private apiKey: string;

  constructor() {
    this.apiKey = env.GOOGLE_MAPS_API_KEY;
  }

  /**
   * Calculate distance and ETA between two coordinates
   * Uses Google Maps Distance Matrix API with automatic fallback to Haversine
   */
  async calculateDistanceAndDuration(
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number,
    mode: TransportMode = 'cycle'
  ): Promise<RouteCalculationResult> {
    // 1. Try Google Maps API if API Key is configured and not in test environment
    if (this.apiKey && process.env.NODE_ENV !== 'test') {
      try {
        const googleTravelMode = mode === 'cycle' ? 'bicycling' : 'walking';
        const response = await axios.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
          params: {
            origins: `${originLat},${originLng}`,
            destinations: `${destLat},${destLng}`,
            mode: googleTravelMode,
            key: this.apiKey,
          },
          timeout: 4000,
        });

        if (response.data.status === 'OK' && response.data.rows?.[0]?.elements?.[0]?.status === 'OK') {
          const element = response.data.rows[0].elements[0];
          return {
            distanceMeters: element.distance.value,
            durationSeconds: element.duration.value,
            source: 'google_maps',
          };
        }

        // If Google Maps returned REQUEST_DENIED or billing pending, log once and proceed to fallback
        logger.debug(
          `Google Maps API status: ${response.data.status || 'NO_ELEMENT'}. Using Haversine mathematical fallback.`
        );
      } catch (err: any) {
        logger.debug(`Google Maps API call notice: ${err.message}. Using Haversine mathematical fallback.`);
      }
    }

    // 2. High-availability zero-downtime mathematical fallback (Instant & Free)
    const distanceMeters = calculateHaversineDistance(originLat, originLng, destLat, destLng);
    const durationSeconds = calculateTravelEtaSeconds(distanceMeters, mode);

    return {
      distanceMeters,
      durationSeconds,
      source: 'haversine_fallback',
    };
  }

  /**
   * Geocode an address to latitude and longitude
   */
  async geocode(address: string): Promise<GeocodeResult | null> {
    if (!this.apiKey || process.env.NODE_ENV === 'test') {
      return null;
    }

    try {
      const response = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
        params: {
          address,
          key: this.apiKey,
        },
        timeout: 4000,
      });

      if (response.data.status === 'OK' && response.data.results?.[0]) {
        const loc = response.data.results[0].geometry.location;
        return {
          latitude: loc.lat,
          longitude: loc.lng,
          formattedAddress: response.data.results[0].formatted_address,
        };
      }
    } catch (err: any) {
      logger.debug(`Geocoding error: ${err.message}`);
    }

    return null;
  }
}

export const googleMapsService = new GoogleMapsService();
