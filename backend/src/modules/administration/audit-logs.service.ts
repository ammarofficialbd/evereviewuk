import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '@infrastructure/database/prisma.service';
import { DomainEvents, type AuditEventPayload } from '@shared/events/domain-events';

@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  @OnEvent(DomainEvents.AUDIT_RECORD)
  async handleAuditEvent(payload: AuditEventPayload): Promise<void> {
    await this.record(payload);
  }

  async record(payload: AuditEventPayload): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: payload.actorId ?? null,
          actorEmail: payload.actorEmail ?? null,
          actorRole: payload.actorRole ?? null,
          action: payload.action,
          entityType: payload.entityType,
          entityId: payload.entityId ?? null,
          ipAddress: payload.ipAddress ?? null,
          details: (payload.details ?? undefined) as never,
        },
      });
    } catch {
      // Do not crash request lifecycle if DB is temporarily unavailable
    }
  }

  async listLogs(params: { page?: number; limit?: number; action?: string }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 30));
    const where = params.action ? { action: params.action } : {};

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return { items, total, page, limit };
  }
}
