import { Injectable } from '@nestjs/common';
import { SourceType } from '@prisma/client';
import * as cheerio from 'cheerio';
import type {
  CrawledPageResult,
  DiscoveredSocialLink,
  ExtractedBusinessBundle,
  ExtractedFieldCandidate,
} from '@shared/contracts/scraper.contracts';
import {
  normalizeEmail,
  normalizePhoneDigits,
} from '@shared/utilities/normalizers.util';

@Injectable()
export class ContentExtractorService {
  private readonly bengaliRegex = /[\u0980-\u09FF]/g;

  private sanitizeEnglishOnly(text: string): string {
    return text.replace(this.bengaliRegex, '').replace(/\s+/g, ' ').trim();
  }

  private hasOnlyNonEnglishText(text: string): boolean {
    const cleaned = this.sanitizeEnglishOnly(text);
    return cleaned.length === 0;
  }

  private detectTechStack(html: string, $: cheerio.CheerioAPI): string[] {
    const stack = new Set<string>();
    const generator = ($('meta[name="generator"]').attr('content') || '').toLowerCase();
    const lowerHtml = html.toLowerCase();

    if (generator.includes('wordpress') || lowerHtml.includes('wp-content/') || lowerHtml.includes('wp-includes/')) {
      stack.add('WordPress');
    }
    if (lowerHtml.includes('cdn.shopify.com') || lowerHtml.includes('shopify.theme')) {
      stack.add('Shopify');
    }
    if (lowerHtml.includes('wixstatic.com') || generator.includes('wix.com')) {
      stack.add('Wix');
    }
    if (lowerHtml.includes('squarespace.com') || lowerHtml.includes('static1.squarespace.com')) {
      stack.add('Squarespace');
    }
    if (lowerHtml.includes('webflow.com') || generator.includes('webflow')) {
      stack.add('Webflow');
    }
    if (lowerHtml.includes('/_next/static') || lowerHtml.includes('__next_data__')) {
      stack.add('Next.js');
    }
    if (lowerHtml.includes('data-reactroot') || lowerHtml.includes('react-dom')) {
      stack.add('React');
    }
    if (lowerHtml.includes('window.__nuxt__') || lowerHtml.includes('/_nuxt/')) {
      stack.add('Nuxt.js');
    }
    if (generator.includes('drupal') || lowerHtml.includes('/sites/default/files')) {
      stack.add('Drupal');
    }
    if (generator.includes('joomla')) {
      stack.add('Joomla');
    }
    if (generator.includes('ghost')) {
      stack.add('Ghost');
    }
    if (lowerHtml.includes('laravel') || lowerHtml.includes('csrf-token')) {
      stack.add('Laravel');
    }

    return Array.from(stack);
  }

  extractFromPages(
    pages: CrawledPageResult[],
    socials: DiscoveredSocialLink[],
  ): ExtractedBusinessBundle {
    const bundle: ExtractedBusinessBundle = {
      techStack: [],
      emails: [],
      phones: [],
      addresses: [],
      products: [],
      services: [],
      people: [],
      hours: [],
      socials,
      fields: [],
    };

    const seenEmails = new Set<string>();
    const seenPhones = new Set<string>();
    const seenProducts = new Set<string>();
    const seenServices = new Set<string>();
    const seenPeople = new Set<string>();

    for (const page of pages) {
      const $ = cheerio.load(page.html);

      // 1. JSON-LD Schema.org parsing
      $('script[type="application/ld+json"]').each((_, el) => {
        const raw = $(el).html();
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw) as unknown;
          const nodes = Array.isArray(parsed) ? parsed : [parsed];
          for (const node of nodes) {
            this.consumeJsonLdNode(node as Record<string, unknown>, page, bundle, {
              seenEmails,
              seenPhones,
              seenProducts,
              seenServices,
            });
          }
        } catch {
          // Ignore invalid JSON-LD blocks
        }
      });

      // 2. Homepage metadata & tech stack detection
      if (page.pageType === 'homepage') {
        const detectedStack = this.detectTechStack(page.html, $);
        for (const tech of detectedStack) {
          if (!bundle.techStack?.includes(tech)) {
            bundle.techStack?.push(tech);
            bundle.fields.push({
              category: 'TECH_STACK',
              fieldKey: 'platform',
              fieldValue: tech,
              confidenceScore: 90,
              sourceType: SourceType.OFFICIAL_WEBSITE,
              sourceUrl: page.finalUrl,
              sourceTitle: page.title,
            });
          }
        }
        const ogTitle = $('meta[property="og:site_name"]').attr('content') ||
          $('meta[property="og:title"]').attr('content') ||
          page.title;
        if (ogTitle && !bundle.companyName) {
          bundle.companyName = ogTitle.split('|')[0].split('—')[0].trim().slice(0, 150);
          bundle.fields.push({
            category: 'COMPANY',
            fieldKey: 'name',
            fieldValue: bundle.companyName,
            confidenceScore: 78,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            sourceTitle: page.title,
            conflictGroupKey: 'company.name',
          });
        }

        const metaDesc =
          $('meta[name="description"]').attr('content') ||
          $('meta[property="og:description"]').attr('content');
        if (metaDesc && !bundle.description) {
          bundle.description = metaDesc.trim().slice(0, 2000);
          bundle.fields.push({
            category: 'COMPANY',
            fieldKey: 'description',
            fieldValue: bundle.description,
            confidenceScore: 75,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            sourceTitle: page.title,
            conflictGroupKey: 'company.description',
          });
        }
      }

