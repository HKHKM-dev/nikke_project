// 別解の一覧の 1 行に出す、1 位との違い（alternatives.ts）
import { describe, expect, it } from 'vitest';
import { alternativeDiff } from './alternatives.ts';
import type { BuildRow, BuildView } from './buildStore.ts';

const row = (party: number, members: (number | null)[], total: number, fixed = false, enemyKey = 'e'): BuildRow => ({
  party,
  enemyKey,
  enemy: null,
  fixed,
  members,
  current: members,
  total,
  currentTotal: total,
  fullBurst: true,
  unsupported: false,
  indirect: false,
});
const viewOf = (rows: BuildRow[]): BuildView => ({
  rows,
  total: rows.reduce((sum, r) => sum + (r.total ?? 0), 0),
  currentTotal: null,
  moved: true,
});

describe('alternativeDiff', () => {
  const top = viewOf([row(0, [1, 2], 60), row(1, [3, 4], 40), row(2, [9, 8], 100, true)]);

  it('counts the teams and the members that differ from the top set (fixed parties are not counted)', () => {
    // 編成 01 は並びだけが違い、編成 02 は 4 → 5。固定した編成 03 は見ない
    const view = viewOf([row(0, [2, 1], 58), row(1, [3, 5], 32), row(2, [7, 6], 100, true)]);
    const diff = alternativeDiff(top, view);
    expect(diff).toMatchObject({ teams: 1, entering: [5], leaving: [4] });
    expect(diff.gap).toBeCloseTo(0.05);
  });

  it('has no entering or leaving members when the same members are split differently', () => {
    const view = viewOf([row(0, [1, 3], 50), row(1, [2, 4], 48), row(2, [9, 8], 100, true)]);
    expect(alternativeDiff(top, view)).toMatchObject({ teams: 2, entering: [], leaving: [] });
  });

  it('counts the teams that swap their enemies as different teams', () => {
    const first = viewOf([row(0, [1, 2], 60, false, 'a'), row(1, [3, 4], 40, false, 'b')]);
    const swapped = viewOf([row(0, [3, 4], 45, false, 'a'), row(1, [1, 2], 50, false, 'b')]);
    expect(alternativeDiff(first, swapped)).toMatchObject({ teams: 2, entering: [], leaving: [] });
  });

  it('is zero for the top set itself', () => {
    expect(alternativeDiff(top, top)).toEqual({ gap: 0, teams: 0, entering: [], leaving: [] });
  });
});
