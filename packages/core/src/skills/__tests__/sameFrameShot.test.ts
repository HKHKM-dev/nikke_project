// 同じフレームの発のまとめ（ShotEvent.shots）。命中などは発の平均で、回数の量は平均 × 発の数（plan/design-mg-start-misses.md 3 節）
import { describe, expect, it } from 'vitest';
import { addSameFrameShot, chanceQ, shotCountWeight, shotEventOf, type ShotEvent } from '../../sim/effects/triggers.ts';

const shot = (hits: number, coreHits: number): ShotEvent =>
  shotEventOf(false, undefined, false, false, hits, coreHits, hits * 0.5, hits * 0.5, hits, false, false);

describe('addSameFrameShot', () => {
  it('keeps the values of equal shots and counts both', () => {
    const merged = addSameFrameShot(shot(0.99, 0.2), shot(0.99, 0.2));
    expect(merged.shots).toBe(2);
    expect(merged.hits).toBe(0.99);
    expect(shotCountWeight('normalHit', merged)).toBeCloseTo(1.98, 12);
  });

  it('averages shots with different hit weights, so the count is their sum', () => {
    const merged = addSameFrameShot(shot(0.7, 0.1), shot(1, 0.3));
    expect(merged.hits).toBeCloseTo(0.85, 12);
    expect(merged.coreHits).toBeCloseTo(0.2, 12);
    expect(merged.critHits).toBeCloseTo(0.425, 12);
    expect(merged.pellets).toBeCloseTo(0.85, 12);
    expect(shotCountWeight('normalHit', merged)).toBeCloseTo(1.7, 12);
    expect(shotCountWeight('coreHit', merged)).toBeCloseTo(0.4, 12);
    // 確率のきっかけは 1 発の確率（平均の命中で）で、発の数だけ機会を積む
    expect(chanceQ({ count: 'normalHit', chance: 0.5 }, merged)).toBeCloseTo(0.425, 12);
  });
});
