// Stage 8: DSL の追加（射撃の回数・発動の回数・段階突入のトリガー、damage、distributedDamage / burstGaugeSpeed）。
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../__tests__/fixtures.ts';
import { FIXED_BURST_CYCLE, planFixedCycle } from '../../sim/burst/fixedCycle.ts';
import { gameSecondsToFrames } from '../../time.ts';
import type { ShotLog } from '../../sim/frame/shots.ts';
import type { SkillRaw } from '../../types.ts';
import { computeBurstHit } from '../../sim/effects/burstDamage.ts';
import {
  resolveDamageEffects,
  type ResolvedSkillDamage,
  MAX_SKILL_LEVELS,
  resolveTimed,
  resolveTrigger,
} from '../resolve.ts';
import { triggerFrames } from '../../sim/effects/triggerFrames.ts';
import { firstPassTimeline } from '../../__tests__/firstPassTimeline.ts';
import { itemsOf, startOfFire } from '../../sim/effects/holders.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import type { SkillDefinition } from '../types.ts';
import { kindOf } from '../../__tests__/kindOf.ts';

const tenLevels = (v: string) => Array.from({ length: 10 }, () => v);
const skill = (values: string[]): SkillRaw => ({
  id: 9,
  name: { ja: 'テスト', en: 'Test' },
  description: { ja: '', en: '' },
  values: values.map(tenLevels),
});

/** 定義の JSON の形にする（support は効果と notes から読み込みで決まるので外す） */
function definition(skills: Partial<SkillDefinition['skills']>): unknown {
  const none = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
  const written = Object.fromEntries(
    Object.entries(skills).map(([slot, entry]) => {
      const { support: _derived, ...rest } = entry;
      return [slot, rest];
    }),
  );
  return {
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-09-23',
    skills: { skill1: none, skill2: none, burst: none, ...written },
  };
}

describe('parseSkillDefinition (Stage 8)', () => {
  it('accepts shot-count and event-count triggers on timed, and damage in any slot', () => {
    const def = parseSkillDefinition(
      definition({
        skill1: {
          support: 'supported',
          effects: [
            {
              kind: 'timed',
              trigger: { count: 'burstUse', atLeast: 2 },
              target: 'self',
              buffType: 'buff',
              stat: 'critDamage',
              ref: 1,
              durationRef: 2,
            },
            { kind: 'damage', trigger: { count: 'normalShot', everyRef: 3 }, damageType: 'skill', ref: 4 },
            { kind: 'damage', trigger: { count: 'fullChargeShot', every: 3 }, damageType: 'distributed', ref: 4 },
          ],
        },
        skill2: {
          support: 'supported',
          effects: [
            {
              kind: 'timed',
              trigger: 'burstStage3Enter',
              target: 'self',
              buffType: 'buff',
              stat: 'distributedDamage',
              ref: 1,
              durationRef: 2,
            },
            { kind: 'passive', target: 'self', stat: 'burstGaugeSpeed', ref: 1 },
          ],
        },
      }),
    );
    expect(def.skills.skill1.effects.map(kindOf)).toEqual(['timed', 'damage', 'damage']);
    expect(def.skills.skill2.effects[0]).toMatchObject({ trigger: 'burstStage3Enter', stat: 'distributedDamage' });
  });

  const withEffect = (effect: unknown) =>
    definition({ skill1: { effects: [effect] } as SkillDefinition['skills']['skill1'] });
  const timed = { kind: 'timed', target: 'self', buffType: 'buff', stat: 'attack', ref: 1, durationRef: 2 };

  it('rejects malformed count triggers', () => {
    const bad = [
      { count: 'normalShot', every: 10, everyRef: 1 },
      { count: 'normalShot', every: 0 },
      { count: 'normalShot', every: 2.5 },
      { count: 'normalShot', each: 10 },
      { count: 'burstUse', atLeast: 0 },
      { count: 'burstUse' },
      { count: 'burstUse', atLeast: 1, every: 2 },
      { count: 'hits', every: 10 },
    ];
    for (const trigger of bad) {
      expect(() => parseSkillDefinition(withEffect({ ...timed, trigger })), JSON.stringify(trigger)).toThrow(
        /skill definition/,
      );
    }
  });

  // 2 段目の段 1（plan/design-skill-stage1.md 1.6 節）: 1 パス目がゲージの速さを件から読むので、timed にも書ける。1 パス目で窓を追う
  // stat と同じく、フルバーストタイムの条件とフルバーストの終わりまでの維持は書けない
  it('allows burstGaugeSpeed on timed effects with the limits of a first-pass stat', () => {
    expect(() =>
      parseSkillDefinition(withEffect({ ...timed, trigger: 'battleStart', stat: 'burstGaugeSpeed' })),
    ).not.toThrow();
    expect(() =>
      parseSkillDefinition(
        withEffect({ ...timed, trigger: 'burstUse', stat: 'burstGaugeSpeed', condition: { inFullBurst: true } }),
      ),
    ).toThrow(/inFullBurst is not supported for "burstGaugeSpeed"/);
  });

  it('refuses unknown damage types (damage on every shot is allowed since Stage 11 Modernia)', () => {
    const dmg = { kind: 'damage', damageType: 'skill', ref: 1 };
    // Stage 11 モダニア: 射撃ごとの倍率ダメージは 1 トリガーの値に畳み込むので書ける（stage11Modernia.test.ts）
    expect(() => parseSkillDefinition(withEffect({ ...dmg, trigger: { count: 'normalHit' } }))).not.toThrow();
    expect(() => parseSkillDefinition(withEffect({ ...dmg, trigger: { count: 'normalHit', every: 1 } }))).not.toThrow();
    expect(() => parseSkillDefinition(withEffect({ ...dmg, trigger: 'burstUse', damageType: 'dot' }))).toThrow(
      /damageType/,
    );
  });
});

