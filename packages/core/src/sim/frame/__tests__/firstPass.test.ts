// Stage 10: 1 パス目のフレームループ（plan/design-stage10.md 1 節・4 節・8.3 節）。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../../__tests__/fixtures.ts';
import {
  DEFAULT_BURST_TIMING,
  initialBurstController,
  reduceCooldown,
  type BurstUnit,
} from '../../burst/controller.ts';
import { planDynamicSchedule } from '../../burst/dynamic.ts';
import { planFixedCycle } from '../../burst/fixedCycle.ts';
import { burstDelaysFieldOf } from '../../burst/landing.ts';
import { gameSecondsToFrames } from '../../../time.ts';
import { DEFAULT_WEAPON_MODEL } from '../../../weapons.ts';
import { MAX_SKILL_LEVELS } from '../../../skills/resolve.ts';
import { itemsOf } from '../../effects/holders.ts';
import { resolvePassiveStates, type TimelineSlot } from '../../effects/timeline.ts';
import { firstPassTimeline } from '../../../__tests__/firstPassTimeline.ts';
import { parseSkillDefinition } from '../../../skills/parse/definition.ts';
import type { SkillDefinition, SkillEffect } from '../../../skills/types.ts';
import type { CharacterData, ShotParams, SkillRaw } from '../../../types.ts';
import { runFirstPass, settleLeadShots } from '../firstPass.ts';
import { planShots, type ShotLog } from '../shots.ts';
import { characterOf } from '../../../__tests__/data.ts';

const FRAMES = gameSecondsToFrames(180);
function loadDefinition(id: number): SkillDefinition {
  return parseSkillDefinition(
    JSON.parse(readFileSync(new URL(`../../../../data/skills/${id}.json`, import.meta.url), 'utf8')),
  );
}

function slotOf(character: CharacterData, definition: SkillDefinition | null = null): TimelineSlot {
  return { character, definition, levels: MAX_SKILL_LEVELS, casterBaseAttack: 1000 };
}

const tenLevels = (v: string) => Array.from({ length: 10 }, () => v);
const skillRaw = (values: string[]): SkillRaw => ({
  id: 9,
  name: { ja: 'テスト', en: 'Test' },
  description: { ja: '', en: '' },
  values: values.map(tenLevels),
});

/** skill1 に効果を書いた定義（値は skill1 の description_value を ref で引く） */
function defWith(resourceId: number, effects: unknown[]): SkillDefinition {
  const none = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
  return parseSkillDefinition({
    formatVersion: 1,
    resourceId,
    checkedAt: '2026-09-23',
    skills: { skill1: { effects }, skill2: none, burst: none },
  });
}

function synthetic(
  resourceId: number,
  burstStep: CharacterData['burstStep'],
  cooldownSeconds: number,
  shot: Partial<ShotParams> = {},
  values: string[] = [],
): CharacterData {
  const base = makeCharacter(shot, { burstStep });
  return {
    ...base,
    resourceId,
    burstSkill: { ...base.burstSkill, cooldownSeconds },
    skills: { ...base.skills, skill1: skillRaw(values) },
  };
}

/** ルドミラ：ウィンターオーナー編: 1 パス目の射撃の列は発ごとの命中の期待値を持つ（planShots の列には無い）。射撃の列だけを比べる */
// クリティカルの命中の期待値（critHits）と当たったペレットのクリティカル（critPellets。plan/design-k.md 2.2 節）も同じ
function withoutHits(
  logs: readonly (ShotLog | null)[],
): (Omit<ShotLog, 'hits' | 'coreHits' | 'critHits' | 'critPellets' | 'pelletHits'> | null)[] {
  return logs.map((log) => {
    if (log === null) return null;
    const {
      hits: _hits,
      coreHits: _coreHits,
      critHits: _critHits,
      critPellets: _critPellets,
      pelletHits: _pelletHits,
      ...rest
    } = log;
    return rest;
  });
}

/**
 * マナの定義の S2 を、常時のゲージ速度だけにしたもの（2 段目の段 1 より前の書き方。マターシグマを常時パッシブにし、射撃に効く効果
 * （チャージ時間▼）と、フルバーストの開始・終わりの効果は外す）。S1 の通常攻撃 10 発ごとの回復（即時効果。C-0570）も外す。
 * 常時のゲージ速度の受け渡しを確かめる用
 */
