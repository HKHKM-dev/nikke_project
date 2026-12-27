import { describe, expect, it } from 'vitest';
import { contributions } from './contribution.ts';

const rows = (...damages: (number | null)[]) =>
  contributions(damages.map((damage, slotIndex) => ({ slotIndex, damage }))).map((r) => [r.slotIndex, r.share]);

describe('contributions', () => {
  it('ダメージの大きい順に並べ、同じ値はスロットの順にする', () => {
    expect(rows(20, 40, 20, 20)).toEqual([
      [1, 0.4],
      [0, 0.2],
      [2, 0.2],
      [3, 0.2],
    ]);
  });
  it('計算できていないスロットがあれば最後に置き、割合は出さない', () => {
    expect(rows(null, 0, 40)).toEqual([
      [2, null],
      [1, null],
      [0, null],
    ]);
  });
  it('合計が 0 なら割合を出さない', () => {
    expect(rows(0, 0)).toEqual([
      [0, null],
      [1, null],
    ]);
  });
});
