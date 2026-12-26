import { Collections } from './collections';
import { Module } from '@nestjs/common';
import { ScrapingModule } from '@modules/scraping/scraping.module';
import { EntityMatchingService } from './entity-matching.service';
import { IntelligenceController } from './intelligence.controller';
import { ScanManagementService } from './scan-management.service';
import { SourceTrackingService } from './source-tracking.service';

@Module({
  imports: [ScrapingModule],
  controllers: [Collections, IntelligenceController],
  providers: [
    ScanManagementService,
    EntityMatchingService,
    SourceTrackingService,
  ],
  exports: [
    ScanManagementService,
    EntityMatchingService,
    SourceTrackingService,
  ],
})
export class IntelligenceModule {}
