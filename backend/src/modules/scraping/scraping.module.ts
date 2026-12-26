import { Module } from '@nestjs/common';
import { ContentExtractorService } from './content-extractor.service';
import { CrawlPolicyService } from './crawl-policy.service';
import { PlacesProviderService } from './places-provider.service';
import { SocialDiscoveryService } from './social-discovery.service';
import { UrlResolverService } from './url-resolver.service';
import { WebsiteCrawlerService } from './website-crawler.service';

@Module({
  providers: [
    UrlResolverService,
    PlacesProviderService,
    CrawlPolicyService,
    WebsiteCrawlerService,
    SocialDiscoveryService,
    ContentExtractorService,
  ],
  exports: [
    UrlResolverService,
    PlacesProviderService,
    CrawlPolicyService,
    WebsiteCrawlerService,
    SocialDiscoveryService,
    ContentExtractorService,
  ],
})
export class ScrapingModule {}