function manaWithoutFiring() {
  const def = loadDefinition(290);
  const skill1 = def.skills.skill1;
  expect(skill1.effects[1]).toMatchObject({ kind: 'heal' });
  const skill2 = def.skills.skill2;
  expect(skill2.effects[0]).toMatchObject({
    kind: 'state',
    buffType: 'buff',
    state: 'metalSigma',
    trigger: 'battleStart',
  });
  const effects: SkillEffect[] = [{ kind: 'passive', target: 'self', stat: 'burstGaugeSpeed', ref: 1 }];
  return {
    ...def,
    skills: {
      ...def.skills,
      skill1: { ...skill1, effects: skill1.effects.filter((e) => e.kind !== 'heal') },
      skill2: { ...skill2, effects },
    },
  };
}

describe('runFirstPass: degeneration (1.3)', () => {
  const teams: number[][] = [
    [291, 20, 10],
    [291, 20, 870],
    [93, 20],
    [822, 20, 231],
    [60, 20, 290],
    [82, 330, 191],
  ];

  it.each(teams)('matches planShots + planDynamicSchedule without firing / instant effects (%s)', (...ids) => {
    const characters = ids.map(characterOf);
    // 射撃に効く効果の無い定義（またはなし）。常時のゲージ速度（マナ S2）は入れて、時刻表の受け渡しも確かめる。
    // マナ S2 のチャージ時間▼（C-0267。射撃に効く）は外す
    const slots = characters.map((c) => slotOf(c, c.resourceId === 290 ? manaWithoutFiring() : null));
    for (const controlledSlot of [null, 1]) {
      const pass = runFirstPass(slots, { frames: FRAMES, burst: true, controlledSlot });
      const shots = planShots(
        characters.map((character) => ({ character })),
        FRAMES,
      );
      const gaugeSpeed = resolvePassiveStates(slots).map((s) => s?.buffs.burstGaugeSpeed ?? 0);
      const schedule = planDynamicSchedule(
        characters.map((character) => ({ character })),
        FRAMES,
        undefined,
        undefined,
        controlledSlot,
        { shots, gaugeSpeed },
      );
      expect(withoutHits(pass.shots)).toEqual(shots);
      expect(pass.schedule).toEqual(schedule);
      expect(pass.instants).toEqual([]);
    }
  });

  it('keeps the fixed cycle and the no-burst case', () => {
    const characters = [291, 20, 10].map(characterOf);
    const slots = characters.map((c) => slotOf(c));
    const fixed = runFirstPass(slots, { frames: FRAMES, burst: true, burstModel: 'fixed' });
    expect(fixed.schedule).toEqual(
      planFixedCycle(
        characters.map((c) => ({ burstStep: c.burstStep, ...burstDelaysFieldOf(c) })),
        FRAMES,
      ),
    );
    const none = runFirstPass(slots, { frames: FRAMES, burst: false });
    expect(none.schedule).toBeNull();
    expect(withoutHits(none.shots)).toEqual(
      planShots(
        characters.map((character) => ({ character })),
        FRAMES,
      ),
    );
  });
});

