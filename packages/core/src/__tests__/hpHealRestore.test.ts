// 回復で現在の HP が戻り、HP の割合が上がる分（plan/design-hp-heal-restore.md）: 量で追う回復（scaling casterFinalMaxHp）が、
// 最大HP のみ▲・現在の HP▼ で下がった割合を戻し、上限（想定の割合 × 最大HP）で止まり、読む側（並び・きっかけの維持）に届くか
import { describe, expect, it } from 'vitest';
import { dotTickFrames, dotTickTracker } from '../sim/frame/dot.ts';
import { runSimulation } from '../sim/engine.ts';
import { METRICS } from '../records/observations/metrics/index.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf, selfHpRatioOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput } from '../team.ts';
import { fixedEnemy, fixedSlot, fixedTeam, rangeEnemyWithEvents, rawDefinition, skillValueOf } from './teamHelpers.ts';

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
const MINT = 600;
const PRIKA = 601;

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
    expect(() => parseSkillDefinition(other)).toThrow(/expected one of casterFinalMaxHp, attackDamage/);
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

  it('raises the ratio on application, 1.5 s later and then every 1 s (C-1856)', () => {
    const history = run(false);
    const casts = history.heals.filter((h) => h.sourceSlotIndex === 0 && h.slotIndex === 1).map((h) => h.frame);
    const ticks = casts.flatMap((c) => dotTickFrames([c], 1, 10, history.frames).map((t) => t + 1));
    expect(ticks.slice(0, 4)).toEqual([1, 89, 148, 206]);
    const rises = risesOf(history);
    expect(rises.length).toBeGreaterThan(3);
    for (const { frame } of rises) expect(ticks).toContain(frame);
  });

  it('multiplies the restored amount by (1 + healing received up) of the target (C-1857)', () => {
    const ups = risesOf(run(true));
    // どちらも満タンに届かず、エマのバーストの受ける▲も無い、最初の同じフレームの上がりを比べる
    const base = risesOf(run(false)).find((r) => ups.some((u) => u.frame === r.frame))!;
    const up = ups.find((u) => u.frame === base.frame)!;
    expect(up.gain / base.gain).toBeCloseTo(1 + skillValueOf(N_MF, 'skill2', 2) / 100, 9);
  });
});

it('keeps the HP ratio of the team without HP-lowering effects at the assumed ratio (heals change nothing)', () => {
  const plan = planTeamRun(fixedTeam([MISATO, NOIR, FLOWER], 1));
  for (const steps of plan.history.hpRatios) expect(steps.ratios).toEqual([1]);
});

describe('持続回復の付き直しと延長', () => {
  it('restarts the ticks on every re-application of a heal over time, dropping the rest of the old ones (Mint S1, C-1877)', () => {
    // ミントの S1 は 3 秒維持。ほかの回復は持たない味方
    const { history } = planTeamRun(fixedTeam([MINT, 515, 19, 513, 354], 2));
    const ticks = history.healAmounts[2]!.filter((h) => h.sourceSlotIndex === 0).map((h) => h.frame);
    const gaps = ticks.slice(1).map((f, i) => f - ticks[i]!);
    // 3 秒維持の刻みは、付いた時と 88f 後・さらに 59f 後。88f より短い間隔で付き直す間は、刻みは付き直しの 1 回ずつ
    const at = gaps.findIndex((g, i) => g < 88 && g > 70 && gaps[i + 1] === g);
    expect(at).toBeGreaterThanOrEqual(0);
    const stop = gaps.findIndex((g, i) => i > at && g === 88);
    expect(gaps.slice(stop, stop + 2)).toEqual([88, 59]);
    expect(new Set(ticks).size).toBe(ticks.length);
  });

  it('keeps every tick, and never returns one twice, when re-applied between the last tick and the end', () => {
    // 3 秒維持（180f）の刻みは 0・88・147f。265f の付き直しは、前の終わり（280f）より前で、264f の刻みより後
    const t = dotTickTracker(1, 3, 10_000);
    const ticks = [0, 100, 265].map((f) => t.fire(f).ticks);
    expect(ticks[2]![0]).toBe(264);
    expect(ticks.flat()).toEqual([...new Set(ticks.flat())].sort((a, b) => a - b));
  });

  it('keeps the end extended before a restart, counting the ticks from the restart', () => {
    // 3 秒維持（180f）を 600f 延ばすと、最後の刻みは 147 + 600 = 747f まで
    const t = dotTickTracker(1, 3, 10_000);
    t.fire(0, true);
    t.extend(100, 600);
    const { ticks, newGroup } = t.fire(200, true);
    expect(newGroup).toBe(false);
    expect(ticks.slice(0, 3)).toEqual([200, 288, 347]);
    expect(ticks.at(-1)).toBeGreaterThan(747 - 60);
    expect(ticks.at(-1)).toBeLessThanOrEqual(747);
  });

  it('extends the heal of Performance with Encore (the HP ratio keeps being restored)', () => {
    const plan = planTeamRun(fixedTeam([PRIKA, MINT, 351, LAPLACE_UH], 2));
    const spans = itemsOf(plan.history, { sourceSlotIndex: 0, named: true, state: 'performance', holder: 3 });
    const long = spans.find((it) => it.end - it.start > 50 * 60)!;
    expect(long).toBeDefined();
    const mean = (a: number, b: number) => {
      let sum = 0;
      for (let f = a; f < b; f++) sum += selfHpRatioOf(plan.history, 3, f);
      return sum / (b - a);
    };
    // 最初の 25 秒と、延びた後とで、戻り方が同じ
    expect(mean(long.start + 30 * 60, long.start + 45 * 60)).toBeGreaterThan(0.99);
  });
});

