// 2 段目の段 11 の PR 1（plan/design-skill-stage11.md 2.1・2.2 節）: 状態のフルスタックで起こす使用武器の変更、CDN に無い変更後の武器の形
// （rateOfFire・instantFire・firstShotDelayFrames）、残弾数減少（ammoDecrease）と変更の終わりのきっかけ（{ weaponChangeEnd }）。
// 使い手はラプラス：アルティメットヒーロー（103）の S1（V-0528）
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../../sim/damage.ts';
import { computeFixedSpecAttack, computeFixedSpecHp } from '../../fixedSpec.ts';
import { drainAmmo, initialShooter } from '../../sim/frame/shooter.ts';
import { effectiveMaxAmmo, firingParams } from '../../sim/frame/firing.ts';
import { runSimulation } from '../../sim/engine.ts';
import type { TeamInput, TeamSlotInput } from '../../team.ts';
import { MAX_SKILL_LEVELS, resolveTimed } from '../resolve.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { DEFAULT_WEAPON_MODEL } from '../../weapons.ts';
import { characterOf, rawDefinition } from '../../__tests__/data.ts';
import { fixedEnemy, fixedTeam } from '../../__tests__/teamHelpers.ts';

const LAPLACE = 103;
const definitionOf = (id: number) => parseSkillDefinition(rawDefinition(id));

const none = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
function withSkill1(...effects: unknown[]): unknown {
  return {
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-10-27',
    skills: { skill1: { effects }, skill2: none, burst: none },
  };
}
const warmUp = {
  kind: 'state',
  state: 'warmUp',
  trigger: { count: 'fullChargeShot' },
  target: 'self',
  buffType: 'buff',
  maxStacksRef: 3,
  durationUntil: 'battleEnd',
  contents: [{ stat: 'chargeSpeed', ref: 2 }],
};
const change = {
  kind: 'weaponChange',
  trigger: { fullStack: 'warmUp' },
  damageRef: 5,
  maxAmmoRef: 6,
  rateOfFire: 1440,
  instantFire: true,
  firstShotDelayFrames: 25,
};