describe('runFirstPass: firing windows (1.1)', () => {
  // SR をチャージ 0.32 秒（19f + 23f = 42f 間隔。Stage 23）・装弾数 1000（リロードなし）にすると、固定サイクルの発動フレーム 588（= 42 × 14。Stage 21-B）に撃つ
  const sr: Partial<ShotParams> = {
    maxAmmo: 1000,
    reloadTime: 1,
    rateOfFire: 60,
    endRateOfFire: 60,
    chargeTime: 0.32,
    inputType: 'UP',
  };

  it('a window opened by a burst at frame f is not seen by the shot at f, only from f + 1', () => {
    const character = synthetic(1, 'Step3', 40, sr, ['0100', '5']);
    const def = defWith(1, [
      {
        kind: 'timed',
        trigger: 'burstUse',
        target: 'self',
        buffType: 'buff',
        stat: 'chargeSpeed',
        ref: 1,
        durationRef: 2,
      },
    ]);
    // 1 発目を 42f 目に置くため、ハイドからの構えを 23f（SR の短縮なし）にしたモデルで回す（23 + 19 + 1 − 1 = 42。C-0232）
    const model = { ...DEFAULT_WEAPON_MODEL, aimInFrames: 23, srHideAimShorterFrames: 0 };
    const pass = runFirstPass([slotOf(character, def)], { frames: 800, burst: true, burstModel: 'fixed', model });
    const frames = pass.shots[0]!.frames;
    // 588 の射撃は基礎値（588 には窓が無いので 588 + 42 の待ち）。589 から窓が効いてチャージ 0f（解放遅延 23f だけ）になり、
    // 588 からの経過を持ち越して 611・634…（C-0523。経過を持ち越すので、射撃の列からは 588 に窓が見えたかを見分けられない。
    // 窓の始まりは件で見る）
    expect(frames.filter((f) => f >= 546 && f <= 700)).toEqual([546, 588, 611, 634, 657, 680]);
    expect(itemsOf(pass.history, { stat: 'chargeSpeed' })).toEqual([
      expect.objectContaining({ sourceSlotIndex: 0, start: 588, end: 800 }),
    ]);
  });

  it('a battleStart window is registered before the loop, so the first magazine is already buffed', () => {
    const character = synthetic(1, 'Step3', 40, { maxAmmo: 9, reloadTime: 1, rateOfFire: 90, endRateOfFire: 90 }, [
      '5',
      '30',
    ]);
    const def = defWith(1, [
      {
        kind: 'timed',
        trigger: 'battleStart',
        target: 'self',
        buffType: 'buff',
        stat: 'maxAmmo',
        scaling: 'flat',
        ref: 1,
        durationRef: 2,
      },
    ]);
    const pass = runFirstPass([slotOf(character, def)], { frames: 1000, burst: false });
    // 14 発撃ってからリロード（最後の弾丸は 14 発目）
    expect(pass.shots[0]!.lastShotFrames![0]).toBe(pass.shots[0]!.frames[13]);
  });

  it('registers the firing items at the fires of burst, full-burst and shot-count triggers', () => {
    const i = synthetic(1, 'Step1', 20, {}, ['45.17', '5', '30', '10']);
    const ii = synthetic(2, 'Step2', 40, {
      maxAmmo: 6,
      reloadTime: 1.5,
      rateOfFire: 60,
      endRateOfFire: 60,
      chargeTime: 1,
      inputType: 'UP',
    });
    const iii = synthetic(
      3,
      'Step3',
      40,
      { maxAmmo: 9, reloadTime: 0.5, reloadBullet: 0.33, rateOfFire: 90, endRateOfFire: 90, shotCount: 10 },
      ['5', '10', '72.18'],
    );
    const slots = [
      slotOf(
        i,
        defWith(1, [
          {
            kind: 'timed',
            trigger: { count: 'burstUse', atLeast: 1 },
            target: 'allies',
            buffType: 'buff',
            stat: 'maxAmmo',
            ref: 1,
            durationRef: 2,
          },
          {
            kind: 'timed',
            trigger: { count: 'normalShot', every: 30 },
            target: 'allies',
            buffType: 'buff',
            stat: 'reloadSpeed',
            ref: 3,
            durationRef: 4,
          },
        ]),
      ),
      slotOf(ii),
      slotOf(
        iii,
        defWith(3, [
          {
            kind: 'timed',
            trigger: 'fullBurstStart',
            target: 'allies',
            buffType: 'buff',
            stat: 'maxAmmo',
            scaling: 'flat',
            ref: 1,
            durationRef: 2,
          },
          {
            kind: 'timed',
            trigger: 'burstUse',
            target: 'self',
            buffType: 'buff',
            stat: 'maxAmmo',
            ref: 3,
            durationRef: 2,
          },
        ]),
      ),
    ];
    // 持ち主ごとの一覧編（plan/design-holder-effects.md 段 B）: 2 パス目の窓との比べに代えて、件がトリガーの発火で付くことを見る
    const pass = firstPassTimeline(slots, { frames: FRAMES, burst: true }).first;
    const activations = (slotIndex: number) =>
      pass.schedule!.activations.filter((a) => a.slotIndex === slotIndex).map((a) => a.frame);
    /** 効果（出どころの枠・番号）の件が、持ち主ごとに発火の始まりで付き、どの発火も件の中にある */
    const expectItemsAt = (source: number, effectIndex: number, holders: number[], starts: number[]) => {
      expect(starts.length).toBeGreaterThan(0);
      for (const holder of holders) {
        const items = itemsOf(pass.history, {
          kind: 'timed',
          named: false,
          sourceSlotIndex: source,
          effectIndex,
          holder,
        });
        expect(items.length).toBeGreaterThan(0);
        for (const item of items) expect(starts).toContain(item.start);
        for (const s of starts) expect(items.some((item) => item.start <= s && s < item.end)).toBe(true);
      }
    };
    expectItemsAt(0, 0, [0, 1, 2], activations(0));
    expectItemsAt(
      0,
      1,
      [0, 1, 2],
      pass.shots[0]!.frames.filter((_, k) => (k + 1) % 30 === 0).map((f) => f + 1),
    );
    expectItemsAt(
      2,
      0,
      [0, 1, 2],
      pass.schedule!.fullBurstWindows.map((w) => w.start),
    );
    expectItemsAt(2, 1, [2], activations(2));
    expect(
      itemsOf(pass.history, { kind: 'timed', named: false, sourceSlotIndex: 2, effectIndex: 1, holder: 0 }),
    ).toEqual([]);
    // 射撃の列はバフで変わっている（ドレイク型 III のフルバースト中のマガジンが長い）
    expect(pass.shots[2]!.frames).not.toEqual(planShots([{ character: iii }], FRAMES)[0]!.frames);
  });
});

