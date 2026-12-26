import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import configuration from '@config/configuration';
import { validationSchema } from '@config/validation.schema';
import { BrowserModule } from '@infrastructure/browser/browser.module';
import { DatabaseModule } from '@infrastructure/database/database.module';
import { ExternalApisModule } from '@infrastructure/external-apis/external-apis.module';
import { QueueModule } from '@infrastructure/queue/queue.module';
import { StorageModule } from '@infrastructure/storage/storage.module';
import { AdministrationModule } from '@modules/administration/administration.module';
import { BusinessModule } from '@modules/business/business.module';
import { IdentityModule } from '@modules/identity/identity.module';
import { IntelligenceModule } from '@modules/intelligence/intelligence.module';
import { NotificationsModule } from '@modules/notifications/notifications.module';
import { ReviewsModule } from '@modules/reviews/reviews.module';
import { ScrapingModule } from '@modules/scraping/scraping.module';
import { SubmissionsModule } from '@modules/submissions/submissions.module';
import { VerificationModule } from '@modules/verification/verification.module';
import { JwtAuthGuard } from '@shared/guards/jwt-auth.guard';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema,
      envFilePath: ['.env', '.env.local'],
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers[\"set-cookie\"]'],
          level: config.get<string>('logLevel') || 'debug',
          transport:
            config.get<string>('nodeEnv') !== 'production'
              ? { target: 'pino-pretty', options: { singleLine: true } }
              : undefined,
        },
      }),
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 120,
      },
    ]),
    EventEmitterModule.forRoot(),
    DatabaseModule,
    QueueModule,
    BrowserModule,
    StorageModule,
    ExternalApisModule,
    IdentityModule,
    AdministrationModule,
    NotificationsModule,
    BusinessModule,
    SubmissionsModule,
    ScrapingModule,
    IntelligenceModule,
    VerificationModule,
    ReviewsModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
