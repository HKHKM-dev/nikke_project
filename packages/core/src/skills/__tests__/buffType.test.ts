// バフかデバフかの欄（buffType）と、それを読む判定（plan/design-buff-state-alignment.md 4.3 節）
import { describe, expect, it } from 'vitest';
import {
  loadEnemies,
  loadObservations,
  loadRecordingsFile,
  loadSkillDefinitions,
  recordingMap,
} from '../../../scripts/records-data.ts';
import { rawDefinition } from '../../__tests__/data.ts';
import { lacksBuffType, withAddedEffects } from '../../records/observations/setup.ts';
import type { Observation } from '../../records/observations/types.ts';
import { validateObservations } from '../../records/observations/validate.ts';
import { validatePredictions } from '../../records/predictions.ts';
import { variantDefinition } from '../../records/sensitivity.ts';
import { isImmunityTarget, isRemovableDebuff, isStackableBuff, isStackableDebuff } from '../buffType.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { SKILL_SLOTS } from '../types.ts';

const named = (predicate: typeof isRemovableDebuff): string[] => {
  const hits = loadSkillDefinitions().flatMap(({ definition: d }) =>
    [d.skills, d.treasureSkills ?? {}].flatMap((group) =>
      SKILL_SLOTS.flatMap((slot) =>
        (group[slot]?.effects ?? []).flatMap((e) =>
          e.kind === 'timed' && predicate(e) ? [`${d.resourceId} ${e.state ?? e.stat}`] : [],
        ),
      ),
    ),
  );
  return [...new Set(hits)].sort();
};

describe('buffType の判定', () => {
  it('デバフ解除が外すのは、録画で確かめた状態（と同じ扱いの仮説）と、味方に付く名前の無い debuff だけ。免疫はほろ酔いだけ', () => {
    expect(named(isRemovableDebuff)).toMatchInlineSnapshot(`
      [
        "15 maxAmmo",
        "170 maxAmmo",
        "260 maxAmmo",
        "354 drunken",
        "41 fulfillmentOfRighteousness",
        "514 heatEmission",
        "514 prediction",
        "620 proofOfViolation",
        "75 noisePollution",
        "821 freezingWitch",
        "840 specialModification",
      ]
    `);
    expect(named(isImmunityTarget)).toEqual(['354 drunken']);
    expect(isStackableDebuff({ state: 'drunken', buffType: 'debuff', maxStacks: 5 })).toBe(true);
    expect(isStackableDebuff({ stat: 'maxAmmo', buffType: 'debuff', maxStacks: 3 })).toBe(false);
  });

  it('スタック可能バフは、デバフを除く上限のある効果', () => {
    expect(isStackableBuff({ state: 'drunken', buffType: 'debuff', maxStacks: 5 })).toBe(false);
    expect(isStackableBuff({ state: 'autoFireReady', buffType: 'buff', maxStacks: 5 })).toBe(true);
    expect(isStackableBuff({ state: 'overcurrent', buffType: 'buff', maxStacks: 5 })).toBe(true);
    expect(isStackableBuff({ stat: 'maxAmmo', buffType: 'debuff', maxStacks: 3 })).toBe(false);
    expect(isStackableBuff({ stat: 'attack', buffType: 'buff' })).toBe(false);
  });

  it('「最大 N 個」と「使用回数」の状態は、スタック量▲で増えない（C-1842〜C-1844）', () => {
    for (const state of ['lovelyPresent', 'gingerbreadCookie'] as const) {
      expect(isStackableBuff({ state, buffType: 'buff', maxStacks: 5 })).toBe(false);
    }
    expect(isStackableBuff({ state: 'proofOfViolation', buffType: 'debuff', maxStacks: 3 })).toBe(false);
    expect(isStackableBuff({ state: 'sevenDwarvesFullyActive', buffType: 'unknown', maxStacks: 2 })).toBe(false);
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
    const timed = rawDefinition<Raw>(354).skills.skill2!.effects.findIndex(
      (e) => e.kind === 'timed' && e.state === undefined,
    );
    expect(change(354, 'skill2', timed, undefined)).toThrow(/buffType/);
    expect(change(354, 'skill2', timed, 'good')).toThrow(/buffType/);
    expect(change(354, 'skill1', 0, undefined)).toThrow(/buffType/);
    // アニス：スターの弱点露出のように、2 つのきっかけで付く状態
    expect(change(19, 'skill1', 2, 'buff')).toThrow(/same buffType/);
  });
});

describe('状態の中身を名前の無い効果に直す時', () => {
  it('感度の計算で、unknown の状態の▲はデバフにならない（A2 の B モード）', () => {
    const def = loadSkillDefinitions().find((d) => d.definition.resourceId === 811)!.definition;
    const ref = { rid: 811, root: 'skills', slot: 'burst', index: 0, subIndex: 0 } as const;
    const added = variantDefinition(def, ref, 'plus', 180)!.skills.burst.effects.at(-1)!;
    expect(added).toMatchObject({ kind: 'timed', stat: 'attack', buffType: 'buff' });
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
    const star = { kind: 'timed', state: 'shootingStar', trigger: 'burstUse', target: 'self', durationRef: 2 };
    expect(add(star, 4)).toMatchObject({ state: 'shootingStar', buffType: 'none' });
    expect(add({ ...timed, stat: 'attack' })).toMatchObject({ buffType: 'buff' });
    expect(add({ ...timed, stat: 'damageTaken' })).toMatchObject({ buffType: 'debuff' });
    expect(add({ ...timed, stat: 'attack', buffType: 'none' })).toMatchObject({ buffType: 'none' });
    expect(() => add({ ...timed, stat: 'attack', decrease: true })).toThrow(/buffType が要る/);
  });

  it('欄ができた日より後に読んだ観測値には要る', () => {
    const o = loadObservations().find(
      (x) => x.use === 'compare' && x.compare?.setup.addEffects?.some((a) => a.effect.kind === 'timed'),
    )!;
    const errorsOf = (readAt: string) =>
      validateObservations([{ ...o, readAt } as Observation], recordingMap(loadRecordingsFile()), loadEnemies()).filter(
        (e) => e.includes('buffType'),
      );
    expect(errorsOf('2027-01-01')).toEqual([]);
    expect(errorsOf('2027-01-02')).toHaveLength(1);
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
