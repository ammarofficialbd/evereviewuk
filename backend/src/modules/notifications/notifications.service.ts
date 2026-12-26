import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvents } from '@shared/events/domain-events';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  @OnEvent(DomainEvents.SUBMISSION_CREATED)
  handleSubmissionCreated(payload: { submissionId: string; businessName: string }) {
    this.logger.log(
      `New business submission queued for review: ${payload.businessName} (${payload.submissionId})`,
    );
  }

  @OnEvent(DomainEvents.SCRAPE_JOB_COMPLETED)
  handleScrapeCompleted(payload: { scrapeJobId: string; status: string }) {
    this.logger.log(`Scrape job ${payload.scrapeJobId} finished with status ${payload.status}`);
  }

  @OnEvent(DomainEvents.SCRAPE_JOB_FAILED)
  handleScrapeFailed(payload: { scrapeJobId: string; error: string }) {
    this.logger.warn(`Scrape job ${payload.scrapeJobId} failed: ${payload.error}`);
  }

  @OnEvent(DomainEvents.BUSINESS_PUBLISHED)
  handleBusinessPublished(payload: { businessId: string; name: string }) {
    this.logger.log(`Business published to public directory: ${payload.name} (${payload.businessId})`);
  }
}