describe('持続回復の量は刻みごとに決まる（C-1869）', () => {
  // 後の 2 つは、刻みが最大HP▲ の窓の最後のフレームと、始まりのフレームに来る部隊
  it.each([
    { rids: [PRIKA, FLOWER, LAPLACE_UH], edge: undefined },
    { rids: [PRIKA, MINT, 351, LAPLACE_UH, MISATO], edge: 'end' },
    { rids: [PRIKA, MINT, 470, LAPLACE_UH, MISATO], edge: 'start' },
  ])('applies the ups of Prika tick by tick ($rids)', ({ rids, edge }) => {
    const { history } = planTeamRun(fixedTeam(rids, 2));
    const base = history.slots[0]!.casterMaxHp! * (skillValueOf(PRIKA, 'burst', 1) / 100);
    const dealt = 1 + skillValueOf(PRIKA, 'skill1', 7) / 100;
    const maxHp = 1 + skillValueOf(PRIKA, 'skill2', 1) / 100;
    const ups = itemsOf(history, { sourceSlotIndex: 0, stat: 'maxHp', holder: 0 });
    const ticks = history.healAmounts[2]!.filter((t) => t.sourceSlotIndex === 0);
    // 与えるHP回復量▲ は、パフォーマンスと同じフレームの最初の刻みから掛かる
    expect(ticks[0]!.amount).toBeCloseTo(base * dealt, 6);
    const on = (frame: number) => ups.some((it) => it.start < frame && frame < it.end);
    for (const { frame, amount } of ticks) expect(amount).toBeCloseTo(base * dealt * (on(frame) ? maxHp : 1), 6);
    expect(new Set(ticks.map((t) => on(t.frame))).size).toBe(2);
    if (edge === 'end') expect(ticks.some((t) => ups.some((it) => it.end === t.frame + 1))).toBe(true);
    if (edge === 'start') expect(ticks.some((t) => ups.some((it) => it.start === t.frame))).toBe(true);
  });
});

it('stops healTick and healAmounts when the target slot is empty, instead of reading 0 heals', () => {
  const team = fixedTeam([PRIKA, FLOWER, LAPLACE_UH], 2);
  const input: TeamInput = { ...team, slots: [...team.slots, null] };
  const result = runSimulation(input);
  const read = (target: number) => {
    const args = { slot: 1, target };
    return [
      () => METRICS.healAmounts!.sim(result, { input, args }),
      () => METRICS.eventCount!.sim(result, { input, args: { ...args, event: 'healTick' } }),
    ];
  };
  for (const sim of read(3)) expect(sim).not.toThrow();
  for (const sim of read(4)) expect(sim).toThrow('枠 4 が無い');
});

