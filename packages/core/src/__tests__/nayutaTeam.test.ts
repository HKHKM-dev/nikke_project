// ナユタ編（plan/design-nayuta.md）: ナユタ（223）を含む編成で、S2 の記憶吸収（3 秒ごとのスタック）とスタック量別の効果、S1 の
// 「記憶吸収が適用される時」の味方全体の▲、バーストの攻撃ダメージ▲と記憶燃焼（使用武器変更）が意図どおりに出るか
import { describe, expect, it } from 'vitest';
import { hexagonFrameOf } from '../sim/burst/schedule.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { grantedStateOf, itemsOf } from '../sim/effects/holders.ts';
import { appliedFrames, timerFrames } from '../sim/effects/timeline.ts';
import type { TeamInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import { fixedTeam } from './teamHelpers.ts';

const NAYUTA = 223;
const LITER = 82;
const ALICE = 191;
const CROWN = 330;
const DELTA = 20;

const TEAMS: Record<string, { input: TeamInput; nayuta: number }> = {
  ナユタ単騎: { input: fixedTeam([NAYUTA], 0), nayuta: 0 },
  'リター・ナユタ・アリス': { input: fixedTeam([LITER, NAYUTA, ALICE], 1), nayuta: 1 },
  '実戦寄り（リター・クラウン・アリス・ナユタ・デルタ）': {
    input: fixedTeam([LITER, CROWN, ALICE, NAYUTA, DELTA], 2),
    nayuta: 3,
  },
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, { input, nayuta }) => {
  const plan = planTeamRun(input);
  // 3 秒の端数を持ち越す刻み（C-1648）
  const ticks = timerFrames(3, plan.history.frames, true);
  const slots = input.slots.map((_, i) => i);

  it('stacks Memory Absorption every 3 s from the start of battle, up to 30', () => {
    const stacks = itemsOf(plan.history, { holder: nayuta, state: 'memoryAbsorption' });
    expect(stacks.map((i) => i.start)).toEqual(ticks.slice(0, 30));
    expect(stacks.every((i) => i.end === plan.history.frames)).toBe(true);
  });

  it('carries the remainder of 3 s, so the k-th stack lands on the first frame reaching k × 3 s (C-1648)', () => {
    // 付与のたびに 177f で数え直すなら 354・1770・5310・10443（V-0920）
    const applied = appliedFrames(plan.history, 'memoryAbsorption', nayuta);
    expect([applied[1], applied[9], applied[29], applied[58]]).toEqual([353, 1765, 5295, 10412]);
    expect(applied).toHaveLength(59);
  });

  it('applies Memory Absorption on every tick, after the cap too', () => {
    expect(appliedFrames(plan.history, 'memoryAbsorption', nayuta)).toEqual(ticks);
  });

  it('gives the S2 stage effects from 2, 10 and 30 stacks to the end of battle', () => {
    const fromStacks = (stat: 'attack' | 'attackDamage' | 'coreDamage') =>
      itemsOf(plan.history, { holder: nayuta, sourceSlotIndex: nayuta, skill: 'skill2', stat }).filter(
        (i) => grantedStateOf(i.origin) === undefined,
      );
    for (const [stat, stacks] of [
      ['attack', 2],
      ['attackDamage', 10],
      ['coreDamage', 30],
    ] as const) {
      const items = fromStacks(stat);
      expect(items.length).toBeGreaterThan(0);
      expect(Math.min(...items.map((i) => i.start))).toBeGreaterThanOrEqual(ticks[stacks - 1]!);
      expect(Math.min(...items.map((i) => i.start))).toBeLessThanOrEqual(ticks[stacks - 1]! + 1);
      expect(Math.max(...items.map((i) => i.end))).toBe(plan.history.frames);
    }
  });

  it('gives every ally the S1 core damage and ATK ups on each Memory Absorption, lasting 5 s', () => {
    const fiveSeconds = gameSecondsToFrames(5);
    for (const holder of slots) {
      for (const stat of ['coreDamage', 'attack'] as const) {
        const items = itemsOf(plan.history, {
          holder,
          sourceSlotIndex: nayuta,
          skill: 'skill1',
          kind: 'timed',
          named: false,
          stat,
        });
        expect(items.length).toBeGreaterThan(0);
        // 3 秒ごとに付き直すので、最初の付与から戦闘の終わりまで途切れない
        expect(items[0]!.start).toBe(ticks[0]);
        for (const f of ticks) expect(items.some((i) => i.start <= f && f < i.end + 1)).toBe(true);
        for (const i of items)
          expect(i.end).toBeLessThanOrEqual(Math.min(plan.history.frames, i.start + fiveSeconds * 60));
      }
    }
  });

  it('gives every ally the burst Attack Damage up only when Nayuta uses the Burst', () => {
    const uses = plan.schedule?.activations.filter((a) => a.slotIndex === nayuta) ?? [];
    for (const holder of slots) {
      const items = itemsOf(plan.history, { holder, sourceSlotIndex: nayuta, skill: 'burst', stat: 'attackDamage' });
      expect(items.length > 0).toBe(uses.length > 0);
    }
    if (input.slots.length === 1) expect(uses).toEqual([]);
  });
});