describe('resolveTrigger', () => {
  it('reads everyRef at the skill level and keeps other triggers as they are', () => {
    const s = skill(['10', '2.5']);
    expect(resolveTrigger({ count: 'normalShot', everyRef: 1 }, s, 10)).toEqual({ count: 'normalShot', every: 10 });
    expect(resolveTrigger({ count: 'normalHit', every: 4 }, s, 10)).toEqual({ count: 'normalHit', every: 4 });
    expect(resolveTrigger({ count: 'burstUse', atLeast: 3 }, s, 10)).toEqual({ count: 'burstUse', atLeast: 3 });
    expect(resolveTrigger('burstStage2Enter', s, 10)).toBe('burstStage2Enter');
    expect(() => resolveTrigger({ count: 'normalShot', everyRef: 2 }, s, 10)).toThrow(RangeError);
  });
});

describe('triggerFrames / startOfFire (Stage 8)', () => {
  // 9 発撃ってリロード、また 9 発…の列（ドレイク型 SG）
  const frames = 1000;
  const log: ShotLog = {
    frames: [0, 40, 80, 120, 160, 200, 240, 280, 320, 400, 440, 480, 520, 560, 600, 640, 680, 720, 800, 840],
    fullCharge: false,
  };

  it('fires on the every-th shot and keeps counting across reloads', () => {
    expect(triggerFrames({ count: 'normalShot', every: 10 }, null, 0, frames, [log])).toEqual([400, 840]);
    expect(triggerFrames({ count: 'normalHit', every: 7 }, null, 0, frames, [log])).toEqual([240, 560]);
    // バーストなし（schedule null）でも射撃の回数は発火する
    expect(triggerFrames({ count: 'normalShot', every: 10 }, null, 0, 500, [log])).toEqual([400]);
  });

  it('starts buff items on the frame after the triggering shot', () => {
    const trigger = { count: 'normalShot', every: 10 } as const;
    const starts = (n: number) =>
      triggerFrames(trigger, null, 0, n, [log])
        .map((f) => startOfFire(trigger, f))
        .filter((s) => s < n);
    expect(starts(frames)).toEqual([401, 841]);
    // 最後のフレームの射撃で付くバフは戦闘時間の外
    expect(starts(841)).toEqual([401]);
  });

  it('counts full-charge shots only for charge weapons', () => {
    expect(triggerFrames({ count: 'fullChargeShot', every: 3 }, null, 0, frames, [log])).toEqual([]);
    const charged = { ...log, fullCharge: true };
    expect(triggerFrames({ count: 'fullChargeShot', every: 3 }, null, 0, frames, [charged])).toEqual([
      80, 200, 320, 480, 600, 720,
    ]);
  });

  it('fires event counts from the atLeast-th event on, every time', () => {
    const schedule = planFixedCycle([{ burstStep: 'Step1' }, { burstStep: 'Step2' }, { burstStep: 'Step3' }], 6000);
    // 固定サイクルの発動は H + kC（Stage 21-B: H = 588f、C = 1,176f）。6,000f に 5 回
    const { normalFrames: h, cycleFrames: c } = FIXED_BURST_CYCLE;
    const fires = [0, 1, 2, 3, 4].map((k) => h + k * c);
    expect(triggerFrames({ count: 'burstUse', atLeast: 1 }, schedule, 2, 6000)).toEqual(fires);
    expect(triggerFrames({ count: 'burstUse', atLeast: 3 }, schedule, 2, 6000)).toEqual(fires.slice(2));
    expect(triggerFrames({ count: 'fullBurstStart', atLeast: 5 }, schedule, 0, 6000)).toEqual(fires.slice(4));
    expect(triggerFrames({ count: 'burstUse', atLeast: 6 }, schedule, 2, 6000)).toEqual([]);
    expect(triggerFrames({ count: 'burstUse', atLeast: 1 }, null, 2, 6000)).toEqual([]);
  });

  it('builds a timeline whose count-triggered window skips the triggering shot', () => {
    const def = parseSkillDefinition({
      formatVersion: 1,
      resourceId: 1,
      checkedAt: '2026-09-23',
      skills: {
        skill1: {
          effects: [
            {
              kind: 'timed',
              trigger: { count: 'normalShot', every: 10 },
              target: 'self',
              buffType: 'buff',
              stat: 'attack',
              ref: 1,
              durationSeconds: 1,
            },
          ],
        },
        skill2: { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] },
        burst: { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] },
      },
    });
    // 持ち主ごとの一覧編（plan/design-holder-effects.md 段 B）: 1 パス目の射撃で数える。発の間隔が 1 秒より長い遅い武器（90 rpm）にして、
    // 件が重ならないようにする
    const character = makeCharacter(
      { rateOfFire: 90, endRateOfFire: 90 },
      { skills: { skill1: skill(['20']), skill2: skill([]), burst: skill([]) } },
    );
    const slots = [{ character, definition: def, levels: MAX_SKILL_LEVELS, casterBaseAttack: 1000 }];
    const { first } = firstPassTimeline(slots, { frames: 3000, burst: false });
    // 1 秒 = gameSecondsToFrames(1)（Stage 21-B: 58f）
    const len = gameSecondsToFrames(1);
    const tenth = first.shots[0]!.frames.filter((_, i) => (i + 1) % 10 === 0);
    expect(tenth.length).toBeGreaterThan(1);
    expect(itemsOf(first.history, { named: false }).map((i) => [i.start, i.end])).toEqual(
      tenth.map((f) => [f + 1, f + 1 + len]),
    );
    expect(resolveTimed(def, character, MAX_SKILL_LEVELS)[0]!.trigger).toEqual({ count: 'normalShot', every: 10 });
  });
});

