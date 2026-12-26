import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { VerificationStatus } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { DomainEvents } from '@shared/events/domain-events';

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  async getBusinessVerificationOverview(businessId: string) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: {
        sources: { orderBy: { retrievedAt: 'desc' } },
        extractedFields: {
          orderBy: [{ category: 'asc' }, { confidenceScore: 'desc' }],
          include: { source: true, verifications: { orderBy: { createdAt: 'desc' }, take: 3 } },
        },
      },
    });
    if (!business || business.deletedAt) {
      throw new NotFoundException('Business not found.');
    }

    // Group by conflictGroupKey to highlight conflicting values across sources
    const conflictGroups = new Map<string, Set<string>>();
    for (const f of business.extractedFields) {
      if (!f.conflictGroupKey || f.verificationStatus === VerificationStatus.REJECTED) continue;
      const set = conflictGroups.get(f.conflictGroupKey) ?? new Set<string>();
      set.add((f.normalizedValue || f.fieldValue).trim().toLowerCase());
      conflictGroups.set(f.conflictGroupKey, set);
    }

    const conflicts = Array.from(conflictGroups.entries())
      .filter(([, vals]) => vals.size > 1)
      .map(([groupKey, vals]) => ({
        conflictGroupKey: groupKey,
        distinctValuesCount: vals.size,
      }));

    return {
      businessId: business.id,
      businessName: business.name,
      verificationStatus: business.verificationStatus,
      confidenceScore: business.confidenceScore,
      conflicts,
      sources: business.sources,
      extractedFields: business.extractedFields,
    };
  }

  async updateFieldVerification(params: {
    fieldId: string;
    newStatus: VerificationStatus;
    admin: AuthenticatedUser;
    notes?: string;
    applyToBusiness?: boolean;
  }) {
    const field = await this.prisma.extractedField.findUnique({
      where: { id: params.fieldId },
    });
    if (!field) {
      throw new NotFoundException('Extracted field not found.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextField = await tx.extractedField.update({
        where: { id: field.id },
        data: { verificationStatus: params.newStatus },
      });

      await tx.verification.create({
        data: {
          businessId: field.businessId,
          extractedFieldId: field.id,
          reviewedById: params.admin.id,
          previousStatus: field.verificationStatus,
          newStatus: params.newStatus,
          notes: params.notes,
        },
      });

      if (field.businessId && params.newStatus === VerificationStatus.VERIFIED && params.applyToBusiness) {
        const patch: Record<string, unknown> = {};
        if (field.category === 'COMPANY' && field.fieldKey === 'name') patch.name = field.fieldValue;
        if (field.category === 'COMPANY' && field.fieldKey === 'description') patch.description = field.fieldValue;
        if (field.category === 'CONTACT' && field.fieldKey === 'email') patch.primaryEmail = field.fieldValue;
        if (field.category === 'CONTACT' && field.fieldKey === 'phone') patch.primaryPhone = field.fieldValue;
        if (field.category === 'LOCATION' && field.fieldKey === 'address') patch.address = field.fieldValue;

        if (Object.keys(patch).length > 0) {
          await tx.business.update({
            where: { id: field.businessId },
            data: patch,
          });
        }
      }

      if (field.businessId) {
        const allFields = await tx.extractedField.findMany({
          where: { businessId: field.businessId },
          select: { verificationStatus: true, confidenceScore: true },
        });
        const verifiedCount = allFields.filter(
          (f) => f.verificationStatus === VerificationStatus.VERIFIED,
        ).length;
        const conflictedCount = allFields.filter(
          (f) => f.verificationStatus === VerificationStatus.CONFLICTED,
        ).length;

        const avgConfidence =
          allFields.length > 0
            ? Math.round(allFields.reduce((acc, f) => acc + f.confidenceScore, 0) / allFields.length)
            : 0;

        let overall: VerificationStatus = VerificationStatus.SOURCE_FOUND;
        if (conflictedCount > 0) overall = VerificationStatus.CONFLICTED;
        else if (verifiedCount >= 2) overall = VerificationStatus.VERIFIED;

        await tx.business.update({
          where: { id: field.businessId },
          data: {
            verificationStatus: overall,
            confidenceScore: avgConfidence,
          },
        });
      }

      return nextField;
    });

    this.events.emit(DomainEvents.FIELD_VERIFIED, {
      fieldId: field.id,
      businessId: field.businessId,
      status: params.newStatus,
    });
    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: params.admin.id,
      actorEmail: params.admin.email,
      actorRole: params.admin.role,
      action:
        params.newStatus === VerificationStatus.VERIFIED
          ? 'EXTRACTED_FIELD_VERIFIED'
          : 'EXTRACTED_FIELD_REJECTED',
      entityType: 'ExtractedField',
      entityId: field.id,
      details: { businessId: field.businessId, notes: params.notes },
    });

    return updated;
  }
}