describe('語彙の検証', () => {
  it('accepts a full-stack weapon change with the fields read from recordings', () => {
    expect(() => parseSkillDefinition(withSkill1(warmUp, change))).not.toThrow();
  });

  it('rejects instantFire with charge parameters and a negative first-shot delay', () => {
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, chargeTimeSeconds: 0.3 }))).toThrow(
      /instantFire cannot be combined/,
    );
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, firstShotDelayFrames: -1 }))).toThrow(
      /non-negative integer/,
    );
  });

  it('accepts delayFrames only with the trigger burstUse', () => {
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, delayFrames: 5 }))).toThrow(/burstUse/);
  });

  it('accepts gaugePerShot only as a positive integer with instantFire', () => {
    const { instantFire: _instant, ...charged } = change;
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, gaugePerShot: 2000 }))).not.toThrow();
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, gaugePerShot: 0 }))).toThrow(/gaugePerShot/);
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...charged, gaugePerShot: 2000 }))).toThrow(
      /gaugePerShot needs instantFire/,
    );
    // チャージする変更は、フルチャージの倍率と組で書く（V-1020）
    const { firstShotDelayFrames: _delay, ...rest } = charged;
    const full = { ...rest, chargeTimeSeconds: 1.5, fullChargeDamage: 300, gaugePerShot: 4000 };
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...full, fullChargeBurstEnergy: 2.5 }))).not.toThrow();
    expect(() =>
      parseSkillDefinition(withSkill1(warmUp, { ...change, gaugePerShot: 2000, fullChargeBurstEnergy: 2.5 })),
    ).toThrow(/fullChargeBurstEnergy needs/);
  });

  it.each(['aimedSwapNoAimOut', 'swapAtActivation'])('accepts %s only as true with firstShotAfterSwapFrames', (key) => {
    const { firstShotDelayFrames: _delay, ...base } = change;
    const swap = { ...base, firstShotAfterSwapFrames: 119 };
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...swap, [key]: true }))).not.toThrow();
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...base, [key]: true }))).toThrow(
      new RegExp(`${key} needs firstShotAfterSwapFrames`),
    );
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...swap, [key]: false }))).toThrow(new RegExp(key));
  });

  it('accepts maxAmmoBuffed only as true with maxAmmoRef', () => {
    const { maxAmmoRef: _ref, ...timed } = change as Record<string, unknown>;
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, maxAmmoBuffed: true }))).not.toThrow();
    expect(() => parseSkillDefinition(withSkill1(warmUp, { ...change, maxAmmoBuffed: false }))).toThrow(
      /maxAmmoBuffed/,
    );
    expect(() =>
      parseSkillDefinition(withSkill1(warmUp, { ...timed, durationSeconds: 10, maxAmmoBuffed: true })),
    ).toThrow(/maxAmmoBuffed needs/);
  });

  it('allows { weaponChangeEnd } only in ammoDecrease, which targets self only', () => {
    const decrease = { kind: 'ammoDecrease', trigger: { weaponChangeEnd: true }, target: 'self', ref: 7 };
    expect(() => parseSkillDefinition(withSkill1(warmUp, change, decrease))).not.toThrow();
    expect(() => parseSkillDefinition(withSkill1(warmUp, change, { ...decrease, target: 'allies' }))).toThrow(
      /ammoDecrease must target "self"/,
    );
    expect(() => parseSkillDefinition(withSkill1(warmUp, change, { ...decrease, trigger: 'battleStart' }))).toThrow(
      /ammoDecrease needs the trigger/,
    );
    expect(() =>
      parseSkillDefinition(
        withSkill1({
          kind: 'timed',
          trigger: { weaponChangeEnd: true },
          target: 'self',
          buffType: 'buff',
          stat: 'attack',
          ref: 1,
        }),
      ),
    ).toThrow(/only allowed in ammoDecrease/);
  });

  it('rejects rateOfFire when CDN gives the changed rate (a burst weapon change)', () => {
    const def = definitionOf(LAPLACE);
    const c = characterOf(LAPLACE);
    const burst = { ...def.skills.burst, effects: [{ ...change, trigger: 'burstUse' as const }] };
    const withCdn = { ...c, burstSkill: { ...c.burstSkill, changeWeapon: { rateOfFire: 1440, shotId: 1 } } };
    expect(() =>
      resolveTimed({ ...def, skills: { ...def.skills, burst } } as typeof def, withCdn, MAX_SKILL_LEVELS),
    ).toThrow(/rateOfFire is given by CDN/);
  });
});

describe('残弾数減少', () => {
  it('drains the ammo and starts a reload at 0 (the last shot rule: the chunk minus 1)', () => {
    const shot = { ...characterOf(LAPLACE).shot };
    const params = firingParams(shot);
    const state = initialShooter(shot, undefined, params);
    state.ammo = 115;
    state.wait = 0;
    drainAmmo(state, 115, shot, DEFAULT_WEAPON_MODEL, params);
    expect(state.ammo).toBe(0);
    expect(state.phase).toBe('reloading');
    expect(state.wait).toBeGreaterThan(0);
  });
});

