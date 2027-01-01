// アニス：スター（17）のバーストのコアの経路（plan/design-anis-star-core-path.md 3.1・3.2 節）: 自動攻撃の core と、的の表の
// coreHitRate.autoAttacks。行が無いあいだは数値が変わらないこと（退化）と、行があるときの式（boost に 割合 × (コア倍率 − 1)）を見る。
// 実データの行は C-0466（単騎の録画 0164・0211 の合計）。式と引き方のテストの行の値はテスト用
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { enemyEventsOf, enemyLandingsOf, parseEnemyPresets } from '../enemies.ts';
import { computeFixedSpecAttack, FIXED_SPEC_ENEMY_DEFENCE } from '../fixedSpec.ts';
import { landingFrameSpans, slotAutoAttackCoreRatesOf } from '../sim/frame/landing.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { runSimulation } from '../sim/engine.ts';
import { computeBurstHit } from '../sim/effects/burstDamage.ts';
import { resolveDotEffects, MAX_SKILL_LEVELS } from '../skills/resolve.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import type { TargetProfile, TargetRateRow } from '../types.ts';
import { characterOf, rawDefinition, readData } from './data.ts';
import { fixedEnemy, fixedTeam } from './teamHelpers.ts';

const rawMaster = readData<Record<string, unknown>>('enemies.json');
const master = parseEnemyPresets(rawMaster);
const profile = master.targetProfiles.find((p) => p.id === 'range-bigarms')!;
const anis = characterOf(17);
type RawDefinition = { skills: Record<'skill1' | 'skill2' | 'burst', { effects: Record<string, unknown>[] }> };
const raw = rawDefinition<RawDefinition>(17);

function rangeEnemy(target: TargetProfile, hasCore = true): EnemyInput {
  return {
    defence: FIXED_SPEC_ENEMY_DEFENCE,
    element: 'Fire',
    hasCore,
    events: enemyEventsOf(master, ['range-3min-jump'], 180),
    target,
    landings: enemyLandingsOf(master, ['range-3min-jump'], 180, target),
  };
}

/** シューティングスターの行を外した的（行が入る前のモデル） */
function withoutStarRow(): TargetProfile {
  const { autoAttacks: _, ...rest } = profile.coreHitRate;
  return { ...profile, coreHitRate: rest };
}

/** シューティングスターの行を差し替えた的（テスト用の値） */
function withStarRow(row: TargetRateRow): TargetProfile {
  return { ...profile, coreHitRate: { ...profile.coreHitRate, autoAttacks: { '17:burst': row } } };
}

/** 定義の core を外したもの（いままでのモデル） */
function definitionWithoutCore(): unknown {
  const copy = structuredClone(raw);
  for (const e of copy.skills.burst.effects) delete e.core;
  return copy;
}

function soloSlot(definition: unknown): TeamSlotInput {
  const fixed = computeFixedSpecAttack(anis);
  return {
    character: anis,
    growth: fixed.growth,
    attackOverride: fixed.attack,
    condition: { coreHitRate: 1, distanceBonus: false },
    skills: { definition: parseSkillDefinition(definition), levels: MAX_SKILL_LEVELS },
  };
}

// 録画 0164 と同じ: アニス：スター単騎・操作・オートバースト ON・BigArms 灼熱の 3 分モード
function solo(enemy: EnemyInput, definition: unknown = raw): TeamInput {
  return fixedTeam([soloSlot(definition)], 0, { enemy });
}

const starTicks = (input: TeamInput) =>
  planTeamRun(input).skillHits.filter((h) => h.effect.dot?.autoAttack === true && h.effect.source.skill === 'burst');

