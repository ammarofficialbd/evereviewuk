import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { VerificationStatus } from '@prisma/client';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { VerificationService } from './verification.service';

class VerifyFieldDto {
  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  applyToBusiness?: boolean;
}

@ApiTags('Verification')
@ApiBearerAuth()
@UseGuards(AdminGuard)
@Controller('admin')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Get('businesses/:id/verification')
  getOverview(@Param('id') id: string) {
    return this.verificationService.getBusinessVerificationOverview(id);
  }

  @Patch('extracted-fields/:id/verify')
  verifyField(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto?: VerifyFieldDto,
  ) {
    return this.verificationService.updateFieldVerification({
      fieldId: id,
      newStatus: VerificationStatus.VERIFIED,
      admin,
      notes: dto?.notes,
      applyToBusiness: dto?.applyToBusiness ?? true,
    });
  }

  @Patch('extracted-fields/:id/reject')
  rejectField(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto?: VerifyFieldDto,
  ) {
    return this.verificationService.updateFieldVerification({
      fieldId: id,
      newStatus: VerificationStatus.REJECTED,
      admin,
      notes: dto?.notes,
      applyToBusiness: false,
    });
  }
}
