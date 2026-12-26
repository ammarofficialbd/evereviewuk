import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import type { PlacesDetailsResult } from '@shared/contracts/scraper.contracts';

interface GooglePlaceV1Response {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  primaryTypeDisplayName?: { text?: string };
  primaryType?: string;
  websiteUri?: string;
  internationalPhoneNumber?: string;
  nationalPhoneNumber?: string;
  googleMapsUri?: string;
  plusCode?: { globalCode?: string; compoundCode?: string };
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  reviews?: Array<{
    authorAttribution?: { displayName?: string };
    rating?: number;
    text?: { text?: string };
    publishTime?: string;
  }>;
  addressComponents?: Array<{
    longText?: string;
    types?: string[];
  }>;
}

@Injectable()
export class PlacesApiClient {
  private readonly logger = new Logger(PlacesApiClient.name);

  constructor(private readonly configService: ConfigService) {}

  isConfigured(): boolean {
    const key = this.configService.get<string>('googleMaps.apiKey');
    return Boolean(key && key.trim().length > 10);
  }

  async getPlaceDetails(placeId: string): Promise<PlacesDetailsResult | null> {
    const apiKey = this.configService.get<string>('googleMaps.apiKey')?.trim();
    if (!apiKey || !placeId) {
      return null;
    }

    try {
      const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
      const { data } = await axios.get<GooglePlaceV1Response>(url, {
        timeout: 12000,
        headers: {
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': [
            'id',
            'displayName',
            'formattedAddress',
            'location',
            'primaryType',
            'primaryTypeDisplayName',
            'websiteUri',
            'internationalPhoneNumber',
            'nationalPhoneNumber',
            'googleMapsUri',
            'plusCode',
            'rating',
            'userRatingCount',
            'regularOpeningHours.weekdayDescriptions',
            'reviews',
            'addressComponents',
          ].join(','),
        },
      });

      return this.mapPlaceResponse(data);
    } catch (error) {
      this.logger.warn(
        `Places API lookup failed for ${placeId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async searchPlaceByText(
    textQuery: string,
    lat?: number,
    lng?: number,
  ): Promise<PlacesDetailsResult | null> {
    const apiKey = this.configService.get<string>('googleMaps.apiKey')?.trim();
    if (!apiKey || !textQuery.trim()) {
      return null;
    }

    try {
      const body: Record<string, unknown> = {
        textQuery: textQuery.trim(),
        maxResultCount: 1,
      };
      if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
        body.locationBias = {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: 1500,
          },
        };
      }

      const { data } = await axios.post<{ places?: GooglePlaceV1Response[] }>(
        'https://places.googleapis.com/v1/places:searchText',
        body,
        {
          timeout: 12000,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': [
              'places.id',
              'places.displayName',
              'places.formattedAddress',
              'places.location',
              'places.primaryType',
              'places.primaryTypeDisplayName',
              'places.websiteUri',
              'places.internationalPhoneNumber',
              'places.googleMapsUri',
              'places.plusCode',
              'places.rating',
              'places.userRatingCount',
              'places.regularOpeningHours.weekdayDescriptions',
              'places.reviews',
              'places.addressComponents',
            ].join(','),
          },
        },
      );

      const first = data?.places?.[0];
      return first ? this.mapPlaceResponse(first) : null;
    } catch (error) {
      this.logger.warn(
        `Places API text search failed for "${textQuery}": ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private mapPlaceResponse(place: GooglePlaceV1Response): PlacesDetailsResult {
    const cityComp = place.addressComponents?.find((c) =>
      c.types?.some((t) => t === 'locality' || t === 'administrative_area_level_2'),
    );
    const countryComp = place.addressComponents?.find((c) =>
      c.types?.includes('country'),
    );

    return {
      placeId: place.id || '',
      name: place.displayName?.text || '',
      formattedAddress: place.formattedAddress,
      city: cityComp?.longText,
      country: countryComp?.longText,
      lat: place.location?.latitude,
      lng: place.location?.longitude,
      primaryType: place.primaryTypeDisplayName?.text || place.primaryType,
      websiteUri: place.websiteUri,
      phoneNumber: place.internationalPhoneNumber || place.nationalPhoneNumber,
      googleMapsUri: place.googleMapsUri,
      plusCode: place.plusCode?.compoundCode || place.plusCode?.globalCode,
      rating: place.rating,
      userRatingCount: place.userRatingCount,
      openingHours: place.regularOpeningHours?.weekdayDescriptions,
      reviews: (place.reviews || []).map((r) => ({
        authorName: r.authorAttribution?.displayName || 'Google Reviewer',
        rating: r.rating || 0,
        text: r.text?.text || '',
        publishTime: r.publishTime,
      })),
      attribution: 'Data retrieved via official Google Places API (v1)',
    };
  }
}
