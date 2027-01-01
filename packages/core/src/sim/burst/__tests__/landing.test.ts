// バーストの着弾編（plan/design-burst-landing.md）: 遅れの表、発動のヒット・効果の発火のフレーム、出来事の列、
// burst スロットの sequential の検証。
import { describe, expect, it } from 'vitest';
import { C_ID } from '../../../ids.ts';
import { burstDelayOverrideOf } from '../../../records/observations/setup.ts';
import { burstDelaysFieldOf, withBurstDelays } from '../landing.ts';
import {
  burstDelaysOf,
  burstWindowTrimOf,
  holdsFireUntilEffect,
  isTreasureBurst,
  MEASURED_BURST_DELAYS,
  sameActivationBuffsOnHit,
} from '../../../burstDelays.ts';
import {
  burstHitsOfSlot,
  effectFrameOf,
  hitFrameOf,
  hitFramesOf,
  hitFramesOfSlot,
  type BurstActivation,
  type BurstSchedule,
} from '../schedule.ts';
import { planFixedCycle } from '../fixedCycle.ts';
import { createTriggerTracker, replayEvents } from '../../effects/triggers.ts';
import { MAX_SKILL_LEVELS, resolveTimed } from '../../../skills/resolve.ts';
import { applyTreasure } from '../../../skills/treasure.ts';
import { parseSkillDefinition } from '../../../skills/parse/definition.ts';
import type { CharacterData } from '../../../types.ts';
import { characterOf, rawDefinition } from '../../../__tests__/data.ts';

const ISABEL = 231;
const withTreasure = (id: number): CharacterData => applyTreasure(characterOf(id), null, 3).character;
const activation: BurstActivation = {
  frame: 600,
  step: 'Step3',
  slotIndex: 0,
  startsFullBurst: true,
  enteredStep: null,
};

