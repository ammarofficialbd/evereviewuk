import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimItem {
  place_id?: number | string;
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: NominatimAddress;
}

@Injectable()
export class NominatimGeocoderClient {
  private readonly logger = new Logger(NominatimGeocoderClient.name);
  private readonly headers = {
    'User-Agent': 'EvereviewCommunityDirectory/1.0 (contact@evereview.app)',
    'Accept-Language': 'en',
    Accept: 'application/json',
  };

  private extractCity(addr?: NominatimAddress): string {
    if (!addr) return '';
    return (
      addr.city ||
      addr.town ||
      addr.village ||
      addr.municipality ||
      addr.county ||
      addr.state ||
      ''
    );
  }

  async searchSuggestions(queryText: string) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&q=${encodeURIComponent(
        queryText.slice(0, 200),
      )}`;
      const { data } = await axios.get<NominatimItem[]>(url, {
        headers: this.headers,
        timeout: 8000,
      });
      if (!Array.isArray(data)) return [];
      return data
        .filter((item) => item.lat && item.lon && item.display_name)
        .map((item) => ({
          placeId: String(item.place_id || `${item.lat},${item.lon}`),
          displayName: String(item.display_name || ''),
          city: this.extractCity(item.address),
          country: item.address?.country || '',
          lat: Number(item.lat),
          lng: Number(item.lon),
        }));
    } catch (err) {
      this.logger.warn(`Nominatim search failed: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  }

  async reverseGeocode(lat: number, lng: number) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${lat}&lon=${lng}`;
      const { data } = await axios.get<NominatimItem>(url, {
        headers: this.headers,
        timeout: 8000,
      });
      if (!data?.display_name) return null;
      return {
        placeId: String(data.place_id || ''),
        formattedAddress: String(data.display_name),
        city: this.extractCity(data.address),
        country: data.address?.country || '',
        lat,
        lng,
      };
    } catch (err) {
      this.logger.warn(`Nominatim reverse failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
