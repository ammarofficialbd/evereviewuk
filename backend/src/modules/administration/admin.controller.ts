import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { IsOptional, IsString } from 'class-validator';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { Roles } from '@shared/decorators/roles.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import { RolesGuard } from '@shared/guards/roles.guard';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { NominatimGeocoderClient } from '@infrastructure/external-apis/nominatim-geocoder.client';
import { Public } from '@shared/decorators/public.decorator';
import { AdminService } from './admin.service';
import { AuditLogsService } from './audit-logs.service';

class UpsertSettingDto {
  @IsString()
  key!: string;

  value!: unknown;

  @IsOptional()
  @IsString()
  description?: string;
}

@ApiTags('Administration')
@Controller()
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly auditLogs: AuditLogsService,
    private readonly geocoder: NominatimGeocoderClient,
  ) {}

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Get('admin/overview')
  getOverview() {
    return this.adminService.getDashboardOverview();
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Get('admin/audit-logs')
  getAuditLogs(
    @Query('page') page = '1',
    @Query('limit') limit = '30',
    @Query('action') action?: string,
  ) {
    return this.auditLogs.listLogs({
      page: Number(page) || 1,
      limit: Number(limit) || 30,
      action,
    });
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Get('admin/settings')
  getSettings() {
    return this.adminService.getSettings();
  }

  @ApiBearerAuth()
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Put('admin/settings')
  upsertSetting(@Body() dto: UpsertSettingDto, @CurrentUser() user: AuthenticatedUser) {
    return this.adminService.upsertSetting(dto.key, dto.value, dto.description, user.email);
  }

  @Public()
  @Get('geocoding')
  async geocode(
    @Query('q') q?: string,
    @Query('lat') lat?: string,
    @Query('lng') lng?: string,
  ) {
    if (q && q.trim()) {
      return { suggestions: await this.geocoder.searchSuggestions(q.trim()) };
    }
    if (lat !== undefined && lng !== undefined) {
      const latNum = Number(lat);
      const lngNum = Number(lng);
      if (Number.isFinite(latNum) && Number.isFinite(lngNum)) {
        return { result: await this.geocoder.reverseGeocode(latNum, lngNum) };
      }
    }
    return { suggestions: [], result: null };
  }
}