describe('遅れの表', () => {
  it('has Isabel (C-0165), Helm (C-0167) and returns 0 for characters not in the table', () => {
    expect(burstDelaysOf(characterOf(ISABEL))).toEqual({ hitFrames: 134, effectFrames: 134 });
    expect(burstDelaysOf(withTreasure(352))).toEqual({ hitFrames: 59, effectFrames: 0 });
    expect(burstDelaysOf(characterOf(862))).toEqual({ hitFrames: 0, effectFrames: 0 });
    for (const row of MEASURED_BURST_DELAYS) expect(row.claim).toMatch(C_ID);
  });

  it('adds delays only for characters in the table', () => {
    expect(burstDelaysFieldOf(characterOf(862))).toEqual({});
    expect(burstDelaysFieldOf(characterOf(ISABEL))).toEqual({ delays: { hitFrames: 134, effectFrames: 134 } });
  });

  // 効果の窓の終わり（plan/design-burst-effect-window-end.md 案 B）: 印のある行（モダニア）だけ、burstUse の効果の維持を縮める
  it('puts the same burst buffs on the hit only for Soda: Twinkle Bunny (C-0582), not for Rapi, Helm or Isabel', () => {
    expect(sameActivationBuffsOnHit(characterOf(314))).toBe(true);
    for (const id of [10, 352, ISABEL]) expect(sameActivationBuffsOnHit(characterOf(id))).toBe(false);
    expect(burstDelaysOf(characterOf(314))).toEqual({ hitFrames: 96, effectFrames: 0 });
  });

  it('counts the burst-use windows of Modernia from the activation (C-0452), and leaves other rows alone', () => {
    expect(burstWindowTrimOf(characterOf(260))).toBe(6);
    expect(burstWindowTrimOf(characterOf(ISABEL))).toBe(0);
    expect(burstWindowTrimOf(characterOf(862))).toBe(0);
    const def = parseSkillDefinition(rawDefinition(260));
    const resolved = resolveTimed(def, characterOf(260), MAX_SKILL_LEVELS);
    const burst = resolved.filter((r) => r.source.skill === 'burst');
    // 15 秒（882f）から効果の遅れ 6f を引く
    expect(burst.map((r) => [r.stat, r.durationFrames])).toEqual([
      ['infiniteAmmo', 876],
      ['weapon', 876],
    ]);
  });

  it('holds the base weapon until the effect only for Modernia (from the mark. C-0452) and Laplace (from the activation), and follows an override row', () => {
    expect(holdsFireUntilEffect(characterOf(260))).toBe(true);
    expect(holdsFireUntilEffect(withTreasure(100))).toBe('activation');
    for (const id of [ISABEL, 100, 862]) expect(holdsFireUntilEffect(characterOf(id))).toBeUndefined();
    const row = { hitFrames: 0, effectFrames: 7, windowFromActivation: true as const };
    const kept = burstDelayOverrideOf({ rid: 260, row: { ...row, holdFireUntilEffect: true } });
    expect(holdsFireUntilEffect({ ...characterOf(260), burstDelayOverride: kept })).toBe(true);
    const early = burstDelayOverrideOf({ rid: 260, row: { ...row, holdFireUntilEffect: 'activation' } });
    expect(holdsFireUntilEffect({ ...characterOf(260), burstDelayOverride: early })).toBe('activation');
    const dropped = burstDelayOverrideOf({ rid: 260, row });
    expect(holdsFireUntilEffect({ ...characterOf(260), burstDelayOverride: dropped })).toBeUndefined();
  });

  // 分かれたヒット編（plan/design-burst-split-hits.md 4.5 節）: 宝物の印のある行は、burst が宝物版のときだけ当てる
  it('applies the treasure rows only when the burst is the treasure version (Helm C-0167, Drake C-0228)', () => {
    expect(isTreasureBurst(characterOf(101))).toBe(false);
    expect(isTreasureBurst(withTreasure(101))).toBe(true);
    expect(isTreasureBurst(applyTreasure(characterOf(101), null, 2).character)).toBe(false);
    expect(burstDelaysOf(characterOf(352))).toEqual({ hitFrames: 0, effectFrames: 0 });
    expect(burstDelaysOf(characterOf(101))).toEqual({ hitFrames: 0, effectFrames: 0 });
    expect(burstDelaysOf(withTreasure(101))).toEqual({ hitFrames: 4, effectFrames: 0, hitOffsets: [0, 27, 55] });
  });

  it('splits the hits of Rapi (C-0227) and writes ascending offsets starting at 0 in every row', () => {
    expect(burstDelaysOf(characterOf(10))).toEqual({ hitFrames: 90, effectFrames: 0, hitOffsets: [0, 7, 14] });
    for (const row of MEASURED_BURST_DELAYS) {
      const offsets = row.delays.hitOffsets ?? [0];
      expect(offsets[0]).toBe(0);
      for (let k = 1; k < offsets.length; k++) expect(offsets[k]!).toBeGreaterThan(offsets[k - 1]!);
    }
  });
});

