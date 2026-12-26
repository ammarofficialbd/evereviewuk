import { Global, Module } from '@nestjs/common';
import { PlacesApiClient } from './places-api.client';
import { NominatimGeocoderClient } from './nominatim-geocoder.client';

@Global()
@Module({
  providers: [PlacesApiClient, NominatimGeocoderClient],
  exports: [PlacesApiClient, NominatimGeocoderClient],
})
export class ExternalApisModule {}
