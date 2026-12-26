export const DomainEvents = {
  SUBMISSION_CREATED: 'submission.created',
  SUBMISSION_REVIEWED: 'submission.reviewed',
  SCRAPE_JOB_QUEUED: 'scrape.job.queued',
  SCRAPE_JOB_COMPLETED: 'scrape.job.completed',
  SCRAPE_JOB_FAILED: 'scrape.job.failed',
  FIELD_VERIFIED: 'verification.field.updated',
  BUSINESS_PUBLISHED: 'business.published',
  AUDIT_RECORD: 'audit.record',
} as const;

export interface AuditEventPayload {
  actorId?: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  entityType: string;
  entityId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
}
