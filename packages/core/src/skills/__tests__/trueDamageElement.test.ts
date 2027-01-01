// 防御力無視ダメージ・有利コードの攻撃ダメージ等の語彙（plan/design-true-damage-element.md 3 節）。
// 定義の検証、編成の条件、窓、1 発の式を見る。定義に使ったのはウンファ：TU の S1・バースト（V-0207・V-0208。C-0311・C-0312・C-0314）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../__tests__/fixtures.ts';
import { FIXED_BURST_CYCLE, planFixedCycle } from '../../sim/burst/fixedCycle.ts';
import { computeTriggerDamage, TRUE_DAMAGE_BUCKET, type TriggerDamageInput } from '../../sim/damage.ts';
import type { BurstStep, SkillRaw } from '../../types.ts';
import { gameSecondsToFirstFrame, gameSecondsToFrames } from '../../time.ts';
import { ZERO_BUFFS, type ChangedWeapon } from '../../sim/effects/buffs.ts';
import { applyComposition, compositionAllows, enemyElementAllows, withCharacterAllows } from '../composition.ts';
import { MAX_SKILL_LEVELS, resolveStateContents, resolveStateGrants, resolveTimed } from '../resolve.ts';
import { triggerFrames, untilNextEndItems } from '../../sim/effects/triggerFrames.ts';
import type { TimelineSlot } from '../../sim/effects/timeline.ts';
import { firstPassTimeline } from '../../__tests__/firstPassTimeline.ts';
import { itemsOf } from '../../sim/effects/holders.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import type { SkillDefinition, SkillEntry, SkillEffect } from '../types.ts';
import { characterOf } from '../../__tests__/data.ts';
import { fixedEnemy } from '../../__tests__/teamHelpers.ts';

const FRAMES = gameSecondsToFrames(180);
const H = FIXED_BURST_CYCLE.normalFrames;
const C = FIXED_BURST_CYCLE.cycleFrames;

/** skill2 に効果を並べた定義（検証にかける前の JSON） */
function withSkill2(effects: unknown[]): unknown {
  const blank = { effects: [], notes: [{ ja: 'x', en: 'x', kind: 'noDamage' }] };
  return {
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-10-05',
    skills: { skill1: blank, skill2: { effects }, burst: blank },
  };
}

const conversion = {
  kind: 'timed',
  trigger: 'burstUse',
  target: 'self',
  buffType: 'buff',
  stat: 'trueDamageConversion',
  durationRef: 1,
};

describe('trueDamage・trueDamageConversion の検証', () => {
  it('parses the flag without ref, and the up with ref', () => {
    const def = parseSkillDefinition(
      withSkill2([
        conversion,
        {
          kind: 'timed',
          trigger: 'burstUse',
          target: 'allies',
          buffType: 'buff',
          stat: 'trueDamage',
          ref: 2,
          durationRef: 1,
        },
      ]),
    );
    expect(def.skills.skill2.effects[0]).toMatchObject({ stat: 'trueDamageConversion' });
    expect(def.skills.skill2.effects[1]).toMatchObject({ stat: 'trueDamage', ref: 2 });
  });

  it('only gives the conversion to self, in timed, without a value', () => {
    expect(() => parseSkillDefinition(withSkill2([{ ...conversion, target: 'allies' }]))).toThrow(
      /trueDamageConversion is only allowed with target "self"/,
    );
    expect(() => parseSkillDefinition(withSkill2([{ ...conversion, ref: 1 }]))).toThrow(/has no value/);
    expect(() =>
      parseSkillDefinition(withSkill2([{ kind: 'passive', target: 'self', stat: 'trueDamageConversion', ref: 1 }])),
    ).toThrow(/only allowed in timed/);
  });

  it('accepts trueDamage on weaponChange', () => {
    const def = parseSkillDefinition(
      withSkill2([{ kind: 'weaponChange', trigger: 'burstUse', damageRef: 1, trueDamage: true, durationSeconds: 5 }]),
    );
    expect(def.skills.skill2.effects[0]).toMatchObject({ kind: 'weaponChange', trueDamage: true });
    expect(() =>
      parseSkillDefinition(
        withSkill2([
          { kind: 'weaponChange', trigger: 'burstUse', damageRef: 1, trueDamage: false, durationSeconds: 5 },
        ]),
      ),
    ).toThrow(/trueDamage: expected true/);
  });
});

