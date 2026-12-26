import { knownListings, markRepeatedListings } from './collection-history';
import {
  mapsPacer,
  readSchedule,
  nextSchedule,
  TemporaryMapsError,
} from './maps-recovery';
import {
  collectMapsReviews,
  reviewPrefix,
  saveMapsReviews,
  selectedReviews,
} from './maps-reviews';
import { checkMapsPage, withReviewListing, mapsListing } from './maps-browser';
import { resolveWebsite } from './source-resolution';
import {
  checked,
  checkProfiles,
  siteBudget,
  SiteBudgetReached,
} from './site-checks';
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
      'reviewSaved',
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
    reviewRefs: z.array(z.string().max(175)).max(40).optional(),
  })
  .strict();
const state = Annotation.Root({ items: Annotation<Item[]>() });
const json = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(v));
const day = () => new Date().toISOString().slice(0, 10);
const dailyLimit = () => Number(process.env.COLLECTION_DAILY_LIMIT || 600);
const jobLimit = () => Number(process.env.COLLECTION_JOB_LIMIT || 500);
const resetTime = () => Date.parse(day() + 'T00:00:00Z') + 86400000;
function dailyWait(phase: string) {
  return {
    status: 'WAITING',
    error: JSON.stringify({
      phase,
      attempt: 0,
      at: resetTime(),
      limited: false,
      reason: 'Daily request limit reached. Progress saved.',
    }),
  };
}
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
  private mapsBlockedUntil = 0;
  private readonly paceMaps = mapsPacer(2000);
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
      const waiting = await this.db.collectionJob.findMany({
        where: { status: 'WAITING' },
        select: { id: true, error: true, version: true },
        orderBy: { updatedAt: 'asc' },
      });
      const now = Date.now();
      for (const row of waiting) {
        const plan = readSchedule(row.error);
        if (plan?.limited)
          this.mapsBlockedUntil = Math.max(this.mapsBlockedUntil, plan.at);
      }
      const cooling = this.mapsBlockedUntil > now;
      for (const row of waiting) {
        const plan = readSchedule(row.error);
        if (plan && (plan.at > now || cooling)) continue;
        const where = { id: row.id, version: row.version, status: 'WAITING' };
        if (!plan || plan.attempt > 3) {
          await this.db.collectionJob.updateMany({
            where,
            data: {
              status: 'FAILED',
              error:
                (plan?.reason ?? 'Invalid retry schedule') +
                '. Automatic retries stopped. Review before retrying.',
              version: { increment: 1 },
            },
          });
          return;
        }
        const job = await this.db.collectionJob.findFirst({ where });
        if (job) await this.run({ ...job, status: plan.phase }, plan.attempt);
        return;
      }
      const job = await this.db.collectionJob.findFirst({
        where: {
          status: { in: ['DISCOVERY', 'COLLECT'] },
          ...(cooling
            ? {
                OR: ['websites', 'catalog'].map((source) => ({
                  criteria: { path: '$.source', equals: source },
                })),
              }
            : {}),
        },
        orderBy: { updatedAt: 'asc' },
      });
      if (job) await this.run(job);
    } catch {
      Logger.error('Collection worker database error');
    } finally {
      this.busy = false;
    }
  }
  private async run(j: CollectionJob, attempt = 0) {
    const where = { id: j.id, version: j.version };
    let dailyRemaining = dailyLimit();
    let full: 'job' | 'day' | undefined;
    const reserve = async () =>
      this.db.$transaction(async (tx) => {
        const date = day();
        if (j.requests >= jobLimit()) {
          full = 'job';
          throw Error('Request limit reached');
        }
        const usage = await tx.collectionUsage.upsert({
          where: { day: date },
          create: { day: date, requests: 1 },
          update: { requests: { increment: 1 } },
        });
        dailyRemaining = dailyLimit() - usage.requests;
        if (dailyRemaining < 0) {
          full = 'day';
          throw Error('Request limit reached');
        }
        const updated = await tx.collectionJob.updateMany({
          where,
          data: { requests: { increment: 1 } },
        });
        if (!updated.count) throw Error('Collection interrupted');
        j.requests++;
      });
    const reserveMaps = () => this.paceMaps(reserve);
    try {
      const reviewItem = (j.queue as Item[])[0];
      const source = (j.criteria as { source?: string }).source;
      if (source !== 'catalog') {
        const usage = await this.db.collectionUsage.findUnique({
          where: { day: day() },
        });
        dailyRemaining = dailyLimit() - (usage?.requests ?? 0);
        if (dailyRemaining <= 0 && j.requests < jobLimit()) {
          await this.db.collectionJob.updateMany({
            where,
            data: { ...dailyWait(j.status), version: { increment: 1 } },
          });
          return;
        }
      }
      if (reviewItem?.reviewsOnly) {
        const criteria = j.criteria as {
          reviewBusinessId: string;
          reviewLimit: 20 | 40;
          reviewRights: boolean;
        };
        const businessId = reviewItem.businessId;
        if (
          !businessId ||
          !reviewItem.maps ||
          !criteria.reviewRights ||
          criteria.reviewBusinessId !== businessId
        )
          throw new MapsError('Invalid review job.');
        const business = await this.db.business.findFirst({
          where: { id: businessId, status: 'PUBLISHED', deletedAt: null },
          select: {
            reviews: {
              where: { externalRef: { startsWith: reviewPrefix } },
              select: { externalRef: true },
            },
          },
        });
        if (!business) throw new MapsError('Business is no longer published.');
        const excluded = new Set(
          business.reviews.map((r) =>
            r.externalRef!.slice(reviewPrefix.length),
          ),
        );
        const past = await this.db.collectionJob.findMany({
          where: {
            criteria: { path: '$.reviewBusinessId', equals: businessId },
            status: 'DONE',
          },
          select: { queue: true },
        });
        for (const previous of past)
          for (const id of (previous.queue as Item[])[0]?.reviewedRefs ?? [])
            excluded.add(id);
        const href = reviewItem.maps.href;
        const prior = reviewItem.mapsReviews ?? [];
        for (const r of prior) excluded.add(r.ref);
        const combined = (rows: typeof prior) =>
          [...prior, ...rows.filter((row) => !excluded.has(row.ref))].slice(
            0,
            criteria.reviewLimit,
          );
        const checkpoint = async (rows: typeof prior) => {
          reviewItem.mapsReviews = combined(rows);
          const saved = await this.db.collectionJob.updateMany({
            where,
            data: { queue: json([reviewItem]) },
          });
          if (!saved.count) throw Error('Collection interrupted');
        };
        if (prior.length < criteria.reviewLimit) {
          const fresh = await withReviewListing(href, reserveMaps, (page) =>
            collectMapsReviews(
              page,
              reserveMaps,
              () => checkMapsPage(page),
              criteria.reviewLimit,
              excluded,
              checkpoint,
              prior.length,
            ),
          );
          reviewItem.mapsReviews = combined(fresh);
        } else reviewItem.mapsReviews = prior;
        reviewItem.collectedAt = new Date().toISOString();
        if (!reviewItem.mapsReviews.length)
          reviewItem.warning =
            'No new written reviews found in the accessible pages.';
        await this.db.collectionJob.updateMany({
          where,
          data: {
            status: 'REVIEW',
            queue: json([reviewItem]),
            version: { increment: 1 },
            error: null,
          },
        });
        return;
      }
      const t = task.parse(j.criteria);
      let quotaReached = false;
      const graph = new StateGraph(state)
        .addNode('discover', async ({ items }) => {
          if (j.status !== 'DISCOVERY') return { items };
          const excluded =
            t.source === 'chromium' || t.source === 'places'
              ? await knownListings(this.db, j.id)
              : new Set<string>();
          if (t.source === 'chromium') {
            const query = t.query.toLowerCase().includes(t.city.toLowerCase())
              ? t.query
              : t.query + ' ' + t.city + ', ' + t.country;
            const discovered = await discoverMaps(
              query,
              t.limit,
              reserveMaps,
              excluded,
            );
            markRepeatedListings(discovered, excluded);
            return { items: discovered.filter((entry) => !entry.decision) };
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
              const pending = items.filter(
                (entry) => !entry.decision && !entry.collectedAt,
              ).length;
              const remaining = Math.min(
                dailyRemaining,
                jobLimit() - j.requests,
              );
              await enrichSite(
                websiteRoot.parse(url),
                item,
                siteBudget(
                  reserve,
                  remaining,
                  pending,
                  t.source === 'chromium',
                ),
                page,
              );
            } catch (e) {
              if (e instanceof SiteBudgetReached) {
                checked(
                  item,
                  url,
                  'Website request budget used. Remaining requests reserved for other businesses.',
                );
                if (!item.record?.primaryEmail)
                  item.warning ??=
                    'No email found within the batch budget. Recheck this website separately for a deeper search.';
                return;
              }
              if (e instanceof Error && e.message === 'Collection interrupted')
                throw e;
              if (e instanceof Error && e.message === 'Request limit reached') {
                quotaReached = true;
                item.warning =
                  'Request limit reached. Partial website results saved for review.';
                return;
              }
              item.warning =
                'Official site unavailable or restricted. Review the available information.';
            }
          }
          if (item.maps && (!item.url || item.refreshMaps)) {
            try {
              const details = await readMaps(
                item.maps,
                reserveMaps,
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
                  if (t.source === 'chromium' && t.reviewRights) {
                    const staged = item.mapsReviews ?? [];
                    const merge = (fresh: typeof staged) =>
                      [...staged, ...fresh].slice(0, t.reviewLimit);
                    try {
                      if (staged.length < t.reviewLimit)
                        item.mapsReviews = merge(
                          await collectMapsReviews(
                            page,
                            reserveMaps,
                            () => checkMapsPage(page),
                            t.reviewLimit,
                            new Set(staged.map((r) => r.ref)),
                            async (rows) => {
                              item.mapsReviews = merge(rows);
                              const result =
                                await this.db.collectionJob.updateMany({
                                  where,
                                  data: { queue: json(items) },
                                });
                              if (!result.count)
                                throw Error('Collection interrupted');
                            },
                            staged.length,
                          ),
                        );
                      item.mapsReviews ??= staged;
                      checked(
                        item,
                        item.maps!.href,
                        item.mapsReviews.length +
                          ' written Google reviews available for approval',
                      );
                    } catch (e) {
                      if (
                        e instanceof MapsError ||
                        (e instanceof Error &&
                          /Request limit reached|Collection interrupted/.test(
                            e.message,
                          ))
                      )
                        throw e;
                      checked(
                        item,
                        item.maps!.href,
                        'Google reviews unavailable',
                      );
                    }
                  }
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
                e instanceof TemporaryMapsError ||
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
            const official =
              t.source === 'catalog'
                ? record.website
                : item.url || record.website;
            if (official) await website(official);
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
          status: quotaReached
            ? 'REVIEW'
            : next >= 0
              ? 'COLLECT'
              : pending >= 0
                ? 'REVIEW'
                : 'DONE',
          cursor: quotaReached
            ? j.cursor
            : next >= 0
              ? next
              : pending >= 0
                ? pending
                : items.length,
          error: null,
          ...(next >= 0 &&
          (full === 'day' || dailyRemaining === 0) &&
          j.requests < jobLimit()
            ? { ...dailyWait('COLLECT'), cursor: next }
            : {}),
        },
      });
    } catch (e) {
      if (full === 'day') {
        await this.db.collectionJob.updateMany({
          where,
          data: { ...dailyWait(j.status), version: { increment: 1 } },
        });
        return;
      }
      if (e instanceof TemporaryMapsError) {
        const plan = nextSchedule(j.status, attempt, e);
        if (plan.limited)
          this.mapsBlockedUntil = Math.max(this.mapsBlockedUntil, plan.at);
        await this.db.collectionJob.updateMany({
          where,
          data: {
            status: 'WAITING',
            error: JSON.stringify(plan),
            version: { increment: 1 },
          },
        });
        return;
      }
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
        data: {
          status: 'FAILED',
          error:
            full === 'job'
              ? 'Job request limit reached (' +
                jobLimit() +
                '). Review saved items or increase COLLECTION_JOB_LIMIT before retrying.'
              : error,
          version: { increment: 1 },
        },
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
      limits: { daily: dailyLimit(), job: jobLimit(), resetAt: resetTime() },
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
                reviewsOnly: entry.reviewsOnly,
                reviewCount: entry.mapsReviews?.length,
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
    const retry = j.status === 'WAITING' ? readSchedule(j.error) : undefined;
    const items = queue as Item[];
    const item = j.status === 'REVIEW' ? items[j.cursor] : null;
    if (item) tidySuggestions(item);
    return {
      ...job,
      retry,
      error: retry ? retry.reason : job.error,
      stagedReviews: items[j.cursor]?.mapsReviews?.length ?? 0,
      skipped: items.filter((entry) => entry.decision === 'duplicate').length,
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
      matches:
        item && !item.reviewsOnly
          ? await this.db.business.findMany(match(item))
          : [],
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
  @Post('reviews/:businessId')
  async startReviews(
    @Param('businessId') businessId: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const input = z
      .object({
        reviewRights: z.literal(true),
        reviewLimit: z.union([z.literal(20), z.literal(40)]).default(20),
        url: z.string().trim().max(1024).optional(),
      })
      .strict()
      .safeParse(body);
    if (!input.success)
      throw new BadRequestException(
        'Confirm review permissions and choose 20 or 40.',
      );
    return this.db.$transaction(
      async (tx) => {
        const b = await tx.business.findFirst({
          where: { id: businessId, deletedAt: null, status: 'PUBLISHED' },
          select: {
            name: true,
            city: true,
            address: true,
            googleMapsUrl: true,
          },
        });
        if (!b) throw new NotFoundException('Published business not found.');
        const active = await tx.collectionJob.findFirst({
          where: {
            criteria: { path: '$.reviewBusinessId', equals: businessId },
            status: { notIn: ['DONE', 'CANCELLED'] },
          },
          select: { id: true },
        });
        if (active) return active;
        let href: string;
        try {
          href = mapsListing(input.data.url || b.googleMapsUrl || '');
          if (href.length > 1024) throw Error();
          if (
            b.googleMapsUrl?.startsWith('https://www.google.com/maps/place/') &&
            mapsKey(b.googleMapsUrl) !== mapsKey(href)
          )
            throw new ConflictException(
              'This link does not match the saved listing.',
            );
        } catch (e) {
          if (e instanceof ConflictException) throw e;
          throw new BadRequestException(
            'Provide the full https://www.google.com/maps/place/ link for this location.',
          );
        }
        const criteria = {
          source: 'chromium',
          query: b.name,
          city: b.city || '',
          category: 'Google reviews',
          reviewBusinessId: businessId,
          reviewLimit: input.data.reviewLimit,
          reviewRights: true,
        };
        const item: Item = {
          businessId,
          reviewsOnly: true,
          maps: { href, label: b.name },
          record: {
            name: b.name,
            address: b.address,
            city: b.city,
            category: 'Google reviews',
          },
        };
        const job = await tx.collectionJob.create({
          data: {
            owner: user.id,
            status: 'COLLECT',
            criteria,
            queue: json([item]),
          },
          select: { id: true },
        });
        await tx.auditLog.create({
          data: audit(user, job.id, 'COLLECT_REVIEWS', criteria),
        });
        return job;
      },
      { isolationLevel: 'Serializable' },
    );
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
        } else if (
          c.action === 'reviewSaved' &&
          ['FAILED', 'WAITING'].includes(j.status)
        ) {
          const ready = items.findIndex((i) => !i.decision && i.collectedAt);
          if (ready < 0)
            throw new ConflictException('No completed businesses yet.');
          data.cursor = ready;
          data.status = 'REVIEW';
        } else if (c.action === 'cancel') {
          data.status = 'CANCELLED';
          for (const entry of items) delete entry.mapsReviews;
          data.queue = json(items);
        } else if (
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
          if (item.reviewsOnly && c.action !== 'select') {
            const target = (j.criteria as { reviewBusinessId: string })
              .reviewBusinessId;
            if (
              !target ||
              target !== item.businessId ||
              !item.maps ||
              !['approve', 'deny'].includes(c.action)
            )
              throw new BadRequestException('Invalid review action.');
            if (c.action === 'approve') {
              const selected = selectedReviews(
                item.mapsReviews ?? [],
                c.reviewRefs ?? [],
              );
              if (!c.authorized || !selected?.length || c.link || c.record)
                throw new BadRequestException(
                  'Select reviews for this business.',
                );
              const current = await tx.business.findFirst({
                where: { id: target, deletedAt: null, status: 'PUBLISHED' },
                select: { id: true },
              });
              if (!current)
                throw new ConflictException('Business is no longer published.');
              await saveMapsReviews(tx, target, selected, true);
              data.approved = { increment: selected.length };
              data.denied = {
                increment: (item.mapsReviews?.length ?? 0) - selected.length,
              };
            } else data.denied = { increment: item.mapsReviews?.length ?? 0 };
            item.reviewedRefs = item.mapsReviews?.map((r) => r.ref);
            delete item.mapsReviews;
            item.decision = c.action;
            data.cursor = 1;
            data.status = 'DONE';
          } else if (c.action === 'recrawl') {
            const index = c.index;
            if (index !== undefined && (!items[index] || items[index].decision))
              throw new ConflictException();
            items.forEach((entry, i) => {
              if (!entry.decision && (index === undefined || i === index)) {
                delete entry.collectedAt;
                entry.refreshMaps = true;
                delete entry.mapsReviews;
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
              if (
                item.maps &&
                item.maps.href.length <= 1024 &&
                task.parse(j.criteria).reviewRights
              )
                await tx.business.updateMany({
                  where: { id: item.businessId, googleMapsUrl: null },
                  data: { googleMapsUrl: item.maps.href },
                });
              if (c.reviewRefs?.length) {
                const criteria = task.parse(j.criteria);
                const selected = selectedReviews(
                  item.mapsReviews ?? [],
                  c.reviewRefs,
                );
                if (
                  !criteria.reviewRights ||
                  criteria.source !== 'chromium' ||
                  !item.maps ||
                  !selected
                )
                  throw new BadRequestException('Invalid review selection.');

                await saveMapsReviews(tx, item.businessId, selected);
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
            delete item.mapsReviews;
            item.decision = c.action;
            const next = items.findIndex((i) => !i.decision && !i.collectedAt);
            const pending = items.findIndex((i) => !i.decision);
            const ready = items.findIndex((i) => !i.decision && i.collectedAt);
            data.cursor =
              ready >= 0
                ? ready
                : next >= 0
                  ? next
                  : pending >= 0
                    ? pending
                    : items.length;
            data.status =
              ready >= 0
                ? 'REVIEW'
                : next >= 0
                  ? 'COLLECT'
                  : pending >= 0
                    ? 'REVIEW'
                    : 'DONE';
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
            approvedReviewCount: c.reviewRefs?.length || 0,
            placeId: item?.placeId,
          }),
        });
      },
      { isolationLevel: 'Serializable' },
    );
    return this.current(id);
  }
}
