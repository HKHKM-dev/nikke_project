import { describe, expect, it } from 'vitest';
import { insideSlanted } from './stageCollision.ts';

// 幅 100・高さ 400 のスロットを 6 度傾けた外枠（横のずれは約 42）
const rect = { left: 0, right: 142, top: 0, bottom: 400 };

describe('insideSlanted', () => {
  it.each([
    ['中央', 71, 200, true],
    ['左上の角（傾きの外）', 20, 10, false],
    ['左下', 10, 390, true],
    ['右上', 130, 10, true],
    ['右下の角（傾きの外）', 120, 390, false],
    ['枠の下', 50, 401, false],
  ])('%s', (_name, x, y, inside) => {
    expect(insideSlanted(rect, { x, y })).toBe(inside);
  });
});