describe('durationUntil・inFullBurst・atStart の検証', () => {
  const until = {
    kind: 'timed',
    trigger: 'burstUse',
    target: 'self',
    buffType: 'buff',
    stat: 'elementDamage',
    ref: 1,
    durationUntil: 'fullBurstEnd',
  };

  it('parses durationUntil for a stat not tracked in the first pass, and for attack (plan/design-aigis.md 2.1 節)', () => {
    const def = parseSkillDefinition(withSkill2([until]));
    expect(def.skills.skill2.effects[0]).toMatchObject({ durationUntil: 'fullBurstEnd' });
    const attack = parseSkillDefinition(
      withSkill2([{ ...until, target: 'allies', stat: 'attack', scaling: 'casterAttack' }]),
    );
    expect(attack.skills.skill2.effects[0]).toMatchObject({ stat: 'attack', durationUntil: 'fullBurstEnd' });
  });

  it('rejects durationUntil with another duration, for first-pass stats but attack, and with stacks', () => {
    expect(() => parseSkillDefinition(withSkill2([{ ...until, durationRef: 2 }]))).toThrow(
      /durationUntil cannot be combined with another duration/,
    );
    expect(() => parseSkillDefinition(withSkill2([{ ...until, stat: 'defense' }]))).toThrow(
      /a duration until an event is not supported for "defense"/,
    );
    expect(() => parseSkillDefinition(withSkill2([{ ...until, stat: 'burstGaugeSpeed' }]))).toThrow(
      /a duration until an event is not supported for "burstGaugeSpeed"/,
    );
    expect(() => parseSkillDefinition(withSkill2([{ ...until, maxStacks: 3 }]))).toThrow(/cannot stack/);
    expect(() => parseSkillDefinition(withSkill2([{ ...until, durationUntil: 'burstEnd' }]))).toThrow(
      /durationUntil: expected one of fullBurstEnd/,
    );
  });

  it('parses inFullBurst true and false, and rejects it for first-pass stats but attack', () => {
    const effect = { ...conversion, trigger: { count: 'fullChargeShot' }, condition: { inFullBurst: true } };
    const def = parseSkillDefinition(withSkill2([effect]));
    expect(def.skills.skill2.effects[0]).toMatchObject({ condition: { inFullBurst: true } });
    const outside = parseSkillDefinition(withSkill2([{ ...effect, condition: { inFullBurst: false } }]));
    expect(outside.skills.skill2.effects[0]).toMatchObject({ condition: { inFullBurst: false } });
    const attack = { ...effect, stat: 'attack', ref: 1, target: 'self', durationRef: 1 };
    for (const inFullBurst of [true, false]) {
      expect(() => parseSkillDefinition(withSkill2([{ ...attack, condition: { inFullBurst } }]))).not.toThrow();
      expect(() =>
        parseSkillDefinition(withSkill2([{ ...attack, stat: 'chargeSpeed', condition: { inFullBurst } }])),
      ).toThrow(/inFullBurst is not supported for "chargeSpeed"/);
    }
  });

  it('rejects inFullBurst: false on a state grant', () => {
    const grant = {
      kind: 'state',
      state: 'highwayToHell1',
      trigger: { count: 'fullChargeShot' },
      target: 'self',
      buffType: 'buff',
      durationRef: 1,
      contents: [{ stat: 'attackDamage', ref: 1 }],
    };
    expect(() => parseSkillDefinition(withSkill2([{ ...grant, condition: { inFullBurst: true } }]))).not.toThrow();
    expect(() => parseSkillDefinition(withSkill2([{ ...grant, condition: { inFullBurst: false } }]))).toThrow(
      /condition\.inFullBurst: expected true/,
    );
  });

  it('allows a timer trigger with atStart in timed only', () => {
    const recurring = {
      kind: 'timed',
      trigger: { everySeconds: 30, atStart: true },
      target: 'allies',
      buffType: 'debuff',
      stat: 'damageTaken',
      ref: 1,
      durationRef: 2,
    };
    const def = parseSkillDefinition(withSkill2([recurring]));
    expect(def.skills.skill2.effects[0]).toMatchObject({ trigger: { everySeconds: 30, atStart: true } });
    expect(() =>
      parseSkillDefinition(
        withSkill2([{ kind: 'damage', trigger: { everySeconds: 10, atStart: true }, ref: 1, damageType: 'skill' }]),
      ),
    ).toThrow(/atStart: unknown field/);
    expect(() =>
      parseSkillDefinition(withSkill2([{ ...recurring, trigger: { everySeconds: 30, atStart: false } }])),
    ).toThrow(/atStart: expected true/);
  });
});

