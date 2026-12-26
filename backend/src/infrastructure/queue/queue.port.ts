export const SCRAPE_QUEUE_PORT = Symbol('SCRAPE_QUEUE_PORT');

export type QueueJobHandler<T> = (payload: T) => Promise<void>;

export interface QueueEnqueueOptions {
  jobId: string;
  delayMs?: number;
}

export interface ScrapeQueuePort<T = unknown> {
  registerProcessor(queueName: string, handler: QueueJobHandler<T>): void;
  enqueue(queueName: string, payload: T, options: QueueEnqueueOptions): Promise<void>;
  cancel(queueName: string, jobId: string): Promise<boolean>;
  isCancelled(jobId: string): boolean;
  getQueueStats(queueName: string): { pending: number; active: number };
}
