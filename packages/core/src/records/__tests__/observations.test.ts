// Stage 19-B・19-C: 観測値（records/observations/）・結論（plan/claims.md）の検証と照合ランナー。
// 確定の結論にひもづく観測値だけ、許容幅の外なら落とす（design-stage19.md 2.5 節）。
// Stage 20-A: 件数や ID の一覧は直書きしない（plan/design-stage20.md 3.6 節）。
import { docText } from '../split.ts';
import { describe, expect, it } from 'vitest';
import {
  loadClaims,
  loadObservations,
  loadRecordingsFile,
  loadRecordsData,
  misplacedClaims,
  misplacedObservations,
  recordingMap,
} from '../../../scripts/records-data.ts';
import { runObservationsCached } from '../../../scripts/residual-cache.ts';
import {
  CLAIM_TOPICS,
  gatedObservations,
  observationIdsIn,
  renderClaims,
  claimTieErrors,
  toClaims,
  validateClaims,
  type Claim,
  type ClaimFile,
} from '../claims.ts';
import { BURST_CHAIN_TIMEOUT_FRAMES } from '../../sim/burst/controller.ts';
import {
  activationVideoFrameOf,
  type BurstActivation,
  type BurstSchedule,
  videoFrameOf,
} from '../../sim/burst/schedule.ts';
import { coreHitRateWithHitRateUp } from '../../sim/frame/landingRates.ts';
import { computeBurstHit } from '../../sim/effects/burstDamage.ts';
import { runSimulation, type SimResult } from '../../sim/engine.ts';
import type { TeamInput } from '../../team.ts';
import { METRICS } from '../observations/metrics/index.ts';
import { buildTeamInput, withoutEffects } from '../observations/teamInput.ts';
import { compareValue, runObservations } from '../observations/run.ts';
import {
  invalidReasonsOf,
  type JsonValue,
  type NumericObservation,
  type Observation,
  type RecordObservation,
} from '../observations/types.ts';
import { renderOtherRows, renderResiduals } from '../observations/render.ts';
import { validateObservations } from '../observations/validate.ts';
import { jumpWindowsOf } from '../observations/setup.ts';
import type { ProjectRecording } from '../recordings.ts';
import { kindOf } from '../../__tests__/kindOf.ts';

/** 名前の無い持続バフの件の列の出どころ */
const unnamedOrigin = (effect: object) => ({
  kind: 'timed',
  grant: effect,
  contents: [{ trigger: 'burstUse', ...effect }],
});

const file = loadRecordingsFile();
const recordings = recordingMap(file);
const data = loadRecordsData(file);
const observations = loadObservations();
// 覚え（scripts/residual-cache.ts）を使う。GitHub の CI には覚えが無いので、全部を回す
const residuals = runObservationsCached(observations, recordings, data);
const claims = loadClaims();
const invalidReasons = invalidReasonsOf(observations);
const gated = gatedObservations(claims, new Set(invalidReasons.keys()));

describe('records/observations', () => {
  it('passes validation and each file holds only its own recording', () => {
    expect(misplacedObservations()).toEqual([]);
    expect(validateObservations(observations, recordings, data.enemies)).toEqual([]);
  });

  it('compares every compare observation without errors', () => {
    expect(residuals.filter((r) => r.status === 'error').map((r) => `${r.observation.id}: ${r.message}`)).toEqual([]);
    expect(residuals).toHaveLength(observations.filter((o) => o.use === 'compare').length);
  });

  it('keeps every observation behind a 確定 claim within tolerance', () => {
    const failing = residuals.filter((r) => gated.has(r.observation.id) && r.status !== 'ok');
    expect(failing.map((r) => `${r.observation.id}: ${r.status} ${r.message ?? ''}`)).toEqual([]);
  });
});

