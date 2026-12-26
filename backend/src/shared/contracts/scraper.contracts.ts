import { SocialPlatform, SourceType } from '@prisma/client';

export type ResolvedLinkType = 'GOOGLE_MAPS' | 'OFFICIAL_WEBSITE' | 'SOCIAL_PROFILE';

export interface UrlResolutionResult {
  originalUrl: string;
  resolvedUrl: string;
  linkType: ResolvedLinkType;
  canonicalDomain: string;
  placeId?: string;
  lat?: number;
  lng?: number;
  businessQuery?: string;
  warnings: string[];
}

export interface PlacesDetailsResult {
  placeId: string;
  name: string;
  formattedAddress?: string;
  city?: string;
  country?: string;
  lat?: number;
  lng?: number;
  primaryType?: string;
  websiteUri?: string;
  phoneNumber?: string;
  googleMapsUri?: string;
  plusCode?: string;
  rating?: number;
  userRatingCount?: number;
  openingHours?: string[];
  reviews?: Array<{
    authorName: string;
    rating: number;
    text: string;
    publishTime?: string;
  }>;
  attribution: string;
  rawMetadata?: Record<string, unknown>;
}

export interface CrawledPageResult {
  url: string;
  finalUrl: string;
  pageType: string;
  title: string;
  httpStatus: number;
  depth: number;
  engineUsed: 'cheerio' | 'playwright';
  html: string;
  textContent: string;
  byteLength: number;
  contentHash: string;
}

export interface DiscoveredSocialLink {
  platform: SocialPlatform;
  profileUrl: string;
  handle?: string;
  sourceUrl: string;
}

export interface ExtractedFieldCandidate {
  category: string;
  fieldKey: string;
  fieldValue: string;
  normalizedValue?: string;
  confidenceScore: number;
  sourceType: SourceType;
  sourceUrl: string;
  sourceTitle?: string;
  conflictGroupKey?: string;
}

export interface ExtractedBusinessBundle {
  companyName?: string;
  description?: string;
  foundingYear?: string;
  techStack?: string[];
  emails: Array<{ value: string; sourceUrl: string }>;
  phones: Array<{ value: string; sourceUrl: string }>;
  addresses: Array<{ value: string; city?: string; country?: string; sourceUrl: string }>;
  products: Array<{ name: string; description?: string; priceText?: string; sourceUrl: string }>;
  services: Array<{ name: string; description?: string; sourceUrl: string }>;
  people: Array<{ fullName: string; designation?: string; sourceUrl: string }>;
  hours: Array<{ dayOfWeek: string; rawText: string; sourceUrl: string }>;
  socials: DiscoveredSocialLink[];
  fields: ExtractedFieldCandidate[];
}

export interface ScrapeExecutionPayload {
  scrapeJobId: string;
  businessId?: string;
  submissionId?: string;
  triggeredById: string;
  targetUrl: string;
  websiteUrl?: string;
  maxPages: number;
  maxDepth: number;
}
