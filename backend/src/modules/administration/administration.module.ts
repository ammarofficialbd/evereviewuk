import { Global, Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AuditLogsService } from './audit-logs.service';

@Global()
@Module({
  controllers: [AdminController],
  providers: [AdminService, AuditLogsService],
  exports: [AdminService, AuditLogsService],
})
export class AdministrationModule {}
