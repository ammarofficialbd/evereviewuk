import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    try {
      await this.$connect();
      this.logger.log('Connected to MySQL database via Prisma');
    } catch (error) {
      this.logger.warn(
        `Database connection unavailable at startup (${error instanceof Error ? error.message : String(error)}). Endpoints requiring DB will fail until MySQL is running.`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
