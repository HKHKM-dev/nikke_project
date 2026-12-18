import { describe, expect, it } from 'vitest';
import { fitRlCores, readRlShot, type RlCandidate } from '../dual-rl-cores.ts';

const B = 10000;
const key = (c: RlCandidate) => `${c.cores}:${c.crits}`;

describe('readRlShot', () => {
  it('2 ヒットの格子だけを候補にする', () => {
    expect(readRlShot(2 * B, B, 2).map(key)).toEqual(['0:0']);
    expect(readRlShot(2.5 * B, B, 2).map(key)).toEqual(['0:1']);
  });

  it('胴体 × 3 はコア 1 つか会心 2 つ、× 4 はコア 2 つか、コア 1 つと会心 2 つ', () => {
    expect(
      readRlShot(3 * B, B, 2)
        .map(key)
        .sort(),
    ).toEqual(['0:2', '1:0']);
    expect(
      readRlShot(4 * B, B, 2)
        .map(key)
        .sort(),
    ).toEqual(['1:2', '2:0']);
  });

  it('1 ヒットぶんの値（胴体 × 1・1.5）は候補が無い', () => {
    expect(readRlShot(B, B, 2)).toEqual([]);
    expect(readRlShot(1.5 * B, B, 2)).toEqual([]);
  });
});

describe('fitRlCores', () => {
  it('コアの数が決まった発だけなら、コアのヒットの割合が最尤', () => {
    const shots: RlCandidate[][] = [[{ cores: 2, crits: 1 }], [{ cores: 0, crits: 0 }], [{ cores: 2, crits: 0 }]];
    const fit = fitRlCores(shots, 0.15);
    expect(fit.p).toBeCloseTo(4 / 6, 3);
    expect(fit.coreCounts).toEqual([1, 0, 2]);
    expect(fit.coreHits).toBe(4);
    expect(fit.determined).toBe(3);
    expect(fit.sigma).toBeCloseTo(Math.sqrt(((4 / 6) * (2 / 6)) / 3), 3);
  });

  it('2 通りに当たる発は、会心率とコア命中率の 2 項の重みで分ける', () => {
    const ambiguous: RlCandidate[] = [
      { cores: 2, crits: 0 },
      { cores: 1, crits: 2 },
    ];
    const fit = fitRlCores([ambiguous, [{ cores: 0, crits: 0 }]], 0.15);
    expect(fit.determined).toBe(1);
    // 会心 2 つ（0.0225）は稀なので、ほとんどコア 2 つに寄る
    expect(fit.coreCounts[2]).toBeGreaterThan(0.9);
    expect(fit.coreCounts[1]).toBeLessThan(0.1);
  });
});