      // 3. Mailto & Tel links + regex fallback on visible text
      $('a[href^="mailto:"]').each((_, el) => {
        const raw = ($(el).attr('href') || '').replace(/^mailto:/i, '').split('?')[0];
        const email = normalizeEmail(raw);
        if (email && !seenEmails.has(email)) {
          seenEmails.add(email);
          bundle.emails.push({ value: email, sourceUrl: page.finalUrl });
          bundle.fields.push({
            category: 'CONTACT',
            fieldKey: 'email',
            fieldValue: email,
            normalizedValue: email,
            confidenceScore: 85,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            sourceTitle: page.title,
            conflictGroupKey: 'contact.email',
          });
        }
      });

      $('a[href^="tel:"]').each((_, el) => {
        const raw = ($(el).attr('href') || '').replace(/^tel:/i, '').trim();
        const digits = normalizePhoneDigits(raw);
        if (digits && !seenPhones.has(digits)) {
          seenPhones.add(digits);
          bundle.phones.push({ value: raw, sourceUrl: page.finalUrl });
          bundle.fields.push({
            category: 'CONTACT',
            fieldKey: 'phone',
            fieldValue: raw,
            normalizedValue: digits,
            confidenceScore: 85,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            sourceTitle: page.title,
            conflictGroupKey: 'contact.phone',
          });
        }
      });

      const emailMatches = page.textContent.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
      for (const m of emailMatches.slice(0, 5)) {
        const email = normalizeEmail(m);
        if (email && !seenEmails.has(email) && !email.endsWith('.png') && !email.endsWith('.jpg')) {
          seenEmails.add(email);
          bundle.emails.push({ value: email, sourceUrl: page.finalUrl });
          bundle.fields.push({
            category: 'CONTACT',
            fieldKey: 'email',
            fieldValue: email,
            normalizedValue: email,
            confidenceScore: 70,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            sourceTitle: page.title,
            conflictGroupKey: 'contact.email',
          });
        }
      }

      // 4. Products & Services headings on relevant pages
      if (page.pageType === 'services' || page.pageType === 'products') {
        $('h2, h3').each((_, el) => {
          const text = $(el).text().replace(/\s+/g, ' ').trim();
          if (text.length < 3 || text.length > 100) return;
          const lower = text.toLowerCase();
          if (/^(home|about|contact|menu|privacy|terms|faq)/.test(lower)) return;

          if (page.pageType === 'products' && !seenProducts.has(lower) && bundle.products.length < 25) {
            seenProducts.add(lower);
            bundle.products.push({ name: text, sourceUrl: page.finalUrl });
            bundle.fields.push({
              category: 'PRODUCT',
              fieldKey: 'product_name',
              fieldValue: text,
              confidenceScore: 65,
              sourceType: SourceType.OFFICIAL_WEBSITE,
              sourceUrl: page.finalUrl,
              sourceTitle: page.title,
            });
          } else if (page.pageType === 'services' && !seenServices.has(lower) && bundle.services.length < 25) {
            seenServices.add(lower);
            bundle.services.push({ name: text, sourceUrl: page.finalUrl });
            bundle.fields.push({
              category: 'SERVICE',
              fieldKey: 'service_name',
              fieldValue: text,
              confidenceScore: 65,
              sourceType: SourceType.OFFICIAL_WEBSITE,
              sourceUrl: page.finalUrl,
              sourceTitle: page.title,
            });
          }
        });
      }

