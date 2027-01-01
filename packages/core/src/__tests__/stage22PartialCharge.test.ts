// Stage 22-B: チャージの途中で攻撃できる的がいなくなると、その時点のチャージで撃つ（部分チャージ。C-0109、plan/design-stage22.md 3.2 節）。
import { describe, expect, it } from 'vitest';
import { partialGaugeRatio } from '../sim/burst/dynamic.ts';
import { runTeam } from './runTeam.ts';
import { firstShotFrames } from '../sim/cadence.ts';
import { computeTriggerDamage, partialChargeTriggerDamage, type EnemyEvent, type EnemyInput } from '../sim/damage.ts';
import {
  beginHide,
  initialShooter,
  partialChargeProgress,
  stepHide,
  stepShooter,
  unhideShooter,
  windowEndFirstShotFrames,
} from '../sim/frame/shooter.ts';
import type { ShotLog } from '../sim/frame/shots.ts';
import { runSimulation } from '../sim/engine.ts';
import { firingParams } from '../sim/frame/firing.ts';
import { cycleShotFrames } from '../sim/effects/cycles.ts';
import { replayEvents } from '../sim/effects/triggers.ts';
import type { SlotCondition, TeamInput } from '../team.ts';
import type { ShotParams } from '../types.ts';
import { makeCharacter } from './fixtures.ts';
import { framesToGameSeconds } from '../time.ts';
import { DEFAULT_WEAPON_MODEL } from '../weapons.ts';
import { fixedEnemy } from './teamHelpers.ts';

// SR: チャージ 1 秒（59f）・発と発の間 82f・戦闘開始から 70f（C-0232）・6 発
const SR: Partial<ShotParams> = {
  maxAmmo: 6,
  reloadTime: 1.5,
  rateOfFire: 60,
  endRateOfFire: 60,
  chargeTime: 1,
  fullChargeDamage: 2.5,
  fullChargeBurstEnergy: 2.5,
  inputType: 'UP',
  damage: 6000,
};

/** 戦闘開始から n フレーム進めた射手 */
function shooterAfter(shot: ShotParams, n: number) {
  const state = initialShooter(shot);
  for (let f = 0; f < n; f++) stepShooter(state, shot);
  return state;
}

