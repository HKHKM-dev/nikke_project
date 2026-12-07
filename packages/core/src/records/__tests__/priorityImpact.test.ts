// 優先度の第 2 段（plan/design-priority.md 5 節）: 代表の編成・相棒の表の検査・効果の外し方・結論ごとの計算と使い回し
import { describe, expect, it } from 'vitest';
import {
  loadClaims,
  loadPriorityConfig,
  loadRecordingsFile,
  loadRecordsData,
  recordingMap,
} from '../../../scripts/records-data.ts';
import { definedSkillIds } from '../../../scripts/defined-skills.ts';
import type { CharacterData } from '../../types.ts';
import {
  citedEffects,
  confirmedCharacters,
  freshImpacts,
  impactOf,
  impactPlan,
  partnerErrors,
  partnersOf,
  representativeTeam,
  reusedImpact,
  STALE_IMPACT,
  withoutRefs,
} from '../priorityImpact.ts';

const file = loadRecordingsFile();
const data = loadRecordsData(file, definedSkillIds());
const claims = loadClaims();
const partners = partnersOf(loadPriorityConfig());
const ctx = { recordings: recordingMap(file), ...data, claims, partners };
const character = (rid: number) => data.characters.get(rid)!;

/** 段と CT だけを変えたキャラ */
const fake = (rid: number, burstStep: CharacterData['burstStep'], cooldownSeconds: number): CharacterData => ({
  ...character(partners[0]!),
  resourceId: rid,
  burstStep,
  burstSkill: {
    ...character(partners[0]!).burstSkill,
    cooldownSeconds,
    nextStep: burstStep === 'Step1' ? 'Step2' : burstStep === 'Step2' ? 'Step3' : 'StepFull',
  },
});

describe('代表の編成（5.3 節）', () => {
  const table = [
    fake(1, 'Step1', 20),
    fake(2, 'Step2', 20),
    fake(3, 'Step3', 40),
    fake(4, 'Step3', 40),
    fake(5, 'Step1', 20),
    fake(6, 'Step2', 20),
  ];
  const steps = (team: CharacterData[]) => team.map((c) => `${c.resourceId}:${c.burstStep}`);

  it('fills I, II and two IIIs, and puts the target first in its step', () => {
    expect(steps(representativeTeam(fake(9, 'Step1', 20), table))).toEqual([
      '9:Step1',
      '2:Step2',
      '6:Step2',
      '3:Step3',
      '4:Step3',
    ]);
    expect(steps(representativeTeam(fake(9, 'Step3', 40), table))).toEqual([
      '1:Step1',
      '5:Step1',
      '2:Step2',
      '9:Step3',
      '3:Step3',
    ]);
  });

  it('adds a partner of the same step when the target is a 40-second I', () => {
    expect(steps(representativeTeam(fake(9, 'Step1', 40), table))).toEqual([
      '9:Step1',
      '1:Step1',
      '2:Step2',
      '3:Step3',
      '4:Step3',
    ]);
  });

  it('does not count a target that re-enters its own step, and puts an AllStep target in III', () => {
    const reentry = {
      ...fake(9, 'Step1', 20),
      burstSkill: { ...fake(9, 'Step1', 20).burstSkill, nextStep: 'Step1' as const },
    };
    expect(steps(representativeTeam(reentry, table))).toEqual(['9:Step1', '1:Step1', '2:Step2', '3:Step3', '4:Step3']);
    expect(steps(representativeTeam(fake(9, 'AllStep', 40), table))).toEqual([
      '1:Step1',
      '5:Step1',
      '2:Step2',
      '9:AllStep',
      '3:Step3',
    ]);
  });
});

describe('相棒の表の検査', () => {
  it('accepts the table in config.json', () => {
    expect(partnerErrors({ partners }, ctx)).toEqual([]);
  });

  it('stops characters whose mechanism is not confirmed and missing steps', () => {
    const confirmed = new Set(confirmedCharacters(ctx));
    const open = [...data.skills.keys()].find((rid) => !confirmed.has(rid))!;
    const errors = partnerErrors({ partners: [open] }, ctx);
    expect(errors.some((e) => e.includes('機構が確定したキャラでない'))).toBe(true);
    expect(errors.some((e) => e.includes('Step3 のキャラが 0 人'))).toBe(true);
    expect(partnerErrors({ partners: 'x' }, ctx)).toEqual([
      'records/priority/config.json の partners: resourceId（整数）の並びにする',
    ]);
  });
});

describe('結論ごとの計算', () => {
  const cited = citedEffects(data.skills);
  const confirmed = confirmedCharacters(ctx);
  const byId = new Map(claims.map((c) => [c.id, c]));
  // 仮説のうち、定義の 1 つのスロットの効果を 2 つ以上指すもの
  const multi = [...cited].find(
    ([id, refs]) =>
      byId.get(id)?.state === '仮説' &&
      refs.length >= 2 &&
      refs.every(
        (r) =>
          r.rid === refs[0]!.rid && r.root === refs[0]!.root && r.slot === refs[0]!.slot && r.subIndex === undefined,
      ),
  );

  it('removes several effects at once from the back', () => {
    expect(multi).toBeDefined();
    const [, refs] = multi!;
    const def = data.skills.get(refs[0]!.rid)!;
    const entry = (d: typeof def) => (refs[0]!.root === 'skills' ? d.skills : d.treasureSkills!)[refs[0]!.slot]!;
    const out = withoutRefs(def, refs)!;
    const removed = new Set(refs.map((r) => entry(def).effects[r.index]));
    expect(entry(out).effects).toEqual(entry(def).effects.filter((e) => !removed.has(e)));
  });

  it('measures a hypothesis, reuses it by key, and drops stale results', () => {
    const target = claims.find((c) => c.state === '仮説' && (cited.get(c.id)?.length ?? 0) > 0)!;
    const plan = impactPlan(target, cited, ctx, confirmed);
    expect(impactPlan(target, cited, ctx, confirmed).key).toBe(plan.key);
    const entry = impactOf(plan, ctx);
    expect(entry.claim).toBe(target.id);
    expect(entry.ratio === null || entry.ratio >= 0).toBe(true);
    const previous = new Map([[target.id, entry]]);
    expect(reusedImpact(plan, previous)).toBe(entry);
    expect(reusedImpact({ ...plan, key: 'other' }, previous)).toBeUndefined();
    expect(freshImpacts([{ ...plan, key: 'other' }], previous).get(target.id)).toMatchObject({
      ratio: null,
      unknown: STALE_IMPACT,
    });
  });
});
