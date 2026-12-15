// 録画で読んだコア命中率を比べの入力にする（plan/design-observed-core-rates.md）
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadRecordingsFile, loadRecordsData, recordingMap } from '../../../scripts/records-data.ts';
import { runSimulation } from '../../sim/engine.ts';
import { parseSkillDefinition } from '../../skills/parse/definition.ts';
import { hasCoreHitTrigger } from '../../skills/types.ts';
import { validateObservedCoreHitRates, type TeamInput, type TeamSlotInput } from '../../team.ts';
import { METRICS } from '../observations/metrics/index.ts';
import { buildTeamInput } from '../observations/teamInput.ts';
import { validateObservations } from '../observations/validate.ts';
import type { CompareSetup } from '../observations/setup.ts';
import type { Observation } from '../observations/types.ts';

const file = loadRecordingsFile();
const recordings = recordingMap(file);
const data = loadRecordsData(file);
// 録画 1387: モラン・クラウン（2 枠・AI の MG）・マスト：ロマンチックメイド・I-DOLL・サン・ソルジャーE.G.
const setup: CompareSetup = {
  enemy: 'range-bigarms-fire',
  events: ['range-3min-jump'],
  condition: 'auto',
  midFarLanding: 'A',
};
const values = new Map<string, number | number[]>([
  ['far', [50, 80]],
  ['midFar', [45, 55]],
]);
const rates: CompareSetup['coreHitRates'] = [
  { slot: 2, band: 'far', fullBurst: true, counts: 'far' },
  { slot: 2, band: 'midFar', fullBurst: true, counts: 'midFar' },
];

function run(extra: Partial<CompareSetup> = {}) {
  const input = buildTeamInput(recordings.get('1387')!, { ...setup, ...extra }, { ...data, observationValues: values });
  return { input, result: runSimulation(input) };
}

describe('coreHitRates（録画で読んだコア命中率）', () => {
  const base = run();
  const observed = run({ coreHitRates: rates });

  it('passes the counts to the slot as rates', () => {
    expect(observed.input.slots[1]!.observedCoreHitRates).toEqual([
      { band: 'far', fullBurst: true, rate: 50 / 80 },
      { band: 'midFar', fullBurst: true, rate: 45 / 55 },
    ]);
    expect(observed.input.slots[0]!.observedCoreHitRates).toBeUndefined();
  });

  it('replaces only the core hit rate of the matching band inside full burst', () => {
    const crown = (r: typeof base) => r.result.slots[1]!.segments;
    const changed = crown(observed).filter((s, i) => s.damage !== crown(base)[i]!.damage);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((s) => s.fullBurst)).toBe(true);
    expect(observed.result.slots[1]!.totalDamage).toBeLessThan(base.result.slots[1]!.totalDamage);
    // ほかの枠は変わらない（クラウンの 1 パス目は表のまま）
    expect(observed.result.slots[0]!.totalDamage).toBe(base.result.slots[0]!.totalDamage);
    expect(observed.result.shots[1]!.frames).toEqual(base.result.shots[1]!.frames);
    // 1 ヒットの値はコア命中率に依らない
    const hit = (r: typeof base) =>
      METRICS.hitDamage!.sim(r.result, {
        args: { slot: 2, frame: 4560, core: true, crit: false, distance: false },
        input: r.input as TeamInput,
      });
    expect(hit(observed)).toBe(hit(base));
  });

  it('rejects slots with manual conditions, duplicates, bad rates and core hit triggers', () => {
    const slot = (extra: Partial<TeamSlotInput>) => ({ ...observed.input.slots[1]!, ...extra }) as TeamSlotInput;
    const one = [{ band: 'far' as const, fullBurst: true, rate: 0.5 }];
    expect(() => validateObservedCoreHitRates([slot({ conditionMode: 'manual', observedCoreHitRates: one })])).toThrow(
      /auto/,
    );
    expect(() => validateObservedCoreHitRates([slot({ observedCoreHitRates: [...one, ...one] })])).toThrow(/duplicate/);
    expect(() =>
      validateObservedCoreHitRates([slot({ observedCoreHitRates: [{ band: 'far', fullBurst: false, rate: 1.2 }] })]),
    ).toThrow(/rate/);
    // 182 の定義には、コアの命中の回数をきっかけにする効果がある
    const definition = parseSkillDefinition(
      JSON.parse(readFileSync(new URL('../../../data/skills/182.json', import.meta.url), 'utf8')),
    );
    expect(hasCoreHitTrigger(definition)).toBe(true);
    expect(hasCoreHitTrigger(observed.input.slots[1]!.skills!.definition!)).toBe(false);
    const coreHit = slot({
      observedCoreHitRates: one,
      skills: { ...observed.input.slots[1]!.skills!, definition },
    });
    expect(() => validateObservedCoreHitRates([coreHit])).toThrow(/core hits/);
    expect(() => validateObservedCoreHitRates(observed.input.slots)).not.toThrow();
  });

  it('checks the setup and the referenced observation', () => {
    const compare: Observation = {
      id: '1387-91',
      recording: '1387',
      kind: 'total',
      use: 'compare',
      value: 1,
      description: 'x',
      source: 'V-0001',
      compare: {
        model: 'sim',
        metric: 'coreHitRate',
        args: { slot: 2, frame: 4560 },
        tolerance: { abs: 1 },
        setup: {
          ...setup,
          condition: 'manual',
          coreHitRates: [
            { slot: 2, band: 'far', fullBurst: true, counts: '1387-90' },
            { slot: 2, band: 'far', fullBurst: true, counts: '1387-90' },
            { slot: 7, band: 'mid' as never, fullBurst: 'yes' as never, counts: '1387-90' },
          ],
        },
      },
    };
    const ref: Observation = {
      id: '1387-90',
      recording: '1387',
      kind: 'count',
      use: 'input',
      value: [9, 8],
      description: 'x',
      source: 'V-0001',
    };
    const errors = validateObservations([ref, compare], recordings, data.enemies);
    expect(errors).toEqual(
      expect.arrayContaining([
        '1387-91: coreHitRates は condition が auto のときだけ書く',
        '1387-91: coreHitRates に同じ枠・距離帯・窓の組が 2 つある',
        '1387-91: coreHitRates の枠 7 が編成の外',
        '1387-91: coreHitRates の band は near・midNear・midFar・far',
        '1387-91: coreHitRates の fullBurst は true か false',
        '1387-91: coreHitRate は coreHitRates を書いた setup では比べない',
        '1387-91: coreHitRates の観測値 1387-90 の値は [コアの数, 数えた数]（0 以上の整数・コアの数 ≤ 数えた数・数えた数 > 0）',
      ]),
    );
  });
});