describe('runFirstPass: cooldown reduction (4)', () => {
  const team = (values: string[], effects: unknown[]): TimelineSlot[] => [
    slotOf(synthetic(1, 'Step1', 20, {}, values), defWith(1, effects)),
    slotOf(synthetic(2, 'Step2', 40)),
    slotOf(synthetic(3, 'Step3', 40)),
  ];
  const liter = [
    { kind: 'cooldownReduction', trigger: { count: 'fullBurstStart', atLeast: 1 }, target: 'allies', ref: 1 },
    { kind: 'cooldownReduction', trigger: { count: 'fullBurstStart', atLeast: 2 }, target: 'allies', ref: 2 },
    { kind: 'cooldownReduction', trigger: { count: 'fullBurstStart', atLeast: 3 }, target: 'allies', ref: 3 },
  ];

  it('applies after the activation of the same frame (the III that just fired is shortened too)', () => {
    const pass = runFirstPass(team(['2.34', '2.7', '3.17'], liter), { frames: FRAMES, burst: true });
    const schedule = pass.schedule!;
    const fb = schedule.fullBurstWindows[0]!.start;
    const iii = schedule.activations.find((a) => a.startsFullBurst)!;
    // フルバーストは III の発動の 6f 後（III のタイマーの 00.00。plan/design-burst-hit-origin.md 8 節）から
    expect(fb).toBe(iii.frame + 6);
    const atFirst = schedule.cooldownReductions.filter((r) => r.frame === fb);
    expect(atFirst.map((r) => r.slotIndex)).toEqual([0, 1, 2]);
    // 2.34 秒 = gameSecondsToFrames(2.34)（切り捨て）。III は今撃ったばかり（残り 40 秒）なので、まるまる縮む
    const cut = gameSecondsToFrames(2.34);
    expect(atFirst.every((r) => r.frames === cut && r.applied === cut)).toBe(true);
  });

  it('stacks the per-count reductions in the same frame, each converted separately', () => {
    const pass = runFirstPass(team(['2.34', '2.7', '3.17'], liter), { frames: FRAMES, burst: true });
    const schedule = pass.schedule!;
    const third = schedule.fullBurstWindows[2]!.start;
    const iii = schedule.cooldownReductions.filter((r) => r.frame === third && r.slotIndex === 2);
    const cuts = [2.34, 2.7, 3.17].map(gameSecondsToFrames);
    expect(iii.map((r) => r.frames)).toEqual(cuts);
    expect(pass.instants.filter((x) => x.frame === third && x.slotIndex === 2).map((x) => x.amount)).toEqual(cuts);
  });

  it('brings the next full burst forward (the II / III cooldowns are the bottleneck)', () => {
    const withCt = runFirstPass(team(['2.34', '2.7', '3.17'], liter), { frames: FRAMES, burst: true }).schedule!;
    const without = runFirstPass(team(['0', '0', '0'], liter), { frames: FRAMES, burst: true }).schedule!;
    const starts = (s: typeof withCt) => s.fullBurstWindows.map((w) => w.start);
    expect(starts(withCt)[0]).toBe(starts(without)[0]);
    // この編成では I（CT 20 秒）がゲージ満タンのたびに撃ち、II が明けずにチェーンが切れる（600f）のを繰り返すので、
    // 早まる量は CT 短縮の量そのものではなく、チェーンの切れ目の位相で決まる
    expect(starts(withCt)[1]!).toBeLessThan(starts(without)[1]!);
    expect(starts(withCt)[2]! - starts(withCt)[1]!).toBeLessThan(starts(without)[2]! - starts(without)[1]!);
  });

  it('never moves a finished cooldown or one into the past, and is order independent', () => {
    const units: BurstUnit[] = [{ burstStep: 'Step1', nextStep: 'Step2', cooldownFrames: 1200 }, null];
    const state = initialBurstController(units, DEFAULT_BURST_TIMING);
    // 戦闘開始時は CT が明けている（cooldownEnd = 0）
    reduceCooldown(state, 0, 141, 50, 0);
    expect(state.cooldownEnd[0]).toBe(0);
    expect(state.cooldownReductions[0]).toMatchObject({ applied: 0 });
    state.cooldownEnd[0] = 400;
    reduceCooldown(state, 0, 141, 300, 0);
    reduceCooldown(state, 0, 141, 300, 0);
    // 400 − 282 = 118 < 300 → 300 で止める（過去に戻さない）
    expect(state.cooldownEnd[0]).toBe(300);
    expect(state.cooldownReductions.slice(1).map((r) => r.applied)).toEqual([100, 0]);
    // 空枠は何もしない
    reduceCooldown(state, 1, 141, 300, 0);
    expect(state.cooldownReductions).toHaveLength(3);
  });

  it('does nothing on the fixed cycle and without bursts', () => {
    const fixed = runFirstPass(team(['2.34', '2.7', '3.17'], liter), {
      frames: FRAMES,
      burst: true,
      burstModel: 'fixed',
    });
    expect(fixed.schedule!.cooldownReductions).toEqual([]);
    expect(fixed.instants).toEqual([]);
  });
});

