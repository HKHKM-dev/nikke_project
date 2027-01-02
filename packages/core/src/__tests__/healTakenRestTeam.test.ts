// 残りの受けるHP回復量▲と、シラツルの回復独占誓約（plan/design-hp-heal-over-time.md 2.4 節）
import { describe, expect, it } from 'vitest';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf, selfHpRatioOf } from '../sim/effects/holders.ts';
import type { TeamPlan } from '../sim/frame/plan.ts';
import { fixedSlot, fixedTeam } from './teamHelpers.ts';

const SPEC = { hp: true, defence: true } as const;
const planOf = (...ids: number[]) =>
  planTeamRun(
    fixedTeam(
      ids.map((id) => fixedSlot(id, SPEC)),
      0,
    ),
  );
/** 枠 source の受けるHP回復量▲が付いたフレームごとの、付いた枠（若い順） */
function healTakenHolders(plan: TeamPlan, source: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const i of itemsOf(plan.history, { sourceSlotIndex: source, named: false, stat: 'healTaken' }))
    out.set(i.start, [...(out.get(i.start) ?? []), Number(i.holder)].sort());
  return out;
}

describe('受けるHP回復量▲の対象', () => {
  // マスト（350）のバーストの最大HP のみ▲ の間は、味方の HP の割合が枠ごとに違う
  it('gives Sakura S2 to the 2 allies with the lowest HP ratio on the firing frame', () => {
    const plan = planOf(836, 350, 222, 271, 830);
    const fires = healTakenHolders(plan, 0);
    expect(fires.size).toBeGreaterThan(10);
    for (const [f, holders] of fires) {
      const order = [0, 1, 2, 3, 4].sort(
        (a, b) => selfHpRatioOf(plan.history, a, f) - selfHpRatioOf(plan.history, b, f) || a - b,
      );
      // 維持の途中の付け直しは新しい件にならないので、付いた枠は 2 機のうちの一部のことがある
      const active = itemsOf(plan.history, { sourceSlotIndex: 0, named: false, stat: 'healTaken' }).filter(
        (i) => i.start <= f && f < i.end,
      );
      const top = order.slice(0, 2);
      expect(top).toEqual(expect.arrayContaining(holders));
      expect(active.map((i) => i.holder)).toEqual(expect.arrayContaining(top));
    }
    expect(new Set([...fires.values()].map(String)).size).toBeGreaterThan(1);
  });

  // スペック固定の最大HP は 火力型 < 支援型 < 防御型（クラウン 330）
  it('gives Pascal S2 to the 3 allies with the lowest HP, leaving out the Defender', () => {
    const fires = healTakenHolders(planOf(330, 812, 10, 830), 1);
    expect(fires.size).toBeGreaterThan(2);
    for (const holders of fires.values()) expect(holders).toEqual([1, 2, 3]);
  });

  it('fires Folkwang S1 every 30 s on 2 allies (C-1885)', () => {
    const fires = healTakenHolders(planOf(822, 308, 242, 830), 2);
    expect([...fires.keys()]).toEqual([1, 2, 3, 4, 5].map((k) => k * 1765));
    for (const holders of fires.values()) expect(holders).toHaveLength(2);
  });

  it('fires Rapunzel S2 every 15 s, Max HP and Incoming Healing on the same 2 allies (C-1892)', () => {
    const plan = planOf(822, 308, 221, 830);
    const fires = healTakenHolders(plan, 2);
    expect([...fires.keys()][0]).toBe(883);
    for (const holders of fires.values()) expect(holders.length).toBeLessThanOrEqual(2);
    const of = (stat: 'maxHp' | 'healTaken') =>
      itemsOf(plan.history, { sourceSlotIndex: 2, named: false, skill: 'skill2', stat }).map((i) => [
        i.holder,
        i.start,
        i.end,
      ]);
    expect(of('maxHp')).toEqual(of('healTaken'));
  });
});

// ナガ（450）の回復でも誓約違反立証が付き、3 スタックで誓約解除になる（C-1657・C-1886）
it('keeps Healing Monopoly Oath on all allies until Terminated Contract, and never re-applies it', () => {
  const plan = planOf(620, 450, 330);
  const oath = itemsOf(plan.history, { sourceSlotIndex: 0, skill: 'skill1', stat: 'maxHp' });
  expect(oath.map((i) => i.holder)).toEqual([0, 1, 2]);
  const proof = itemsOf(plan.history, { sourceSlotIndex: 0, skill: 'skill1', stat: 'healDealt' });
  for (const i of oath) {
    expect(i.start).toBe(0);
    expect(i.end).toBe(proof[2]!.end);
    expect(i.end).toBeLessThan(plan.frames);
  }
});
