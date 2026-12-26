import { Global, Module } from '@nestjs/common';
import { InProcessQueueAdapter } from './in-process-queue.adapter';
import { SCRAPE_QUEUE_PORT } from './queue.port';

@Global()
@Module({
  providers: [
    InProcessQueueAdapter,
    {
      provide: SCRAPE_QUEUE_PORT,
      useExisting: InProcessQueueAdapter,
    },
  ],
  exports: [SCRAPE_QUEUE_PORT, InProcessQueueAdapter],
})
export class QueueModule {}
