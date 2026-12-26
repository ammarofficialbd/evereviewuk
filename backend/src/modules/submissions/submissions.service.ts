import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  BusinessStatus,
  SourceType,
  SubmissionStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { DomainEvents } from '@shared/events/domain-events';
import {
  extractCanonicalDomain,
  normalizeBusinessName,
  slugifyBusinessName,
} from '@shared/utilities/normalizers.util';
import { assertPublicRoutableUrl } from '@shared/utilities/ssrf.util';
import type { CreateSubmissionDto, ReviewSubmissionDto } from './dto/submissions.dto';

@Injectable()
export class SubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  async createSubmission(user: AuthenticatedUser, dto: CreateSubmissionDto) {
    if (dto.googleMapsUrl) {
      await assertPublicRoutableUrl(dto.googleMapsUrl).catch((err) => {
        throw new BadRequestException(`Invalid Google Maps URL: ${err.message}`);
      });
    }
    if (dto.officialWebsite) {
      await assertPublicRoutableUrl(dto.officialWebsite).catch((err) => {
        throw new BadRequestException(`Invalid website URL: ${err.message}`);
      });
    }

    const canonicalDomain = extractCanonicalDomain(dto.officialWebsite);
    const normalizedName = normalizeBusinessName(dto.businessName);

    const existingDuplicate = await this.prisma.business.findFirst({
      where: {
        deletedAt: null,
        OR: [
          ...(canonicalDomain ? [{ domain: canonicalDomain }] : []),
          { normalizedName, city: dto.city.trim() },
        ],
      },
      select: { id: true, name: true, status: true },
    });

    const submission = await this.prisma.businessSubmission.create({
      data: {
        submittedById: user.id,
        businessName: dto.businessName.trim(),
        googleMapsUrl: dto.googleMapsUrl?.trim() || null,
        officialWebsite: dto.officialWebsite?.trim() || null,
        canonicalDomain,
        category: dto.category.trim(),
        country: dto.country.trim(),
        city: dto.city.trim(),
        description: dto.description?.trim() || null,
        submitterName: dto.submitterName.trim(),
        submitterEmail: dto.submitterEmail.trim().toLowerCase(),
        status: SubmissionStatus.PENDING,
        duplicateMatchId: existingDuplicate?.id ?? null,
      },
    });

    this.events.emit(DomainEvents.SUBMISSION_CREATED, {
      submissionId: submission.id,
      businessName: submission.businessName,
    });
    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'SUBMISSION_CREATED',
      entityType: 'BusinessSubmission',
      entityId: submission.id,
      details: {
        businessName: submission.businessName,
        duplicateMatchId: existingDuplicate?.id ?? null,
      },
    });

    return {
      submission,
      possibleDuplicate: existingDuplicate,
    };
  }

  async getMySubmissions(userId: string) {
    return this.prisma.businessSubmission.findMany({
      where: { submittedById: userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getSubmissionById(id: string, user: AuthenticatedUser) {
    const submission = await this.prisma.businessSubmission.findUnique({
      where: { id },
      include: {
        business: { select: { id: true, name: true, slug: true, status: true } },
        scrapeJobs: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, status: true, progressPercent: true, createdAt: true },
        },
      },
    });

    if (!submission || submission.deletedAt) {
      throw new NotFoundException('Submission not found.');
    }

    const isAdmin = user.role === UserRole.ADMIN || user.role === UserRole.SUPER_ADMIN;
    if (!isAdmin && submission.submittedById !== user.id) {
      throw new ForbiddenException('You can only access your own submissions.');
    }

    return submission;
  }

  async listAdminSubmissions(params: { status?: SubmissionStatus; page?: number; limit?: number }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 25));
    const where = {
      deletedAt: null,
      ...(params.status ? { status: params.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.businessSubmission.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          submittedBy: { select: { id: true, name: true, email: true } },
          business: { select: { id: true, name: true, status: true } },
        },
      }),
      this.prisma.businessSubmission.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async reviewSubmission(id: string, admin: AuthenticatedUser, dto: ReviewSubmissionDto) {
    const submission = await this.prisma.businessSubmission.findUnique({ where: { id } });
    if (!submission || submission.deletedAt) {
      throw new NotFoundException('Submission not found.');
    }

    const updated = await this.prisma.businessSubmission.update({
      where: { id },
      data: {
        status: dto.status ?? SubmissionStatus.UNDER_REVIEW,
        reviewNotes: dto.reviewNotes ?? submission.reviewNotes,
        reviewedById: admin.id,
        reviewedAt: new Date(),
      },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'SUBMISSION_REVIEWED',
      entityType: 'BusinessSubmission',
      entityId: id,
      details: { status: updated.status },
    });

    return updated;
  }

  async approveSubmission(id: string, admin: AuthenticatedUser, reviewNotes?: string) {
    const submission = await this.prisma.businessSubmission.findUnique({ where: { id } });
    if (!submission || submission.deletedAt) {
      throw new NotFoundException('Submission not found.');
    }

    let businessId = submission.businessId;
    if (!businessId) {
      const normalized = normalizeBusinessName(submission.businessName);
      const uniqueSuffix = Date.now().toString(36);
      const slug = `${slugifyBusinessName(submission.businessName)}-${uniqueSuffix}`;

      const business = await this.prisma.business.create({
        data: {
          slug,
          name: submission.businessName,
          normalizedName: normalized,
          category: submission.category,
          description: submission.description,
          website: submission.officialWebsite,
          domain: submission.canonicalDomain,
          googleMapsUrl: submission.googleMapsUrl,
          country: submission.country,
          city: submission.city,
          status: BusinessStatus.DRAFT,
          sources: {
            create: {
              sourceType: SourceType.USER_SUBMISSION,
              sourceUrl:
                submission.officialWebsite ||
                submission.googleMapsUrl ||
                `submission://${submission.id}`,
              sourceTitle: `User submission by ${submission.submitterName}`,
              attribution: 'Submitted via EveryView community form',
            },
          },
        },
      });
      businessId = business.id;
    }

    const updated = await this.prisma.businessSubmission.update({
      where: { id },
      data: {
        status: SubmissionStatus.APPROVED,
        businessId,
        reviewedById: admin.id,
        reviewedAt: new Date(),
        ...(reviewNotes ? { reviewNotes } : {}),
      },
      include: {
        business: true,
      },
    });

    this.events.emit(DomainEvents.SUBMISSION_REVIEWED, {
      submissionId: id,
      status: SubmissionStatus.APPROVED,
      businessId,
    });
    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'SUBMISSION_APPROVED',
      entityType: 'BusinessSubmission',
      entityId: id,
      details: { businessId },
    });

    return updated;
  }

  async rejectSubmission(id: string, admin: AuthenticatedUser, reviewNotes?: string) {
    const submission = await this.prisma.businessSubmission.findUnique({ where: { id } });
    if (!submission || submission.deletedAt) {
      throw new NotFoundException('Submission not found.');
    }

    const updated = await this.prisma.businessSubmission.update({
      where: { id },
      data: {
        status: SubmissionStatus.REJECTED,
        reviewedById: admin.id,
        reviewedAt: new Date(),
        ...(reviewNotes ? { reviewNotes } : {}),
      },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'SUBMISSION_REJECTED',
      entityType: 'BusinessSubmission',
      entityId: id,
      details: { reviewNotes },
    });

    return updated;
  }
}
