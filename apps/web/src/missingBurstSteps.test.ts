// 足りないバーストの段階（missingBurstSteps.ts）が、計算の時刻表のフルバーストの有無と合うこと
import { planTeamRun, type BurstStepKey, type TeamInput } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { fixedSlot, fixedTeam } from '../../../packages/core/src/__tests__/teamHelpers.ts';
import { knownMissingSteps, missingBurstSteps } from './missingBurstSteps.ts';
import type { SkillDefinitionCache } from './useSkillDefinitions.ts';

const LITER = 82;
const DELTA = 20;
const ALICE = 191;
const RED_HOOD = 470;
const RAPI_RED_HOOD = 16;
const TIA = 451;
const BUNNY_ALICE = 195;
const CHIME = 331;
const VIPER = 112;

type Slots = Parameters<typeof fixedTeam>[0];
const CASES: [name: string, slots: Slots, missing: BurstStepKey[], extra?: Partial<TeamInput>][] = [
  ['I・II・III の専任がいる', [LITER, DELTA, ALICE], []],
  ['I がいない', [DELTA, ALICE], ['Step1']],
  ['III だけ', [ALICE], ['Step1', 'Step2']],
  ['全段階のニケ 1 人', [RED_HOOD], []],
  ['全段階のニケが II を埋める', [LITER, RED_HOOD, ALICE], []],
  ['I が再突入のニケだけ', [TIA, DELTA, ALICE], ['Step1']],
  ['I が再突入のニケ 2 人', [TIA, BUNNY_ALICE, DELTA, ALICE], ['Step1']],
  ['再突入のニケと専任の I', [TIA, LITER, DELTA, ALICE], []],
  ['II が再突入のニケだけ', [LITER, CHIME, ALICE], ['Step2']],
  ['II がバイパーだけ', [LITER, VIPER, ALICE], []],
  ['II が宝物で再突入になるバイパーだけ', [LITER, fixedSlot(VIPER, { treasurePhase: 3 }), ALICE], ['Step2']],
  ['ほかに I がいないので、ラピ：レッドフードが I になる', [RAPI_RED_HOOD, DELTA, ALICE], []],
  // 「バーストしない」のニケも編成の条件には数えるので、ラピ：レッドフードは III のまま
  ['I が「バーストしない」', [RAPI_RED_HOOD, LITER, DELTA], ['Step1'], { noBurstSlots: [1] }],
  ['全段階のニケが「バーストしない」', [RED_HOOD], ['Step1', 'Step2', 'Step3'], { noBurstSlots: [0] }],
];

describe('missingBurstSteps', () => {
  it.each(CASES)('%s', (_name, slots, missing, extra) => {
    const input = fixedTeam(slots, 0, extra);
    expect(missingBurstSteps(input)).toEqual(missing);
    expect(planTeamRun(input).schedule!.fullBurstWindows.length > 0).toBe(missing.length === 0);
  });

  it('空の編成は、どの段階も足りない', () => {
    expect(missingBurstSteps(fixedTeam([null, null, null, null, null], null))).toEqual(['Step1', 'Step2', 'Step3']);
  });
});

describe('knownMissingSteps', () => {
  const input = fixedTeam([ALICE], 0);
  const read = new Map([[ALICE, {}]]);
  // スキル定義の一覧に無いニケは、定義なしと分かっている
  const skills: SkillDefinitionCache = {
    index: new Set(),
    indexError: null,
    fullySupported: null,
    definitions: new Map(),
    errors: new Map(),
  };
  const slots = [{ resourceId: ALICE }, { resourceId: null }];

  it('読み終えた編成は足りない段階を返す', () => {
    expect(knownMissingSteps(input, slots, read, skills)).toEqual(['Step1', 'Step2']);
  });
  type Args = Parameters<typeof knownMissingSteps>;
  it.each<[name: string, args: Args]>([
    ['計算の入力が無い', [null, slots, read, skills]],
    ['ニケのいない', [input, [{ resourceId: null }], read, skills]],
    ['ニケを読めていない', [input, slots, new Map(), skills]],
    ['スキル定義を読み込み中の', [input, slots, read, { ...skills, index: null }]],
    ['スキル定義を読めなかった', [input, slots, read, { ...skills, indexError: '失敗' }]],
  ])('%s編成は、分からないので null', (_name, args) => {
    expect(knownMissingSteps(...args)).toBeNull();
  });
});