describe('withCharacter・enemyElement', () => {
  const passive = { kind: 'passive', target: 'allies', stat: 'trueDamage', ref: 1 };

  it('parses both conditions in passive, timed and damage only', () => {
    const def = parseSkillDefinition(
      withSkill2([
        { ...passive, withCharacter: { rid: 93, present: true } },
        { kind: 'damage', trigger: 'burstUse', ref: 1, damageType: 'distributed', enemyElement: 'Wind' },
      ]),
    );
    expect(def.skills.skill2.effects[0]).toMatchObject({ withCharacter: { rid: 93, present: true } });
    expect(def.skills.skill2.effects[1]).toMatchObject({ enemyElement: 'Wind' });
    expect(() =>
      parseSkillDefinition(
        withSkill2([
          { kind: 'dot', trigger: 'burstUse', ref: 1, intervalSeconds: 1, durationSeconds: 5, enemyElement: 'Wind' },
        ]),
      ),
    ).toThrow(/enemyElement/);
    expect(() => parseSkillDefinition(withSkill2([{ ...passive, withCharacter: { rid: 93 } }]))).toThrow(
      /present: expected a boolean/,
    );
    expect(() => parseSkillDefinition(withSkill2([{ ...passive, enemyElement: 'Earth' }]))).toThrow(/enemyElement/);
  });

  const characters = [
    { resourceId: 95, burstStep: 'Step2' as const, burstSkill: { nextStep: 'Step3' as const }, squad: 'Absolute' },
    { resourceId: 93, burstStep: 'Step1' as const, burstSkill: { nextStep: 'Step2' as const }, squad: 'Absolute' },
    null,
  ];

  it('checks the other slots for the character, not the slot itself', () => {
    expect(withCharacterAllows(undefined, characters, 0)).toBe(true);
    expect(withCharacterAllows({ rid: 93, present: true }, characters, 0)).toBe(true);
    expect(withCharacterAllows({ rid: 93, present: false }, characters, 0)).toBe(false);
    // 自分自身は数えない
    expect(withCharacterAllows({ rid: 93, present: true }, characters, 1)).toBe(false);
  });

  it('checks the enemy element (no element never matches)', () => {
    expect(enemyElementAllows(undefined, null)).toBe(true);
    expect(enemyElementAllows('Wind', 'Wind')).toBe(true);
    expect(enemyElementAllows('Wind', 'Fire')).toBe(false);
    expect(enemyElementAllows('Wind', null)).toBe(false);
  });

  it('drops the effects whose static conditions fail', () => {
    const def = parseSkillDefinition(
      withSkill2([
        { ...passive, withCharacter: { rid: 93, present: true } },
        { ...passive, ref: 2, withCharacter: { rid: 93, present: false } },
        { kind: 'damage', trigger: 'burstUse', ref: 1, damageType: 'distributed', enemyElement: 'Wind' },
      ]),
    );
    const effects = def.skills.skill2.effects as SkillEffect[];
    expect(compositionAllows(effects[2]!, characters, 0, 'Fire')).toBe(false);
    const wind = applyComposition(def, characters, 0, 'Wind');
    expect(wind.skills.skill2.effects.map((e) => ('ref' in e ? e.ref : 0))).toEqual([1, 1]);
    const fireAlone = applyComposition(def, [characters[0]!], 0, 'Fire');
    expect(fireAlone.skills.skill2.effects).toEqual([effects[1]]);
  });
});