describe('発動のヒットと効果の発火のフレーム', () => {
  it('puts the undelayed III hit at 00.00 and the undelayed effect at the activation, and writes only the delayed ones', () => {
    // III の遅れの起点は III のタイマーの 00.00（本当の発動の 6f 後。plan/design-burst-hit-origin.md 8 節の案 C'）
    expect(hitFrameOf(activation)).toBe(606);
    expect(effectFrameOf(activation)).toBe(600);
    expect(hitFrameOf({ ...activation, step: 'Step1', startsFullBurst: false, enteredStep: 'Step2' })).toBe(600);
    expect(withBurstDelays(activation, { hitFrames: 0, effectFrames: 0 })).toEqual(activation);
    const delayed = withBurstDelays(activation, { hitFrames: 80, effectFrames: 10 });
    expect(delayed).toEqual({ ...activation, hitFrame: 686, effectFrame: 616 });
  });

  it('writes the offsets of split hits and gives each hit an equal share', () => {
    const split = withBurstDelays(activation, { hitFrames: 4, effectFrames: 0, hitOffsets: [0, 27, 55] });
    expect(split).toEqual({ ...activation, hitFrame: 610, hitOffsets: [0, 27, 55] });
    expect(hitFramesOf(split)).toEqual([610, 637, 665]);
    expect(hitFramesOf(activation)).toEqual([606]);
    const schedule = { activations: [split] } as BurstSchedule;
    expect(burstHitsOfSlot(schedule, 0, 3000)).toEqual([
      { activationFrame: 600, frame: 610, share: 1 / 3 },
      { activationFrame: 600, frame: 637, share: 1 / 3 },
      { activationFrame: 600, frame: 665, share: 1 / 3 },
    ]);
    // 戦闘の終わり以降のヒットは、ヒットごとに出ない（4.2 節）
    expect(hitFramesOfSlot(schedule, 0, 640)).toEqual([610, 637]);
  });

  it('drops hits after the end of the battle', () => {
    const schedule = {
      activations: [withBurstDelays(activation, { hitFrames: 134, effectFrames: 134 })],
    } as BurstSchedule;
    expect(hitFramesOfSlot(schedule, 0, 741)).toEqual([740]);
    expect(hitFramesOfSlot(schedule, 0, 740)).toEqual([]);
  });

  it('delays the activations of the fixed cycle for characters with delays', () => {
    const schedule = planFixedCycle([{ burstStep: 'Step3', delays: { hitFrames: 134, effectFrames: 134 } }], 3000);
    const first = schedule.activations[0]!;
    // 固定サイクルは III のタイマーの 00.00 = 発動（fullBurstStart）なので、遅れは発動から
    expect(first.fullBurstStart).toBe(first.frame);
    expect(first.hitFrame).toBe(first.frame + 134);
    expect(first.effectFrame).toBe(first.frame + 134);
  });
});

describe('出来事の列の burstEffects', () => {
  const schedule: BurstSchedule = {
    model: 'dynamic',
    activations: [withBurstDelays(activation, { hitFrames: 134, effectFrames: 134 })],
    fullBurstWindows: [{ start: 600, end: 900, burstUsers: [0] }],
    fullBurstFramesTotal: 300,
    gaugeFullFrames: [],
    chainTimeouts: [],
    cooldownReductions: [],
  };
  const events = replayEvents(schedule, [null], 3000);

  it('puts the activation at its frame and the burst effects at the effect frame', () => {
    expect(events.find((e) => e.frame === 600)!.activations).toHaveLength(1);
    expect(events.find((e) => e.frame === 600)!.burstEffects).toHaveLength(0);
    expect(events.find((e) => e.frame === 740)!.burstEffects).toHaveLength(1);
  });

  it('fires burstUse and its count at the effect frame', () => {
    for (const trigger of ['burstUse', { count: 'burstUse', atLeast: 1 }] as const) {
      const tracker = createTriggerTracker(trigger, 0, 'dynamic');
      expect(events.filter((e) => tracker(e)).map((e) => e.frame)).toEqual([740]);
    }
  });
});

describe('burst スロットの sequential の検証', () => {
  const raw = rawDefinition<{
    skills: Record<string, Record<string, unknown> & { effects: unknown[] }>;
  }>(231);

  it('parses the burst of Isabel', () => {
    expect(parseSkillDefinition(raw).skills.burst.sequential).toBe(true);
  });

  it('accepts sequential in skill slots, and rejects a burst without burstDamage first or other than true', () => {
    // ルドミラ：ウィンターオーナー編: スキルのスロットにも書ける（plan/design-ludmilla-wo.md 2.4 節）
    const copy = structuredClone(raw);
    copy.skills.skill1!.sequential = true;
    expect(parseSkillDefinition(copy).skills.skill1.sequential).toBe(true);
    const swapped = structuredClone(raw);
    swapped.skills.burst!.effects = [...swapped.skills.burst!.effects.slice(1), swapped.skills.burst!.effects[0]];
    expect(() => parseSkillDefinition(swapped)).toThrow(/the first effect of a sequential burst must be burstDamage/);
    const notTrue = structuredClone(raw);
    notTrue.skills.burst!.sequential = false;
    expect(() => parseSkillDefinition(notTrue)).toThrow(/expected true/);
  });
});
