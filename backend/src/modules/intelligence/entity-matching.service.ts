import { Injectable } from '@nestjs/common';
import { PrismaService } from '@infrastructure/database/prisma.service';
import {
  extractCanonicalDomain,
  normalizePhoneDigits,
  tokenJaccardSimilarity,
} from '@shared/utilities/normalizers.util';

export interface EntityMatchCandidate {
  businessId: string;
  businessName: string;
  confidence: number;
  signals: string[];
  requiresAdminApproval: boolean;
}

@Injectable()
export class EntityMatchingService {
  constructor(private readonly prisma: PrismaService) {}

  async findCandidateMatches(params: {
    excludeBusinessId?: string;
    placeId?: string;
    websiteUrl?: string;
    phone?: string;
    name?: string;
  }): Promise<EntityMatchCandidate[]> {
    const domain = extractCanonicalDomain(params.websiteUrl);
    const phoneDigits = normalizePhoneDigits(params.phone);

    const candidates = await this.prisma.business.findMany({
      where: {
        deletedAt: null,
        ...(params.excludeBusinessId
          ? { id: { not: params.excludeBusinessId } }
          : {}),
        OR: [
          ...(params.placeId ? [{ placeId: params.placeId }] : []),
          ...(domain ? [{ domain }] : []),
          ...(phoneDigits
            ? [{ primaryPhone: { contains: phoneDigits.slice(-7) } }]
            : []),
        ],
      },
      take: 15,
      select: {
        id: true,
        name: true,
        placeId: true,
        domain: true,
        primaryPhone: true,
      },
    });

    const scored: EntityMatchCandidate[] = [];
    for (const c of candidates) {
      let score = 0;
      const signals: string[] = [];

      if (params.placeId && c.placeId === params.placeId) {
        score += 65;
        signals.push('place_id');
      }
      if (domain && c.domain === domain) {
        score += 50;
        signals.push('website_domain');
      }
      if (phoneDigits && normalizePhoneDigits(c.primaryPhone) === phoneDigits) {
        score += 35;
        signals.push('phone');
      }
      if (params.name) {
        const sim = tokenJaccardSimilarity(params.name, c.name);
        if (sim >= 0.6) {
          score += Math.round(sim * 30);
          signals.push('name_similarity');
        }
      }

      const bounded = Math.min(100, score);
      if (bounded > 0) {
        scored.push({
          businessId: c.id,
          businessName: c.name,
          confidence: bounded,
          signals,
          requiresAdminApproval: bounded < 85,
        });
      }
    }

    return scored.sort((a, b) => b.confidence - a.confidence);
  }
}
