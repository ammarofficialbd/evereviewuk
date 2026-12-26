import {
  checked,
  checkProfiles,
  failure,
  internalLinks,
  sitemapLinks,
  pageProblem,
  locationRank,
  needsBranchCheck,
  priority,
  renderedHtml,
} from './site-checks';
import { mergeContacts, phoneKey } from './business-contacts';
import { verifiedBusinessPage } from './source-resolution';
import * as cheerio from 'cheerio';
import type { Page } from 'playwright';
import { SocialPlatform } from '@prisma/client';
import { extract, site, fields, websiteRoot, type Item } from './sources';
import type { z } from 'zod';

const platforms: Record<string, SocialPlatform> = {
  'facebook.com': 'FACEBOOK',
  'instagram.com': 'INSTAGRAM',
  'linkedin.com': 'LINKEDIN',
  'youtube.com': 'YOUTUBE',
  'tiktok.com': 'TIKTOK',
  'x.com': 'X',
  'twitter.com': 'X',
  'pinterest.com': 'OTHER',
  'threads.net': 'OTHER',
  'vimeo.com': 'OTHER',
};
export function platform(link: string) {
  const host = new URL(link).hostname;
  return Object.entries(platforms).find(
    ([k]) => host === k || host.endsWith('.' + k),
  )?.[1];
}
function clean(v: unknown) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}
function list(v: unknown): any[] {
  return Array.isArray(v) ? v : v ? [v] : [];
}
export function parsePage(html: string, url: string) {
  const $ = cheerio.load(html);
  const nodes = $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((el) => {
      try {
        return list(JSON.parse($(el).text())).flatMap((n) =>
          list(n?.['@graph'] || n),
        );
      } catch {
        return [];
      }
    })
    .filter(Boolean);
  const org =
    nodes.find((n) =>
      /Organization|Business|Company|Store|Restaurant|Hotel|Hospital|MedicalClinic|Physician|Dentist|Pharmacy/.test(
        n['@type'],
      ),
    ) ||
    nodes.find((n) => n['@type'] === 'Service') ||
    {};
  const resolveRef = (v: any) =>
    v?.['@id'] ? (nodes.find((n) => n['@id'] === v['@id']) ?? v) : v;
  const links = $('a[href]')
    .toArray()
    .map((el) => ({ href: $(el).attr('href')!, label: clean($(el).text()) }));
  function absolute(v: unknown) {
    const str = clean(v);
    if (!str || str.startsWith('#') || !URL.canParse(str, url)) return '';
    const target = new URL(str, url);
    target.hash = '';
    return site.safeParse(target.href).data || '';
  }
  const socials: string[] = [],
    photos: string[] = [],
    products: string[] = [],
    services: string[] = [],
    people: string[] = [],
    hours: string[] = [],
    subpages: string[] = [];
  let whatsappAddress: string | undefined;
  for (const { href, label } of [
    ...links,
    ...list(org.sameAs).map((href) => ({ href, label: '' })),
  ]) {
    const dest = absolute(href);
    if (!dest) continue;
    const u = new URL(dest);
    if (
      platform(dest) &&
      u.pathname.length > 1 &&
      !/share|intent|login|\/watch|\/posts?\//i.test(dest)
    )
      socials.push(
        u.pathname === '/profile.php' &&
          /^\d+$/.test(u.searchParams.get('id') || '')
          ? u.origin + u.pathname + '?id=' + u.searchParams.get('id')
          : dest.split('?')[0],
      );
    if (/^(wa\.me|api\.whatsapp\.com)$/.test(u.hostname))
      whatsappAddress = dest.split('&')[0];
    if (u.origin !== new URL(url).origin) continue;
    if (
      /\/(contact|about|our-team|team|services?|what-we-do|our-story|products?|our-services|impressum)([-_/]|$)/i.test(
        u.pathname,
      ) &&
      !u.search
    )
      subpages.push(dest);
    if (
      label.length >= 3 &&
      label.length < 120 &&
      !/terms|conditions|policy|legal|privacy|reviews?|blog|warranty|faq|customer service/i.test(
        label,
      )
    ) {
      if (
        /\b(?:repairs?|installation|maintenance|consultation|replacement|servicing)\b/i.test(
          label,
        ) &&
        !label.includes('?')
      )
        services.push(label);
      if (
        /\/(?:services?|treatments?|specialities|specialties|procedures|departments|therapies)\/[^/]+/i.test(
          u.pathname,
        )
      )
        services.push(label);
      if (
        /\/(products?|collections)\/[^/]+/.test(u.pathname) &&
        !/^all$|^view all|^shop all/i.test(label)
      )
        products.push(label);
      if (
        /\/(appointments?|consultation|repairs?|delivery|bookings?)\b/.test(
          u.pathname,
        )
      )
        services.push(label);
    }
  }
  for (const n of [
    ...nodes,
    ...list(org.makesOffer).map((o) => o?.itemOffered),
    ...list(org.hasOfferCatalog?.itemListElement).map(
      (o) => o?.itemOffered || o,
    ),
  ]) {
    if (n?.['@type'] === 'Product') products.push(n.name);
    if (n?.['@type'] === 'Service') services.push(n.name);
  }
  for (const raw of [
    ...list(org.availableService),
    ...list(org.medicalSpecialty),
  ]) {
    const v = resolveRef(raw);
    const label = clean(v?.name || v);
    if (label && !URL.canParse(label)) services.push(label);
  }
  for (const p of [
    ...list(org.founder),
    ...list(org.employee),
    ...list(org.member),
  ]) {
    if (clean(p?.name))
      people.push([p.name, p.jobTitle].filter(Boolean).join(' | '));
  }
  $(
    '[itemtype$="/Person"],.team-member,.team-card,.consultant-card,.doctor-card',
  ).each((_, el) => {
    const name = clean($(el).find('[itemprop=name],h2,h3,h4').first().text()),
      job = clean(
        $(el)
          .find('[itemprop=jobTitle],.position,.role,.job-title')
          .first()
          .text(),
      );
    if (name && job) people.push(name + ' | ' + job);
  });
  for (const h of list(org.openingHoursSpecification))
    for (const d of list(h?.dayOfWeek))
      if (h.opens && h.closes)
        hours.push(
          String(d).split('/').pop() + ' ' + h.opens + ' - ' + h.closes,
        );
  hours.push(...list(org.openingHours));
  if (/\/(services|our-services|what-we-do)/i.test(new URL(url).pathname))
    $('main h2,main h3').each((_, el) => {
      services.push($(el).text());
    });
  $('h1,h2,h3,h4').each((_, el) => {
    const title = clean($(el).text());
    if (
      /^(?:what we stock|our products|products we sell|our services|services we offer|what we repair|repair services)$/i.test(
        title,
      )
    ) {
      const dest = /stock|product/i.test(title) ? products : services;
      $(el)
        .parent()
        .find('li')
        .each((_, li) => {
          const value = clean($(li).text());
          if (value.length >= 3 && value.length < 192) dest.push(value);
        });
    }
    if (
      /repairs?|servicing|installation|replacement/i.test(title) &&
      title.length < 70 &&
      !/why|terms|warranty|[?]|blog|reviews?|guide|conditions|support|policy|^our |^how /i.test(
        title,
      ) &&
      /repair|service/i.test(new URL(url).pathname)
    )
      services.push(title);
  });
  const logoUrl = absolute(
    resolveRef(org.logo)?.url ||
      resolveRef(org.logo)?.contentUrl ||
      clean(org.logo) ||
      $('img[alt*="logo" i],img[src*="logo" i],.logo img')
        .first()
        .attr('data-src') ||
      $('img[alt*="logo" i],img[src*="logo" i],.logo img')
        .first()
        .attr('src') ||
      $('img[alt*="logo" i],header img').first().attr('src'),
  );
  for (const v of [
    $('meta[property="og:image"]').attr('content'),
    ...list(org.image),
    ...$('main img,article img,.gallery img')
      .toArray()
      .map((el) => $(el).attr('data-src') || $(el).attr('src')),
  ]) {
    const src = absolute(resolveRef(v)?.url || resolveRef(v)?.contentUrl || v);
    if (
      src &&
      src !== logoUrl &&
      !/icon|avatar|pixel|placeholder|logo|\.svg/i.test(src)
    )
      photos.push(src);
  }
  $('style,script,noscript,svg').remove();
  const body = clean($('body').text());
  const description = clean(
    org.description ||
      $('meta[name="description"],meta[property="og:description"]')
        .first()
        .attr('content') ||
      $('main p,article p,[role=main] p,.intro p')
        .toArray()
        .map((el) => clean($(el).text()))
        .find((t) => t.length >= 40 && !/cookies|privacy policy/i.test(t)) ||
      $('main p,article p').first().text(),
  ).slice(0, 4000);
  const primaryEmail = body.match(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,15}\b/i)?.[0];
  const primaryPhone = body
    .match(
      /(?:phone|tel(?:ephone)?|call us|mobile)\s*[:.]?\s*(\+?[\d ()-]{7,24})/i,
    )?.[1]
    ?.trim();
  return {
    subpages,
    values: {
      description,
      logoUrl,
      whatsappAddress,
      primaryEmail,
      primaryPhone,
      photos,
      socials,
      services: [...new Set(services)],
      products: [...new Set(products)],
      people,
      hours,
    },
  };
}
const limits = {
  services: 32,
  products: 32,
  people: 20,
  hours: 14,
  socials: 24,
  photos: 12,
};
export async function enrichSite(
  url: string,
  item: Item,
  reserve: () => Promise<void>,
  page?: Page,
) {
  const policies = new Map();
  const record = (item.record ??= {}),
    evidence = (item.evidence ??= {});
  url = websiteRoot.parse(url);
  record.website = url;
  const originEvidence = evidence.website as
    { source?: string; value?: string } | undefined;
  if (!originEvidence || originEvidence.value !== url)
    evidence.website = { source: url, value: url, at: new Date() };
  const pages = [url],
    seen = new Set<string>();
  const cap = Math.min(
    100,
    Math.max(1, Number(process.env.COLLECTION_MAX_PAGES) || 40),
  );
  const blocked = new Set<string>();
  let attempted = 0;
  let sitemapChecked = false;
  while (pages.length && attempted < cap) {
    if (
      attempted >= 8 &&
      pages.every((link) => locationRank(link, item) === 4)
    ) {
      checked(item, url, 'Stopped after priority pages to conserve requests');
      pages.length = 0;
      break;
    }
    const target = pages.shift()!;
    const host = new URL(target).hostname;
    if (seen.has(target) || blocked.has(host)) continue;
    seen.add(target);
    attempted++;
    let served = target;
    try {
      let extra: ReturnType<typeof parsePage> | undefined;
      const basic = await extract(
        target,
        reserve,
        async (html, actual) => {
          served = actual;
          if (target === url && actual !== url) {
            record.website = websiteRoot.parse(actual);
            evidence.website = {
              source: actual,
              value: record.website,
              at: new Date(),
            };
          }
          seen.add(actual);
          let markup = html;
          try {
            markup = await renderedHtml(html, actual, reserve, policies, page);
          } catch (e) {
            checked(item, actual, 'Static fallback: ' + failure(e));
          }
          const problem = pageProblem(markup);
          if (problem) {
            checked(item, actual, problem);
            if (target === url) item.warning = 'Official site: ' + problem;
            if (problem === 'Access verification required') pages.length = 0;
            return;
          }
          if (
            target !== url &&
            needsBranchCheck(actual, item) &&
            !verifiedBusinessPage(item, markup)
          ) {
            checked(item, actual, 'Branch identity not confirmed');
            return;
          }
          mergeContacts(item, markup, actual);
          extra = parsePage(markup, actual);
          checked(item, actual, 'Page checked');
          const links = internalLinks(markup, actual, item);

          for (const link of links)
            if (!seen.has(link) && !pages.includes(link) && pages.length < 1000)
              pages.push(link);
          pages.sort((a, b) => locationRank(a, item) - locationRank(b, item));
          if (
            attempted > 2 &&
            pages.length > 1 &&
            locationRank(pages[0], item) >= 0
          ) {
            const desired = (attempted - 3) % 5;
            const pos = pages.findIndex((p) => priority(p) === desired);
            if (pos > 0) pages.unshift(...pages.splice(pos, 1));
          }
        },
        policies,
      );
      if (!extra) continue;
      const values = {
        ...extra.values,
        ...Object.fromEntries(Object.entries(basic).filter(([, v]) => v)),
      };
      for (const [key, raw] of Object.entries(values)) {
        const k = key as keyof typeof fields.shape;
        if (
          !raw ||
          k === 'primaryEmail' ||
          k === 'primaryPhone' ||
          ((k === 'name' ||
            k === 'website' ||
            k === 'address' ||
            k === 'country' ||
            k === 'city' ||
            k === 'postalCode') &&
            (target !== url || record[k]))
        )
          continue;
        let value: unknown = raw;
        if (Array.isArray(raw)) {
          const max = limits[k as keyof typeof limits];
          const schema = fields.shape[k];
          const unique = new Map<string, string>();
          for (const v of [...list(record[k]), ...raw]) {
            const s = clean(v);
            if (s && schema.safeParse([s]).success)
              unique.set(s.toLowerCase().slice(0, 191), s);
          }
          value = [...unique.values()].slice(0, max);
          if (!(value as string[]).length) continue;
        } else if (
          record[k] &&
          evidence[k] &&
          (evidence[k] as { source: string }).source?.startsWith('https:')
        )
          continue;
        const parsed = fields.shape[k].safeParse(value);
        if (
          !parsed.success ||
          !parsed.data ||
          JSON.stringify(record[k]) === JSON.stringify(parsed.data)
        )
          continue;
        Object.assign(record, { [k]: parsed.data });
        const prior = evidence[k] as { urls?: string[] } | undefined;
        evidence[k] = {
          value: parsed.data,
          source: served,
          urls: [...new Set([...(prior?.urls || []), served])],
          at: new Date(),
        };
      }
      if (
        !sitemapChecked &&
        attempted < cap &&
        !record.primaryEmail &&
        !pages.some((link) => locationRank(link, item) <= 0)
      ) {
        sitemapChecked = true;
        const links = await sitemapLinks(
          record.website || served,
          item,
          reserve,
          policies,
        );
        for (const link of links)
          if (!seen.has(link) && !pages.includes(link) && pages.length < 1000)
            pages.push(link);
        pages.sort((a, b) => locationRank(a, item) - locationRank(b, item));
      }
    } catch (e) {
      const reason = failure(e);
      checked(item, target, reason);
      if (['HTTP 403', 'HTTP 401', 'HTTP 429'].includes(reason)) {
        blocked.add(host);
        pages.length = 0;
      }
      if (target === url) item.warning = 'Official site: ' + reason;
    }
  }
  if (pages.length)
    checked(item, url, 'Page limit reached; ' + pages.length + ' links left');
  await checkProfiles(item, reserve, policies);
  if (!item.warning && !record.primaryEmail)
    item.warning =
      'No business email found on checked pages. See source history.';
}
export function businessData(r: z.output<typeof fields>) {
  const {
    services,
    products,
    socials,
    people,
    hours,
    photos,
    postalCode,
    state,
    secondaryEmails,
    secondaryPhones,
    ...base
  } = r;
  const sourceUrl = r.website;
  return {
    ...base,
    photos: photos || [],
    locations: {
      create: r.address
        ? [
            {
              addressLine: r.address,
              isPrimary: true,
              state,
              postalCode,
              city: r.city,
              country: r.country,
            },
          ]
        : [],
    },
    services: { create: services?.map((name) => ({ name, sourceUrl })) || [] },
    products: { create: products?.map((name) => ({ name, sourceUrl })) || [] },
    socials: {
      create:
        socials?.map((profileUrl) => ({
          profileUrl,
          platform: platform(profileUrl) || SocialPlatform.OTHER,
          sourceUrl,
        })) || [],
    },
    people: {
      create:
        people?.map((p) => {
          const [fullName, role] = p.split('|');
          return {
            fullName: fullName.trim(),
            designation: role?.trim().slice(0, 150),
            sourceUrl,
          };
        }) || [],
    },
    hours: {
      create:
        hours?.map((rawText) => ({
          rawText,
          dayOfWeek: rawText.split(/\s/)[0].slice(0, 20),
          isClosed: /closed/i.test(rawText),
        })) || [],
    },
    contacts: {
      create: [
        ...(r.primaryPhone
          ? [{ type: 'PHONE' as const, value: r.primaryPhone, isPrimary: true }]
          : []),
        ...(r.primaryEmail
          ? [{ type: 'EMAIL' as const, value: r.primaryEmail, isPrimary: true }]
          : []),
        ...[...new Set(secondaryEmails ?? [])]
          .filter((value) => value !== r.primaryEmail)
          .map((value) => ({
            type: 'EMAIL' as const,
            value,
            isPrimary: false,
          })),
        ...[
          ...new Map(
            (secondaryPhones ?? []).map((v) => [phoneKey(v), v]),
          ).values(),
        ]
          .filter(
            (value) =>
              !r.primaryPhone || phoneKey(value) !== phoneKey(r.primaryPhone),
          )
          .map((value) => ({
            type: 'PHONE' as const,
            value,
            isPrimary: false,
          })),
        ...(r.whatsappAddress
          ? [{ type: 'WHATSAPP' as const, value: r.whatsappAddress }]
          : []),
      ],
    },
  };
}

