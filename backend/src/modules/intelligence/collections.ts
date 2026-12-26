import { resolveWebsite } from './source-resolution';
import { checked, checkProfiles } from './site-checks';
import { businessData, enrichSite, tidySuggestions } from './enrichment';
import { discoverMaps, mapsKey, readMaps, MapsError } from './maps-browser';
import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  UseGuards,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { Prisma, CollectionJob } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import { z } from 'zod';
import { PrismaService } from '@infrastructure/database/prisma.service';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { PlacesProviderService } from '@modules/scraping/places-provider.service';
import {
  normalizeBusinessName,
  extractCanonicalDomain,
  slugifyBusinessName,
} from '@shared/utilities/normalizers.util';
import { catalog, task, fields, Item, websiteRoot } from './sources';
const command = z
  .object({
    version: z.number().int(),
    action: z.enum([
      'recrawl',
      'batch',
      'select',
      'chromium',
      'pause',
      'resume',
      'cancel',
      'retry',
      'approve',
      'deny',
      'enrich',
    ]),
    record: fields.optional(),
    index: z.number().int().nonnegative().optional(),
    link: z.string().optional(),
    url: websiteRoot.optional(),
    authorized: z.boolean().optional(),
  })
  .strict();
const state = Annotation.Root({ items: Annotation<Item[]>() });
const json = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(v));
const day = () => new Date().toISOString().slice(0, 10);
function audit(
  user: AuthenticatedUser,
  entityId: string,
  action: string,
  details: unknown,
) {
  return {
    actorId: user.id,
    actorRole: user.role,
    actorEmail: user.email,
    entityType: 'CollectionJob',
    entityId,
    action,
    details: json(details),
  };
}
export function match(item: Item) {
  const r = item.record;
  const domain = extractCanonicalDomain(r?.website);
  const OR: Prisma.BusinessWhereInput[] = [];
  if (item.placeId) OR.push({ placeId: item.placeId });
  if (domain) OR.push({ domain }, { website: r!.website! });
  if (r?.primaryPhone) OR.push({ primaryPhone: r.primaryPhone });
  if (r?.primaryEmail) OR.push({ primaryEmail: r.primaryEmail });
  if (r?.name)
    OR.push(
      { name: r.name, city: r.city || undefined },
      {
        normalizedName: normalizeBusinessName(r.name) || r.name,
        city: r.city || undefined,
      },
    );
  return {
    where: { deletedAt: null, OR },
    select: { id: true, name: true, city: true, domain: true, placeId: true },
    take: 20,
  };
}
@Controller('admin/collections')
@UseGuards(AdminGuard)
export class Collections {
  constructor(
    private db: PrismaService,
    private places: PlacesProviderService,
  ) {}
  private busy = false;
  private timer?: NodeJS.Timeout;
  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 2000);
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const job = await this.db.collectionJob.findFirst({
        where: { status: { in: ['DISCOVERY', 'COLLECT'] } },
        orderBy: { updatedAt: 'asc' },
      });
      if (job) await this.run(job);
    } catch {
      Logger.error('Collection worker database error');
    } finally {
      this.busy = false;
    }
  }
  private async run(j: CollectionJob) {
    const where = { id: j.id, version: j.version };
    const reserve = async () =>
      this.db.$transaction(async (tx) => {
        const daily = Number(process.env.COLLECTION_DAILY_LIMIT || 600),
          cap = Number(process.env.COLLECTION_JOB_LIMIT || 500);
        const usage = await tx.collectionUsage.upsert({
          where: { day: day() },
          create: { day: day(), requests: 1 },
          update: { requests: { increment: 1 } },
        });
        if (!(usage.requests <= daily && j.requests < cap))
          throw Error('Request limit reached');
        const updated = await tx.collectionJob.updateMany({
          where,
          data: { requests: { increment: 1 } },
        });
        if (!updated.count) throw Error('Collection interrupted');
        j.requests++;
      });
    try {
      const t = task.parse(j.criteria);
      const graph = new StateGraph(state)
        .addNode('discover', async ({ items }) => {
          if (j.status !== 'DISCOVERY') return { items };
          const excluded = new Set<string>();
          if (t.source === 'chromium' || t.source === 'places') {
            const history = await this.db.collectionJob.findMany({
              where: { owner: j.owner, id: { not: j.id } },
              select: { queue: true },
            });
            for (const job of history) {
              for (const entry of job.queue as Item[]) {
                if (entry.maps?.href) excluded.add(mapsKey(entry.maps.href));
                if (entry.placeId) excluded.add(entry.placeId);
              }
            }
          }
          if (t.source === 'chromium') {
            const query = t.query.toLowerCase().includes(t.city.toLowerCase())
              ? t.query
              : t.query + ' ' + t.city + ', ' + t.country;
            return { items: await discoverMaps(query, t.limit, reserve, excluded) };
          }
          if (t.source === 'catalog') return { items: catalog(t) };
          if (t.source === 'websites')
            return {
              items: [...new Set(t.urls)]
                .slice(0, t.limit)
                .map((url) => ({ url })),
            };
          const results = await this.places.search(
            [t.query, t.subcategory, t.category, t.city, t.country]
              .filter(Boolean)
              .join(', '),
            t.language,
            t.limit,
            reserve,
            excluded,
          );
          const refs = catalog(t, true);
          return {
            items: results.map(
              (p) => refs.find((r) => r.placeId === p.placeId) ?? p,
            ),
          };
        })
        .addNode('collect', async ({ items }) => {
          const item = items[j.cursor];
          if (!item || (t.source === 'chromium' && j.status === 'DISCOVERY'))
            return { items };
          const record = (item.record = {
            country: null,
            city: null,
            address: null,
            primaryEmail: null,
            primaryPhone: null,
            website: null,
            category: t.category,
            ...item.record,
          });
          // Older jobs can contain unnormalized branch URLs. Recheck through the same path as new jobs.
          if (t.source !== 'catalog' && item.url)
            item.url = websiteRoot.parse(item.url);
          if (record.website)
            record.website = websiteRoot.safeParse(record.website).data ?? null;
          const evidence = (item.evidence ??= {} as Record<string, unknown>);
          delete item.warning;
          item.checks = [];
          function provenance(source: string) {
            for (const [k, value] of Object.entries(record))
              if (value && !evidence[k])
                evidence[k] = {
                  value,
                  source:
                    k === 'category' && value === t.category ? 'Task' : source,
                  at: new Date(),
                };
          }
          async function website(
            url: string,
            page?: import('playwright').Page,
          ) {
            try {
              await enrichSite(websiteRoot.parse(url), item, reserve, page);
            } catch (e) {
              if (
                e instanceof Error &&
                /Request limit reached|Collection interrupted/.test(e.message)
              )
                throw e;
              item.warning =
                e instanceof Error && e.message === 'Request limit reached'
                  ? e.message
                  : 'Official site unavailable or restricted. Review the available information.';
            }
          }
          if (item.maps && (!item.url || item.refreshMaps)) {
            try {
              const details = await readMaps(
                item.maps,
                reserve,
                async (page, values) => {
                  for (const [k, v] of Object.entries(values))
                    if (v && (!Array.isArray(v) || v.length)) {
                      if (Array.isArray(v))
                        Object.assign(record, {
                          [k]: [
                            ...new Set([
                              ...(Array.isArray(Reflect.get(record, k))
                                ? Reflect.get(record, k)
                                : []),
                              ...v,
                            ]),
                          ],
                        });
                      else if (!Reflect.get(record, k))
                        Object.assign(record, { [k]: v });
                    }
                  checked(item, item.maps!.href, 'Maps checked');
                  provenance('Google Maps');
                  if (!record.website)
                    await resolveWebsite(item, page, t.city, reserve);
                  if (record.website) await website(record.website, page);
                  else await checkProfiles(item, reserve, new Map());
                },
              );
              item.maps.extras = details.extras;
              if (!record.name) Object.assign(record, details.record);
            } catch (e) {
              if (
                (e instanceof MapsError &&
                  e.message.includes('verification')) ||
                (e instanceof Error && e.message === 'Request limit reached')
              )
                throw e;
              if (e instanceof Error && e.message === 'Collection interrupted')
                throw e;
              checked(item, item.maps.href, 'Listing unavailable');
              if (record.website) await website(record.website);
              else item.warning = 'Listing unavailable. Review manually.';
            }
            record.name ||= item.maps.label;
            provenance('Google Maps');
          } else {
            provenance(item.url || 'Catalog');
            if (item.url && t.source !== 'catalog') await website(item.url);
          }
          if (item.maps?.extras) {
            const extras = item.maps.extras;
            const plusCode = extras['Plus code']?.split(' ')[0];
            if (plusCode && plusCode.length <= 64 && !record.plusCode)
              record.plusCode = plusCode;
            if (extras.Description && !record.description)
              record.description = extras.Description.slice(0, 4000);
            provenance('Google Maps');
          }
          if (record.address && !record.postalCode && /London/i.test(t.city)) {
            const postal = record.address.match(
              /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i,
            )?.[0];
            if (postal) {
              record.postalCode = postal;
              evidence.postalCode = {
                source: 'Address',
                value: postal,
                at: new Date(),
              };
            }
          }
          if (record.services)
            record.services = record.services.filter(
              (s) =>
                !/terms and conditions|repair policy|repair terms/i.test(s),
            );
          if (record.hours) {
            const schedule = new Set<string>();
            record.hours = record.hours
              .map((h) =>
                h.replace(
                  /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)(?=\d|\()/i,
                  '$1 ',
                ),
              )
              .filter((h) => {
                const day = h
                  .match(
                    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i,
                  )?.[0]
                  .toLowerCase();
                if (!day || /holiday|might differ/i.test(h)) return true;
                if (schedule.has(day) && !/\d{2}:\d{2}:\d{2}/.test(h))
                  return false;
                schedule.add(day);
                return true;
              });
          }
          tidySuggestions(item);
          record.country ||= t.country;
          record.city ||= t.city;
          provenance('Task');
          if (!record.website && item.maps)
            item.warning ??=
              'No verified website found. Check the source history.';
          delete item.refreshMaps;
          item.collectedAt = new Date().toISOString();
          return { items };
        })
        .addEdge(START, 'discover')
        .addEdge('discover', 'collect')
        .addEdge('collect', END)
        .compile();
      const { items } = await graph.invoke({ items: j.queue as Item[] });
      const next = items.findIndex((i) => !i.decision && !i.collectedAt);
      const pending =
        items[j.cursor]?.url &&
        items[j.cursor]?.maps &&
        !items[j.cursor]?.decision
          ? j.cursor
          : items.findIndex((i) => !i.decision);
      await this.db.collectionJob.updateMany({
        where,
        data: {
          queue: json(items),
          version: { increment: 1 },
          status: next >= 0 ? 'COLLECT' : pending >= 0 ? 'REVIEW' : 'DONE',
          cursor: next >= 0 ? next : pending >= 0 ? pending : items.length,
          error: null,
        },
      });
    } catch (e) {
      const error =
        e instanceof MapsError
          ? e.message
          : !process.env.GOOGLE_MAPS_API_KEY &&
              j.status === 'DISCOVERY' &&
              (j.criteria as { source: string }).source === 'places'
            ? 'Configure GOOGLE_MAPS_API_KEY'
            : e instanceof Error && e.message === 'Request limit reached'
              ? e.message
              : 'Discovery failed. Check source configuration or quota.';
      await this.db.collectionJob.updateMany({
        where,
        data: { status: 'FAILED', error, version: { increment: 1 } },
      });
    }
  }
  @Get() async list() {
    const jobs = await this.db.collectionJob.findMany({
      select: {
        id: true,
        status: true,
        criteria: true,
        approved: true,
        denied: true,
        requests: true,
        error: true,
        version: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return {
      jobs,
      usage: await this.db.collectionUsage.findUnique({
        where: { day: day() },
      }),
    };
  }
  @Get('pending')
  async pending() {
    const jobs = await this.db.collectionJob.findMany({
      where: { status: 'REVIEW' },
      select: { id: true, version: true, queue: true },
      orderBy: { createdAt: 'desc' },
    });
    return jobs.flatMap((j) =>
      (j.queue as Item[]).flatMap((entry, index) =>
        entry.decision || !entry.collectedAt
          ? []
          : [
              {
                id: j.id,
                index,
                version: j.version,
                name:
                  entry.record?.name ||
                  entry.maps?.label ||
                  entry.url ||
                  entry.placeId ||
                  'Untitled',
                city: entry.record?.city,
                category: entry.record?.category,
                warning: entry.warning,
                website: !!entry.record?.website,
                phone: !!entry.record?.primaryPhone,
                email: !!entry.record?.primaryEmail,
                images: entry.record?.photos?.length || 0,
              },
            ],
      ),
    );
  }
  @Get(':id') async current(@Param('id') id: string) {
    const j = await this.db.collectionJob.findUnique({ where: { id } });
    if (!j) throw new NotFoundException();
    const { queue, ...job } = j;
    const items = queue as Item[];
    const item = j.status === 'REVIEW' ? items[j.cursor] : null;
    if (item) tidySuggestions(item);
    return {
      ...job,
      total: items.length,
      results: items.map(
        (entry) =>
          entry.record?.name ||
          entry.maps?.label ||
          entry.url ||
          entry.placeId ||
          'Business',
      ),
      progress: items.map(
        (entry) => entry.decision || (entry.collectedAt ? 'Pending' : 'Queued'),
      ),
      collected: items.filter((entry) => entry.collectedAt || entry.decision)
        .length,
      item,
      matches: item ? await this.db.business.findMany(match(item)) : [],
    };
  }
  @Post() async create(
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const parsed = task.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException(parsed.error.issues[0].message);
    return this.db.$transaction(async (tx) => {
      if (parsed.data.source === 'catalog' && !process.env.COLLECTION_CATALOG)
        throw new BadRequestException(
          'No licensed catalog configured. Choose official websites or configure COLLECTION_CATALOG.',
        );
      const j = await tx.collectionJob.create({
        data: { owner: user.id, criteria: parsed.data, queue: [] },
      });
      await tx.auditLog.create({
        data: audit(user, j.id, 'CREATE', parsed.data),
      });
      return { id: j.id };
    });
  }
  @Post(':id/matches') async preview(
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const record = fields.safeParse(body);
    if (!record.success)
      throw new BadRequestException(
        record.error.issues
          .map((i) => i.path.join('.') + ' ' + i.message)
          .join(', '),
      );
    const { item } = await this.current(id);
    if (!item) throw new ConflictException();
    return this.db.business.findMany(match({ ...item, record: record.data }));
  }
  @Post(':id') async action(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const parsed = command.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException(
        parsed.error.issues
          .map((i) => i.path.join('.') + ' ' + i.message)
          .join(', '),
      );
    const c = parsed.data;
    await this.db.$transaction(
      async (tx) => {
        const j = await tx.collectionJob.findUnique({ where: { id } });
        if (!j) throw new NotFoundException();
        if (j.version !== c.version)
          throw new ConflictException('Job changed. Refresh before deciding.');
        const items = j.queue as Item[],
          item = items[j.cursor];
        const data: Prisma.CollectionJobUpdateInput = {
          version: { increment: 1 },
          error: null,
        };
        if (['DONE', 'CANCELLED'].includes(j.status))
          throw new ConflictException();
        if (
          c.action === 'chromium' &&
          j.status === 'FAILED' &&
          c.authorized &&
          !items.length &&
          task.parse(j.criteria).source === 'places'
        ) {
          data.criteria = { ...task.parse(j.criteria), source: 'chromium' };
          data.status = 'DISCOVERY';
        } else if (c.action === 'cancel') data.status = 'CANCELLED';
        else if (
          c.action === 'pause' &&
          ['COLLECT', 'DISCOVERY', 'REVIEW'].includes(j.status)
        )
          data.status = 'PAUSED';
        else if (
          (c.action === 'resume' && j.status === 'PAUSED') ||
          (c.action === 'retry' && j.status === 'FAILED')
        )
          data.status = !item
            ? 'DISCOVERY'
            : item.collectedAt
              ? 'REVIEW'
              : 'COLLECT';
        else if (j.status === 'REVIEW' && item) {
          if (c.action === 'recrawl') {
            const index = c.index;
            if (index !== undefined && (!items[index] || items[index].decision))
              throw new ConflictException();
            items.forEach((entry, i) => {
              if (!entry.decision && (index === undefined || i === index)) {
                delete entry.collectedAt;
                entry.refreshMaps = true;
                delete entry.warning;
              }
            });
            data.cursor = items.findIndex(
              (entry) => !entry.decision && !entry.collectedAt,
            );
            data.status = 'COLLECT';
          } else if (c.action === 'batch') {
            const next = items.findIndex((i) => !i.decision && !i.collectedAt);
            if (next < 0) throw new ConflictException();
            data.cursor = next;
            data.status = 'COLLECT';
          } else if (
            c.action === 'select' &&
            c.index !== undefined &&
            items[c.index]?.collectedAt &&
            !items[c.index].decision
          ) {
            data.cursor = c.index;
          } else if (c.action === 'enrich' && c.url && c.authorized) {
            items[j.cursor] = {
              ...item,
              collectedAt: undefined,
              evidence: {
                ...item.evidence,
                website: { source: 'Admin', value: c.url, at: new Date() },
              },
              record: { ...item.record, website: c.url },
              url: c.url,
            };
            data.status = 'COLLECT';
          } else if (c.action === 'approve' || c.action === 'deny') {
            if (c.action === 'approve') {
              const r = c.record;
              if (
                !r ||
                !c.authorized ||
                (!r.website && !r.address && !r.primaryPhone && !r.primaryEmail)
              )
                throw new BadRequestException(
                  'Confirm independent evidence and provide a contact, website or address.',
                );
              const matches = await tx.business.findMany(
                match({ ...item, record: r }),
              );
              const existing = matches.find((m) => m.id === c.link);
              if ((matches.length && !existing) || (c.link && !existing))
                throw new ConflictException(
                  'Duplicate found. Select an existing business: ' +
                    matches.map((m) => m.name + ' (' + m.id + ')').join(', '),
                );
              if (existing) {
                if (
                  item.placeId &&
                  existing.placeId &&
                  existing.placeId !== item.placeId
                )
                  throw new ConflictException('Different Place ID');
                if (item.placeId && !existing.placeId)
                  await tx.business.update({
                    where: { id: existing.id },
                    data: { placeId: item.placeId },
                  });
                item.businessId = existing.id;
              } else {
                const business = await tx.business.create({
                  data: {
                    ...businessData(r),
                    placeId: item.placeId,
                    slug: slugifyBusinessName(r.name) + '-' + randomUUID(),
                    normalizedName: normalizeBusinessName(r.name) || r.name,
                    domain: extractCanonicalDomain(r.website),
                    status: 'PUBLISHED',
                    publishedAt: new Date(),
                  },
                });
                item.businessId = business.id;
              }
              for (const [key, value] of Object.entries(r)) {
                if (
                  JSON.stringify(value) !==
                  JSON.stringify(item.record?.[key as keyof typeof r])
                ) {
                  item.evidence ??= {};
                  item.evidence[key] = {
                    source: 'Admin',
                    actor: user.id,
                    at: new Date(),
                    value,
                    previous: item.evidence[key] ?? null,
                  };
                }
              }
              item.record = r;
              data.approved = { increment: 1 };
            } else data.denied = { increment: 1 };
            item.decision = c.action;
            const next = items.findIndex((i) => !i.decision && !i.collectedAt);
            const pending = items.findIndex((i) => !i.decision);
            data.cursor =
              next >= 0 ? next : pending >= 0 ? pending : items.length;
            data.status =
              next >= 0 ? 'COLLECT' : pending >= 0 ? 'REVIEW' : 'DONE';
          } else throw new BadRequestException();
          data.queue = json(items);
        } else throw new ConflictException();
        await tx.collectionJob.update({
          where: { id, version: c.version },
          data,
        });
        await tx.auditLog.create({
          data: audit(user, id, c.action, {
            cursor: j.cursor,
            version: j.version,
            businessId: item?.businessId,
            placeId: item?.placeId,
          }),
        });
      },
      { isolationLevel: 'Serializable' },
    );
    return this.current(id);
  }
}
