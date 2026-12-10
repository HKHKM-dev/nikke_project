// 1 発の増分に乗ったヒットの和（hitSumDamage の丸めの順。V-0934）
import { describe, expect, it } from 'vitest';
import { roundedHitSum } from '../observations/metrics/damage.ts';

describe('roundedHitSum', () => {
  it('rounds each hit before summing (not the sum)', () => {
    // 足してから丸めると 5 × 374,175.2 = 1,870,876
    expect(roundedHitSum([{ count: 5, value: 374175.2 }])).toBe(1870875);
    // 会心は切り上がる: 7 × 49,181 + 2 × 73,772
    expect(
      roundedHitSum([
        { count: 7, value: 49181.2071 },
        { count: 2, value: 73771.81065 },
      ]),
    ).toBe(491811);
  });

  it('skips the cells with no hits, even when their value is on the rounding border', () => {
    expect(
      roundedHitSum([
        { count: 2, value: 100.2 },
        { count: 0, value: 150.5 },
      ]),
    ).toBe(200);
  });

  it('refuses a cell whose value is near the rounding border, and a sum with no hits', () => {
    expect(() => roundedHitSum([{ count: 3, value: 150.4999 }])).toThrow(/丸めの境/);
    expect(() => roundedHitSum([{ count: 3, value: 150.52 }])).toThrow(/丸めの境/);
    expect(() => roundedHitSum([{ count: 0, value: 100.2 }])).toThrow(/どれも 0/);
  });
});