describe('件の作り方', () => {
  const schedule = planFixedCycle([{ burstStep: 'Step3' }], FRAMES);

  it('closes a window at the next full burst end (or the battle end)', () => {
    // 固定サイクルのフルバーストは [H, C)、[C + H, 2C) …
    const ends = schedule.fullBurstWindows.map((w) => w.end);
    expect(untilNextEndItems([H], ends, FRAMES)).toEqual([[H, C]]);
    expect(untilNextEndItems([0], ends, FRAMES)).toEqual([[0, C]]);
    expect(untilNextEndItems([H, H + 10], ends, FRAMES)).toEqual([[H, C]]);
    expect(untilNextEndItems([5], [], FRAMES)).toEqual([[5, FRAMES]]);
  });

  it('fires a timer trigger with atStart at frame 0 too', () => {
    expect(triggerFrames({ everySeconds: 30, atStart: true }, null, 0, FRAMES)).toEqual([
      0,
      ...[1, 2, 3, 4, 5].map((k) => k * gameSecondsToFirstFrame(30)),
    ]);
    expect(triggerFrames({ everySeconds: 30 }, null, 0, FRAMES)[0]).toBe(gameSecondsToFirstFrame(30));
  });

  /** values: [1] = 比率 %、[2] = 維持秒数 */
  function slotOf(burstStep: BurstStep, effects: SkillEffect[]): TimelineSlot {
    const tenLevels = (v: string) => Array.from({ length: 10 }, () => v);
    const raw: SkillRaw = {
      id: 1,
      name: { ja: 'S', en: 'S' },
      description: { ja: '', en: '' },
      values: [tenLevels('20'), tenLevels('5')],
    };
    const character = makeCharacter({}, { resourceId: 1, burstStep, skills: { skill1: raw, skill2: raw, burst: raw } });
    const blank: SkillEntry = { support: 'unsupported', effects: [] };
    const definition: SkillDefinition = {
      formatVersion: 1,
      resourceId: 1,
      checkedAt: '2026-10-05',
      skills: { skill1: blank, skill2: blank, burst: { support: 'supported', effects } },
    };
    return { character, definition, levels: MAX_SKILL_LEVELS, casterBaseAttack: 1000 };
  }

  it('builds the items of durationUntil and inFullBurst in the first pass', () => {
    const { history } = firstPassTimeline(
      [
        slotOf('Step3', [
          {
            kind: 'timed',
            trigger: 'burstUse',
            target: 'self',
            buffType: 'buff',
            stat: 'elementDamage',
            ref: 1,
            durationUntil: 'fullBurstEnd',
          },
          // バースト使用時はフルバーストの入りと同じフレーム（固定サイクル）なので満たす。戦闘開始時は満たさない
          {
            kind: 'timed',
            trigger: 'burstUse',
            target: 'self',
            buffType: 'buff',
            stat: 'trueDamage',
            ref: 1,
            durationRef: 2,
            condition: { inFullBurst: true },
          },
          {
            kind: 'timed',
            trigger: 'battleStart',
            target: 'self',
            buffType: 'debuff',
            stat: 'damageTaken',
            ref: 1,
            durationRef: 2,
            condition: { inFullBurst: true },
          },
        ] as SkillEffect[]),
      ],
      { frames: FRAMES, burst: true, burstModel: 'fixed' },
    ).first;
    const element = itemsOf(history, { stat: 'elementDamage' });
    expect(element[0]).toMatchObject({ start: H, end: C });
    expect(element).toHaveLength(9);
    const up = itemsOf(history, { stat: 'trueDamage' });
    expect(up[0]).toMatchObject({ start: H, end: H + gameSecondsToFrames(5) });
    expect(itemsOf(history, { stat: 'damageTaken' })).toEqual([]);
    expect(history.conditionSkips).toEqual([expect.objectContaining({ frame: 0 })]);
  });
});

