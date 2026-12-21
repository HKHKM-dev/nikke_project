import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from './client.ts';

describe('mapWithConcurrency', () => {
  it('keeps the input order', async () => {
    expect(await mapWithConcurrency([3, 1, 2], 2, async (n) => n * 10)).toEqual([30, 10, 20]);
  });

  it('rejects a concurrency that is not a positive integer (NaN would run nothing)', async () => {
    for (const c of [Number.NaN, 0, 1.5])
      await expect(mapWithConcurrency([1], c, async (n) => n)).rejects.toThrow(RangeError);
  });
});
