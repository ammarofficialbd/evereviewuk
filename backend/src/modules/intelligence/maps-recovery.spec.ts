import {
  checkResponse,
  mapsPacer,
  nextSchedule,
  readSchedule,
  TemporaryMapsError,
} from './maps-recovery';

it('uses the longer of server delay and exponential backoff', () => {
  const now = Date.UTC(2026, 0, 1);
  for (const value of ['120', new Date(now + 120000).toUTCString()]) {
    let cause: unknown;
    try {
      checkResponse(429, value, now);
    } catch (e) {
      cause = e;
    }
    expect(cause).toBeInstanceOf(TemporaryMapsError);
    const plan = nextSchedule('COLLECT', 0, cause as TemporaryMapsError, now);
    expect(plan.at).toBe(now + 120000);
    expect(plan.limited).toBe(true);
    expect(readSchedule(JSON.stringify(plan))).toEqual(plan);
  }
  expect(
    nextSchedule('DISCOVERY', 2, new TemporaryMapsError('timeout'), now).at,
  ).toBe(now + 60000);
  expect(readSchedule('invalid')).toBeUndefined();
});
it('never treats denied access as a transient server issue', () => {
  for (const code of [401, 403, 404])
    expect(() => checkResponse(code)).not.toThrow();
  expect(() => checkResponse(503)).toThrow(TemporaryMapsError);
});
it('paces actions without reserving quota early', async () => {
  jest.useFakeTimers();
  try {
    const reserve = jest.fn().mockResolvedValue(undefined);
    const pace = mapsPacer(2000);
    await pace(reserve);
    const pending = pace(reserve);
    await jest.advanceTimersByTimeAsync(1999);
    expect(reserve).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await pending;
    expect(reserve).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});