describe('records/claims・plan/claims.md', () => {
  it('passes validation and each file holds the claim of its name', () => {
    expect(claims.length).toBeGreaterThanOrEqual(30);
    expect(misplacedClaims()).toEqual([]);
    expect(validateClaims(claims, new Set(observations.map((o) => o.id)), new Set(invalidReasons.keys()))).toEqual([]);
  });

  it('ties the compared observations to claims by the rules records:check also runs (Stage 20-A・18-C)', () => {
    expect(claimTieErrors(observations, claims, new Set(invalidReasons.keys()))).toEqual([]);
  });

  it('keeps the corrected claims as 棄却', () => {
    const byId = new Map(claims.map((c) => [c.id, c]));
    for (const c of claims) for (const r of c.replaces) expect(byId.get(r)!.state).toBe('棄却');
  });

  it('expands observation ranges', () => {
    expect(observationIdsIn('`0012-01`〜`0012-04`・`0014-01`、verification.md Stage 4')).toEqual([
      '0012-01',
      '0012-02',
      '0012-03',
      '0012-04',
      '0014-01',
    ]);
    expect(observationIdsIn('verification.md Stage 2-B')).toEqual([]);
    // Stage 20-A: 桁を決め打ちしない。範囲は始めの ID の桁にそろえる
    expect(observationIdsIn('`1000-01`、`0010-100`、`0010-099`〜`0010-101`、`L-AD-01`')).toEqual([
      '0010-099',
      '0010-100',
      '0010-101',
      '1000-01',
      'L-AD-01',
    ]);
  });

  it('reads the claim files in number order, taking the observations from the basis (Stage 20-B)', () => {
    const file = (id: string, basis: string): ClaimFile => ({
      id,
      text: 't',
      state: '確定',
      topic: '射撃（間隔・リロード・チャージ）',
      grade: '厳密一致',
      basis,
      model: 'm',
      replaces: [],
      updated: '2026-09-27',
    });
    const read = toClaims([file('C-10000', 'x'), file('C-0002', '`0001-01`、verification.md'), file('C-0010', 'y')]);
    expect(read.map((c) => c.id)).toEqual(['C-0002', 'C-0010', 'C-10000']);
    expect(read[0]!.observations).toEqual(['0001-01']);
  });

  it('reports broken claims', () => {
    const claim = (patch: Partial<Claim> & { id: string }): Claim => ({
      text: 'a',
      state: '仮説',
      topic: '射撃（間隔・リロード・チャージ）',
      grade: '推論',
      basis: 'b',
      model: 'm',
      replaces: [],
      updated: '2026-09-27',
      observations: [],
      ...patch,
    });
    const errors = validateClaims(
      [
        claim({ id: 'C-0001', state: '確定', grade: '反復実測', observations: ['999-01'], replaces: ['C-0002'] }),
        claim({ id: 'C-0002', state: '確定', grade: '反復実測' }),
        claim({ id: 'C-0003', text: '', state: '未定' as never, replaces: ['C-0009'] }),
        claim({ id: 'C-0003' }),
        claim({ id: 'C-12' }),
        claim({ id: 'C-10000', topic: '未知' as never, grade: undefined, basis: ' ', updated: '9/27' }),
        claim({ id: 'C-10001', state: '棄却', grade: undefined }),
      ],
      new Set(),
    );
    // 番号の抜け（C-0003 → C-10000）と 5 桁は許す。棄却の結論は等級を省ける
    expect(errors).toEqual([
      'C-0001: 観測値 999-01 が無い',
      'C-0001: 置き換えた結論 C-0002 の状態が棄却でない（確定）',
      'C-0003: 状態が語彙に無い: 未定',
      'C-0003: 結論が空',
      'C-0003: 置き換えた結論 C-0009 が無い',
      'C-0003: ID が重複している',
      'C-12: ID は C-<4 桁以上の数字>',
      'C-10000: 話題が語彙に無い: 未知',
      'C-10000: 根拠の等級が無い（省けるのは棄却だけ）',
      'C-10000: 根拠が空',
      'C-10000: 更新日は YYYY-MM-DD',
    ]);
  });

  it('renders claims.md by topic, with the reverse of the replacements', () => {
    const split = renderClaims(claims);
    const doc = docText(split);
    // 中身は話題ごと（大きい話題は決まった件数ずつ）。各ファイルの節は 1 つ
    const topics = [...new Set(split.parts.map((p) => [...p.body.matchAll(/^## (.+)$/gm)].map((m) => m[1]).join()))];
    expect(topics).toEqual(CLAIM_TOPICS.filter((t) => claims.some((c) => c.topic === t)));
    for (const c of claims) expect(doc).toContain(`- **${c.id}** ${c.text}`);
    for (const c of claims.filter((x) => x.replaces.length > 0))
      for (const r of c.replaces)
        expect(doc).toMatch(new RegExp(`\\*\\*${r}\\*\\*[^]*?置き換えた結論: (?:[^\n]*、)?${c.id}`));
  });
});

describe('照合の部品', () => {
  it('compares by ratio or by difference, element by element for lists', () => {
    expect(compareValue(100, 101, { rel: 0.02 })).toEqual({ diff: 0.01, ok: true });
    expect(compareValue(100, 103, { rel: 0.02 }).ok).toBe(false);
    expect(compareValue(5, 5, { abs: 0 })).toEqual({ diff: 0, ok: true });
    expect(compareValue([10, 20], [11, 20], { abs: 1 })).toEqual({ diff: 1, ok: true });
    expect(compareValue([10, 20], [10], { abs: 1 }).ok).toBe(false);
    expect(compareValue(10, [10], { abs: 1 }).ok).toBe(false);
  });

  it('rebuilds one burst hit without the crit expectation, or as a crit', () => {
    const hit = computeBurstHit({
      attack: 54316,
      enemy: { defence: 100 } as TeamInput['enemy'],
      crit: { rate: 0.15, damage: 1.5 },
      attackDamageMultiplier: 1,
      elementMultiplier: 1,
      effects: [
        {
          source: { resourceId: 304, skill: 'burst', name: { ja: '', en: '' } },
          damageType: 'skill',
          multiplier: 3.3061,
        },
      ],
      fullBurstBonus: false,
    });
    const result = { slots: [{ burst: { hits: [hit] } }] } as unknown as SimResult;
    const metric = METRICS.burstHitDamage!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1, n: 0, crit: false })).toBeCloseTo(54216 * 3.3061, 6);
    expect(value({ slot: 1, n: 0, crit: true })).toBeCloseTo(54216 * 3.3061 * 1.5, 6);
    expect(() => value({ slot: 1, n: 1, crit: false })).toThrow('1 回目');
  });

  it('rebuilds one dot tick of the slot, skipping other skill hits (plan/design-nihilister.md 4 節)', () => {
    const source = { resourceId: 261, skill: 'burst' as const, name: { ja: '', en: '' } };
    const tick = (multiplier: number) =>
      computeBurstHit({
        attack: 120694,
        enemy: { defence: 100 } as TeamInput['enemy'],
        crit: { rate: 0.15, damage: 1.5 },
        attackDamageMultiplier: 1,
        elementMultiplier: 1,
        effects: [{ source, damageType: 'skill', multiplier }],
        fullBurstBonus: false,
      });
    const dot = { source, damageType: 'skill', multiplier: 0.1319, trigger: 'burstUse', effectIndex: 1 };
    const result = {
      skillHits: [
        {
          frame: 10,
          slotIndex: 0,
          effect: { ...dot, dot: { intervalSeconds: 1, durationSeconds: 10 } },
          hit: tick(0.1),
        },
        { frame: 20, slotIndex: 1, effect: { ...dot, effectIndex: 0 }, hit: tick(1.1264) },
        {
          frame: 30,
          slotIndex: 1,
          effect: { ...dot, dot: { intervalSeconds: 1, durationSeconds: 10 } },
          hit: tick(0.1319),
        },
      ],
    } as unknown as SimResult;
    const metric = METRICS.dotHitDamage!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 2, n: 0, crit: false })).toBeCloseTo(120594 * 0.1319, 6);
    expect(value({ slot: 2, n: 0, crit: true })).toBeCloseTo(120594 * 0.1319 * 1.5, 6);
    expect(() => value({ slot: 2, n: 1, crit: false })).toThrow('1 回目');
  });

  it('sums consecutive skill hits of a slot, skipping dot ticks (V-0265)', () => {
    const source = { resourceId: 101, skill: 'skill2' as const, name: { ja: '', en: '' } };
    const hit = (multiplier: number) =>
      computeBurstHit({
        attack: 119896,
        enemy: { defence: 100 } as TeamInput['enemy'],
        crit: { rate: 0.15, damage: 1.5 },
        attackDamageMultiplier: 1,
        elementMultiplier: 1,
        effects: [{ source, damageType: 'skill', multiplier }],
        fullBurstBonus: false,
      });
    const damage = { source, damageType: 'skill', multiplier: 1, trigger: 'burstUse', effectIndex: 0 };
    const result = {
      skillHits: [
        { frame: 10, slotIndex: 2, effect: damage, hit: hit(0.9855) },
        {
          frame: 10,
          slotIndex: 2,
          effect: { ...damage, dot: { intervalSeconds: 1, durationSeconds: 5 } },
          hit: hit(5),
        },
        { frame: 10, slotIndex: 1, effect: damage, hit: hit(7) },
        { frame: 10, slotIndex: 2, effect: damage, hit: hit(2.016) },
        { frame: 20, slotIndex: 2, effect: damage, hit: hit(3) },
      ],
    } as unknown as SimResult;
    const metric = METRICS.skillHitsDamage!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 3, n: 0, count: 2, crit: false })).toBeCloseTo(119796 * (0.9855 + 2.016), 6);
    expect(value({ slot: 3, n: 1, count: 1, crit: true })).toBeCloseTo(119796 * 2.016 * 1.5, 6);
    expect(() => value({ slot: 3, n: 2, count: 2, crit: false })).toThrow('3 回目');
  });

  it('lists the video frames of a slot skill and their mean interval (V-0268)', () => {
    const effect = (skill: string, dot?: object) => ({ source: { resourceId: 261, skill }, ...(dot ? { dot } : {}) });
    const result = {
      schedule: null,
      skillHits: [
        { frame: 588, slotIndex: 1, effect: effect('skill2') },
        { frame: 600, slotIndex: 1, effect: effect('burst') },
        { frame: 700, slotIndex: 1, effect: effect('skill2', { intervalSeconds: 1, durationSeconds: 5 }) },
        { frame: 1176, slotIndex: 1, effect: effect('skill2') },
        { frame: 1200, slotIndex: 0, effect: effect('skill2') },
        { frame: 1766, slotIndex: 1, effect: effect('skill2') },
      ],
    } as unknown as SimResult;
    const value = (metric: string, args: Record<string, unknown>) =>
      METRICS[metric]!.sim(result, { args, input: {} as TeamInput } as Parameters<(typeof METRICS)[string]['sim']>[1]);
    expect(value('skillHitVideoFrame', { slot: 2, skill: 'skill2', n: 1 })).toBe(1176);
    expect(value('skillHitMeanInterval', { slot: 2, skill: 'skill2' })).toBe(589);
    expect(() => value('skillHitMeanInterval', { slot: 1, skill: 'skill2' })).toThrow('2 回');
  });

  it('rescales the first stacking dot tick at or after a frame to a given stack count (V-0227)', () => {
    const source = { resourceId: 851, skill: 'skill1' as const, name: { ja: '', en: '' } };
    const tick = (multiplier: number) =>
      computeBurstHit({
        attack: 119896,
        enemy: { defence: 100 } as TeamInput['enemy'],
        crit: { rate: 0.15, damage: 1.5 },
        attackDamageMultiplier: 1,
        elementMultiplier: 1,
        effects: [{ source, damageType: 'skill', multiplier }],
        fullBurstBonus: false,
      });
    const dot = { source, damageType: 'skill', multiplier: 0.6846, trigger: 'fullChargeShot', effectIndex: 0 };
    const withDot = { ...dot, dot: { intervalSeconds: 1, durationSeconds: 5 } };
    const result = {
      skillHits: [
        { frame: 10, slotIndex: 2, effect: withDot, hit: tick(0.6846 * 2), stacks: 2 },
        { frame: 20, slotIndex: 1, effect: withDot, hit: tick(0.6846 * 9), stacks: 9 },
        { frame: 30, slotIndex: 2, effect: { ...dot, effectIndex: 1 }, hit: tick(1) },
        { frame: 40, slotIndex: 2, effect: withDot, hit: tick(0.6846 * 10), stacks: 10 },
        { frame: 50, slotIndex: 2, effect: { ...dot, dot: { intervalSeconds: 1, durationSeconds: 10 } }, hit: tick(1) },
      ],
    } as unknown as SimResult;
    const metric = METRICS.dotStackTickDamage!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 3, frame: 0, stacks: 3, crit: false })).toBeCloseTo(119796 * 0.6846 * 3, 6);
    expect(value({ slot: 3, frame: 11, stacks: 7, crit: true })).toBeCloseTo(119796 * 0.6846 * 7 * 1.5, 6);
    expect(() => value({ slot: 3, frame: 41, stacks: 1, crit: false })).toThrow('スタックしない');
    expect(() => value({ slot: 3, frame: 51, stacks: 1, crit: false })).toThrow('tick が無い');
  });

  it('sums the gauge of the first shot fired in or after a full burst window and landing after it (plan/design-anis-star-gauge-timing.md 3.5 節、V-0189 の X1)', () => {
    const result = {
      schedule: {
        fullBurstWindows: [
          { start: 100, end: 400 },
          { start: 1000, end: 1300 },
        ],
      },
      shotGauges: [
        { slotIndex: 0, shotFrame: 380, frame: 390, energy: 74200 },
        { slotIndex: 1, shotFrame: 1290, frame: 1305, energy: 50000 },
        { slotIndex: 0, shotFrame: 1295, frame: 1309, energy: 74200 },
        { slotIndex: 0, shotFrame: 1295, frame: 1309, energy: 29680 },
        { slotIndex: 0, shotFrame: 1337, frame: 1351, energy: 74200 },
      ],
      shots: [],
    } as unknown as SimResult;
    const metric = METRICS.fullBurstCrossingShotGauge!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1 })).toBe(10.39);
    expect(value({ slot: 2 })).toBe(5);
    expect(() => value({ slot: 3 })).toThrow('窓の後に着く発が無い');
    // 跨ぐ発が無くても、窓の終わりのフレームに撃った発（窓の外の発）の 1 発分を返す（発の位相に依らない）
    const atEnd = {
      ...result,
      shotGauges: [
        { slotIndex: 0, shotFrame: 380, frame: 390, energy: 74200 },
        { slotIndex: 0, shotFrame: 400, frame: 414, energy: 74200 },
        { slotIndex: 0, shotFrame: 400, frame: 414, energy: 29680 },
      ],
    } as unknown as SimResult;
    expect(metric.sim(atEnd, { args: { slot: 1 }, input: {} as TeamInput } as Parameters<typeof metric.sim>[1])).toBe(
      10.39,
    );
  });

  it('sums the gauge of the n-th shot of a slot (plan/design-anis-star-gauge-timing.md 7 節の V-B)', () => {
    const result = {
      shots: [{ frames: [69, 128] }, { frames: [70] }],
      shotGauges: [
        { slotIndex: 0, shotFrame: 69, frame: 83, energy: 74200 + 74200 },
        { slotIndex: 0, shotFrame: 69, frame: 83, energy: 29680 },
        { slotIndex: 1, shotFrame: 70, frame: 70, energy: 56180 },
        { slotIndex: 0, shotFrame: 128, frame: 142, energy: 74200 },
      ],
    } as unknown as SimResult;
    const metric = METRICS.shotGauge!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1, n: 1 })).toBe(17.81);
    expect(value({ slot: 1, n: 2 })).toBe(7.42);
    expect(value({ slot: 2, n: 1 })).toBe(5.62);
    expect(() => value({ slot: 2, n: 2 })).toThrow('2 発目が無い');
  });

  it('compares the gauge per shot after the full burst end with the other shots (V-0638)', () => {
    const result = {
      schedule: { fullBurstWindows: [{ start: 100, end: 700 }] },
      shotGauges: [
        { slotIndex: 0, shotFrame: 50, frame: 50, energy: 4000 },
        { slotIndex: 0, shotFrame: 400, frame: 400, energy: 4000 },
        { slotIndex: 0, shotFrame: 700, frame: 700, energy: 4600 },
        { slotIndex: 0, shotFrame: 993, frame: 993, energy: 2300 },
        { slotIndex: 0, shotFrame: 993, frame: 993, energy: 2300 },
        { slotIndex: 0, shotFrame: 994, frame: 994, energy: 4000 },
        { slotIndex: 1, shotFrame: 800, frame: 800, energy: 56000 },
      ],
      shots: [],
    } as unknown as SimResult;
    const metric = METRICS.shotGaugeRatioAfterFullBurst!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1, frames: 294 })).toBe(1.15);
    // n 回目の窓だけ（V-0881）。ほかの時は変わらない
    expect(value({ slot: 1, frames: 294, n: 0 })).toBe(1.15);
    expect(() => value({ slot: 1, frames: 294, n: 1 })).toThrow('1 回目のフルバーストが無い');
    // 窓が 2 つあれば、n でない回の後の発は窓にもほかの時にも入れない
    const two = {
      schedule: {
        fullBurstWindows: [
          { start: 100, end: 700 },
          { start: 1500, end: 2100 },
        ],
      },
      shotGauges: [
        { slotIndex: 0, shotFrame: 50, frame: 50, energy: 4000 },
        { slotIndex: 0, shotFrame: 800, frame: 800, energy: 4400 },
        { slotIndex: 0, shotFrame: 2200, frame: 2200, energy: 4800 },
      ],
      shots: [],
    } as unknown as SimResult;
    const valueTwo = (args: Record<string, unknown>) =>
      metric.sim(two, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(valueTwo({ slot: 1, frames: 294 })).toBe(1.15);
    expect(valueTwo({ slot: 1, frames: 294, n: 0 })).toBe(1.1);
    expect(valueTwo({ slot: 1, frames: 294, n: 1 })).toBe(1.2);
    expect(() => value({ slot: 2, frames: 294 })).toThrow('ほかの時の発が無い');
  });

  it('counts the gauge hits landing after the chain timeout up to the next full gauge (V-0923)', () => {
    const result = {
      slots: [{ character: { shot: { targetBurstEnergyPerShot: 2000 } } }],
      schedule: { chainTimeouts: [1000], gaugeFullFrames: [500, 1300, 2000] },
      shotGauges: [
        // チェーン切れのフレームに着いたゲージは溜めない
        { slotIndex: 0, shotFrame: 990, frame: 1000, energy: 2000 },
        { slotIndex: 0, shotFrame: 995, frame: 1001, energy: 2000 },
        { slotIndex: 0, shotFrame: 1100, frame: 1100, energy: 1500 },
        { slotIndex: 1, shotFrame: 1200, frame: 1200, energy: 9000 },
        { slotIndex: 0, shotFrame: 1290, frame: 1300, energy: 2000 },
        { slotIndex: 0, shotFrame: 1301, frame: 1301, energy: 2000 },
      ],
    } as unknown as SimResult;
    const metric = METRICS.chainTimeoutToGaugeFullHits!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1, n: 0 })).toBe(2.75);
    expect(() => value({ slot: 1, n: 1 })).toThrow('1 回目のチェーン切れが無い');
    const noFull = { ...result, schedule: { chainTimeouts: [1000], gaugeFullFrames: [500] } } as unknown as SimResult;
    expect(() => metric.sim(noFull, { args: { slot: 1, n: 0 }, input: {} as TeamInput })).toThrow(
      '0 回目のチェーン切れの後に満タンが無い',
    );
    // チェーン切れ（I の本当の発動から BURST_CHAIN_TIMEOUT_FRAMES）は、録画の I の表示（六角形の替わり目）から動画で 583f（C-1650）
    const activation = { slotIndex: 0, frame: 1000, startsFullBurst: false } as BurstActivation;
    const schedule = { activations: [activation] } as unknown as BurstSchedule;
    const timeout = activation.frame + BURST_CHAIN_TIMEOUT_FRAMES;
    expect(videoFrameOf(schedule, timeout) - activationVideoFrameOf(schedule, activation)).toBe(583);
  });

  it('counts the shot intervals from the n-th burst activation of the slot (V-0227)', () => {
    const result = {
      frames: 2000,
      shots: [{ frames: [100, 142, 184, 367, 409, 1200, 1242] }],
      schedule: {
        activations: [
          { slotIndex: 0, frame: 90 },
          { slotIndex: 1, frame: 95 },
          { slotIndex: 0, frame: 1190 },
        ],
      },
    } as unknown as SimResult;
    const metric = METRICS.shotIntervals!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 1, from: 100, to: 400 })).toEqual([42, 42, 183]);
    expect(value({ slot: 1, burst: 0, from: 0, to: 300 })).toEqual([42, 42, 183]);
    expect(value({ slot: 1, burst: 1, from: 0, to: 588 })).toEqual([42]);
    expect(() => value({ slot: 1, burst: 2, from: 0, to: 588 })).toThrow('発動 2 回目');
  });

  it('measures the first shot at or after the burst effect, from the hexagon change or from the first shot (backlog 2-4, V-0390)', () => {
    const result = {
      shots: [{ frames: [88, 91, 93, 96, 98, 101, 400, 402] }],
      schedule: {
        activations: [
          { slotIndex: 0, frame: 90, startsFullBurst: true },
          { slotIndex: 0, frame: 300, startsFullBurst: false, effectFrame: 310 },
        ],
      },
    } as unknown as SimResult;
    const metric = METRICS.burstEffectFirstShot!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    // III は III のタイマーの 00.00（本当の発動の 6f 後）、I・II は替わり目（本当の発動の 5f 後）から数える（hexagonFrameOf）。
    // 遅れの無い効果は本当の発動に付くので、III の発動の後の最初の発（91）は 00.00（96）より前で負
    expect(value({ slot: 1, n: 0 })).toBe(-5);
    expect(value({ slot: 1, n: 0, fromShot: true })).toBe(0);
    expect(value({ slot: 1, n: 1 })).toBe(95);
    expect(value({ slot: 1, n: 1, fromShot: true })).toBe(0);
    expect(() => value({ slot: 1, n: 2 })).toThrow('2 回目の発動が無い');
  });

  it('measures the first shot at or after the end of the n-th untargetable window, per window for a list (V-0682)', () => {
    const result = {
      shots: [{ frames: [80, 99, 100, 130, 250, 290, 300] }, { frames: [] }],
      untargetable: [
        { start: 90, end: 100 },
        { start: 200, end: 260 },
        { start: 310, end: 400 },
      ],
    } as unknown as SimResult;
    const metric = METRICS.windowEndToFirstShot!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    // 明けのフレームちょうどの発は 0（明けより前の 99 は数えない）
    expect(value({ slot: 1, window: 0 })).toBe(0);
    expect(value({ slot: 1, window: 1 })).toBe(30);
    expect(value({ slot: 1, window: '0, 1' })).toEqual([0, 30]);
    expect(() => value({ slot: 1, window: 2 })).toThrow('2 回目の狙えない窓の後に発が無い');
    expect(() => value({ slot: 1, window: 3 })).toThrow('3 回目の狙えない窓が無い');
    expect(() => value({ slot: 2, window: 0 })).toThrow('0 回目の狙えない窓の後に発が無い');
  });

  it('measures the end of a timed window started in the n-th full burst, from the end of the full burst (backlog 2-4, V-0392)', () => {
    const effect = (skill: string, stat: string) => ({ source: { skill }, stat, effectIndex: 0, value: 0.1 });
    // 持ち主ごとの一覧編（段 D の 5）: 指標は履歴の件（timed の件の列）を読む
    const track = (holder: number, start: number, end: number, stat: string) => ({
      holder,
      sourceSlotIndex: holder,
      origin: unnamedOrigin(effect('burst', stat)),
      stage: 1,
      items: [{ start, end }],
    });
    const result = {
      schedule: {
        fullBurstWindows: [
          { start: 100, end: 688 },
          { start: 2000, end: 2588 },
        ],
      },
      history: {
        tracks: [
          track(2, 100, 688, 'attack'),
          track(2, 100, 1276, 'reloadSpeed'),
          track(1, 100, 700, 'attack'),
          track(2, 2004, 2592, 'attack'),
        ],
        amplified: [],
        slots: [],
      },
    } as unknown as SimResult;
    const metric = METRICS.buffWindowEndFromFullBurstEnd!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    expect(value({ slot: 3, skill: 'burst', stat: 'attack', n: 0 })).toBe(0);
    expect(value({ slot: 3, skill: 'burst', stat: 'reloadSpeed', n: 0 })).toBe(588);
    expect(value({ slot: 3, skill: 'burst', stat: 'attack', n: 1 })).toBe(4);
    expect(() => value({ slot: 3, skill: 'burst', stat: 'reloadSpeed', n: 1 })).toThrow('始まった窓が無い');
    expect(() => value({ slot: 3, skill: 'burst', stat: 'attack', n: 2 })).toThrow('2 回目のフルバーストが無い');
  });

  it('measures the delay from the hexagon change of the burst activation to the burst effect (backlog 2-4, V-0368, V-0382)', () => {
    const result = {
      schedule: {
        activations: [
          { slotIndex: 1, frame: 90, startsFullBurst: false },
          { slotIndex: 1, frame: 300, startsFullBurst: false, effectFrame: 324 },
          { slotIndex: 1, frame: 500, startsFullBurst: true, effectFrame: 502 },
        ],
      },
    } as unknown as SimResult;
    const metric = METRICS.burstEffectDelay!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    // I・II の替わり目は本当の発動の 5f 後なので、遅れの無い効果は替わり目の 5f 前
    expect(value({ slot: 2, n: 0 })).toBe(-5);
    expect(value({ slot: 2, n: 1 })).toBe(19);
    // III は III のタイマーの 00.00（本当の発動の 6f 後）から
    expect(value({ slot: 2, n: 2 })).toBe(-4);
    expect(() => value({ slot: 2, n: 3 })).toThrow('3 回目の発動が無い');
  });

  it('measures the edges of a window received by an ally from the burst activation mark of another slot (V-0555)', () => {
    const effect = (skill: string, stat: string) => ({ source: { skill }, stat, effectIndex: 0, value: 0.1 });
    const track = (holder: number, items: { start: number; end: number }[], stat = 'attack') => ({
      holder,
      sourceSlotIndex: holder,
      origin: unnamedOrigin(effect('skill1', stat)),
      stage: 1,
      items,
    });
    const result = {
      schedule: {
        activations: [
          { slotIndex: 2, frame: 100, startsFullBurst: false },
          { slotIndex: 3, frame: 130, startsFullBurst: true, fullBurstStart: 136 },
          { slotIndex: 2, frame: 2000, startsFullBurst: false },
        ],
        fullBurstWindows: [{ start: 136, end: 724 }],
      },
      history: {
        tracks: [
          // 続いた小片は 1 つの窓（100〜1570）
          track(3, [
            { start: 100, end: 800 },
            { start: 800, end: 1570 },
          ]),
          track(3, [{ start: 2003, end: 3473 }]),
          track(3, [{ start: 100, end: 400 }], 'reloadSpeed'),
          track(1, [{ start: 2000, end: 3470 }]),
        ],
        amplified: [],
        slots: [],
      },
    } as unknown as SimResult;
    const metric = METRICS.buffEdgeFromActivation!;
    const value = (args: Record<string, unknown>) =>
      metric.sim(result, { args, input: {} as TeamInput } as Parameters<typeof metric.sim>[1]);
    const args = { slot: 4, skill: 'skill1', stat: 'attack', from: 3 };
    // 印は替わり目（本当の発動の 5f 後）と、その前の発動の止まり 1f。窓の始まりは印の 6f 前
    expect(value({ ...args, n: 0, edge: 'start' })).toBe(-6);
    // 切れ目までに、III の発動（フルバーストの入りの止まり 22f）が挟まる
    expect(value({ ...args, n: 0, edge: 'end' })).toBe(1570 + 22 + 1 - 106);
    expect(value({ ...args, n: 1, edge: 'start' })).toBe(-2);
    expect(() => value({ ...args, n: 2, edge: 'start' })).toThrow('2 回目の発動が無い');
    expect(() => value({ ...args, slot: 3, n: 1, edge: 'start' })).toThrow('始まった窓が無い');
    expect(() => value({ ...args, n: 0, edge: 'middle' })).toThrow('edge は start か end');
    // V-0677: ticks は、印の動画のフレームでなく、印のモデルのフレーム（本当の発動の 5f 後）からの差（止まりを足さない）
    expect(value({ ...args, n: 0, edge: 'start', ticks: true })).toBe(100 - 105);
    expect(value({ ...args, n: 0, edge: 'end', ticks: true })).toBe(1570 - 105);
    expect(value({ ...args, n: 1, edge: 'start', ticks: true })).toBe(2003 - 2005);
    // V-0724: held は、発動のフレームに効いている窓（発動の前に始まった窓）の端
    expect(value({ ...args, n: 0, edge: 'end', held: true, ticks: true })).toBe(1570 - 105);
    expect(value({ ...args, n: 0, edge: 'start', held: true, ticks: true })).toBe(100 - 105);
    expect(() => value({ ...args, n: 1, edge: 'end', held: true })).toThrow(
      '1 回目の発動のフレームに効いている窓が無い',
    );
  });

  it('buffWindowEnds with count gives the first count ends, sorted and without repeats (V-0678)', () => {
    const effect = { source: { skill: 'skill2' }, stat: 'elementDamage', effectIndex: 0, value: 0.1 };
    const track = (items: { start: number; end: number }[]) => ({
      holder: 3,
      sourceSlotIndex: 3,
      origin: unnamedOrigin(effect),
      stage: 1,
      items,
    });
    // 戦闘開始時の窓（0〜882）と、フルバースト終了時の窓が同じ切れ目で続く形
    const result = {
      schedule: { activations: [], fullBurstWindows: [] },
      history: {
        tracks: [
          track([{ start: 1500, end: 2382 }]),
          track([{ start: 0, end: 882 }]),
          track([{ start: 600, end: 882 }]),
        ],
        amplified: [],
        slots: [],
      },
    } as unknown as SimResult;
    const metric = METRICS.buffWindowEnds!;
    const ends = (more: Record<string, unknown>) =>
      metric.sim(result, {
        args: { slot: 4, skill: 'skill2', stat: 'elementDamage', ...more },
        input: {} as TeamInput,
      } as Parameters<typeof metric.sim>[1]);
    expect([...(ends({}) as number[])].sort((a, b) => a - b)).toEqual([882, 882, 2382]);
    expect(ends({ count: 1 })).toEqual([882]);
    expect(ends({ count: 2 })).toEqual([882, 2382]);
    expect(ends({ count: 5 })).toEqual([882, 2382]);
  });

  it('reports unknown metrics, missing args, a model other than sim and unknown presets', () => {
    const base = observations.find((o) => o.id === '0047-02') as NumericObservation;
    const broken = (patch: Partial<NonNullable<Observation['compare']>>, id = '0047-99'): Observation => ({
      ...base,
      id,
      compare: { ...base.compare!, ...patch },
    });
    const errors = validateObservations(
      [
        broken({ metric: 'nope' }, '0047-91'),
        broken({ args: {} }, '0047-92'),
        // 一本化の段 A-3: calc は型から消えたので、書かれた JSON を真似て型を外す
        broken({ metric: 'shotCount', model: 'calc' as never }, '0047-93'),
        broken({ setup: { enemy: 'nope' } }, '0047-94'),
        broken({ setup: { enemy: 'range-bigarms-fire', events: ['nope'] } }, '0047-95'),
        { ...base, id: '999-01', recording: '999' },
        { ...base, id: '0047-96', use: 'input' },
        broken({}, '047-7'),
        broken({}, '0047-100'),
      ],
      recordings,
      data.enemies,
    );
    expect(errors).toEqual([
      '0047-91: metric が語彙に無い: nope',
      '0047-92: slotTotalDamage の引数 slot が無い',
      '0047-93: model は sim だけ（calc は 2026-10-27 の一本化で消した）',
      '0047-94: 敵のプリセット nope が無い',
      '0047-95: 出来事のセット nope は range-bigarms-fire に無い',
      '999-01: 録画 999 が records/recordings/ に無い',
      '0047-96: compare は use が compare のときだけ',
      '047-7: id は <録画 id>-<2 桁以上の連番>',
    ]);
  });

  it('builds the team like npm run sim --fixed-spec and refuses what it cannot build', () => {
    const rec47 = recordings.get('0047') as ProjectRecording;
    const input = buildTeamInput(rec47, { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] }, data);
    expect(input.slots.map((s) => s!.character.resourceId)).toEqual([822, 20, 225]);
    expect(input.controlledSlot).toBe(2);
    expect(input.enemy.events).toHaveLength(5);
    expect(input.slots[0]!.condition).toEqual({ coreHitRate: 1, distanceBonus: true, hitRate: 1 });
    const setup = { enemy: 'range-bigarms-fire' };
    expect(() => buildTeamInput(recordings.get('0048')!, setup, data)).toThrow(/スペック固定 OFF/);
    expect(() => buildTeamInput(recordings.get('0001')!, setup, data)).toThrow(/記録が無い/);
    expect(() => buildTeamInput({ ...rec47, team: [{ ...rec47.team[0]!, cube: 'assault-7' }] }, setup, data)).toThrow(
      /キューブ/,
    );
  });

  it('builds a fixed-spec OFF slot from the recorded build (Stage 13 の残り)', () => {
    const rec086 = recordings.get('0086') as ProjectRecording;
    const mana = data.characters.get(290) ?? loadRecordsData(file, [290]).characters.get(290)!;
    const withMana = { ...data, characters: new Map([...data.characters, [290, mana]]) };
    const build = {
      attack: 400000,
      overload: {
        arm: [
          { option: 'attack' as const, level: 15 },
          { option: 'maxAmmo' as const, level: 11 },
        ],
        leg: [{ option: 'maxAmmo' as const, level: 11 }],
      },
      cube: { id: 1000303, level: 15 },
      collection: { rarity: 'SR' as const, level: 5 },
      skillLevels: { skill1: 7 },
    };
    const rec = { ...rec086, team: [{ slot: 1, rid: 290, name: 'マナ', controlled: true, build }] };
    const setup = { enemy: 'range-bigarms-fire', durationSeconds: 20 };
    const input = buildTeamInput(rec, setup, withMana);
    const slot = input.slots[0]!;
    expect(slot.attackOverride).toBe(400000);
    expect(slot.skills!.levels).toEqual({ skill1: 7, skill2: 10, burst: 10 });
    expect(slot.buildEffects!.map((e) => `${e.source.kind}:${e.stat}`)).toEqual([
      'overload:attack',
      'overload:maxAmmo',
      'overload:maxAmmo',
      'cube:reloadSpeed',
      'cube:elementDamage',
      'collection:coreDamage',
    ]);
    const off = buildTeamInput(rec, { ...setup, buildEffectsOff: ['cube'] }, withMana);
    expect(off.slots[0]!.buildEffects!.some((e) => e.source.kind === 'cube')).toBe(false);
    expect(off.slots[0]!.attackOverride).toBe(400000);

    // 最終弾 → 込め終わり（reloadFramesAt）と最大装弾数（maxAmmoAt）に、キューブと OL の行が効く（plan/design-reload-rounding.md
    // 案 E: キューブありは ⌈69.07 − 0.78 + 11.9⌉ = 81、なしは設計書 2 節の録画のマナと同じ 110）
    const ctx = (i: TeamInput) => ({ args: { slot: 1, frame: 100 }, input: i });
    expect(METRICS.reloadFramesAt!.sim(runSimulation(input), ctx(input))).toBe(81);
    expect(METRICS.reloadFramesAt!.sim(runSimulation(off), ctx(off))).toBe(110);
    // 最終弾 → 次の 1 発目（reloadToNextShotAt）は、1 回ごとに丸めたリロード 1 回分 + 24f（C-0148。plan/design-reload-rounding.md
    // 案 E: ⌈69.07 − 0.78 + 11.9⌉ − 12 + 24 = 93）。sim の発の間とも同じ
    expect(METRICS.reloadToNextShotAt!.sim(runSimulation(input), ctx(input))).toBe(93);
    const shots = runSimulation(buildTeamInput(rec, { ...setup, durationSeconds: 180 }, withMana)).shots[0]!;
    const gaps = shots.lastShotFrames!.slice(0, -1).map((f) => shots.frames[shots.frames.indexOf(f) + 1]! - f);
    expect(gaps.length).toBeGreaterThan(1);
    expect(new Set(gaps)).toEqual(new Set([93]));
    // OL の同じ Lv の 2 行は 1 つにまとめて丸める（C-1757。行ごとに丸めると 1 発少ない）
    const olAmmo = data.buildMasters!.overload.options.find((o) => o.option === 'maxAmmo')!.values[10]! / 100;
    expect(METRICS.maxAmmoAt!.sim(runSimulation(input), ctx(input))).toBe(60 + Math.round(60 * olAmmo * 2));

    expect(() => buildTeamInput({ ...rec, team: [{ ...rec.team[0]!, build: undefined }] }, setup, withMana)).toThrow(
      /枠 1 の育成/,
    );
    expect(() => buildTeamInput(rec, setup, { ...withMana, buildMasters: undefined })).toThrow(/マスタ/);
    expect(() =>
      buildTeamInput(recordings.get('0047')!, { enemy: 'range-bigarms-fire', buildEffectsOff: ['cube'] }, data),
    ).toThrow(/buildEffectsOff/);
  });

  it('reads each reload from the sim shots (reloadToNextShotAt・reloadFramesAt。plan/design-reload-rounding.md 案 E)', () => {
    // 0510-03 の条件: ソルジャーF.A. の 1 回ずつのリロードは最終弾の蓄積の余りで決まり、1 本目（9 発）のマガジンの後と 15 発の
    // マガジンの後で 1f 違う
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], burst: false };
    const input = buildTeamInput(recordings.get('0510')!, setup, data);
    const result = runSimulation(input);
    const at = (metric: string, args: Record<string, number> = {}) =>
      METRICS[metric]!.sim(result, { args: { slot: 1, frame: 600, ...args }, input });
    const log = result.shots[0]!;
    const gaps = log.lastShotFrames!.slice(0, 2).map((f) => log.frames[log.frames.indexOf(f) + 1]! - f);
    expect(gaps).toEqual([141, 142]);
    expect(at('reloadToNextShotAt', { n: 0 })).toBe(141);
    expect(at('reloadToNextShotAt', { n: 1 })).toBe(142);
    // n の省略は、区間の中の回（狙えない窓に掛かる回を除く）の中央値
    expect(at('reloadToNextShotAt')).toBe(142);
    // 最終弾 → 込め終わりは、込め終わり → 1 発目（12f）を引いた ⌈ずれ + x + c⌉
    expect(at('reloadFramesAt', { n: 0 })).toBe(129);
    expect(at('reloadFramesAt', { n: 1 })).toBe(130);
    expect(() => at('reloadToNextShotAt', { n: 99 })).toThrow(/99 回目のリロードが無い/);
  });

  it('reads the heal dealt multiplier, which drops per Proof of Violation and comes back on Terminated Contract (healDealtAt。V-0963・C-1709)', () => {
    // 録画 1551（ソリン：フロストチケット + シラツル）: ソリン：フロストチケットのバースト（1153・3538・5911・8267）の回復ごとに
    // シラツルの誓約違反立証が 1 スタック（与えるHP回復量 10%▼）付き、3 回目で誓約解除になって外れる。4 回目の回復でも付き直さない
    const setup = {
      enemy: 'range-bigarms-fire',
      events: ['range-3min-jump'],
      burst: true,
      manualBursts: '1551-05',
      noBurstSlots: [3],
    };
    const input = buildTeamInput(recordings.get('1551')!, setup, data);
    const result = runSimulation(input);
    const at = (frame: number) => METRICS.healDealtAt!.sim(result, { args: { slot: 3, frame }, input });
    expect(at(1000)).toBe(1);
    expect(at(2000)).toBeCloseTo(0.9, 10);
    expect(at(5000)).toBeCloseTo(0.8, 10);
    expect(at(5912)).toBeCloseTo(0.7, 10);
    expect(at(5913)).toBe(1);
    expect(at(8268)).toBeCloseTo(0.9, 10);
    expect(at(8296)).toBe(1);
  });

  it('reads the spin-up after each reload from the sim shots (reloadSpinUpAt。V-0956・C-1546)', () => {
    // 録画 1517（ルピー：ウィンターショッパー + クラウン + ロザンナ）: ルピーのリロード速度▲の中のロザンナは、最終弾 → 1 発目 61f で
    // 蓄積の下がる間が 49f（最初まで下がる 1 ÷ 0.017 = 58.8f より短い）なので、11 発目まで 29f。クラウンは 79f（下がる間 67f）で最初から（81f）
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] };
    const input = buildTeamInput(recordings.get('1517')!, setup, data);
    const result = runSimulation(input);
    const at = (metric: string, args: Record<string, number>) => METRICS[metric]!.sim(result, { args, input });
    expect(at('reloadToNextShotAt', { slot: 3, frame: 900 })).toBe(61);
    expect(at('reloadSpinUpAt', { slot: 3, frame: 900 })).toBe(29);
    expect(at('reloadToNextShotAt', { slot: 2, frame: 900 })).toBe(79);
    expect(at('reloadSpinUpAt', { slot: 2, frame: 900 })).toBe(81);
    // shots は 1 発目から数える発の数（1 発目から 2 発目まで）
    expect(at('reloadSpinUpAt', { slot: 3, frame: 900, shots: 1 })).toBeLessThan(29);
  });

  it('reads the burst skill cooldown cut at the n-th full burst start (cooldownCutFrames。V-0359)', () => {
    const metric = METRICS.cooldownCutFrames!;
    const schedule = {
      fullBurstWindows: [{ start: 100 }, { start: 500 }],
      cooldownReductions: [
        { frame: 100, slotIndex: 1, sourceSlotIndex: 0, frames: 50, applied: 50 },
        { frame: 100, slotIndex: 1, sourceSlotIndex: 0, frames: 30, applied: 30 },
        { frame: 100, slotIndex: 0, sourceSlotIndex: 0, frames: 50, applied: 50 },
        // CT が明けかけの枠は、実際に縮んだ分（applied）だけ数える
        { frame: 500, slotIndex: 1, sourceSlotIndex: 0, frames: 80, applied: 12 },
      ],
    } as unknown as SimResult['schedule'];
    const at = (n: number | string) =>
      metric.sim({ schedule } as SimResult, { args: { slot: 2, n }, input: {} as TeamInput });
    expect(at(0)).toBe(80);
    expect(at(1)).toBe(12);
    expect(at('0, 1')).toEqual([80, 12]);
    expect(() => at(2)).toThrow(/2 回目のフルバーストが無い/);

    // 録画 0039（リター + デルタ + ドレイク）: リターの S1 の CT▼ はスタックして、デルタの CT を 1・2・3 回目以降で長く縮める（C-0460）
    const input = buildTeamInput(
      recordings.get('0039')!,
      { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] },
      data,
    );
    const cuts = metric.sim(runSimulation(input), { args: { slot: 2, n: '0,1,2,3' }, input }) as number[];
    // モデルは CT をフレームの整数で縮めるので、増分は説明文の秒 ÷ 0.017 と 1f 以内
    expect(Math.abs(cuts[1]! - cuts[0]! - 2.7 / 0.017)).toBeLessThanOrEqual(1);
    expect(Math.abs(cuts[2]! - cuts[1]! - 3.17 / 0.017)).toBeLessThanOrEqual(1);
    expect(cuts[3]).toBe(cuts[2]);
  });

  it('counts the shots in a full burst window before the max ammo comes back (issue 2-64)', () => {
    // 録画 1032（ココア + シン + アニス：スパークリングサマー）: ココアの S1 のデバフ解除が、1 回目の窓の途中でアニスのバーストの最大装弾数▼を
    // 外す（C-1038）。2 回目の窓には S1 が来ないので、窓の終わりまで 1 発のマガジン
    const input = buildTeamInput(
      recordings.get('1032')!,
      { enemy: 'range-bigarms-water', events: ['range-3min-jump'] },
      data,
    );
    const result = runSimulation(input);
    const metric = METRICS.fullBurstShotsBeforeAmmoRestore!;
    const at = (n: number) => metric.sim(result, { args: { slot: 3, n }, input });
    expect(at(0)).toBe(6);
    const second = result.schedule!.fullBurstWindows[1]!;
    expect(at(1)).toBe(result.shots[2]!.frames.filter((f) => f >= second.start && f < second.end).length);
    expect(() => at(9)).toThrow(/9 回目のフルバーストが無い/);
  });

  it('reads the magazine after each full burst start and the cycle counter residue per window (V-0356)', () => {
    const input = {} as TeamInput;
    // フルバーストの開始から、その後で最初に撃ち切った発まで（開始のフレームの発を含む）。撃ち切る前に終わった回は数えない
    const magazine = METRICS.fullBurstMagazineShots!;
    const fired = {
      schedule: { fullBurstWindows: [{ start: 100 }, { start: 400 }, { start: 900 }] },
      shots: [{ frames: [50, 100, 150, 200, 300, 400, 450, 500, 950], lastShotFrames: [50, 200, 500] }],
    } as unknown as SimResult;
    expect(magazine.sim(fired, { args: { slot: 1 }, input })).toEqual([3, 3]);
    expect(magazine.sim(fired, { args: { slot: 1, count: 1 }, input })).toEqual([3]);
    expect(() => magazine.sim(fired, { args: { slot: 1, count: 3 }, input })).toThrow(/2 回しか無い/);

    // (p + n + k) mod every。窓の前に段が無い窓と、窓の後に段が出ない窓は除く
    const residues = METRICS.cycleWindowResidues!;
    const cycled = (frames: number[]) =>
      frames.map((frame) => ({ frame, slotIndex: 0, effect: { cycle: { step: 0 } } }));
    const sim = {
      shots: [{ frames: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110] }],
      // 窓 [35, 55) の前の最後の段は 10（p = 2）、窓の中は 40・50（n = 2）、窓の後の最初の段は 80（k = 3）
      skillHits: cycled([10, 40, 50, 80]),
      // 持ち主ごとの一覧編（段 D の 5）: 指標は履歴の間隔の変更の件を読む
      history: {
        tracks: [
          { holder: 0, start: 35, end: 55 },
          { holder: 0, start: 5, end: 8 },
          { holder: 0, start: 95, end: 105 },
          { holder: 1, start: 35, end: 55 },
        ].map(({ holder, start, end }) => ({
          holder,
          sourceSlotIndex: holder,
          origin: { kind: 'cycleEvery', effect: {} },
          stage: 1,
          items: [{ start, end }],
        })),
      },
    } as unknown as SimResult;
    expect(residues.sim(sim, { args: { slot: 1, every: 3 }, input })).toEqual([(2 + 2 + 3) % 3]);

    // 録画 0363（ココア + デルタ + 紅蓮：ブラックシャドウ）: S2 で毎回 14 発撃ち、通算のカウンタなので余りはいつも 0（C-0490・C-0492）
    const team = buildTeamInput(
      recordings.get('0363')!,
      { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] },
      data,
    );
    const result = runSimulation(team);
    expect(magazine.sim(result, { args: { slot: 3, count: 4 }, input: team })).toEqual([14, 14, 14, 14]);
    const r = residues.sim(result, { args: { slot: 3, every: 3 }, input: team }) as number[];
    expect(r.length).toBeGreaterThanOrEqual(4);
    expect(r.every((x) => x === 0)).toBe(true);
  });

  it('builds automatic conditions with the target profile and a fixed mid-far landing (Stage 18-C)', () => {
    const rec54 = recordings.get('0054') as ProjectRecording;
    const manual = buildTeamInput(rec54, { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] }, data);
    expect(manual.slots[0]!.conditionMode).toBeUndefined();
    // 的の表は手入力の枠にも付ける（飛ぶ時間。plan/design-anis-star-gauge-timing.md 3.3 節）。命中率・コアは手入力のまま
    expect(manual.enemy.target?.id).toBe('range-bigarms');
    const auto = buildTeamInput(
      rec54,
      { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto', midFarLanding: 'A' },
      data,
    );
    expect(auto.slots[0]!.conditionMode).toBe('auto');
    expect(auto.enemy.target?.id).toBe('range-bigarms');
    expect(auto.enemy.landings?.map((s) => s.landing)).toEqual(['midNear', 'near', 'far', 'midFarA', 'near', 'far']);
    // C-0155: 近の着地点も 1 回目・2 回目の順に固定できる
    const fixedNear = buildTeamInput(
      rec54,
      { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto', nearLanding: ['A', 'B'] },
      data,
    );
    expect(fixedNear.enemy.landings?.map((s) => s.landing)).toEqual([
      'midNear',
      'nearA',
      'far',
      'midFar',
      'nearB',
      'far',
    ]);
    // C-1715: 遠の着地点も 1 回目・2 回目の順に固定できる
    const fixedFar = buildTeamInput(
      rec54,
      { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto', farLanding: ['B'] },
      data,
    );
    expect(fixedFar.enemy.landings?.map((s) => s.landing)).toEqual([
      'midNear',
      'near',
      'farB',
      'midFar',
      'near',
      'far',
    ]);
  });

  it('builds the obstacle breaks from input observations, and reports bad ones (plan/design-anis-star-gauge-timing.md 2.2 節)', () => {
    const o = observations.find((x) => x.id === '0161-13')!;
    const input = buildTeamInput(recordings.get('0161') as ProjectRecording, o.compare!.setup, data);
    expect(input.obstacleBreaks).toEqual([{ slotIndex: 0, shot: 1, count: 2 }]);
    const withObstacles = (count: string, id: string): Observation => ({
      ...o,
      id,
      compare: { ...o.compare!, setup: { ...o.compare!.setup, obstacles: [{ slot: 1, shot: 1, count }] } },
    });
    expect(
      validateObservations(
        [
          ...observations.filter((x) => x.recording === '0161' || x.id === '0181-04'),
          withObstacles('0161-99', '0161-91'),
          withObstacles('0161-13', '0161-92'),
          withObstacles('0181-04', '0161-93'),
        ],
        recordings,
        data.enemies,
      ),
    ).toEqual([
      '0161-91: obstacles の観測値 0161-99 が無い',
      '0161-92: obstacles の観測値 0161-13 の use は input',
      '0161-93: obstacles の観測値は同じ録画のもの',
    ]);
  });

  it('reads the core hit rate of a segment, with or without the timed hit rate and the treasure (V-0165)', () => {
    const rec132 = recordings.get('0132') as ProjectRecording;
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto' as const };
    const rate = (extra: Record<string, unknown>, frame: number, baseFrame?: number): number => {
      const input = buildTeamInput(rec132, { ...setup, ...extra }, data);
      const sim = runSimulation(input);
      const fb = sim.schedule!.fullBurstWindows[0]!;
      const f = frame < 0 ? fb.start + 10 : frame;
      const args = { slot: 1, frame: f, ...(baseFrame === undefined ? {} : { baseFrame }) };
      const metric = baseFrame === undefined ? METRICS.coreHitRate! : METRICS.coreHitRateDiff!;
      return metric.sim(sim, { args, input }) as number;
    };
    // 中近（1 区間目）の▲の外は的の表の値、▲の窓はドレイクの S1 の N で出し直した値
    const out = rate({}, 10);
    expect(rate({}, -1)).toBeCloseTo(coreHitRateWithHitRateUp(out, 0.2009), 9);
    expect(rate({}, -1, 10)).toBeCloseTo(rate({}, -1) - out, 12);
    // 持続の▲を効かせない（C-0170 の前の形）と差は 0、基礎版のスキルなら N は 0.1185
    expect(rate({ sustainedHitRateUp: false }, -1, 10)).toBe(0);
    expect(rate({ treasure: false }, -1)).toBeCloseTo(coreHitRateWithHitRateUp(out, 0.1185), 9);
    expect(buildTeamInput(rec132, { ...setup, treasure: false }, data).slots[2]!.skills!.treasurePhase).toBe(0);
    expect(buildTeamInput(rec132, setup, data).slots[2]!.skills!.treasurePhase).toBe(3);
  });

  it('reads the bullet hit rate of a segment from the target table (backlog 2-25)', () => {
    const rec145 = recordings.get('0145') as ProjectRecording;
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto' as const };
    const rate = (frame: number, extra: Record<string, unknown> = {}): number => {
      const input = buildTeamInput(rec145, { ...setup, ...extra }, data);
      return METRICS.bulletHitRate!.sim(runSimulation(input), { args: { slot: 1, frame }, input }) as number;
    };
    const smg = data.enemies.targetProfiles.find((p) => p.id === 'range-bigarms')!.bulletHitRate.SMG as Record<
      string,
      number
    >;
    const profile = data.enemies.targetProfiles.find((p) => p.id === 'range-bigarms')!;
    expect(rate(1000)).toBeCloseTo(smg.midNear!, 9);
    expect(rate(3000)).toBeCloseTo(smg.near!, 9);
    // 中遠は 3 か所の配分の期待値。SMG は着地点 A だけ着地点の値（C-0467）で、B・C は帯の値
    const mixed = profile.mixes.midFar!.reduce((a, [id, w]) => a + w * (smg[id] ?? smg.midFar!), 0);
    expect(rate(7500)).toBeCloseTo(mixed, 9);
    expect(rate(7500, { midFarLanding: 'A' })).toBeCloseTo(smg.midFarA!, 9);
    expect(rate(3000, { condition: 'manual', hitRate: 0.95 })).toBeCloseTo(0.95, 9);
  });

  it('drops the heal effects of the listed characters only (V-0231)', () => {
    const rec182 = recordings.get('0182') as ProjectRecording;
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'] };
    const heals = (extra: Record<string, unknown>, slot: number): number => {
      const def = buildTeamInput(rec182, { ...setup, ...extra }, data).slots[slot]!.skills!.definition!;
      const entries = [...Object.values(def.skills), ...Object.values(def.treasureSkills ?? {})];
      return entries.flatMap((e) => e.effects).filter((e) => e.kind === 'heal').length;
    };
    // ヘルム（枠 2）の宝物版 S1 とバースト（基礎版・宝物版）の回復（C-0345・C-0346）
    expect(heals({}, 1)).toBe(3);
    expect(heals({ dropHeals: [352] }, 1)).toBe(0);
    // 落とすのは指定した rid だけ。ほかの効果は残る
    expect(heals({ dropHeals: [17] }, 1)).toBe(3);
    const helm = buildTeamInput(rec182, { ...setup, dropHeals: [352] }, data).slots[1]!.skills!.definition!;
    expect(helm.treasureSkills!.skill1!.effects.map(kindOf)).toEqual(['timed', 'burstGauge']);
  });

  it('reports an unknown mid-far, near or far landing (manual conditions may fix landings too)', () => {
    const base = observations.find((o) => o.id === '0054-02')!;
    const withSetup = (setup: Record<string, unknown>, id: string): Observation => ({
      ...base,
      id,
      compare: { ...base.compare!, setup: { ...base.compare!.setup, ...setup } },
    });
    expect(
      validateObservations(
        [
          withSetup({ condition: 'manual', farLanding: undefined }, '0054-91'),
          withSetup({ midFarLanding: 'D' }, '0054-92'),
          withSetup({ condition: 'maybe', midFarLanding: undefined, farLanding: undefined }, '0054-93'),
          withSetup({ nearLanding: ['A', 'C'] }, '0054-94'),
          withSetup(
            { condition: 'manual', midFarLanding: undefined, nearLanding: ['A'], farLanding: undefined },
            '0054-95',
          ),
          withSetup({ farLanding: ['A', 'C'] }, '0054-96'),
          withSetup({ condition: 'manual', midFarLanding: undefined, farLanding: ['B'] }, '0054-97'),
        ],
        recordings,
        data.enemies,
      ),
    ).toEqual([
      '0054-92: midFarLanding は A・B・C',
      '0054-93: condition は auto か manual',
      '0054-94: nearLanding は A・B の並び（1 回目・2 回目の順）',
      '0054-96: farLanding は A・B の並び（1 回目・2 回目の順）',
    ]);
  });

  it('replaces the jump windows and the landing cuts with the recorded ones (setup.jumpWindows, V-0086)', () => {
    expect(jumpWindowsOf([1, 2, 3, 4])).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
    ]);
    expect(jumpWindowsOf([1, 2, 3])).toBeUndefined();
    expect(jumpWindowsOf([2, 1])).toBeUndefined();
    expect(jumpWindowsOf([1, 3, 2, 4])).toBeUndefined();
    expect(jumpWindowsOf(5)).toBeUndefined();
    const rec074 = recordings.get('0074') as ProjectRecording;
    const setup = { enemy: 'range-bigarms-fire', events: ['range-3min-jump'], condition: 'auto' as const };
    const windows = [10, 12, 50, 52.5];
    const withValues = { ...data, observationValues: new Map([['0074-99', windows]]) };
    const input = buildTeamInput(rec074, { ...setup, jumpWindows: '0074-99' }, withValues);
    expect(input.enemy.events).toEqual([
      { kind: 'untargetable', start: 10, end: 12 },
      { kind: 'untargetable', start: 50, end: 52.5 },
    ]);
    expect(input.enemy.landings?.map((s) => [s.start, s.end])).toEqual([
      [0, 12],
      [12, 52.5],
      [52.5, 180],
    ]);
    expect(() => buildTeamInput(rec074, { ...setup, jumpWindows: '0074-98' }, withValues)).toThrow(/jumpWindows/);
    const base = observations.find((o) => o.id === '0074-08')!;
    const ref = observations.find((o) => o.id === '0102-15')!;
    const { compare: _compare, ...withoutCompare } = base;
    const withRef = (jumpWindows: string, id: string): Observation => ({
      ...base,
      id,
      compare: { ...base.compare!, setup: { ...base.compare!.setup, jumpWindows } },
    });
    expect(
      validateObservations(
        [
          ref,
          { ...ref, id: '0102-98', value: [3, 2] },
          withRef('0074-97', '0074-91'),
          withRef('0102-15', '0074-92'),
          withRef('0102-98', '0074-93'),
          // 値が数か数の配列でない record の観測値（入れ子の配列）
          {
            ...withoutCompare,
            id: '0074-96',
            use: 'record',
            value: [
              [1, 2],
              [3, 4],
            ],
          },
          withRef('0074-96', '0074-94'),
        ],
        recordings,
        data.enemies,
      ),
    ).toEqual([
      '0074-91: jumpWindows の観測値 0074-97 が無い',
      '0074-92: jumpWindows の観測値は同じ録画のもの',
      '0074-93: jumpWindows の観測値は同じ録画のもの',
      '0074-93: jumpWindows の観測値 0102-98 は [始まり, 終わり, …] の昇順の窓の並びでない',
      '0074-94: jumpWindows の観測値 0074-96 は [始まり, 終わり, …] の昇順の窓の並びでない',
    ]);
  });
});

