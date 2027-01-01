// バフかデバフかの欄（buffType）と、それを読む判定（plan/design-buff-state-alignment.md 4.3 節）
import { describe, expect, it } from 'vitest';
import { loadSkillDefinitions } from '../../../scripts/records-data.ts';
import { rawDefinition } from '../../__tests__/data.ts';
import { lacksBuffType, withAddedEffects } from '../../records/observations/setup.ts';
import { validatePredictions } from '../../records/predictions.ts';
import { isImmunityTarget, isRemovableDebuff, isStackableBuff, isStackableDebuff } from '../buffType.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { SKILL_SLOTS } from '../types.ts';

const named = (predicate: typeof isRemovableDebuff): string[] => {
  const hits = loadSkillDefinitions().flatMap(({ definition: d }) =>
    [d.skills, d.treasureSkills ?? {}].flatMap((group) =>
      SKILL_SLOTS.flatMap((slot) =>
        (group[slot]?.effects ?? []).flatMap((e) =>
          (e.kind === 'timed' || e.kind === 'state') && predicate(e)
            ? [`${d.resourceId} ${e.kind === 'state' ? e.state : e.stat}`]
            : [],
        ),
      ),
    ),
  );
  return [...new Set(hits)].sort();
};

describe('buffType の判定', () => {
  it('デバフ解除が外すのは、ほろ酔いと、味方に付く名前の無い▼だけ（例外は今の計算のまま）', () => {
    expect(named(isRemovableDebuff)).toMatchInlineSnapshot(`
      [
        "15 maxAmmo",
        "170 maxAmmo",
        "260 maxAmmo",
        "354 drunken",
        "835 normalAttackDamage",
        "835 spinUpSpeed",
      ]
    `);
    expect(named(isImmunityTarget)).toEqual(['354 drunken']);
    expect(isStackableDebuff({ state: 'drunken', buffType: 'debuff', maxStacks: 5 })).toBe(true);
    expect(isStackableDebuff({ stat: 'maxAmmo', buffType: 'debuff', maxStacks: 3 })).toBe(false);
  });

  it('スタック可能バフは、デバフと敵の状態を除き、none・unknown も数える', () => {
    expect(isStackableBuff({ state: 'drunken', buffType: 'debuff', maxStacks: 5 })).toBe(false);
    expect(isStackableBuff({ state: 'autoFireReady', buffType: 'buff', maxStacks: 5 })).toBe(true);
    expect(isStackableBuff({ state: 'sevenDwarvesFullyActive', buffType: 'unknown', maxStacks: 2 })).toBe(true);
    expect(isStackableBuff({ state: 'proofOfViolation', buffType: 'debuff', maxStacks: 3 })).toBe(true);
    expect(isStackableBuff({ stat: 'maxAmmo', buffType: 'debuff', maxStacks: 3 })).toBe(false);
    expect(isStackableBuff({ stat: 'attack', buffType: 'buff' })).toBe(false);
  });
});

type Raw = { skills: Record<string, { effects: Record<string, unknown>[] }> };

describe('buffType の読み込み', () => {
  it('timed と状態の付与に要り、値は 4 つだけで、同じ名前の付与は同じ値', () => {
    const change = (rid: number, slot: string, index: number, buffType: unknown) => () => {
      const raw = structuredClone(rawDefinition<Raw>(rid));
      raw.skills[slot]!.effects[index]!.buffType = buffType;
      return parseSkillDefinition(raw);
    };
    const timed = rawDefinition<Raw>(354).skills.skill2!.effects.findIndex((e) => e.kind === 'timed');
    expect(change(354, 'skill2', timed, undefined)).toThrow(/buffType/);
    expect(change(354, 'skill2', timed, 'good')).toThrow(/buffType/);
    expect(change(354, 'skill1', 0, undefined)).toThrow(/buffType/);
    // アニス：スターの弱点露出のように、2 つのきっかけで付く状態
    expect(change(19, 'skill1', 2, 'buff')).toThrow(/same buffType/);
  });
});

describe('buffType の無い古い記録', () => {
  const definition = loadSkillDefinitions().find((d) => d.definition.resourceId === 17)!.definition;
  const add = (effect: Record<string, unknown>, replace?: number) =>
    withAddedEffects(definition, [
      { rid: 17, skill: 'burst', effect, ...(replace === undefined ? {} : { replace }) },
    ]).skills.burst.effects.at(replace ?? -1);
  const timed = { kind: 'timed', trigger: 'burstUse', target: 'allies', ref: 1, durationSeconds: 5 };

  it('同じ名前の状態、元の効果、敵か味方かの順に補う', () => {
    const star = { kind: 'state', state: 'shootingStar', trigger: 'burstUse', target: 'self', durationRef: 2 };
    expect(add(star, 4)).toMatchObject({ state: 'shootingStar', buffType: 'none' });
    expect(add({ ...timed, stat: 'attack' })).toMatchObject({ buffType: 'buff' });
    expect(add({ ...timed, stat: 'damageTaken' })).toMatchObject({ buffType: 'debuff' });
    expect(add({ ...timed, stat: 'attack', buffType: 'none' })).toMatchObject({ buffType: 'none' });
    expect(() => add({ ...timed, stat: 'attack', decrease: true })).toThrow(/buffType が要る/);
  });

  it('欄ができた後の予測には要る', () => {
    const effect = { ...timed, stat: 'attack' };
    expect(lacksBuffType({ addEffects: [{ rid: 17, skill: 'burst', effect }] })).toBe(true);
    const errorsOf = (verification: string) =>
      validatePredictions(
        [
          {
            verification,
            team: [{ rid: 17 }],
            fixedSpec: true,
            hypotheses: [{ id: 'H1', override: { addEffects: [{ rid: 17, skill: 'burst', effect }] } }],
            targets: [],
            predicted: null,
          },
        ],
        { verificationIds: new Set([verification]), knownRids: new Set([17]), observations: [] },
      ).filter((e) => e.includes('buffType'));
    expect(errorsOf('V-1067')).toEqual([]);
    expect(errorsOf('V-1068')).toHaveLength(1);
  });
});