it('heals until the end of the battle with durationUntil "battleEnd", and rejects it without an amount or with another duration', () => {
  const raw = rawDefinition(EMMA_TU) as unknown as Json;
  const heal = raw.skills.skill1!.effects.find((e) => e.kind === 'heal')!;
  delete heal.durationRef;
  heal.durationUntil = 'battleEnd';
  expect(() => parseSkillDefinition(raw)).not.toThrow();
  heal.durationSeconds = 5;
  expect(() => parseSkillDefinition(raw)).toThrow('without another duration');
  delete heal.durationSeconds;
  delete heal.scaling;
  expect(() => parseSkillDefinition(raw)).toThrow('needs scaling');
});

it('applies the healing received up of Emma: TU only for bursts used in the Environment Setup window', () => {
  const plan = planTeamRun(fixedTeam([EMMA_TU, LAPLACE_UH, 160], 1));
  const control = itemsOf(plan.history, { sourceSlotIndex: 0, named: true, state: 'environmentControl', holder: 0 });
  const ups = itemsOf(plan.history, { sourceSlotIndex: 0, stat: 'healTaken', holder: 1 });
  expect(control.length).toBeGreaterThan(1);
  expect(ups.length).toBeGreaterThan(0);
  for (const up of ups) expect(control.some((c) => c.start <= up.start && up.start <= c.end)).toBe(true);
});

it('drops the healing received up of N: Miracle Fairy while her own HP is below 90%, and puts it back after', () => {
  // エードの最大HP のみ▲で、エヌの割合が 90% を下回る
  const { history, frames } = planTeamRun(fixedTeam([MILK, 310, 101, N_MF], 2));
  const ups = itemsOf(history, { sourceSlotIndex: 3, stat: 'healTaken', holder: 2 });
  const upAt = (f: number) => ups.some((it) => it.start <= f && f < it.end);
  const seen = new Set<string>();
  for (let f = 2; f < frames; f++) {
    const high = selfHpRatioOf(history, 3, f) >= 0.9;
    if (high !== selfHpRatioOf(history, 3, f - 1) >= 0.9) continue;
    seen.add(`${high}:${upAt(f)}`);
  }
  expect([...seen].sort()).toEqual(['false:false', 'true:true']);
});

