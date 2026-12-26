import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { BusinessStatus, SourceType } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { DomainEvents } from '@shared/events/domain-events';
import {
  extractCanonicalDomain,
  normalizeBusinessName,
  slugifyBusinessName,
} from '@shared/utilities/normalizers.util';
import { BusinessesRepository } from './businesses.repository';
import type {
  BusinessQueryDto,
  CreateBusinessDto,
  UpdateBusinessDto,
} from './dto/business.dto';

@Injectable()
export class BusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: BusinessesRepository,
    private readonly events: EventEmitter2,
  ) {}

  async listPublic(query: BusinessQueryDto, page = 1, limit = 20) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const [items, total] = await this.repository.findPublicList({
      q: query.q,
      category: query.category,
      city: query.city,
      skip,
      take: safeLimit,
    });
    return { items, total, page, limit: safeLimit };
  }

  async listAdmin(query: BusinessQueryDto, page = 1, limit = 25) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const [items, total] = await this.repository.findAdminList({
      q: query.q,
      category: query.category,
      status: query.status,
      skip,
      take: safeLimit,
    });
    return { items, total, page, limit: safeLimit };
  }

  async getPublicBusiness(idOrSlug: string) {
    const business = await this.repository.findDetailedByIdOrSlug(idOrSlug);
    if (!business || business.status !== BusinessStatus.PUBLISHED) {
      throw new NotFoundException('Business not found.');
    }
    return business;
  }

  async getAdminBusiness(idOrSlug: string) {
    const business = await this.repository.findDetailedByIdOrSlug(idOrSlug);
    if (!business) {
      throw new NotFoundException('Business not found.');
    }
    return business;
  }

  async createBusiness(dto: CreateBusinessDto, admin: AuthenticatedUser) {
    const slug = `${slugifyBusinessName(dto.name)}-${Date.now().toString(36)}`;
    const business = await this.prisma.business.create({
      data: {
        slug,
        name: dto.name.trim(),
        normalizedName: normalizeBusinessName(dto.name),
        category: dto.category.trim(),
        description: dto.description?.trim() || null,
        website: dto.website?.trim() || null,
        domain: extractCanonicalDomain(dto.website),
        placeId: dto.placeId?.trim() || null,
        googleMapsUrl: dto.googleMapsUrl?.trim() || null,
        country: dto.country?.trim() || null,
        city: dto.city?.trim() || null,
        address: dto.address?.trim() || null,
        lat: dto.lat ?? null,
        lng: dto.lng ?? null,
        primaryPhone: dto.primaryPhone?.trim() || null,
        primaryEmail: dto.primaryEmail?.trim().toLowerCase() || null,
        listingMode: dto.listingMode ?? 'STANDALONE',
        status: BusinessStatus.DRAFT,
        ownerId: admin.id,
        ...(dto.services && dto.services.length > 0
          ? {
              services: {
                create: dto.services.slice(0, 20).map((s) => ({
                  name: s.trim(),
                  verification: 'VERIFIED',
                })),
              },
            }
          : {}),
        sources: {
          create: {
            sourceType: SourceType.ADMIN_MANUAL,
            sourceUrl: dto.website || dto.googleMapsUrl || 'admin://manual-entry',
            sourceTitle: `Created by admin ${admin.email}`,
          },
        },
      },
      include: { services: true, socials: true, locations: true },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'BUSINESS_CREATED',
      entityType: 'Business',
      entityId: business.id,
    });

    return business;
  }

  async updateBusiness(id: string, dto: UpdateBusinessDto, admin: AuthenticatedUser) {
    const existing = await this.prisma.business.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Business not found.');
    }

    const updated = await this.prisma.business.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name.trim(), normalizedName: normalizeBusinessName(dto.name) } : {}),
        ...(dto.category ? { category: dto.category.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.website !== undefined
          ? { website: dto.website, domain: extractCanonicalDomain(dto.website) }
          : {}),
        ...(dto.placeId !== undefined ? { placeId: dto.placeId } : {}),
        ...(dto.googleMapsUrl !== undefined ? { googleMapsUrl: dto.googleMapsUrl } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        ...(dto.city !== undefined ? { city: dto.city } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.lat !== undefined ? { lat: dto.lat } : {}),
        ...(dto.lng !== undefined ? { lng: dto.lng } : {}),
        ...(dto.primaryPhone !== undefined ? { primaryPhone: dto.primaryPhone } : {}),
        ...(dto.primaryEmail !== undefined ? { primaryEmail: dto.primaryEmail } : {}),
        ...(dto.status ? { status: dto.status } : {}),
      },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'BUSINESS_UPDATED',
      entityType: 'Business',
      entityId: id,
    });

    return updated;
  }

  async publishBusiness(id: string, admin: AuthenticatedUser) {
    const existing = await this.prisma.business.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Business not found.');
    }

    const published = await this.prisma.business.update({
      where: { id },
      data: {
        status: BusinessStatus.PUBLISHED,
        publishedAt: existing.publishedAt ?? new Date(),
      },
    });

    this.events.emit(DomainEvents.BUSINESS_PUBLISHED, {
      businessId: published.id,
      name: published.name,
    });
    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'BUSINESS_PUBLISHED',
      entityType: 'Business',
      entityId: id,
    });

    return published;
  }

  async softDeleteBusiness(id: string, admin: AuthenticatedUser) {
    const existing = await this.prisma.business.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Business not found.');
    }

    await this.prisma.business.update({
      where: { id },
      data: { deletedAt: new Date(), status: BusinessStatus.ARCHIVED },
    });

    this.events.emit(DomainEvents.AUDIT_RECORD, {
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'BUSINESS_ARCHIVED',
      entityType: 'Business',
      entityId: id,
    });

    return { deleted: true, id };
  }
}