describe('runFirstPass: ammo refill', () => {
  it('uses the max ammo raised in the same frame (recording 19: 9 → 14 at the full burst start)', () => {
    const noirLike = synthetic(
      3,
      'Step3',
      40,
      { maxAmmo: 9, reloadTime: 0.23, reloadBullet: 0.33, rateOfFire: 90, endRateOfFire: 90 },
      ['5', '10', '39.88'],
    );
    const slots = [
      slotOf(synthetic(1, 'Step1', 20)),
      slotOf(synthetic(2, 'Step2', 20)),
      slotOf(
        noirLike,
        defWith(3, [
          {
            kind: 'timed',
            trigger: 'fullBurstStart',
            target: 'allies',
            buffType: 'buff',
            stat: 'maxAmmo',
            scaling: 'flat',
            ref: 1,
            durationRef: 2,
          },
          { kind: 'ammoRefill', trigger: 'fullBurstStart', target: 'allies', ref: 3 },
        ]),
      ),
    ];
    const pass = runFirstPass(slots, { frames: FRAMES, burst: true });
    const fb = pass.schedule!.fullBurstWindows[0]!.start;
    const refills = pass.instants.filter((x) => x.frame === fb && x.effect.kind === 'ammoRefill');
    expect(refills).toHaveLength(3);
    // ノワール型: round(14 × 0.3988) = 6 を足して最大 14 で止める（四捨五入。C-0558）。AR（60 + 5 発）は round(65 × 0.3988) = 26 まで
    const byslot = (i: number) => refills.find((x) => x.slotIndex === i)!.amount;
    expect(byslot(2)).toBeGreaterThanOrEqual(0);
    expect(byslot(2)).toBeLessThanOrEqual(6);
    expect(byslot(0)).toBeLessThanOrEqual(26);
  });
});

// 1 パス目も件の始まりから見る（plan/design-explosive-round-lead.md 5.2 節の案 1）: leadFrames の付与の発が渡したものと同じになるまで回し直す
describe('settleLeadShots（leadFrames の回し直し）', () => {
  it('returns the result of the first pass whose lead shots match the ones given', () => {
    const given: string[] = [];
    const result = settleLeadShots((known) => {
      given.push(JSON.stringify(known));
      // 2 回目に、1 回目の発が渡ってきて揃う
      return given.length === 1 ? { result: null, leadShots: { a: [10] } } : { result: 'ok', leadShots: known };
    });
    expect(result).toBe('ok');
    expect(given).toEqual(['{}', '{"a":[10]}']);
  });

  it('throws when the lead shots do not settle in 4 passes', () => {
    let passes = 0;
    expect(() => settleLeadShots(() => ({ result: null, leadShots: { a: [passes++] } }))).toThrow(
      'the shots of the grants with leadFrames did not settle in 4 passes',
    );
    expect(passes).toBe(4);
  });
});
