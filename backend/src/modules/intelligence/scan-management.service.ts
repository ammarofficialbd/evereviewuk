import {
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BusinessStatus, ScrapeJobStatus } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import {
  SCRAPE_QUEUE_PORT,
  type ScrapeQueuePort,
} from '@infrastructure/queue/queue.port';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import type { ScrapeExecutionPayload } from '@shared/contracts/scraper.contracts';
import { DomainEvents } from '@shared/events/domain-events';
import type { StartScanDto } from './dto/start-scan.dto';

const SCAN_QUEUE_NAME = 'business-intelligence-scans';

@Injectable()
export class ScanManagementService {
  private readonly logger = new Logger(ScanManagementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
    @Inject(SCRAPE_QUEUE_PORT)
    private readonly queue: ScrapeQueuePort<ScrapeExecutionPayload>,
  ) {}
  async startScan(_dto: StartScanDto, _admin?: AuthenticatedUser) {
    throw new GoneException('Use admin/collections');
  }
  async retryScan(_id: string, _admin?: AuthenticatedUser) {
    throw new GoneException('Use admin/collections');
  }
  async listScans(page = 1, limit = 20) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const [items, total] = await Promise.all([
      this.prisma.scrapeJob.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
        include: {
          business: { select: { id: true, name: true, status: true } },
          triggeredBy: { select: { id: true, name: true, email: true } },
          tasks: true,
        },
      }),
      this.prisma.scrapeJob.count(),
    ]);
    return {
      items,
      total,
      page,
      limit: safeLimit,
      queueStats: this.queue.getQueueStats(SCAN_QUEUE_NAME),
    };
  }

  async listStagingBusinesses(page = 1, limit = 30) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const [items, total] = await Promise.all([
      this.prisma.business.findMany({
        where: { deletedAt: null, status: BusinessStatus.DRAFT },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
        include: {
          contacts: true,
          socials: true,
          services: true,
          sources: { take: 3 },
          _count: { select: { extractedFields: true } },
        },
      }),
      this.prisma.business.count({
        where: { deletedAt: null, status: BusinessStatus.DRAFT },
      }),
    ]);
    return { items, total, page, limit: safeLimit };
  }

  async getScan(id: string) {
    const job = await this.prisma.scrapeJob.findUnique({
      where: { id },
      include: {
        business: {
          select: { id: true, name: true, slug: true, status: true },
        },
        triggeredBy: { select: { id: true, name: true, email: true } },
        tasks: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!job) throw new NotFoundException('Scrape job not found.');
    return job;
  }

  async getScanProgress(id: string) {
    const job = await this.prisma.scrapeJob.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        progressPercent: true,
        currentStage: true,
        startedAt: true,
        completedAt: true,
        errorMessage: true,
        tasks: {
          select: {
            id: true,
            taskType: true,
            status: true,
            message: true,
            errorMessage: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!job) throw new NotFoundException('Scrape job not found.');
    return job;
  }

  async getScanResults(id: string) {
    const job = await this.prisma.scrapeJob.findUnique({
      where: { id },
      include: {
        business: true,
        tasks: true,
        pages: { orderBy: { depth: 'asc' } },
        sources: true,
        extractedFields: {
          include: { source: true },
          orderBy: [{ category: 'asc' }, { confidenceScore: 'desc' }],
        },
      },
    });
    if (!job) throw new NotFoundException('Scrape job not found.');
    return job;
  }

  async cancelScan(id: string, admin?: AuthenticatedUser) {
    const job = await this.prisma.scrapeJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Scrape job not found.');

    await this.queue.cancel(SCAN_QUEUE_NAME, id);
    const updated = await this.prisma.scrapeJob.update({
      where: { id },
      data: {
        status: ScrapeJobStatus.CANCELLED,
        cancelledAt: new Date(),
        currentStage: 'CANCELLED',
      },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin?.id,
      actorEmail: admin?.email ?? 'public-user',
      actorRole: admin?.role ?? 'PUBLIC',
      action: 'SCRAPE_JOB_CANCELLED',
      entityType: 'ScrapeJob',
      entityId: id,
    });

    return updated;
  }
}
