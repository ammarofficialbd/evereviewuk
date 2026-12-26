import { reviewPrefix } from '../intelligence/maps-reviews';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessStatus, ReviewSentiment } from '@prisma/client';
import { PrismaService } from '@infrastructure/database/prisma.service';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import type { CreateBusinessReviewDto } from './dto/reviews.dto';

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  classifySentiment(rating: number): ReviewSentiment {
    if (rating >= 5) return ReviewSentiment.POSITIVE;
    if (rating <= 2) return ReviewSentiment.NEGATIVE;
    return ReviewSentiment.NEUTRAL;
  }

  async googleReviews(businessId: string, page = 1) {
    const business = await this.prisma.business.findFirst({
      where: { id: businessId, status: 'PUBLISHED', deletedAt: null },
      select: {
        googleMapsUrl: true,
        _count: {
          select: {
            reviews: {
              where: {
                deletedAt: null,
                externalRef: { startsWith: reviewPrefix },
              },
            },
          },
        },
        reviews: {
          where: { deletedAt: null, externalRef: { startsWith: reviewPrefix } },
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          skip: (Math.max(1, Math.min(100000, Math.floor(page))) - 1) * 40,
          take: 40,
          select: { id: true, authorName: true, comment: true, rating: true },
        },
      },
    });
    if (!business) throw new NotFoundException('Business not found.');
    return {
      items: business.reviews,
      total: business._count.reviews,
      url: business.googleMapsUrl,
    };
  }

  async listBusinessReviews(businessId: string) {
    const reviews = await this.prisma.businessReview.findMany({
      where: {
        businessId,
        deletedAt: null,
        OR: [
          { externalRef: null },
          { NOT: { externalRef: { startsWith: reviewPrefix } } },
        ],
      },
      orderBy: { publishedAt: 'desc' },
    });

    const summary = {
      total: reviews.length,
      positive: reviews.filter((r) => r.sentiment === ReviewSentiment.POSITIVE)
        .length,
      neutral: reviews.filter((r) => r.sentiment === ReviewSentiment.NEUTRAL)
        .length,
      negative: reviews.filter((r) => r.sentiment === ReviewSentiment.NEGATIVE)
        .length,
    };

    return { items: reviews, summary };
  }

  async createReview(
    businessId: string,
    user: AuthenticatedUser,
    dto: CreateBusinessReviewDto,
  ) {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
    });
    if (!business || business.deletedAt) {
      throw new NotFoundException('Business not found.');
    }
    if (business.status !== BusinessStatus.PUBLISHED) {
      throw new BadRequestException(
        'Reviews can only be submitted for published businesses.',
      );
    }

    const sentiment = this.classifySentiment(dto.rating);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.businessReview.findFirst({
        where: { businessId, userId: user.id, deletedAt: null },
      });

      if (existing) {
        const updated = await tx.businessReview.update({
          where: { id: existing.id },
          data: {
            rating: dto.rating,
            comment: dto.comment.trim(),
            sentiment,
          },
        });
        const newSum = business.ratingSum - existing.rating + dto.rating;
        const avg =
          business.reviewCount > 0 ? newSum / business.reviewCount : 0;
        await tx.business.update({
          where: { id: businessId },
          data: { ratingSum: newSum, averageRating: Number(avg.toFixed(2)) },
        });
        return updated;
      }

      const created = await tx.businessReview.create({
        data: {
          businessId,
          userId: user.id,
          authorName: user.name,
          rating: dto.rating,
          comment: dto.comment.trim(),
          sentiment,
        },
      });

      const newCount = business.reviewCount + 1;
      const newSum = business.ratingSum + dto.rating;
      await tx.business.update({
        where: { id: businessId },
        data: {
          reviewCount: newCount,
          ratingSum: newSum,
          averageRating: Number((newSum / newCount).toFixed(2)),
        },
      });

      return created;
    });
  }
}
