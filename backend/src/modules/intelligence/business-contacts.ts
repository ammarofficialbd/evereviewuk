import { load } from 'cheerio';
import { fields, type Item } from './sources';

export function phoneKey(value: string) {
  return value.replace(/[^\d+]/g, '').replace(/^\+44(?:0)?/, '0');
}
export function findContacts(html: string, profile = false) {
  const $ = load(html);
  const emails = new Set<string>(),
    phones = new Map<string, string>();
  function email(raw: string) {
    for (const match of raw.matchAll(
      /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}\b/gi,
    )) {
      const value = match[0].toLowerCase();
      if (
        !/(?:^no[-_.]?reply@|@(?:example\.(?:com|org)|sentry\.io)|\.(?:png|svg|webp|jpg|jpeg|gif|js|css)$)/i.test(
          value,
        ) &&
        fields.shape.primaryEmail.safeParse(value).success
      )
        emails.add(value);
    }
  }
  function phone(raw: string) {
    const n = raw
      .replace(/^(\+\d{1,3})\s*\(0\)/, '$1')
      .replace(/[\s().-]/g, '');
    if (/^\+?\d{7,15}$/.test(n)) phones.set(phoneKey(n), n);
  }
  function structured(o: unknown, depth = 0) {
    if (!o || typeof o !== 'object' || depth > 8) return;
    if (Array.isArray(o)) {
      o.forEach((v) => structured(v, depth + 1));
      return;
    }
    const obj = o as Record<string, unknown>;
    if (/Person|Review|Comment|Article/.test(String(obj['@type']))) return;
    for (const [k, v] of Object.entries(obj)) {
      if (/^(email|telephone|phone)$/i.test(k)) {
        for (const val of Array.isArray(v) ? v : [v])
          if (typeof val === 'string')
            k.toLowerCase() === 'email'
              ? email(val)
              : phone(val.replace(/^tel:/i, ''));
      } else if (!/author|review|employee|founder|member|comment/i.test(k))
        structured(v, depth + 1);
    }
  }
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      structured(JSON.parse($(el).text()));
    } catch {}
  });
  $(
    'script,style,noscript,svg,form,textarea,[itemprop="review"],[itemtype$="/Review"],.review,.comment,.testimonial,[itemtype$="/Person"]',
  ).remove();
  if (profile) {
    email(
      $('meta[property="og:description"],meta[name=description]')
        .first()
        .attr('content') || '',
    );
    $('article,[role=article],.comments').remove();
  }
  $('a[href], [itemprop=email],[itemprop=telephone]').each((_, el) => {
    let value = $(el).attr('href') || $(el).attr('content') || $(el).text();
    try {
      value = decodeURIComponent(value.split('?')[0]);
    } catch {
      return;
    }
    if (/^mailto:/i.test(value) || $(el).attr('itemprop') === 'email')
      email(value);
    if (/^tel:/i.test(value) || $(el).attr('itemprop') === 'telephone')
      phone(value.replace(/^tel:/i, '').split(';')[0]);
  });
  $('br').replaceWith(' ');
  $('p,div,li,span,a,section,h1,h2,h3,footer,td').each((_, el) => {
    $(el).append(' ');
  });
  const body = $('body')
    .text()
    .replace(/\s+/g, ' ')
    .replace(/\s*(?:\[at\]|\(at\))\s*/gi, '@')
    .replace(/\s*(?:\[dot\]|\(dot\))\s*/gi, '.');
  email(body);
  for (const match of body.matchAll(
    /(?:\b(?:phone|tel(?:ephone)?|call(?: us)?|mobile|whatsapp|contact us)\s*[:.]?\s*|(?=\+\d{1,3}\s))(\+?\d[\d ().-]{6,23}\d)/gi,
  ))
    phone(match[1]);
  // UK department numbers are often printed without a label.
  for (const match of body.matchAll(
    /(?:^|[^\d+])((?:0|\+44\s*(?:\(0\)\s*)?)[12378](?:[ .-]?\d){9})(?!\d)/g,
  ))
    phone(match[1]);
  return { emails: [...emails], phones: [...phones.values()] };
}

export function mergeContacts(
  item: Item,
  html: string,
  url: string,
  profile = false,
) {
  const { emails, phones } = findContacts(html, profile);
  const r = (item.record ??= {}),
    e = (item.evidence ??= {});
  function add(
    primary: 'primaryEmail' | 'primaryPhone',
    secondary: 'secondaryEmails' | 'secondaryPhones',
    values: string[],
  ) {
    const key =
      primary === 'primaryPhone' ? phoneKey : (v: string) => v.toLowerCase();
    const found = new Map<string, string>();
    for (const v of [r[primary], ...(r[secondary] ?? []), ...values])
      if (v && !found.has(key(v))) found.set(key(v), v);
    const [first, ...others] = found.values();
    if (!first) return;
    r[primary] = first;
    r[secondary] = others;
    for (const field of [primary, secondary]) {
      const matches = values.filter((v) =>
        field === primary ? key(v) === key(first) : key(v) !== key(first),
      );
      if (!matches.length) continue;
      const old = e[field] as
        | { source?: string; urls?: string[]; sources?: Record<string, string> }
        | undefined;
      const sources = { ...old?.sources };
      for (const v of matches) sources[found.get(key(v))!] ??= url;
      e[field] = {
        source: old?.source || url,
        urls: [...new Set([...(old?.urls ?? []), url])],
        sources,
        value: r[field],
        at: new Date(),
      };
    }
  }
  add('primaryEmail', 'secondaryEmails', emails);
  add('primaryPhone', 'secondaryPhones', phones);
}