// Keep source evidence intact and discard navigation labels from suggested fields.
export function tidySuggestions(item: Item) {
  const r = item.record;
  if (!r) return;
  if (r.services) {
    const labels = new Map<string, string>();
    for (const value of r.services) {
      const s = value.trim();
      if (
        !s ||
        /^(?:book|learn|view|see|click|explore|discover|your|our|request|why|how|brands we|experts in|real repairs|quick|fast|all|trusted|\d+[.)])\b|terms|rights reserved|repair policy|reviews?|[??]|before and after|(?:details|links|prices|now|online|repair experts|policy|road\.?)$|^repair(?:s)? (?:& )?services?$/i.test(
          s,
        )
      )
        continue;
      labels.set(
        s
          .toLowerCase()
          .replace(/\band\b/g, '&')
          .replace(/\s+/g, ' ')
          .replace(/repairs?\b/, 'repair')
          .replace(/ services?$/, ''),
        s,
      );
    }
    r.services = [...labels.values()];
  }
  if (r.hours) {
    const seen = new Set<string>();
    r.hours = r.hours
      .map((v) =>
        v
          .replace(
            /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?=\d|\()/i,
            '$1 ',
          )
          .replace(/\)(?=\d)/g, ') '),
      )
      .filter((v) => {
        const key = v.replace(/\s+/g, '').toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }
  if (r.socials) {
    const seen = new Set<string>();
    r.socials = r.socials.filter((v) => {
      if (!URL.canParse(v)) return false;
      const u = new URL(v);
      const key =
        u.hostname
          .replace(/^(?:m|www|mobile)\./, '')
          .replace(/^twitter\.com$/, 'x.com') +
        u.pathname.replace(/\/$/, '').toLowerCase() +
        (u.pathname === '/profile.php' ? u.search : '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}