describe('吸収回復（plan/design-hp-heal-over-time.md 2.3 節）', () => {
  const ADE = 310;
  const DRAKE = 101;
  const DRAKE_SLOT = 2;
  // V-1073 の部隊: エードの最大HP のみ▲ で下がったドレイクの割合を、ミルクの宝物版バーストの吸収回復が戻す
  const team = (drake: ReturnType<typeof fixedSlot>, milkId: number | null = MILK) =>
    fixedTeam(
      [milkId === null ? null : fixedSlot(milkId, { hp: true, treasurePhase: 3 }), fixedSlot(ADE, { hp: true }), drake],
      DRAKE_SLOT,
    );
  const drake = () => fixedSlot(DRAKE, { hp: true, treasurePhase: 3 });
  const result = runSimulation({ ...team(drake()), trace: true });
  const hits = result.lifestealHits.filter((h) => h.slotIndex === DRAKE_SLOT);

  /** 枠 slot の、数えたダメージが同じフレームの 2 パス目のダメージと合うか。合った出来事の種類（倍率ダメージはスロット）を返す */
  const expectSecondPass = (r: ReturnType<typeof runSimulation>, slot = DRAKE_SLOT): string[] => {
    const counted = r.lifestealHits.filter((h) => h.slotIndex === slot);
    const frames = new Set(counted.map((h) => h.frame));
    const byFrame = new Map<number, number>();
    const kinds = new Set<string>();
    for (const e of r.events) {
      if (e.kind !== 'trigger' && e.kind !== 'burst' && e.kind !== 'skillHit') continue;
      if (e.slot !== slot || !frames.has(e.frame)) continue;
      byFrame.set(e.frame, (byFrame.get(e.frame) ?? 0) + e.damage);
      kinds.add(e.kind !== 'skillHit' ? e.kind : e.effect.dot ? 'dot' : e.effect.source.skill);
    }
    expect(counted.length).toBeGreaterThan(0);
    for (const h of counted) expect(h.damage / byFrame.get(h.frame)!).toBeCloseTo(1, 9);
    return [...kinds].sort();
  };

  it('counts the damage of normal attacks, bursts and skill hits, equal to the second pass', () => {
    expect(expectSecondPass(result)).toEqual(['burst', 'skill2', 'trigger']);
  });

  // 1 パス目の発火と条件の写し（lifesteal.ts）の枝ごとに 1 体
  it.each([
    [511, 'perBurstHit と perCount', 'burst'],
    [471, '順番の攻撃', 'skill1'],
    [840, '周期の短縮', 'skill2'],
    [220, 'クールタイム', 'skill2'],
    [391, '召喚の攻撃', 'skill2'],
    [835, 'スタック数の条件', 'skill1'],
    [225, '段の循環', 'skill1'],
    [75, '持続ダメージ 3 種', 'dot'],
    [290, '持続ダメージ（付いた時から）', 'dot'],
    [182, 'カウンタの数を写す持続ダメージ', 'dot'],
  ])('matches the second pass for %i (%s)', (id, _, kind) => {
    expect(expectSecondPass(runSimulation({ ...team(fixedSlot(id, { hp: true })), trace: true }))).toContain(kind);
  });

  it('matches the second pass for Mast, whose damage over time copies the stacks on the enemy', () => {
    const slots = [MAST, MILK, ADE, 180, 82].map((id) =>
      fixedSlot(id, { hp: true, ...(id === MILK ? { treasurePhase: 3 } : {}) }),
    );
    expect(expectSecondPass(runSimulation({ ...fixedTeam(slots, 0), trace: true }), 0)).toContain('dot');
  });

  // leadFrames のある効果（95 のバースト）で 1 パス目が回し直しになり、着地点の変わる的
  it('matches the second pass when the first pass reruns on a target with changing landing spots', () => {
    const jumping = fixedTeam(
      [
        fixedSlot(MILK, { hp: true, treasurePhase: 3, conditionMode: 'auto' }),
        fixedSlot(ADE, { hp: true, conditionMode: 'auto' }),
        fixedSlot(DRAKE, { hp: true, treasurePhase: 3, conditionMode: 'auto' }),
        fixedSlot(95, { conditionMode: 'auto', hp: true }),
      ],
      DRAKE_SLOT,
      { enemy: rangeEnemyWithEvents({}) },
    );
    expectSecondPass(runSimulation({ ...jumping, trace: true }));
  });

  it('applies the damage reduction of the enemy to an accumulated explosion too', () => {
    const reduced = {
      ...team(fixedSlot(501, { hp: true })),
      enemy: fixedEnemy({ events: [{ start: 0, end: 180, kind: 'damageReduction', percent: 90 }] }),
    };
    expect(expectSecondPass(runSimulation({ ...reduced, trace: true }))).toContain('skill1');
  });

  it('restores damage × 16.16% × (1 + 75.5%) on the next frame, up to full HP', () => {
    const { frames, ratios } = result.history.hpRatios[DRAKE_SLOT]!;
    const at = (f: number) => ratios[frames.findLastIndex((x) => x <= f)]!;
    const maxHp = drake().hpOverride!;
    const gains = hits.map((h) => ({ ...h, before: at(h.frame), after: at(h.frame + 1) }));
    const rising = gains.filter((g) => g.after > g.before && g.after < 1);
    expect(rising.length).toBeGreaterThan(0);
    // 割合の分母は、エードの最大HP のみ▲ で増えた最大HP（1 倍より大きく 2 倍より小さい）
    for (const g of rising) {
      const denominator = (g.damage * 0.1616 * 1.755) / maxHp / (g.after - g.before);
      expect(denominator).toBeGreaterThan(1);
      expect(denominator).toBeLessThan(2);
    }
  });

  it('counts nothing without a lifesteal, and nothing when no HP ratio can fall', () => {
    expect(runSimulation(team(drake(), null)).lifestealHits).toEqual([]);
    const noAde = team(drake());
    noAde.slots[1] = null;
    expect(runSimulation(noAde).lifestealHits).toEqual([]);
  });

  it('needs a duration, and takes no state or open end', () => {
    const parse = (edit: (heal: Record<string, unknown>) => void) => {
      const json = rawDefinition<Json & { treasureSkills: Json['skills'] }>(MILK);
      edit(json.treasureSkills.burst!.effects.find((e) => e.kind === 'heal')!);
      return () => parseSkillDefinition(json);
    };
    expect(parse(() => {})).not.toThrow();
    expect(parse((h) => delete h.durationRef)).toThrow(/attackDamage/);
    expect(parse((h) => (h.durationUntil = 'battleEnd'))).toThrow(/durationUntil/);
    expect(parse((h) => (h.ofState = 'performance'))).toThrow(/ofState/);
  });
});
