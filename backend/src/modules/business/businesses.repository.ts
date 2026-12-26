import { Injectable } from '@nestjs/common';
import { BusinessStatus, Prisma } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';

@Injectable()
export class BusinessesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findPublicList(params: {
    q?: string;
    category?: string;
    city?: string;
    skip: number;
    take: number;
  }) {
    const where: Prisma.BusinessWhereInput = {
      deletedAt: null,
      status: BusinessStatus.PUBLISHED,
      ...(params.category ? { category: params.category } : {}),
      ...(params.city ? { city: { contains: params.city } } : {}),
      ...(params.q
        ? {
            OR: [
              { name: { contains: params.q } },
              { description: { contains: params.q } },
              { city: { contains: params.q } },
            ],
          }
        : {}),
    };

    return Promise.all([
      this.prisma.business.findMany({
        where,
        orderBy: [
          { operationalStatus: 'asc' },
          { isPromoted: 'desc' },
          { averageRating: 'desc' },
          { createdAt: 'desc' },
        ],
        skip: params.skip,
        take: params.take,
        include: {
          services: true,
          hours: true,
          socials: true,
          locations: true,
        },
      }),
      this.prisma.business.count({ where }),
    ]);
  }

  findAdminList(params: {
    q?: string;
    category?: string;
    status?: BusinessStatus;
    skip: number;
    take: number;
  }) {
    const where: Prisma.BusinessWhereInput = {
      deletedAt: null,
      ...(params.status ? { status: params.status } : {}),
      ...(params.category ? { category: params.category } : {}),
      ...(params.q
        ? {
            OR: [
              { name: { contains: params.q } },
              { domain: { contains: params.q } },
              { city: { contains: params.q } },
            ],
          }
        : {}),
    };

    return Promise.all([
      this.prisma.business.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: params.skip,
        take: params.take,
        include: {
          _count: {
            select: {
              scrapeJobs: true,
              extractedFields: true,
              sources: true,
              reviews: true,
            },
          },
        },
      }),
      this.prisma.business.count({ where }),
    ]);
  }

  findDetailedByIdOrSlug(idOrSlug: string) {
    return this.prisma.business.findFirst({
      where: {
        deletedAt: null,
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
      },
      include: {
        locations: true,
        contacts: true,
        socials: true,
        products: true,
        services: true,
        people: true,
        hours: true,
        sources: { orderBy: { retrievedAt: 'desc' } },
        reviews: {
          where: { deletedAt: null },
          orderBy: { publishedAt: 'desc' },
          take: 25,
        },
      },
    });
  }
}