describe('ラプラス：アルティメットヒーローの S1（V-0528）', () => {
  const c = characterOf(LAPLACE);
  const fixed = computeFixedSpecAttack(c);
  const slot: TeamSlotInput = {
    character: c,
    growth: fixed.growth,
    attackOverride: fixed.attack,
    hpOverride: computeFixedSpecHp(c),
    condition: { coreHitRate: 1, distanceBonus: false },
    skills: { definition: definitionOf(LAPLACE), levels: MAX_SKILL_LEVELS },
  };
  const enemy: EnemyInput = fixedEnemy({ element: 'Fire' });
  const input: TeamInput = fixedTeam([slot], 0, { enemy, burst: false });
  const r = runSimulation(input);
  const log = r.shots[0]!;
  const changed = new Set(log.weaponChangeShotFrames ?? []);

  it('shoots 5 fully charged shots with warm-up, then 120 changed shots, and reloads after the change (0121-14〜17)', () => {
    const base = log.frames.filter((f) => !changed.has(f));
    const changedShots = log.frames.filter((f) => changed.has(f));
    const first = base.slice(0, 5);
    expect(first.slice(1).map((f, i) => f - first[i]!)).toEqual([53, 48, 42, 36]);
    const window = changedShots.filter((f) => f < base[5]!);
    expect(window).toHaveLength(120);
    expect(window[0]! - first[4]!).toBe(27);
    expect(base[5]! - window[119]!).toBe(230);
    // V-0695: 120 発目は最初の発の 292f 後（1440rpm の蓄積の上の時刻は 291.67f）。リロードはその時刻から始まり、込め終わり 451f
    // （⌈291.67 + 147.06 + 11.9⌉）の後、チャージ（59f）と込め終わり → 1 発目の 12f で次の変更前の武器の発は 522f 後
    expect(window[119]! - window[0]!).toBe(292);
    expect(base[5]! - window[0]!).toBe(522);
    // 変更後の武器の発は fullChargeShot に数えない（ウォームアップは次のマガジンで 0 から）
    expect(log.unchargedShotFrames).toEqual(changedShots);
    expect(
      base
        .slice(5, 10)
        .map((f, i, xs) => (i === 0 ? 0 : f - xs[i - 1]!))
        .slice(1),
    ).toEqual([53, 48, 42, 36]);
  });

  it('gives a changed shot its own gauge (gaugePerShot, V-1018), or one base shot without the full-charge multiplier', () => {
    const gaugeAt = new Map(r.shotGauges.map((g) => [g.shotFrame, g.energy]));
    const base = log.frames.find((f) => !changed.has(f))!;
    const changedShot = log.weaponChangeShotFrames![0]!;
    expect(c.shot.fullChargeBurstEnergy).toBeGreaterThan(1);
    expect(gaugeAt.get(changedShot)!).toBeCloseTo(2000, 9);
    // 1 発の量の無い変更は、基礎の武器の 1 発の量のまま
    const raw = rawDefinition<{ skills: { skill1: { effects: Record<string, unknown>[] } } }>(LAPLACE);
    const plain = structuredClone(raw);
    for (const e of plain.skills.skill1.effects) delete e.gaugePerShot;
    const skills = { definition: parseSkillDefinition(plain), levels: MAX_SKILL_LEVELS };
    const unset = runSimulation(fixedTeam([{ ...slot, skills }], 0, { enemy, burst: false }));
    const energy = unset.shotGauges.find((g) => g.shotFrame === changedShot)!.energy;
    expect(energy * c.shot.fullChargeBurstEnergy).toBeCloseTo(gaugeAt.get(base)!, 9);
  });

  it('records the ammo decrease when each change ends', () => {
    const decreases = r.instants.filter((x) => x.effect.kind === 'ammoDecrease');
    expect(decreases.map((x) => x.frame)).toEqual(log.weaponChangeEnds);
    // 変更前の武器は、フルスタックまでの 5 回を撃った残弾で戻る（C-1830）
    for (const x of decreases) expect(x.amount).toBe(-(c.shot.maxAmmo - 5));
  });

  it('empties a changed magazine raised by an ally’s Max Ammo ▲ (maxAmmoBuffed, C-1745)', () => {
    const LITER = 82;
    const team = runSimulation(fixedTeam([LITER, slot], 1, { enemy }));
    const { weaponChangeShotFrames, weaponChangeEnds } = team.shots[1]!;
    const magazines = weaponChangeEnds!.map((end, i) =>
      weaponChangeShotFrames!.filter((f) => f <= end && f > (weaponChangeEnds![i - 1] ?? -1)),
    );
    const raised = Math.max(...team.slots[1]!.segments.map((s) => effectiveMaxAmmo(120, s.trigger.buffs)));
    expect(raised).toBeGreaterThan(120);
    // ▲の効いている間に始まって終わるマガジンは、▲を入れた数を撃ち切る
    expect(Math.max(...magazines.map((m) => m.length))).toBe(raised);
  });
});
