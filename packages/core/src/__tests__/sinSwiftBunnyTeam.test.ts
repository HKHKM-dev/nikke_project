// シン：スウィフトバニー（405）の S1（攻撃力▲・スタンス・フルチャージした時の 1 発間の▲）・S2（エンハンスバレット・スウィフトキャロット）・
// バーストを、撮影（V-1038）と同じ部隊で見る
import { describe, expect, it } from 'vitest';
import { hexagonFrameOf, hitFrameOf } from '../sim/burst/schedule.ts';
import type { EnemyInput } from '../sim/damage.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import type { HeldItemView } from '../sim/effects/holders/history.ts';
import type { TeamInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import { describeRuns, fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const SIN = 405;
const LUDMILLA = 190;
const DELTA = 20;
const enemy: EnemyInput = fixedEnemy({ element: 'Electronic' });

const SOLO: TeamInput = fixedTeam([fixedSlot(SIN)], 0, { enemy });
const CHAIN: TeamInput = fixedTeam(
  [LUDMILLA, DELTA, SIN].map((id) => fixedSlot(id)),
  2,
  { enemy },
);

const valueOf = (item: HeldItemView): number | undefined =>
  item.origin.kind === 'timed' ? item.origin.effect.value : undefined;

const plan = planTeamRun(CHAIN);
const log = plan.shots[2]!;
const uses = plan.schedule!.activations.filter((a) => a.slotIndex === 2);
const carrots = new Set(log.weaponChangeShotFrames ?? []);
const own = (skill: 'skill1' | 'skill2' | 'burst', stat: 'attack' | 'critRate' | 'critDamage' | 'weapon') =>
  itemsOf(plan.history, { holder: 2, sourceSlotIndex: 2, skill, stat });

describe('チェーン（撮影 B）', () => {
  it('holds the S1 ATK up and the Enhance Bullet ups from the start to the end of battle', () => {
    for (const [skill, stat, value] of [
      ['skill1', 'attack', 0.1535],
      ['skill2', 'critRate', 0.3514],
      ['skill2', 'critDamage', 0.7512],
    ] as const) {
      const items = own(skill, stat);
      expect(items.map((i) => [i.start, i.end])).toEqual([[0, plan.history.frames]]);
      expect(valueOf(items[0]!)).toBeCloseTo(value, 12);
    }
  });

  it.each([
    ['normalAttackDamage', 1],
    ['chargeDamage', 0.5212],
  ] as const)('applies the 1-shot %s up to every base SR shot and to no Swift Carrot shot', (stat, value) => {
    const ups = itemsOf(plan.history, { holder: 2, sourceSlotIndex: 2, skill: 'skill1', stat });
    for (const u of ups) expect(valueOf(u)).toBeCloseTo(value, 12);
    for (const f of log.frames) {
      const covered = ups.some((u) => u.start <= f && f < u.end);
      expect(covered, `shot ${f}`).toBe(!carrots.has(f));
    }
  });

  it('changes the weapon to Swift Carrot for 5 s at each burst of Sin', () => {
    const weapon = own('skill2', 'weapon');
    expect(uses.length).toBeGreaterThan(1);
    expect(weapon).toHaveLength(uses.length);
    for (const w of weapon) {
      expect(w.end - w.start).toBe(gameSecondsToFrames(5) - 1);
      if (w.end >= plan.history.frames) continue;
      const shots = [...carrots].filter((f) => w.start <= f && f < w.end);
      expect(shots.slice(1).map((f, i) => f - shots[i]!)).toEqual(Array(8).fill(30));
    }
  });

  it('gives the burst ATK up for 5 s from each burst', () => {
    const ups = own('burst', 'attack');
    expect(ups).toHaveLength(uses.length);
    for (const u of ups) {
      expect(valueOf(u)).toBeCloseTo(1.1, 12);
      expect(u.end - u.start).toBe(gameSecondsToFrames(5));
    }
  });
});

describe('バーストのダメージ', () => {
  const run = planTeamRun({ ...CHAIN, durationSeconds: 20 });
  const burst = run.schedule!.activations.find((a) => a.slotIndex === 2)!;
  const additional = run.skillHits.filter((h) => h.slotIndex === 2 && h.effect.source.skill === 'burst');

  it('lands the burst skill damage before Full Burst and the additional damage at its start', () => {
    expect(hitFrameOf(burst)).toBe(hexagonFrameOf(burst) - 1);
    expect(additional.map((h) => h.frame)).toEqual([hexagonFrameOf(burst)]);
  });
});

describeRuns({ SOLO, CHAIN });
