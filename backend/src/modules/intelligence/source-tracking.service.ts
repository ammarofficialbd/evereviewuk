import { Injectable } from '@nestjs/common';
import { SourceType, VerificationStatus } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import type { ExtractedFieldCandidate } from '@shared/contracts/scraper.contracts';

@Injectable()
export class SourceTrackingService {
  constructor(private readonly prisma: PrismaService) {}

  async createSourceRecord(params: {
    businessId?: string;
    scrapeJobId: string;
    sourceType: SourceType;
    sourceUrl: string;
    sourceTitle?: string;
    attribution?: string;
    metadata?: Record<string, unknown>;
  }) {
    return this.prisma.businessSource.create({
      data: {
        businessId: params.businessId ?? null,
        scrapeJobId: params.scrapeJobId,
        sourceType: params.sourceType,
        sourceUrl: params.sourceUrl.slice(0, 768),
        sourceTitle: params.sourceTitle?.slice(0, 255),
        attribution: params.attribution?.slice(0, 255),
        metadata: (params.metadata ?? undefined) as never,
      },
    });
  }

  async persistExtractedFields(params: {
    businessId?: string;
    scrapeJobId: string;
    sourceMap: Map<string, string>;
    fields: ExtractedFieldCandidate[];
  }) {
    if (params.fields.length === 0) return;

    // Detect conflicts against previously stored values on the same conflictGroupKey
    const existingByGroup = new Map<string, Set<string>>();
    if (params.businessId) {
      const existing = await this.prisma.extractedField.findMany({
        where: {
          businessId: params.businessId,
          conflictGroupKey: { not: null },
          verificationStatus: { not: VerificationStatus.REJECTED },
        },
        select: {
          conflictGroupKey: true,
          normalizedValue: true,
          fieldValue: true,
        },
      });
      for (const row of existing) {
        if (!row.conflictGroupKey) continue;
        const set =
          existingByGroup.get(row.conflictGroupKey) ?? new Set<string>();
        set.add((row.normalizedValue || row.fieldValue).trim().toLowerCase());
        existingByGroup.set(row.conflictGroupKey, set);
      }
    }

    const rows = params.fields.map((field) => {
      const sourceId =
        params.sourceMap.get(`${field.sourceType}:${field.sourceUrl}`) ?? null;
      let status: VerificationStatus = VerificationStatus.SOURCE_FOUND;

      if (field.conflictGroupKey) {
        const norm = (field.normalizedValue || field.fieldValue)
          .trim()
          .toLowerCase();
        const groupSet = existingByGroup.get(field.conflictGroupKey);
        if (groupSet && groupSet.size > 0 && !groupSet.has(norm)) {
          status = VerificationStatus.CONFLICTED;
        }
      }

      return {
        businessId: params.businessId ?? null,
        scrapeJobId: params.scrapeJobId,
        sourceId,
        category: field.category,
        fieldKey: field.fieldKey,
        fieldValue: field.fieldValue,
        normalizedValue: field.normalizedValue ?? null,
        confidenceScore: field.confidenceScore,
        verificationStatus: status,
        conflictGroupKey: field.conflictGroupKey ?? null,
      };
    });

    await this.prisma.extractedField.createMany({ data: rows });
  }
}
