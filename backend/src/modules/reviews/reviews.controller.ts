import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { Public } from '@shared/decorators/public.decorator';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { CreateBusinessReviewDto } from './dto/reviews.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('Reviews')
@Controller('businesses/:businessId/reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Public()
  @Get('google')
  google(
    @Param('businessId') businessId: string,
    @Query('page') page?: string,
  ) {
    return this.reviewsService.googleReviews(businessId, Number(page) || 1);
  }

  @Public()
  @Get()
  list(@Param('businessId') businessId: string) {
    return this.reviewsService.listBusinessReviews(businessId);
  }

  @ApiBearerAuth()
  @Post()
  create(
    @Param('businessId') businessId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBusinessReviewDto,
  ) {
    return this.reviewsService.createReview(businessId, user, dto);
  }
}