describe('自動攻撃の core（plan/design-anis-star-core-path.md 3.1 節）', () => {
  it('marks only the Shooting Stars of the definition', () => {
    const def = parseSkillDefinition(raw);
    const dots = resolveDotEffects(def, anis, MAX_SKILL_LEVELS);
    expect(dots.map((d) => [d.source.skill, d.core === true])).toEqual([['burst', true]]);
  });

  it('adds rate × (core multiplier − 1) to the boost of core effects only (the same term as crit and Full Burst)', () => {
    const effect = resolveDotEffects(parseSkillDefinition(raw), anis, MAX_SKILL_LEVELS)[0]!;
    const plain = { ...effect, core: undefined };
    const base = {
      attack: 10_000,
      enemy: fixedEnemy({ defence: 100 }),
      crit: { rate: 0, damage: 1.5 },
      attackDamageMultiplier: 1,
      elementMultiplier: 1,
      fullBurstBonus: true,
    };
    const body = computeBurstHit({ ...base, effects: [effect] });
    const core = computeBurstHit({ ...base, effects: [effect], core: { rate: 1, damage: 1 } });
    // フルバースト中のコア / 胴体は (1 + 0.5 + 1) ÷ (1 + 0.5)（乗算の ×2 ではない。2.1 節の b1）
    expect(core.perActivation / body.perActivation).toBeCloseTo(2.5 / 1.5, 12);
    expect(core.boost).toMatchObject({ core: 1, coreDamage: 1, total: 2.5 });
    // core でない効果には足さない
    const other = computeBurstHit({ ...base, effects: [plain], core: { rate: 1, damage: 1 } });
    expect(other.perActivation).toBeCloseTo(body.perActivation, 9);
    expect(other.boost).toMatchObject({ core: 0, coreDamage: 0, total: 1.5 });
  });
});

describe('的の表の coreHitRate.autoAttacks（3.2 節）', () => {
  it('has the Shooting Star row of C-0466 in the data', () => {
    expect(profile.coreHitRate.autoAttacks?.['17:burst']).toEqual({
      near: 0.9467,
      midNear: 0.8442,
      far: 0.5667,
      midFar: 0.7266,
    });
  });

  it('changes nothing without a row (unmeasured rate = 0)', () => {
    const enemy = rangeEnemy(withoutStarRow());
    const now = starTicks(solo(enemy));
    const before = starTicks(solo(enemy, definitionWithoutCore()));
    expect(now).toHaveLength(before.length);
    now.forEach((h, i) => {
      expect(h.frame).toBe(before[i]!.frame);
      expect(h.hit.perActivation).toBeCloseTo(before[i]!.hit.perActivation, 6);
      expect(h.hit.boost.core).toBe(0);
      expect(h.hit.boost.coreDamage).toBe(1);
    });
  });

  it('looks up the rate at the tick frame by landing band', () => {
    const frames = gameSecondsToFrames(180);
    const enemy = rangeEnemy(withStarRow({ near: 1, far: 0.25 }));
    const [rates] = slotAutoAttackCoreRatesOf([soloSlot(raw)], enemy, frames);
    const spans = landingFrameSpans(enemy, frames);
    expect(rates?.burst?.map((s) => s.frames)).toEqual(
      spans.map((s) => (s.band === 'near' ? 1 : s.band === 'far' ? 0.25 : 0)),
    );
    // 行の無い的・コアの無い敵ではコアに当たらない
    expect(slotAutoAttackCoreRatesOf([soloSlot(raw)], rangeEnemy(withoutStarRow()), frames)).toEqual([null]);
    const ticks = starTicks(solo(enemy));
    const bandAt = (f: number) => spans.find((s) => f >= s.start && f < s.end)?.band;
    for (const h of ticks) {
      const rate = bandAt(h.frame) === 'near' ? 1 : bandAt(h.frame) === 'far' ? 0.25 : 0;
      expect(h.hit.boost.core).toBeCloseTo(rate, 12);
    }
    expect(ticks.some((h) => h.hit.boost.core === 1)).toBe(true);
    const noCore = starTicks(solo(rangeEnemy(withStarRow({ all: 1 }), false)));
    expect(noCore.every((h) => h.hit.boost.core === 0)).toBe(true);
  });

  it('raises the Shooting Star damage', () => {
    const before = solo(rangeEnemy(withoutStarRow()));
    for (const target of [withStarRow({ all: 1 }), profile]) {
      const after = solo(rangeEnemy(target));
      expect(runSimulation(after).totalDamage).toBeGreaterThan(runSimulation(before).totalDamage);
    }
  });

  it('rejects a broken row or a non-true core', () => {
    const bad = (coreHitRate: unknown, bulletHitRate?: object) => () =>
      parseEnemyPresets({
        ...rawMaster,
        targetProfiles: (rawMaster.targetProfiles as Record<string, unknown>[]).map((p) => ({
          ...p,
          coreHitRate,
          bulletHitRate: { ...(p.bulletHitRate as object), ...bulletHitRate },
        })),
      });
    const table = (rawMaster.targetProfiles as Record<string, Record<string, unknown>>[])[0]!.coreHitRate;
    expect(bad({ ...table, autoAttacks: { shootingStar: { all: 1 } } })).toThrow(/resourceId/);
    expect(bad({ ...table, autoAttacks: { '17:burst': { all: 1.5 } } })).toThrow(/\[0, 1\]/);
    // AI の枠の行（:ai）を書けるのは、コア命中率の使用武器の変更の行だけ（ほかの表に書いても読まれない）
    expect(bad({ ...table, weaponChanges: { '17:burst:ai': { all: 1 } } })).not.toThrow();
    expect(bad({ ...table, autoAttacks: { '17:burst:ai': { all: 1 } } })).toThrow(/autoAttacks.17:burst:ai: key must/);
    expect(bad(table, { weaponChanges: { '17:burst:ai': { all: 1 } } })).toThrow(/bulletHitRate.*:ai: key must/);
    expect(bad({ ...table, autoAttacks: { '17:burst': null } })).not.toThrow();
    const copy = structuredClone(raw);
    copy.skills.burst.effects[0]!.core = 'yes';
    expect(() => parseSkillDefinition(copy)).toThrow(/core/);
  });
});