// 記憶燃焼（plan/design-nayuta.md 2.6 節。V-0666）: 変更の窓の間だけ記憶燃焼が付き、変更後の武器（押下チャージ型）の発はチャージ時間
// おきで、S1 の「記憶燃焼状態でフルチャージして攻撃した時」の 2 ヒットが、変更後の発ごとに 37f 後に出る
describe('記憶燃焼（リター・ナユタ・アリス）', () => {
  const input = fixedTeam([LITER, NAYUTA, ALICE], 1);
  const plan = planTeamRun(input);
  const weapon = itemsOf(plan.history, { holder: 1, kind: 'timed', named: false, stat: 'weapon' });
  const incineration = itemsOf(plan.history, { holder: 1, state: 'memoryIncineration' });
  const changed = plan.shots[1]!.weaponChangeShotFrames ?? [];
  const inside = (f: number) => weapon.some((w) => w.start <= f && f < w.end);

  it('changes the weapon at least once', () => {
    expect(weapon.length).toBeGreaterThan(0);
    expect(changed.length).toBeGreaterThan(0);
  });

  // 付与（burstUse の state）は発火のフレームから、使用武器の変更（burstUse の timed）は次のフレームから（レッドフードのレッドウルフと
  // 同じ）。前の 1 フレームは基礎の武器（SMG）の発で、フルチャージに数えないので S1 は出ない
  it('holds Memory Incineration over the weapon change windows, from one frame earlier', () => {
    expect(incineration.map((i) => [i.start + 1, i.end])).toEqual(weapon.map((w) => [w.start, w.end]));
  });

  // V-1025: 発動から持ち替え（六角形の替わり目）までの間も SMG を撃つ
  it('keeps firing the SMG after the activation until the hexagon change (C-1766)', () => {
    const changed = new Set(plan.shots[1]!.weaponChangeShotFrames);
    const smg = plan.shots[1]!.frames.filter((f) => !changed.has(f));
    const uses = plan.schedule!.activations.filter((a) => a.slotIndex === 1);
    expect(weapon.map((w) => w.start)).toEqual(uses.map(hexagonFrameOf));
    expect(uses.some((a) => smg.some((f) => f > a.frame && f < hexagonFrameOf(a)))).toBe(true);
  });

  // 的のジャンプにかかった所は撃てずに間が延びる（部分チャージでは撃たない。C-1814）ので、いちばん多い間で見る
  it('fires the changed weapon only in the windows, a charge time apart', () => {
    expect(changed.every(inside)).toBe(true);
    const gaps = weapon.flatMap((w) => {
      const own = changed.filter((f) => w.start <= f && f < w.end);
      return own.slice(1).map((f, i) => f - own[i]!);
    });
    const counts = new Map<number, number>();
    for (const g of gaps) counts.set(g, (counts.get(g) ?? 0) + 1);
    const mode = [...counts].sort((x, y) => y[1] - x[1])[0]![0];
    expect(mode).toBeGreaterThanOrEqual(gameSecondsToFrames(1.8));
    expect(mode).toBeLessThanOrEqual(gameSecondsToFrames(1.8) + 1);
  });

  it('fires the two S1 hits 37 frames after each changed shot', () => {
    const hits = plan.skillHits.filter((h) => h.slotIndex === 1 && h.effect.source.skill === 'skill1');
    expect(hits.map((h) => h.frame)).toEqual(changed.flatMap((f) => [f + 37, f + 37]));
  });
});