describe('観測値の形の拡張（Stage 20-E）', () => {
  const record = observations.find((o) => o.id === '0047-03') as RecordObservation;
  const compared = observations.find((o) => o.id === '0047-02')!;

  it('checks recordings, unit, spread, readAt and invalid', () => {
    const errors = validateObservations(
      [
        { ...record, id: '0047-81', recordings: ['0047', '0046'] },
        { ...record, id: '0046-82', recording: '0046', recordings: ['0046', '999'] },
        // 録画 0046 は 1 体なので、比べる枠は 1 枠目にする
        {
          ...compared,
          id: '0046-83',
          recording: '0046',
          recordings: ['0046', '0047'],
          compare: { ...compared.compare!, args: { ...compared.compare!.args, slot: 1 } },
        },
        { ...record, id: '0047-84', value: 10, unit: ' ', spread: { kind: 'range', low: 12, high: 11 } },
        { ...record, id: '0047-85', value: 10, spread: { kind: 'ci95', low: 11, high: 13 } },
        { ...record, id: '0047-86', readAt: '9/27', invalid: { reason: '', date: '2026-09-27' } },
        {
          ...record,
          id: '0046-87',
          recording: '0046',
          recordings: ['0046', '0047', 'L-AD'],
          value: 0.3,
          unit: '倍',
          spread: { kind: 'range', low: 0.2, high: 0.4 },
          readAt: '2026-09-27',
        },
        { ...compared, id: '0047-88', value: [1, null] as unknown as number[] },
        { ...record, id: '0047-89', value: [1, null] as unknown as number[] },
        { ...record, id: '0047-90', use: 'input', value: [[1, 2]] as unknown as number[] },
      ],
      recordings,
      data.enemies,
    );
    expect(errors).toEqual([
      '0047-81: recording は recordings のうち最も若い番号にし、recordings にも含める',
      '0046-82: 録画 999 が records/recordings/ に無い',
      '0046-83: 複数の録画にまたがる観測値は compare に使わない',
      '0047-84: unit が空',
      '0047-84: spread は low ≤ high',
      '0047-84: 値が spread の外にある',
      '0047-85: 値が spread の外にある',
      '0047-86: readAt は YYYY-MM-DD',
      '0047-86: invalid には reason と date（YYYY-MM-DD）が要る',
      '0047-88: use が compare の value は数か数の配列',
      '0047-90: use が input の value は数か数の配列',
    ]);
  });

  it('does not compare an invalid observation, and lists it as 失効', () => {
    const invalid: Observation = { ...compared, invalid: { reason: '読み違い', date: '2026-09-27' } };
    const [r] = runObservations([invalid], recordings, data);
    expect(r).toMatchObject({ status: 'invalid', predicted: null, message: '読み違い' });
    const text = renderResiduals([r!], [invalid]);
    expect(text).toContain('比べられない 0・失効 1。');
    expect(text).toContain('（失効: 読み違い）');
    expect(
      renderOtherRows([{ ...record, value: 12, unit: 'px', spread: { kind: 'ci95', low: 10, high: 14 } }]).join('\n'),
    ).toContain('| 12 px（95% 区間 10〜14） |');
    expect(invalidReasonsOf([invalid, record])).toEqual(new Map([['0047-02', '読み違い']]));
  });

  it('renders record values with null elements, nested arrays and objects', () => {
    const row = (value: unknown) => renderOtherRows([{ ...record, value: value as JsonValue }])[2];
    expect(row([7716540, null, 5321525])).toContain('| 7,716,540, —, 5,321,525 |');
    expect(
      row([
        [2459, 73.5],
        [4778, null],
      ]),
    ).toContain('| [2,459, 73.5], [4,778, —] |');
    expect(row({ beforeEnd: [-67, null], band: ['近'], at: [{ frame: 6653 }] })).toContain(
      '| beforeEnd: [-67, —]; band: [近]; at: [{frame: 6,653}] |',
    );
    // 実際の観測値の全部が落ちずに書ける
    const others = observations.filter((o) => o.use !== 'compare');
    expect(renderOtherRows(others).join('\n')).not.toMatch(/\[object Object\]|undefined|NaN/);
  });

  it('keeps an invalid basis on a claim, but fails a 確定 claim with no valid basis left', () => {
    const claim = (id: string, state: Claim['state'], obs: string[]): Claim => ({
      id,
      text: 't',
      state,
      topic: '射撃（間隔・リロード・チャージ）',
      grade: '反復実測',
      basis: obs.map((o) => `\`${o}\``).join('、') || 'verification.md',
      model: 'm',
      replaces: [],
      updated: '2026-09-27',
      observations: obs,
    });
    const list = [
      claim('C-0001', '確定', ['0010-01']),
      claim('C-0002', '確定', ['0010-01', '0010-02']),
      claim('C-0003', '棄却', ['0010-01']),
      claim('C-0004', '確定', []),
    ];
    const ids = new Set(['0010-01', '0010-02']);
    const invalid = new Set(['0010-01']);
    expect(validateClaims(list, ids, invalid)).toEqual(['C-0001: 確定の結論の根拠の観測値が、すべて失効している']);
    expect(gatedObservations(list, invalid)).toEqual(new Set(['0010-02']));
    expect(docText(renderClaims(list, new Map(), new Map([['0010-01', '読み違い']])))).toContain(
      '  - **失効した根拠**: 0010-01（読み違い）',
    );
  });
});

describe('withoutEffects（CompareSetup.dropEffects）', () => {
  const elegg = data.skills.get(500)!;
  const burst = elegg.skills.burst.effects;

  it('drops effects by their index in the definition before any drop, so several drops from one slot work', () => {
    const out = withoutEffects(elegg, [
      { rid: 500, skill: 'burst', index: 0 },
      { rid: 500, skill: 'burst', index: burst.length - 1 },
    ])!;
    expect(out.skills.burst.effects).toEqual(burst.slice(1, -1));
    // 元の定義は変えない
    expect(elegg.skills.burst.effects).toBe(burst);
  });

  it('throws for an index the slot does not have', () => {
    expect(() => withoutEffects(elegg, [{ rid: 500, skill: 'burst', index: burst.length }])).toThrow(
      /dropEffects: rid 500 の burst に/,
    );
  });
});