      // 5. Public leadership/team extraction on team pages
      if (page.pageType === 'team') {
        $('h3, h4').each((_, el) => {
          const fullName = $(el).text().replace(/\s+/g, ' ').trim();
          if (
            fullName.length >= 4 &&
            fullName.length <= 60 &&
            /^[A-Z][a-z]+(\s+[A-Z][a-z.'-]+){1,3}$/.test(fullName) &&
            !seenPeople.has(fullName.toLowerCase()) &&
            bundle.people.length < 15
          ) {
            seenPeople.add(fullName.toLowerCase());
            const designation = $(el).next('p, span, div').text().replace(/\s+/g, ' ').trim().slice(0, 120);
            bundle.people.push({
              fullName,
              designation: designation || undefined,
              sourceUrl: page.finalUrl,
            });
            bundle.fields.push({
              category: 'PEOPLE',
              fieldKey: 'person',
              fieldValue: designation ? `${fullName} — ${designation}` : fullName,
              confidenceScore: 60,
              sourceType: SourceType.OFFICIAL_WEBSITE,
              sourceUrl: page.finalUrl,
              sourceTitle: page.title,
            });
          }
        });
      }
    }

    for (const s of socials) {
      bundle.fields.push({
        category: 'SOCIAL',
        fieldKey: s.platform.toLowerCase(),
        fieldValue: s.profileUrl,
        confidenceScore: 85,
        sourceType: SourceType.OFFICIAL_WEBSITE,
        sourceUrl: s.sourceUrl,
      });
    }

    // Enforce UK English-only output (strip any Bengali characters)
    if (bundle.companyName) {
      const cleanName = this.sanitizeEnglishOnly(bundle.companyName);
      bundle.companyName = cleanName || undefined;
    }
    if (bundle.description) {
      const cleanDesc = this.sanitizeEnglishOnly(bundle.description);
      bundle.description = cleanDesc || undefined;
    }
    bundle.products = bundle.products
      .map((p) => ({ ...p, name: this.sanitizeEnglishOnly(p.name) }))
      .filter((p) => p.name.length > 0);
    bundle.services = bundle.services
      .map((s) => ({ ...s, name: this.sanitizeEnglishOnly(s.name) }))
      .filter((s) => s.name.length > 0);
    bundle.fields = bundle.fields
      .map((f) => ({ ...f, fieldValue: this.sanitizeEnglishOnly(f.fieldValue) }))
      .filter((f) => !this.hasOnlyNonEnglishText(f.fieldValue));

    return bundle;
  }

  private consumeJsonLdNode(
    node: Record<string, unknown>,
    page: CrawledPageResult,
    bundle: ExtractedBusinessBundle,
    sets: {
      seenEmails: Set<string>;
      seenPhones: Set<string>;
      seenProducts: Set<string>;
      seenServices: Set<string>;
    },
  ) {
    if (!node || typeof node !== 'object') return;

    const rawType = String(node['@type'] || '');
    if (/(Organization|LocalBusiness|Restaurant|Store|MedicalClinic)/i.test(rawType)) {
      if (typeof node.name === 'string' && !bundle.companyName) {
        bundle.companyName = node.name.trim();
        bundle.fields.push({
          category: 'COMPANY',
          fieldKey: 'name',
          fieldValue: bundle.companyName,
          confidenceScore: 90,
          sourceType: SourceType.OFFICIAL_WEBSITE,
          sourceUrl: page.finalUrl,
          sourceTitle: page.title,
          conflictGroupKey: 'company.name',
        });
      }
      if (typeof node.description === 'string' && !bundle.description) {
        bundle.description = node.description.trim().slice(0, 2000);
      }
      if (typeof node.email === 'string') {
        const email = normalizeEmail(node.email);
        if (email && !sets.seenEmails.has(email)) {
          sets.seenEmails.add(email);
          bundle.emails.push({ value: email, sourceUrl: page.finalUrl });
        }
      }
      if (typeof node.telephone === 'string') {
        const digits = normalizePhoneDigits(node.telephone);
        if (digits && !sets.seenPhones.has(digits)) {
          sets.seenPhones.add(digits);
          bundle.phones.push({ value: node.telephone.trim(), sourceUrl: page.finalUrl });
        }
      }
      if (node.address && typeof node.address === 'object') {
        const addr = node.address as Record<string, unknown>;
        const street = [addr.streetAddress, addr.addressLocality, addr.addressCountry]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .join(', ');
        if (street) {
          bundle.addresses.push({
            value: street,
            city: typeof addr.addressLocality === 'string' ? addr.addressLocality : undefined,
            country: typeof addr.addressCountry === 'string' ? addr.addressCountry : undefined,
            sourceUrl: page.finalUrl,
          });
          bundle.fields.push({
            category: 'LOCATION',
            fieldKey: 'address',
            fieldValue: street,
            confidenceScore: 88,
            sourceType: SourceType.OFFICIAL_WEBSITE,
            sourceUrl: page.finalUrl,
            conflictGroupKey: 'location.address',
          });
        }
      }
    }

    if (/Product/i.test(rawType) && typeof node.name === 'string') {
      const key = node.name.trim().toLowerCase();
      if (!sets.seenProducts.has(key) && bundle.products.length < 25) {
        sets.seenProducts.add(key);
        bundle.products.push({
          name: node.name.trim(),
          description: typeof node.description === 'string' ? node.description.slice(0, 500) : undefined,
          sourceUrl: page.finalUrl,
        });
      }
    }

    if (/Service/i.test(rawType) && typeof node.name === 'string') {
      const key = node.name.trim().toLowerCase();
      if (!sets.seenServices.has(key) && bundle.services.length < 25) {
        sets.seenServices.add(key);
        bundle.services.push({
          name: node.name.trim(),
          description: typeof node.description === 'string' ? node.description.slice(0, 500) : undefined,
          sourceUrl: page.finalUrl,
        });
      }
    }
  }
}
