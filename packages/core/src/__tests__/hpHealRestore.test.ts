// 回復で現在の HP が戻り、HP の割合が上がる分（plan/design-hp-heal-restore.md）: 量で追う回復（scaling casterFinalMaxHp）が、
// 最大HP のみ▲・現在の HP▼ で下がった割合を戻し、上限（想定の割合 × 最大HP）で止まり、読む側（並び・きっかけの維持）に届くか
import { describe, expect, it } from 'vitest';
import { dotTickFrames } from '../sim/frame/dot.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf, selfHpRatioOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput } from '../team.ts';
import { fixedSlot, fixedTeam, rawDefinition, skillValueOf } from './teamHelpers.ts';

const FLOWER = 304;
const MILK = 141;
const NOIR = 271;
const MISATO = 833;
const MAST = 350;
const SCARLET = 222;
const NAGA = 450;
const EMMA_TU = 93;
const LAPLACE_UH = 103;
const N_MF = 121;

type Json = { skills: Record<string, { effects: Record<string, unknown>[] }> };

describe('マストの最大HP のみ▲ の窓とミサトの S1 の回復', () => {
  const team = (): TeamInput => fixedTeam([MISATO, MAST, MILK, NOIR, FLOWER], 2, { noBurstSlots: [0, 2, 3] });
  const plan = planTeamRun(team());
  const lowered = itemsOf(plan.history, {
    sourceSlotIndex: 1,
    named: false,
    skill: 'burst',
    stat: 'maxHpOnly',
    holder: 2,
  });
  const heals = plan.history.heals.filter((h) => h.sourceSlotIndex === 0);
  const ratio = (slot: number, frame: number) => selfHpRatioOf(plan.history, slot, frame);
  const maxHp = (slot: number) => plan.history.slots[slot]!.casterMaxHp!;

  it('raises the healed ratio by the caster final max HP × X over the target max HP, from the next frame', () => {
    const w = lowered[0]!;
    const h = heals.find((x) => x.slotIndex === 2 && w.start < x.frame && x.frame < w.end)!;
    expect(h).toBeDefined();
    const before = ratio(2, h.frame);
    // ミサトの S1 は発火の 6f 後に付く（delayFrames）。発火から付くまでは上がらない
    expect(ratio(2, h.frame - 6)).toBe(before);
    // 窓の中の 3 枠目の最大HP（バフ前の最大HP を 1 とする）は 1 ÷ 割合
    // 射撃マニュアルのフルスタックの間に発火した回復には、S2 の与える HP 回復量▲も掛かる（C-1334）
    const up = itemsOf(plan.history, { sourceSlotIndex: 0, kind: 'while', stat: 'healDealt', holder: 0 });
    const full = up.some((it) => it.start < h.frame - 6 && h.frame - 6 < it.end);
    const boost = full ? 1 + skillValueOf(MISATO, 'skill2', 2) / 100 : 1;
    const amount = (maxHp(0) * skillValueOf(MISATO, 'skill1', 7) * boost) / 100 / maxHp(2);
    expect(ratio(2, h.frame + 1) - before).toBeCloseTo(amount * before, 9);
  });

  it('multiplies the amount by (1 + 30.05%) only while Shooting Manual is at max stacks before the heal fires (C-1334)', () => {
    // S2 の与える HP 回復量▲の件（射撃マニュアルのフルスタックの間）
    const up = itemsOf(plan.history, { sourceSlotIndex: 0, kind: 'while', stat: 'healDealt', holder: 0 });
    expect(up.length).toBeGreaterThan(0);
    const amount = (maxHp(0) * skillValueOf(MISATO, 'skill1', 7)) / 100 / maxHp(2);
    const factors = new Set<number>();
    for (const w of lowered) {
      // 窓の中の 3 枠目の最大HP（バフ前の最大HP を 1 とする）は 1 ÷ 窓の始めの割合
      const inverseMax = ratio(2, w.start + 1);
      for (const h of heals.filter((x) => x.slotIndex === 2 && w.start < x.frame - 6 && x.frame + 1 < w.end)) {
        // 発火は付く 6f 前
        const fire = h.frame - 6;
        const full = up.some((it) => it.start < fire && fire < it.end);
        const factor = (ratio(2, h.frame + 1) - ratio(2, h.frame)) / (amount * inverseMax);
        expect(factor).toBeCloseTo(full ? 1 + skillValueOf(MISATO, 'skill2', 2) / 100 : 1, 9);
        factors.add(full ? 1 : 0);
      }
    }
    expect(factors.has(1)).toBe(true);
  });

  it('cuts the restored HP when the max-HP-only up ends (back to full, not above)', () => {
    for (const w of lowered) {
      if (w.end + 1 >= plan.frames) continue;
      expect(ratio(2, w.end + 1)).toBeCloseTo(1, 12);
    }
    expect(Math.max(...plan.history.hpRatios[2]!.ratios)).toBeLessThanOrEqual(1 + 1e-12);
  });

  it('never raises a slot above its assumed ratio', () => {
    const input = team();
    input.slots[2] = { ...input.slots[2]!, hpRatio: 0.9 };
    const low = planTeamRun(input);
    // 窓の外でも、いちばん低い 3 枠目（0.9）に回復が当たる
    expect(low.history.heals.filter((h) => h.sourceSlotIndex === 0 && h.slotIndex === 2).length).toBeGreaterThan(
      heals.filter((h) => h.slotIndex === 2).length,
    );
    expect(Math.max(...low.history.hpRatios[2]!.ratios)).toBeCloseTo(0.9, 12);
  });
});

