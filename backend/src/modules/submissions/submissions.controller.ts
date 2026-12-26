import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SubmissionStatus } from '@prisma/client';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { CreateSubmissionDto, ReviewSubmissionDto } from './dto/submissions.dto';
import { SubmissionsService } from './submissions.service';

@ApiTags('Submissions')
@ApiBearerAuth()
@Controller()
export class SubmissionsController {
  constructor(private readonly submissionsService: SubmissionsService) {}

  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('submissions')
  create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSubmissionDto) {
    return this.submissionsService.createSubmission(user, dto);
  }

  @Get('submissions/my')
  listMine(@CurrentUser() user: AuthenticatedUser) {
    return this.submissionsService.getMySubmissions(user.id);
  }

  @Get('submissions/:id')
  getOne(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.submissionsService.getSubmissionById(id, user);
  }

  @UseGuards(AdminGuard)
  @Get('admin/submissions')
  listForAdmin(
    @Query('status') status?: SubmissionStatus,
    @Query('page') page = '1',
    @Query('limit') limit = '25',
  ) {
    return this.submissionsService.listAdminSubmissions({
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 25,
    });
  }

  @UseGuards(AdminGuard)
  @Get('admin/submissions/:id')
  getOneForAdmin(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.submissionsService.getSubmissionById(id, user);
  }

  @UseGuards(AdminGuard)
  @Patch('admin/submissions/:id/review')
  review(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ReviewSubmissionDto,
  ) {
    return this.submissionsService.reviewSubmission(id, user, dto);
  }

  @UseGuards(AdminGuard)
  @Post('admin/submissions/:id/approve')
  approve(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: ReviewSubmissionDto,
  ) {
    return this.submissionsService.approveSubmission(id, user, dto?.reviewNotes);
  }

  @UseGuards(AdminGuard)
  @Post('admin/submissions/:id/reject')
  reject(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto?: ReviewSubmissionDto,
  ) {
    return this.submissionsService.rejectSubmission(id, user, dto?.reviewNotes);
  }
}