describe('的の表に行の無い敵の注記（plan/design-anis-star-unimplemented.md 4 節）', () => {
  const codes = (enemy: EnemyInput) => runSimulation(solo(enemy)).slots[0]!.notes.map((n) => n.code);

  it('notes the Shooting Star core only when the enemy has no row', () => {
    expect(codes(rangeEnemy(profile))).not.toContain('auto-attack-core-no-row');
    expect(codes(rangeEnemy(withoutStarRow()))).toContain('auto-attack-core-no-row');
    const { target: _, landings: __, ...plain } = rangeEnemy(profile);
    expect(codes(plain)).toContain('auto-attack-core-no-row');
  });
});

describe('S1 の追加ダメージは着弾のフレームのバフで出す（plan/design-anis-star-unimplemented.md 3 節）', () => {
  const frames = gameSecondsToFrames(180);
  const flightOf = (enemy: EnemyInput) => {
    const spans = landingFrameSpans(enemy, frames);
    const row = profile.flightFrames!.shots!.RL as { byProjectile: Record<string, TargetRateRow> };
    const t = row.byProjectile['HomingProjectile:100:750']!;
    return (f: number) => {
      const s = spans.find((x) => f >= x.start && f < x.end);
      return (
        (s?.landing === null || s === undefined ? undefined : t[s.landing]) ?? (s?.band ? t[s.band] : undefined) ?? 0
      );
    };
  };

  it('counts the additional damage by the landing segment and the body by the firing segment', () => {
    const enemy = rangeEnemy(profile);
    const result = runSimulation(solo(enemy));
    const slot = result.slots[0]!;
    const segs = slot.segments;
    const segAt = (f: number) => segs.find((s) => f >= s.start && f < s.end)!;
    const flight = flightOf(enemy);
    const shots = result.shots[0]!.frames.filter((f) => f < frames);
    let expected = 0;
    let crossing = 0;
    for (const f of shots) {
      const fired = segAt(f);
      expected += fired.trigger.normal;
      const at = f + flight(f);
      if (at >= frames) continue;
      const landed = segAt(at);
      expected += landed.trigger.perShot;
      if (landed.trigger.perShot !== fired.trigger.perShot) crossing += 1;
    }
    // 180 秒の中に、▲の付き始めか切れ目を跨ぐ発がある（値が変わる発）
    expect(crossing).toBeGreaterThan(0);
    expect(slot.normalDamage).toBeCloseTo(expected, 3);
    expect(segs.reduce((n, s) => n + (s.landedShots ?? 0), 0)).toBe(shots.filter((f) => f + flight(f) < frames).length);
    const perSecond = result.damagePerSecond.total.reduce((a, b) => a + b, 0);
    expect(perSecond).toBeCloseTo(result.totalDamage, 3);
  });

  it('keeps the firing frame on enemies without flight times', () => {
    const { target: _, landings: __, ...plain } = rangeEnemy(profile);
    const slot = runSimulation(solo(plain)).slots[0]!;
    expect(slot.segments.every((s) => s.landedShots === undefined)).toBe(true);
    const sum = slot.segments.reduce((n, s) => n + s.trigger.perTrigger * s.triggers, 0);
    expect(slot.normalDamage).toBeCloseTo(sum, 3);
  });
});