describe('1 発の式の防御力無視ダメージ', () => {
  const input = (buffs = ZERO_BUFFS): TriggerDamageInput => ({
    character: makeCharacter(),
    growth: { level: 1, grade: 0, core: 0 },
    enemy: fixedEnemy({ defence: 100 }),
    condition: { coreHitRate: 0, distanceBonus: false },
    buffs,
  });

  it('does not change a normal shot without the conversion, even with trueDamage', () => {
    const base = computeTriggerDamage(input());
    const up = computeTriggerDamage(input({ ...ZERO_BUFFS, trueDamage: 0.4 }));
    expect(base.trueDamage).toBe(false);
    expect(up.trueDamageMultiplier).toBe(1);
    expect(up.normal).toBe(base.normal);
  });

  it('drops the defence and applies trueDamage while converted', () => {
    const base = computeTriggerDamage(input());
    const converted = computeTriggerDamage(input({ ...ZERO_BUFFS, trueDamageConversion: 1 }));
    expect(converted.trueDamage).toBe(true);
    expect(converted.baseHit).toBe(base.baseHit); // 射撃ごとの倍率ダメージの基礎は変えない
    expect(converted.normal / base.normal).toBeCloseTo(1000 / 900, 12);
    const up = computeTriggerDamage(
      input({ ...ZERO_BUFFS, trueDamageConversion: 1, trueDamage: 0.4, attackDamage: 0.2 }),
    );
    const expected = TRUE_DAMAGE_BUCKET === 'separate' ? 1.4 : 1.6 / 1.2;
    expect(up.trueDamageMultiplier).toBeCloseTo(expected, 12);
    expect(up.normal / converted.normal).toBeCloseTo(1.2 * expected, 12);
  });

  it('treats a true-damage weapon change as true damage', () => {
    const shot = makeCharacter().shot;
    const weapon: ChangedWeapon = { id: 'x', hits: 1, shot, trueDamage: true };
    const base = computeTriggerDamage(input({ ...ZERO_BUFFS, weapon: { ...weapon, trueDamage: undefined } }));
    const changed = computeTriggerDamage(input({ ...ZERO_BUFFS, weapon }));
    expect(changed.trueDamage).toBe(true);
    expect(changed.normal / base.normal).toBeCloseTo(1000 / 900, 12);
  });

  it('puts True Damage up in the Attack Damage sum (C-0376 with C-0205)', () => {
    expect(TRUE_DAMAGE_BUCKET).toBe('attackDamage');
  });

  it('gives a weapon change with projectileExplosion the Projectile Explosion Damage up, in one sum with True Damage up (C-0376)', () => {
    const shot = makeCharacter().shot;
    const weapon: ChangedWeapon = { id: 'x', hits: 1, shot, trueDamage: true };
    const buffs = { ...ZERO_BUFFS, trueDamage: 0.4, projectileExplosionDamage: 0.1 };
    const plain = computeTriggerDamage(input({ ...buffs, weapon }));
    expect(plain.projectileExplosionMultiplier).toBe(1);
    expect(plain.trueDamageMultiplier).toBeCloseTo(1.4, 12);
    const exploding = computeTriggerDamage(input({ ...buffs, weapon: { ...weapon, projectileExplosion: true } }));
    expect(exploding.projectileExplosionMultiplier * exploding.trueDamageMultiplier).toBeCloseTo(1.5, 12);
    expect(exploding.normal / plain.normal).toBeCloseTo(1.5 / 1.4, 12);
    // 攻撃ダメージ▲も同じ和に入る（1 + 0.2 + 0.1 + 0.4）÷（1 + 0.2）
    const withAttackDamage = computeTriggerDamage(
      input({ ...buffs, attackDamage: 0.2, weapon: { ...weapon, projectileExplosion: true } }),
    );
    expect(
      withAttackDamage.attackDamageMultiplier *
        withAttackDamage.projectileExplosionMultiplier *
        withAttackDamage.trueDamageMultiplier,
    ).toBeCloseTo(1.7, 12);
  });
});