describe('紅蓮の現在の HP▼ とナガの S2 の回復', () => {
  // ナガの S2 の回復から量（scaling）を外した定義
  const nagaWithoutAmount = () => {
    const json = rawDefinition<Json>(NAGA);
    const heal = json.skills.skill2!.effects.find((e) => e.kind === 'heal')!;
    delete heal.scaling;
    return json;
  };
  const run = (naga: ReturnType<typeof fixedSlot>) => {
    const input = fixedTeam([SCARLET, NAGA], 0, { noBurstSlots: [0, 1] });
    input.slots[1] = naga;
    return planTeamRun(input);
  };
  const s2Of = (plan: ReturnType<typeof planTeamRun>) =>
    itemsOf(plan.history, { sourceSlotIndex: 0, named: false, skill: 'skill2', holder: 0 });

  it('restores the HP lowered by the current HP down, so S2 (60% or less) does not start', () => {
    const plan = run(fixedSlot(NAGA));
    const { ratios } = plan.history.hpRatios[0]!;
    expect(ratios.some((r, i) => i > 0 && r > ratios[i - 1]!)).toBe(true);
    expect(s2Of(plan)).toEqual([]);
  });

  it('keeps the ratio falling without the amount (a heal that does not restore HP)', () => {
    const plan = run(fixedSlot(NAGA, { definition: nagaWithoutAmount() }));
    const { ratios } = plan.history.hpRatios[0]!;
    expect(ratios.every((r, i) => i === 0 || r < ratios[i - 1]!)).toBe(true);
    expect(s2Of(plan).length).toBeGreaterThan(0);
  });
});

describe('heal の scaling の書ける所', () => {
  const misato = () => rawDefinition<Json>(MISATO);

  it('rejects other scaling values', () => {
    const other = misato();
    other.skills.skill1!.effects[1]!.scaling = 'flat';
    expect(() => parseSkillDefinition(other)).toThrow(/heal only takes "casterFinalMaxHp"/);
  });
});

describe('持続回復と受ける HP 回復量▲（plan/design-hp-heal-over-time.md 2.1・2.2 節）', () => {
  // エマ：タクティカル・アップの環境コントロール（30 秒ごと・10 秒間）と、最大HP のみ▲で割合の下がるラプラス：アルティメットヒーロー。
  // エヌ：ミラクルフェアリーの S2（味方全体に 23.46%▲）は healTaken の有無だけを変える
  const run = (withUp: boolean) => {
    const definition = rawDefinition<Json>(N_MF);
    if (!withUp) definition.skills.skill2!.effects = [];
    const input = fixedTeam([EMMA_TU, LAPLACE_UH], 1, { noBurstSlots: [2] });
    input.slots[2] = fixedSlot(N_MF, { definition });
    return planTeamRun(input).history;
  };
  /** 2 枠目の割合が、満タンに届かずに上がったフレームと量 */
  const risesOf = ({ hpRatios }: ReturnType<typeof run>) => {
    const { frames, ratios } = hpRatios[1]!;
    return frames.flatMap((frame, i) =>
      i > 0 && ratios[i]! > ratios[i - 1]! && ratios[i]! < 1 ? [{ frame, gain: ratios[i]! - ratios[i - 1]! }] : [],
    );
  };

  it('raises the ratio on application, 1.5 s later and then every 1 s (C-REGEN)', () => {
    const history = run(false);
    const casts = history.heals.filter((h) => h.sourceSlotIndex === 0 && h.slotIndex === 1).map((h) => h.frame);
    const ticks = casts.flatMap((c) => dotTickFrames([c], 1, 10, history.frames).map((t) => t + 1));
    expect(ticks.slice(0, 4)).toEqual([1, 89, 148, 206]);
    const rises = risesOf(history);
    expect(rises.length).toBeGreaterThan(3);
    for (const { frame } of rises) expect(ticks).toContain(frame);
  });

  it('multiplies the restored amount by (1 + healing received up) of the target (C-TAKEN)', () => {
    const [up] = risesOf(run(true));
    const [base] = risesOf(run(false));
    expect(up!.frame).toBe(base!.frame);
    expect(up!.gain / base!.gain).toBeCloseTo(1 + skillValueOf(N_MF, 'skill2', 2) / 100, 9);
  });
});

it('keeps the HP ratio of the team without HP-lowering effects at the assumed ratio (heals change nothing)', () => {
  const plan = planTeamRun(fixedTeam([MISATO, NOIR, FLOWER], 1));
  for (const steps of plan.history.hpRatios) expect(steps.ratios).toEqual([1]);
});
