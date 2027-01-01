// AI の枠だけの変更後の武器の行（C-1808。plan/design-nayuta.md 2.7 節）と、ペレットの数を 1 個に固定した発の弾丸命中率
// （C-1074。plan/design-hit-rate-up-bullet-h2.md 7 節の決定 4）
import { describe, expect, it } from 'vitest';
import { hitRateSpanWith, landingPartsWith, weaponChangeParts } from '../sim/frame/landing.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { runSimulation } from '../sim/engine.ts';
import type { TeamInput } from '../team.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

const auto = { conditionMode: 'auto' as const };
const enemy = rangeEnemyWithEvents();

/** 2 パス目の枠 slot の区間の 1 トリガー値と、区間の着地点（timeline.segments と 1:1） */
const segmentsOf = (input: TeamInput, slot: number) => {
  const sim = runSimulation(input);
  return sim.slots[slot]!.segments.map((s, i) => ({ trigger: s.trigger, landing: sim.timeline.segments[i]!.landing }));
};

describe('ナユタの記憶燃焼のコア命中率（C-1808・C-1749）', () => {
  const run = (controlled: number) =>
    planTeamRun(
      fixedTeam(
        [82, 223, 191].map((id) => fixedSlot(id, auto)),
        controlled,
        { enemy },
      ),
    );
  const changedCore = (controlled: number) => {
    const log = run(controlled).shots[1]!;
    const changed = new Set(log.weaponChangeShotFrames ?? []);
    return log.frames.flatMap((f, k) => (changed.has(f) ? [log.coreHits![k]!] : []));
  };

  it('hits the core with every shot when controlled, and misses it at far and mid-far range on AI', () => {
    const own = changedCore(1);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((c) => c === 1)).toBe(true);
    const row = enemy.target!.coreHitRate.weaponChanges!['223:burst:ai']! as Record<string, number>;
    const ai = changedCore(0);
    expect(ai).toContain(1);
    expect(ai).toContain(row.far);
    expect(new Set(ai).size).toBeLessThanOrEqual(3);
  });

  it('lowers the damage side core term at far range on AI only (second pass)', () => {
    const coreAtFar = (controlled: number) =>
      segmentsOf(
        fixedTeam(
          [82, 223, 191].map((id) => fixedSlot(id, auto)),
          controlled,
          { enemy },
        ),
        1,
      )
        .filter((s) => s.landing === 'far' && s.trigger.buffs.weapon !== null)
        .map((s) => s.trigger.boost.core);
    const own = Math.min(...coreAtFar(1));
    expect(coreAtFar(1).length).toBeGreaterThan(0);
    expect(own).toBeGreaterThan(0);
    expect(Math.max(...coreAtFar(0))).toBeLessThan(own);
  });

  it('uses the common row on AI for a weapon change without an AI row', () => {
    const plan = run(0);
    const parts = plan.landing!.parts[1]!.get('far')!;
    expect(weaponChangeParts(enemy, parts, '390:burst', false)).toEqual(
      weaponChangeParts(enemy, parts, '390:burst', true),
    );
  });
});

describe('ペレットの数を 1 個に固定した発（C-1074）', () => {
  const input = fixedTeam([fixedSlot(234, auto)], 0, { enemy });
  const plan = planTeamRun(input);
  const at = (landing: string, singlePellet: boolean) =>
    landingPartsWith(plan.landing, input.slots[0]!, 0, landing, {
      n: 0.9818,
      up: 0.9818,
      ...(singlePellet ? { singlePellet: true as const } : {}),
    });

  it('never misses at any landing, while other SG shots keep the table rate outside near range', () => {
    for (const landing of ['midNear', 'midFar', 'far', 'near'])
      expect(at(landing, true).every((p) => p.condition.hitRate === 1)).toBe(true);
    for (const landing of ['midNear', 'midFar', 'far'])
      expect(at(landing, false).every((p) => p.condition.hitRate! < 1)).toBe(true);
  });

  it('never misses on the damage side either (second pass)', () => {
    const fixed = segmentsOf(input, 0).filter(
      (s) => s.trigger.buffs.singlePellet > 0 && ['midNear', 'midFar', 'far'].includes(s.landing ?? ''),
    );
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.every((s) => s.trigger.hitRate === 1)).toBe(true);
  });

  it('gives the first pass rate 1 even without a hit rate up', () => {
    const span = { start: 0, end: 1, landing: 'far', hitRate: 0.5, coreHits: 0, measured: true };
    const at = hitRateSpanWith(plan.landing!, input.slots[0]!, 0, span, { n: 0, up: 0, singlePellet: true });
    expect(at.hitRate).toBe(1);
  });

  it('counts one full pellet for the fixed shots in the first pass', () => {
    // 固定の発の当たったペレットは 1 個。ふだんの発は 10 個前後 × 弾丸命中率
    const fixed = plan.shots[0]!.pelletHits!.filter((p) => p <= 1);
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.every((p) => p === 1)).toBe(true);
  });

  it('counts one full pellet in the first pass also when the shot has no hit rate up', () => {
    const only = fixedSlot(234, {
      ...auto,
      edit: (raw) => {
        for (const entry of Object.values(raw.skills) as { effects: { stat?: string }[] }[])
          entry.effects = entry.effects.filter((e) => e.stat !== 'hitRate');
      },
    });
    const fixed = planTeamRun(fixedTeam([only], 0, { enemy })).shots[0]!.pelletHits!.filter((p) => p <= 1);
    expect(fixed.length).toBeGreaterThan(0);
    expect(fixed.every((p) => p === 1)).toBe(true);
  });
});