describe('partialChargeProgress（射手）', () => {
  const shot = makeCharacter(SR).shot;

  it('fires with the charge progress (C + 1 − k) / C, where k is the wait until the next shot', () => {
    // 戦闘開始の待ちは 70f（SR の構え 11f + チャージ 59f + 満ちてから撃つまで 1f − 1。C-0232）。20f 進めると残り 50f で、
    // チャージは 10f 進んでいる
    expect(firstShotFrames(shot)).toBe(70);
    const state = shooterAfter(shot, 20);
    expect(state.wait).toBe(50);
    expect(partialChargeProgress(state, shot)).toBeCloseTo(10 / 59, 12);
  });

  it('does not fire before the charge starts (during the aim motion) or while reloading', () => {
    expect(partialChargeProgress(shooterAfter(shot, 5), shot)).toBeLessThanOrEqual(0);
    const reloading = shooterAfter(shot, 0);
    reloading.phase = 'reloading';
    expect(partialChargeProgress(reloading, shot)).toBeNull();
  });

  it('counts a shot that was due on this very frame as a full charge', () => {
    const state = shooterAfter(shot, 70);
    expect(state.wait).toBe(0);
    expect(partialChargeProgress(state, shot)).toBe(1);
    // 窓の始まりにチャージが満ちていれば、その場で撃つ（plan/design-hide-reload-detect.md 案 A）
    expect(beginHide(state, shot)).toBe(1);
    expect(state.ammo).toBe(5);
  });

  it('fires at full charge one frame later when the charge filled just before the window (H = 1。設計書 11 節)', () => {
    // 満ちたフレームに窓に入った（撃つのは次のフレーム）: 窓の始まりには撃たず、ふだんの刻みの時刻（1f 後）に撃ってハイドする
    const state = shooterAfter(shot, 69);
    expect(state.wait).toBe(1);
    expect(partialChargeProgress(state, shot)).toBe(1);
    expect(beginHide(state, shot)).toBeNull();
    expect(state.ammo).toBe(6);
    expect(stepShooter(state, shot, DEFAULT_WEAPON_MODEL, undefined, true)).toBe(0);
    expect(stepHide(state, shot)).toBe(1);
    expect(state.ammo).toBe(5);
    expect(state.hideReload).toBe(true);
    // リロードはその発から（D から数えない）
    expect(state.hideReloadStartIn).toBe(0);
  });

  it('ignores DOWN_Charge and non-charge weapons (design-stage22.md 0.4 節)', () => {
    const down = makeCharacter({ ...SR, inputType: 'DOWN_Charge' }).shot;
    expect(partialChargeProgress(shooterAfter(down, 60), down)).toBeNull();
    const ar = makeCharacter({}).shot;
    expect(partialChargeProgress(shooterAfter(ar, 3), ar)).toBeNull();
  });

  it('fires a changed weapon made DOWN_Charge from a non-charging base like an UP weapon (jumpPartialCharge。V-0840)', () => {
    const changed = makeCharacter({ ...SR, inputType: 'DOWN_Charge', jumpPartialCharge: true }).shot;
    const state = shooterAfter(changed, 60);
    const wait = state.wait;
    expect(wait).toBeGreaterThan(1);
    const params = firingParams(changed);
    expect(partialChargeProgress(state, changed)).toBeCloseTo(
      (params.chargeFrames + 1 - wait) / params.chargeFrames,
      12,
    );
    // 撃った後の溜め（chargeElapsed で数える押下チャージ型の刻み）も、1 フレームに 1 / C ずつ進み、撃つはずのフレームで 1
    const after = shooterAfter(changed, firstShotFrames(changed) + 11);
    expect(after.chargeElapsed).toBeDefined();
    const now = partialChargeProgress(after, changed)!;
    stepShooter(after, changed);
    expect(partialChargeProgress(after, changed)! - now).toBeCloseTo(1 / params.chargeFrames, 12);
    while (after.wait > 0) stepShooter(after, changed);
    expect(partialChargeProgress(after, changed)).toBe(1);
  });

  it('drops the pending wait when the window ends before D + H, without a partial-charge shot or hiding', () => {
    // チャージの途中の窓の始まりは D + H（射撃姿勢維持型でない武器の H は 1）待つ。待ちが尽きる前に明けたら、撃たずに待ちを捨てる
    const state = shooterAfter(shot, 20);
    expect(beginHide(state, shot)).toBeNull();
    const pending = DEFAULT_WEAPON_MODEL.hideDetectFrames + 1;
    expect(state.hidePending?.framesLeft).toBe(pending);
    const stopped = pending - 2;
    for (let k = 1; k < stopped; k++) expect(stepHide(state, shot)).toBeNull();
    unhideShooter(state, shot, stopped);
    expect(state.hidePending).toBeUndefined();
    expect(state.hideReload).toBeUndefined();
    expect(state.ammo).toBe(6);
    // 明けからは戦闘開始と同じ待ちでチャージし直す
    expect(state.wait).toBe(windowEndFirstShotFrames(shot));
    expect(stepHide(state, shot)).toBeNull();
  });
});

describe('部分チャージの 1 発の値とゲージ', () => {
  const character = makeCharacter(SR);
  const enemy: EnemyInput = fixedEnemy({ defence: 100 });
  const condition: SlotCondition = { coreHitRate: 1, distanceBonus: false };
  const full = computeTriggerDamage({ character, growth: { level: 1, grade: 0, core: 0 }, enemy, condition });

  it('scales the charge multiplier M to 1 + (M − 1) × p (紅蓮BS 145% / 150% → 0.967、C-0109)', () => {
    expect(full.chargeMultiplier).toBe(2.5);
    const half = partialChargeTriggerDamage(full, 0.5);
    expect(half.chargeMultiplier).toBeCloseTo(1.75, 12);
    expect(half.normal / full.normal).toBeCloseTo(1.75 / 2.5, 12);
    expect(half.perTrigger).toBeCloseTo(half.normal + full.perShot, 6);
    expect(partialChargeTriggerDamage(full, 1)).toBe(full);
    // 紅蓮BS（倍率 1.5）の表示 145% は 0.9 の進み
    const bs = { ...full, chargeMultiplier: 1.5 };
    expect(partialChargeTriggerDamage(bs, 0.9).normal / bs.normal).toBeCloseTo(1.45 / 1.5, 12);
  });

  it('scales the full-charge gauge the same way, only for the controlled slot (assumed)', () => {
    expect(partialGaugeRatio(character.shot, true, 0.5)).toBeCloseTo(1.75 / 2.5, 12);
    expect(partialGaugeRatio(character.shot, false, 0.5)).toBe(1);
    expect(partialGaugeRatio(character.shot, true, 1)).toBe(1);
  });
});

