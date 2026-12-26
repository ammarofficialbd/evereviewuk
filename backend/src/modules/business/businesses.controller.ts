import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@shared/decorators/current-user.decorator';
import { Public } from '@shared/decorators/public.decorator';
import { AdminGuard } from '@shared/guards/admin.guard';
import type { AuthenticatedUser } from '@shared/contracts/auth.contracts';
import { BusinessesService } from './businesses.service';
import {
  BusinessQueryDto,
  CreateBusinessDto,
  UpdateBusinessDto,
} from './dto/business.dto';

@ApiTags('Businesses')
@Controller()
export class BusinessesController {
  constructor(private readonly businessesService: BusinessesService) {}

  @Public()
  @Get('businesses')
  listPublic(
    @Query() query: BusinessQueryDto,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.businessesService.listPublic(query, Number(page) || 1, Number(limit) || 20);
  }

  @Public()
  @Get('businesses/:id')
  getPublic(@Param('id') id: string) {
    return this.businessesService.getPublicBusiness(id);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Get('admin/businesses')
  listAdmin(
    @Query() query: BusinessQueryDto,
    @Query('page') page = '1',
    @Query('limit') limit = '25',
  ) {
    return this.businessesService.listAdmin(query, Number(page) || 1, Number(limit) || 25);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Get('admin/businesses/:id')
  getAdmin(@Param('id') id: string) {
    return this.businessesService.getAdminBusiness(id);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Post('admin/businesses')
  create(@Body() dto: CreateBusinessDto, @CurrentUser() user: AuthenticatedUser) {
    return this.businessesService.createBusiness(dto, user);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Patch('admin/businesses/:id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateBusinessDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.businessesService.updateBusiness(id, dto, user);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Post('admin/businesses/:id/publish')
  publish(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.businessesService.publishBusiness(id, user);
  }

  @ApiBearerAuth()
  @UseGuards(AdminGuard)
  @Delete('admin/businesses/:id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.businessesService.softDeleteBusiness(id, user);
  }
}
