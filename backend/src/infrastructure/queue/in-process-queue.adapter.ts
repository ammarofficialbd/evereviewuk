import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type {
  QueueEnqueueOptions,
  QueueJobHandler,
  ScrapeQueuePort,
} from './queue.port';

interface QueuedItem<T> {
  jobId: string;
  payload: T;
  timer?: NodeJS.Timeout;
}

/**
 * In-process async job queue implementing ScrapeQueuePort.
 * Designed so BullMQ + Redis can replace this adapter later without modifying domain modules.
 */
@Injectable()
export class InProcessQueueAdapter<T = unknown>
  implements ScrapeQueuePort<T>, OnModuleDestroy
{
  private readonly logger = new Logger(InProcessQueueAdapter.name);
  private readonly handlers = new Map<string, QueueJobHandler<T>>();
  private readonly queues = new Map<string, QueuedItem<T>[]>();
  private readonly activeCount = new Map<string, number>();
  private readonly cancelledJobs = new Set<string>();
  private readonly concurrency = 2;

  registerProcessor(queueName: string, handler: QueueJobHandler<T>): void {
    this.handlers.set(queueName, handler);
    if (!this.queues.has(queueName)) {
      this.queues.set(queueName, []);
      this.activeCount.set(queueName, 0);
    }
    this.logger.log(`Registered in-process queue processor: ${queueName}`);
  }

  async enqueue(
    queueName: string,
    payload: T,
    options: QueueEnqueueOptions,
  ): Promise<void> {
    this.cancelledJobs.delete(options.jobId);
    const list = this.queues.get(queueName) ?? [];
    this.queues.set(queueName, list);

    if (options.delayMs && options.delayMs > 0) {
      const item: QueuedItem<T> = { jobId: options.jobId, payload };
      item.timer = setTimeout(() => {
        item.timer = undefined;
        this.pump(queueName);
      }, options.delayMs);
      list.push(item);
      return;
    }

    list.push({ jobId: options.jobId, payload });
    // Defer pump to next tick so HTTP response returns immediately
    setImmediate(() => this.pump(queueName));
  }

  async cancel(queueName: string, jobId: string): Promise<boolean> {
    this.cancelledJobs.add(jobId);
    const list = this.queues.get(queueName);
    if (!list) return false;
    const idx = list.findIndex((item) => item.jobId === jobId);
    if (idx >= 0) {
      const [removed] = list.splice(idx, 1);
      if (removed?.timer) clearTimeout(removed.timer);
      return true;
    }
    return true;
  }

  isCancelled(jobId: string): boolean {
    return this.cancelledJobs.has(jobId);
  }

  getQueueStats(queueName: string): { pending: number; active: number } {
    return {
      pending: this.queues.get(queueName)?.length ?? 0,
      active: this.activeCount.get(queueName) ?? 0,
    };
  }

  private pump(queueName: string): void {
    const handler = this.handlers.get(queueName);
    const list = this.queues.get(queueName);
    if (!handler || !list) return;

    let active = this.activeCount.get(queueName) ?? 0;
    while (active < this.concurrency && list.length > 0) {
      const next = list.find((item) => !item.timer);
      if (!next) break;
      const idx = list.indexOf(next);
      list.splice(idx, 1);

      if (this.cancelledJobs.has(next.jobId)) {
        continue;
      }

      active += 1;
      this.activeCount.set(queueName, active);

      void Promise.resolve()
        .then(() => handler(next.payload))
        .catch((err) => {
          this.logger.error(
            `Queue job ${next.jobId} failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        })
        .finally(() => {
          const current = this.activeCount.get(queueName) ?? 1;
          this.activeCount.set(queueName, Math.max(0, current - 1));
          setImmediate(() => this.pump(queueName));
        });
    }
  }

  onModuleDestroy(): void {
    for (const list of this.queues.values()) {
      for (const item of list) {
        if (item.timer) clearTimeout(item.timer);
      }
      list.length = 0;
    }
  }
}
