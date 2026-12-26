import { Injectable } from '@nestjs/common';
import axios from 'axios';

@Injectable()
export class PlacesProviderService {
  async search(
    query: string,
    language: string,
    limit: number,
    reserve: () => Promise<void>,
    excluded: ReadonlySet<string> = new Set(),
  ) {
    const key = process.env.GOOGLE_MAPS_API_KEY;
    if (!key) throw Error('Places API key missing');
    const ids = new Set<string>();
    let pageToken: string | undefined;
    do {
      await reserve();
      const { data } = await axios.post<{
        places?: { id: string }[];
        nextPageToken?: string;
      }>(
        'https://places.googleapis.com/v1/places:searchText',
        {
          textQuery: query,
          languageCode: language,
          pageSize: Math.min(20, limit),
          pageToken,
        },
        {
          headers: {
            'X-Goog-Api-Key': key,
            'X-Goog-FieldMask': 'places.id,nextPageToken',
          },
          timeout: 12000,
          maxRedirects: 0,
        },
      );
      for (const p of data.places ?? [])
        if (p.id && p.id.length <= 191 && !excluded.has(p.id)) ids.add(p.id);
      pageToken = data.nextPageToken;
    } while (pageToken && ids.size < limit);
    return [...ids].slice(0, limit).map((placeId) => ({ placeId }));
  }
}
