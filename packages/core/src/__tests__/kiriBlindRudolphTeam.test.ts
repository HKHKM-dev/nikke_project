// キリ：ブラインドルドルフ（34。V-1012）を含む編成で、会心率の固定（C-1750）・S2 の有利コードの▲（C-1752）・バーストのヒット（C-1753）・
// 100 回命中した時のダメージのゲージ（C-1855）が意図どおりに出るか。相手のプロダクト08（302）は S2 でクリティカル確率▲を付ける
import { describe, expect, it } from 'vitest';
import { effectiveCritRate, ZERO_BUFFS } from '../sim/effects/buffs.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { runSimulation } from '../sim/engine.ts';
import { rawDefinition } from './data.ts';
import { fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

const KIRI = 34;
const enemy = rangeEnemyWithEvents({ defence: 100, element: 'Iron' });

describe('キリ：ブラインドルドルフ・デルタ・プロダクト08', () => {
  const input = fixedTeam([KIRI, 20, 302], 2, { enemy });
  const sim = runSimulation(input);
  const { segments } = sim.slots[0]!;
  const crit = input.slots[0]!.character.crit.rate;
  const windows = sim.schedule!.fullBurstWindows;
  const rateAt = (s: (typeof segments)[number]) => effectiveCritRate(crit, s.trigger.buffs, true);

  it('fixes the crit rate at 100% in Full Burst and 30% outside, ignoring an ally crit rate increase', () => {
    expect(windows.length).toBeGreaterThan(1);
    const inside = segments.filter((s) => windows.some((w) => w.start < s.start && s.end <= w.end));
    const outside = segments.filter((s) => windows.every((w) => s.end < w.start - 60 || w.end < s.start));
    expect(new Set(inside.map(rateAt))).toEqual(new Set([1]));
    expect(new Set(outside.map(rateAt))).toEqual(new Set([0.3]));
    // ▲が付いている区間が外にある（固定が無ければ 0.3 を超える）
    expect(outside.some((s) => s.trigger.buffs.critRate > 0.2)).toBe(true);
  });

  it('uses the same fixed rate for the crit hits counted in the first pass', () => {
    const { hits, critHits } = sim.shots[0]!;
    const rates = hits!.flatMap((h, i) => (h > 0 ? [Number((critHits![i]! / h).toFixed(9))] : []));
    expect(new Set(rates)).toEqual(new Set([0.3, 1]));
  });

  it('makes every burst hit a crit with the Attack Damage increase and no Full Burst bonus', () => {
    const repeated = sim.skillHits.filter((h) => h.slotIndex === 0 && h.effect.source.skill === 'burst');
    const uses = sim.slots[0]!.burst!.hits;
    expect(uses.length).toBeGreaterThan(1);
    expect(repeated.length).toBe(10 * uses.length);
    for (const hit of [...uses, ...repeated.map((h) => h.hit)]) {
      expect(hit.boost.crit).toBe(0.5);
      expect(hit.boost.fullBurst).toBe(0);
      expect(hit.attackDamageMultiplier).toBeCloseTo(1.7, 12);
    }
  });

  it('keeps one Elemental Advantage increase through every Full Burst', () => {
    const later = segments.filter((s) => s.start > 60);
    expect(new Set(later.map((s) => s.trigger.buffs.elementDamage))).toEqual(new Set([0.66]));
  });
});

describe('キリ：ブラインドルドルフ 単騎のゲージ', () => {
  it('charges one hit worth of gauge for each of the 9 hundred-hit damages before the first full gauge', () => {
    const sim = runSimulation(fixedTeam([KIRI], 0, { enemy }));
    const full = sim.schedule!.gaugeFullFrames[0]!;
    expect(sim.shots[0]!.frames.filter((f) => f <= full).length).toBe(1000 - 9);
  });
});

describe('fixedCritRate', () => {
  it('replaces the base rate and every crit rate increase', () => {
    const up = { ...ZERO_BUFFS, critRate: 0.2, normalCritRate: 0.1 };
    expect(effectiveCritRate(0.15, up)).toBeCloseTo(0.35, 12);
    expect(effectiveCritRate(0.15, up, true)).toBeCloseTo(0.45, 12);
    expect(effectiveCritRate(0.15, { ...up, fixedCritRate: 0.3 }, true)).toBe(0.3);
  });

  it('is only allowed in the contents of a state on self', () => {
    const raw = rawDefinition(KIRI) as { skills: { skill2: { effects: unknown[] } } };
    const copy = structuredClone(raw);
    copy.skills.skill2.effects = [
      {
        kind: 'timed',
        trigger: 'burstUse',
        target: 'self',
        buffType: 'buff',
        stat: 'fixedCritRate',
        ref: 1,
        durationRef: 2,
      },
    ];
    expect(() => parseSkillDefinition(copy)).toThrow(/only allowed in the contents of a state/);
  });

  it.each([
    ['a grant on allies', { target: 'allies' }, /fixedCritRate is only allowed with target "self"/],
    ['a stacking grant', { maxStacks: 2 }, /fixedCritRate cannot stack/],
  ])('is rejected in the contents of %s', (_name, patch, message) => {
    const copy = structuredClone(rawDefinition(KIRI)) as { skills: { skill1: { effects: object[] } } };
    Object.assign(copy.skills.skill1.effects[0]!, patch);
    expect(() => parseSkillDefinition(copy)).toThrow(message);
  });
});
