import axios from 'axios';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { TransportMode } from '../types';
import { calculateHaversineDistance, calculateTravelEtaSeconds } from '../utils/geo.utils';

export interface RouteCalculationResult {
  distanceMeters: number;
  durationSeconds: number;
  source: 'mappls' | 'google_maps' | 'haversine_fallback';
}

export interface GeocodeResult {
  latitude: number;
  longitude: number;
  formattedAddress: string;
}

class LocationAndMapsService {
  private googleApiKey: string;
  private mapplsKey: string;
  private mapplsSecret: string;
  private mapplsToken: string | null = null;
  private mapplsTokenExpiry = 0;

  constructor() {
    this.googleApiKey = env.GOOGLE_MAPS_API_KEY;
    this.mapplsKey = env.MAPPLS_API_KEY;
    this.mapplsSecret = env.MAPPLS_CLIENT_SECRET;
  }

  /**
   * Fetch or refresh Mappls OAuth token if client secret is provided
   */
  private async getMapplsToken(): Promise<string | null> {
    if (!this.mapplsKey || !this.mapplsSecret) return null;
    if (this.mapplsToken && Date.now() < this.mapplsTokenExpiry) {
      return this.mapplsToken;
    }

    try {
      const res = await axios.post(
        'https://outpost.mappls.com/api/security/oauth/token',
        `grant_type=client_credentials&client_id=${encodeURIComponent(this.mapplsKey)}&client_secret=${encodeURIComponent(this.mapplsSecret)}`,
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 4000 }
      );
      if (res.data?.access_token) {
        this.mapplsToken = res.data.access_token;
        this.mapplsTokenExpiry = Date.now() + (res.data.expires_in - 60) * 1000;
        return this.mapplsToken;
      }
    } catch (err: any) {
      logger.debug(`Mappls OAuth token error: ${err.message}`);
    }
    return null;
  }

  /**
   * Calculate distance and ETA with Mappls -> Google Maps -> Haversine fallback
   */
  async calculateDistanceAndDuration(
    originLat: number,
    originLng: number,
    destLat: number,
    destLng: number,
    mode: TransportMode = 'cycle'
  ): Promise<RouteCalculationResult> {
    // 1. Try Mappls (MapmyIndia) if configured
    if (this.mapplsKey && process.env.NODE_ENV !== 'test') {
      try {
        const mapplsProfile = mode === 'cycle' ? 'biking' : 'walking';
        // Try REST key direct endpoint
        const res = await axios.get(
          `https://apis.mappls.com/advancedmaps/v1/${this.mapplsKey}/distance_matrix/${mapplsProfile}/${originLng},${originLat};${destLng},${destLat}`,
          { timeout: 3500 }
        );

        if (res.data?.responseCode === 200 && res.data?.results?.distances?.[0]?.[1] !== undefined) {
          const distanceMeters = res.data.results.distances[0][1];
          const durationSeconds = res.data.results.durations?.[0]?.[1] || calculateTravelEtaSeconds(distanceMeters, mode);
          return {
            distanceMeters,
            durationSeconds,
            source: 'mappls',
          };
        }
      } catch (err: any) {
        logger.debug(`Mappls distance matrix fallback: ${err.message}`);
      }
    }

    // 2. Try Google Maps if configured
    if (this.googleApiKey && process.env.NODE_ENV !== 'test') {
      try {
        const googleTravelMode = mode === 'cycle' ? 'bicycling' : 'walking';
        const response = await axios.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
          params: {
            origins: `${originLat},${originLng}`,
            destinations: `${destLat},${destLng}`,
            mode: googleTravelMode,
            key: this.googleApiKey,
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
      } catch (err: any) {
        logger.debug(`Google Maps API fallback: ${err.message}`);
      }
    }

    // 3. High-availability zero-downtime mathematical fallback (Instant & 100% Free)
    const distanceMeters = calculateHaversineDistance(originLat, originLng, destLat, destLng);
    const durationSeconds = calculateTravelEtaSeconds(distanceMeters, mode);

    return {
      distanceMeters,
      durationSeconds,
      source: 'haversine_fallback',
    };
  }

  /**
   * Geocode an address to coordinates
   */
  async geocode(address: string): Promise<GeocodeResult | null> {
    if (process.env.NODE_ENV === 'test') {
      return null;
    }

    // 1. Try Mappls geocoding
    if (this.mapplsKey) {
      try {
        const res = await axios.get(`https://apis.mappls.com/advancedmaps/v1/${this.mapplsKey}/geo_code`, {
          params: { addr: address },
          timeout: 3500,
        });
        if (res.data?.copResults && res.data.copResults.length > 0) {
          const first = res.data.copResults[0];
          return {
            latitude: parseFloat(first.latitude),
            longitude: parseFloat(first.longitude),
            formattedAddress: first.formattedAddress || address,
          };
        }
      } catch (err: any) {
        logger.debug(`Mappls geocode fallback: ${err.message}`);
      }
    }

    // 2. Try Google Maps geocoding
    if (this.googleApiKey) {
      try {
        const response = await axios.get('https://maps.googleapis.com/maps/api/geocode/json', {
          params: {
            address,
            key: this.googleApiKey,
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
        logger.debug(`Google Maps geocode fallback: ${err.message}`);
      }
    }

    return null;
  }
}

export const googleMapsService = new LocationAndMapsService();
export const locationService = googleMapsService;