describe('回数トリガー', () => {
  const log: ShotLog = { frames: [69, 151, 200, 233], fullCharge: true, partialShots: [{ frame: 200, progress: 0.3 }] };

  it('does not count a partial-charge shot as fullChargeShot, but counts it as a shot (紅蓮BS の S1。0046-20)', () => {
    expect(cycleShotFrames(log, { count: 'fullChargeShot', every: 1 })).toEqual([69, 151, 233]);
    expect(cycleShotFrames(log, { count: 'normalShot', every: 1 })).toEqual([69, 151, 200, 233]);
    const events = replayEvents(null, [log], 300);
    const at = (f: number) => events.find((e) => e.frame === f)!.shots[0]!;
    expect(at(151).fullCharge).toBe(true);
    expect(at(200).fullCharge).toBe(false);
  });
});

describe('編成', () => {
  // 3 発目（69 + 82 × 2 = 233f）のチャージの途中（あと 30f）の 203f に窓が始まる
  const windowStart = 203;
  const events: EnemyEvent[] = [
    { kind: 'untargetable', start: framesToGameSeconds(windowStart), end: framesToGameSeconds(windowStart + 120) },
  ];
  const input: TeamInput = {
    slots: [
      {
        character: makeCharacter(SR, { resourceId: 2 }),
        growth: { level: 1, grade: 0, core: 0 },
        condition: { coreHitRate: 1, distanceBonus: false },
      },
    ],
    enemy: { defence: 100, element: null, hasCore: true, events },
    durationSeconds: 30,
    burst: false,
  };

  it('fires a partial-charge shot D + H after the start of the window, then hides and reloads', () => {
    // plan/design-hide-reload-detect.md 案 A: 窓の始まりの D（8f）後に、満ちてから撃つまで（射撃姿勢維持型でない SR は 1f）の後に撃つ。
    // 値は撃つフレームのチャージの進み（設計書 8 節）。D を 0 にした形（窓の始まりの 1f 後に撃つ）より D の分だけ進んでいる
    const sim = runSimulation(input);
    const noDetect = runSimulation({ ...input, model: { ...DEFAULT_WEAPON_MODEL, hideDetectFrames: 0 } });
    const log = sim.shots[0]!;
    const start = sim.untargetable[0]!.start;
    const at = start + DEFAULT_WEAPON_MODEL.hideDetectFrames + 1;
    expect(log.partialShots).toEqual([{ frame: at, progress: expect.any(Number) }]);
    expect(log.frames.filter((f) => f >= start && f < sim.untargetable[0]!.end)).toEqual([at]);
    expect(noDetect.shots[0]!.partialShots).toEqual([{ frame: start + 1, progress: expect.any(Number) }]);
    expect(log.partialShots![0]!.progress - noDetect.shots[0]!.partialShots![0]!.progress).toBeCloseTo(
      DEFAULT_WEAPON_MODEL.hideDetectFrames / 59,
      12,
    );
  });

  it('shows the one partial-charge shot in the screen shape, with its damage', () => {
    const c = runTeam(input).slots[0]!;
    expect(c.segments.reduce((sum, s) => sum + (s.partialCharge?.triggers ?? 0), 0)).toBe(1);
    expect(c.segments.reduce((sum, s) => sum + (s.partialCharge?.damage ?? 0), 0)).toBeGreaterThan(0);
  });
});
