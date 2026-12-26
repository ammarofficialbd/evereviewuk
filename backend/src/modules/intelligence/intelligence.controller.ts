import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import { UseGuards } from '@nestjs/common';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { StartScanDto } from './dto/start-scan.dto';
import { ScanManagementService } from './scan-management.service';

@ApiTags('Business Intelligence (Scraper)')
@UseGuards(AdminGuard)
@Controller('admin/business-intelligence/scans')
export class IntelligenceController {
  constructor(private readonly scanManagement: ScanManagementService) {}

  @Post()
  startScan(
    @Body() dto: StartScanDto,
    @CurrentUser() admin?: AuthenticatedUser,
  ) {
    return this.scanManagement.startScan(dto, admin);
  }

  @Get()
  listScans(@Query('page') page = '1', @Query('limit') limit = '20') {
    return this.scanManagement.listScans(
      Number(page) || 1,
      Number(limit) || 20,
    );
  }

  @Get('staging')
  listStaging(@Query('page') page = '1', @Query('limit') limit = '30') {
    return this.scanManagement.listStagingBusinesses(
      Number(page) || 1,
      Number(limit) || 30,
    );
  }

  @Get(':id')
  getScan(@Param('id') id: string) {
    return this.scanManagement.getScan(id);
  }

  @Get(':id/progress')
  getProgress(@Param('id') id: string) {
    return this.scanManagement.getScanProgress(id);
  }

  @Get(':id/results')
  getResults(@Param('id') id: string) {
    return this.scanManagement.getScanResults(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() admin?: AuthenticatedUser) {
    return this.scanManagement.cancelScan(id, admin);
  }

  @Post(':id/retry')
  retry(@Param('id') id: string, @CurrentUser() admin?: AuthenticatedUser) {
    return this.scanManagement.retryScan(id, admin);
  }
}