describe('ウンファ：TU の定義（data/skills/95.json）', () => {
  const character = characterOf(95);
  const definition = parseSkillDefinition(
    JSON.parse(readFileSync(new URL('../../../data/skills/95.json', import.meta.url), 'utf8')),
  );
  const timed = resolveTimed(definition, character, MAX_SKILL_LEVELS);

  // 名前の付いた状態の語彙編（plan/design-named-state.md 7.1 節）: カモフラージュの 2 つの付与と、1 つ目の付与に書いた中身
  it('grants Camouflage for 5 s on Burst Skill use and on Full Charge during Full Burst, with its contents (C-0311・C-0314)', () => {
    const grants = resolveStateGrants(definition, character, MAX_SKILL_LEVELS);
    const camouflage = grants.filter((g) => g.state === 'camouflage');
    expect(camouflage.map((g) => [g.source.skill, g.state, g.trigger, g.durationFrames, g.condition])).toEqual([
      ['skill1', 'camouflage', 'burstUse', gameSecondsToFrames(5), undefined],
      [
        'skill1',
        'camouflage',
        expect.objectContaining({ count: 'fullChargeShot' }),
        gameSecondsToFrames(5),
        { inFullBurst: true },
      ],
    ]);
    const contents = resolveStateContents(definition, character, MAX_SKILL_LEVELS);
    expect(contents.map((c) => [c.whileState, c.effectIndex, c.subIndex, c.stat, c.value, c.target])).toEqual([
      ['camouflage', 0, 0, 'trueDamageConversion', 1, 'self'],
      ['camouflage', 0, 1, 'trueDamage', 0.4224, 'self'],
      ['explosiveRound', 0, 0, 'damageTaken', 0.2787, 'allies'],
    ]);
    expect(timed.filter((e) => e.source.skill === 'skill1')).toEqual([]);
  });

  // 2 段目の段 16 の PR 2（plan/design-skill-stage16.md 2.2 節）: 受けるダメージ▲は、炸裂弾の発で敵に付く徹甲炸裂弾の中身（解決後の対象は
  // 受けるダメージ▲を受け取る味方）
  it('gives Damage Taken up as Explosive Round on the enemy for 10 s from the explosive round shot (C-0312)', () => {
    // 使用武器の変更（C-0313）は packages/core/src/__tests__/eunhwaTuWeaponChange.test.ts で見る
    expect(timed.filter((e) => e.source.skill === 'burst' && e.stat !== 'weapon')).toEqual([]);
    const grants = resolveStateGrants(definition, character, MAX_SKILL_LEVELS).filter(
      (g) => g.source.skill === 'burst',
    );
    expect(grants.map((g) => [g.state, g.target, g.trigger, g.durationFrames])).toEqual([
      ['explosiveRound', 'allies', expect.objectContaining({ count: 'weaponChangeShot' }), gameSecondsToFrames(10)],
    ]);
  });
});
