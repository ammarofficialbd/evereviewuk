import { z } from 'zod';

export class MapsError extends Error {}
export class TemporaryMapsError extends MapsError {
  constructor(
    message: string,
    readonly retryAfterMs = 0,
    readonly limited = false,
  ) {
    super(message);
  }
}

export function checkResponse(
  status: number,
  header?: string,
  now = Date.now(),
) {
  if (status !== 429 && status !== 408 && !(status >= 500 && status < 600))
    return;
  const value = header?.trim() ?? '';
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - now;
  const limited = status === 429;
  throw new TemporaryMapsError(
    'Google Maps HTTP ' + status,
    Number.isFinite(ms) ? Math.max(0, ms) : 0,
    limited,
  );
}

// WAITING jobs use the existing error column for a small restart-safe schedule.
const schedule = z.object({
  phase: z.enum(['DISCOVERY', 'COLLECT']),
  attempt: z.number().int().min(1).max(4),
  at: z.number().int().positive(),
  limited: z.boolean(),
  reason: z.string().max(60),
});
export type Schedule = z.infer<typeof schedule>;
export function readSchedule(raw: string | null): Schedule | undefined {
  try {
    return schedule.safeParse(JSON.parse(raw ?? '')).data;
  } catch {
    return undefined;
  }
}
export function nextSchedule(
  phase: string,
  previous: number,
  error: TemporaryMapsError,
  now = Date.now(),
): Schedule {
  const base = error.limited ? 60000 : 15000;
  const wait = Math.max(error.retryAfterMs, base * 2 ** previous);
  return schedule.parse({
    phase,
    attempt: previous + 1,
    at: now + wait,
    limited: error.limited,
    reason: error.message.slice(0, 60),
  });
}

export function mapsPacer(intervalMs: number) {
  let next = 0;
  return async (reserve: () => Promise<void>) => {
    const delay = next - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    await reserve();
    next = Date.now() + intervalMs;
  };
}
