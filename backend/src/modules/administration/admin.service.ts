import { Injectable } from '@nestjs/common';
import { BusinessStatus, ScrapeJobStatus, SubmissionStatus } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import { AuditLogsService } from './audit-logs.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async getDashboardOverview() {
    const [
      totalBusinesses,
      publishedBusinesses,
      verifiedBusinesses,
      pendingSubmissions,
      activeScans,
      totalScans,
      recentAuditLogs,
    ] = await Promise.all([
      this.prisma.business.count({ where: { deletedAt: null } }),
      this.prisma.business.count({
        where: { deletedAt: null, status: BusinessStatus.PUBLISHED },
      }),
      this.prisma.business.count({
        where: { deletedAt: null, verificationStatus: 'VERIFIED' },
      }),
      this.prisma.businessSubmission.count({
        where: { deletedAt: null, status: SubmissionStatus.PENDING },
      }),
      this.prisma.scrapeJob.count({
        where: {
          status: {
            in: [ScrapeJobStatus.QUEUED, ScrapeJobStatus.RUNNING, ScrapeJobStatus.RETRYING],
          },
        },
      }),
      this.prisma.scrapeJob.count(),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    return {
      metrics: {
        totalBusinesses,
        publishedBusinesses,
        verifiedBusinesses,
        pendingSubmissions,
        activeScans,
        totalScans,
      },
      recentAuditLogs,
    };
  }

  async getSettings() {
    return this.prisma.systemSetting.findMany({
      orderBy: { key: 'asc' },
    });
  }

  async upsertSetting(key: string, value: unknown, description: string | undefined, updatedBy: string) {
    const result = await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: value as never, description, updatedBy },
      create: { key, value: value as never, description, updatedBy },
    });

    await this.auditLogs.record({
      actorEmail: updatedBy,
      action: 'SYSTEM_SETTING_UPDATED',
      entityType: 'SystemSetting',
      entityId: key,
      details: { description },
    });

    return result;
  }
}