describe('damage effects and the distributed multiplier', () => {
  it('resolves damage effects with their slot, trigger and multiplier', () => {
    const def = parseSkillDefinition(
      definition({
        skill2: {
          support: 'supported',
          effects: [{ kind: 'damage', trigger: { count: 'normalShot', everyRef: 1 }, damageType: 'skill', ref: 2 }],
        },
      }),
    );
    const character = makeCharacter(
      {},
      { skills: { skill1: skill([]), skill2: skill(['10', '98.55']), burst: skill([]) } },
    );
    expect(resolveDamageEffects(def, character, MAX_SKILL_LEVELS)).toEqual([
      {
        source: { resourceId: 1, skill: 'skill2', name: { ja: 'テスト', en: 'Test' } },
        damageType: 'skill',
        multiplier: 98.55 / 100,
        trigger: { count: 'normalShot', every: 10 },
        effectIndex: 0,
      },
    ]);
  });

  it('multiplies (1 + distributedDamage) onto distributed effects only', () => {
    const effect = (damageType: ResolvedSkillDamage['damageType']): ResolvedSkillDamage => ({
      source: { resourceId: 1, skill: 'burst', name: { ja: '', en: '' } },
      damageType,
      multiplier: 1,
    });
    const hit = computeBurstHit({
      attack: 1100,
      enemy: { defence: 100, element: 'Fire', hasCore: false },
      crit: { rate: 0, damage: 1.5 },
      attackDamageMultiplier: 1,
      elementMultiplier: 1,
      effects: [effect('skill'), effect('distributed'), effect('additional')],
      distributedDamageMultiplier: 1.9001,
    });
    expect(hit.perEffect.map((p) => p.expected)).toEqual([1000, 1900.1, 1000]);
    expect(hit.distributedDamageMultiplier).toBe(1.9001);
  });
});
