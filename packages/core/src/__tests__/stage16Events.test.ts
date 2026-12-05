// Stage 16-B: 敵の出来事（狙えない窓 = 射撃場 3 分モードの的のジャンプ）。plan/design-stage16.md 9 節。
//   1. プリセットの出来事のセットと、周期の展開・フレームの窓
//   2. 射手: ハイド中のリロード（間に合えば満タン・間に合わなければ取り消し）、撃ち直し（MG のレートは最初から、チャージはし直し）
//   3. バースト: 狙えない間はオートバーストが発動しない
//   4. 編成: 出来事なしは今と同じ、ありなら合計が下がり注記が出る
import { describe, expect, it } from 'vitest';
import { initialBurstController, stepBurstController, type BurstUnit } from '../burst/controller.ts';
import { computeCadence } from '../cadence.ts';
import { runTeam } from './runTeam.ts';
import type { EnemyEvent, EnemyInput } from '../damage.ts';
import { enemyEventsOf, expandEnemyEvents, parseEnemyPresets } from '../enemies.ts';
import { enemyEventNotes, untargetableRanges } from '../frame/events.ts';
import {
  beginHide,
  chargeProgressFrames,
  hideShooter,
  initialShooter,
  shotFramesUpTo,
  stepShooter,
  stepHide,
  unhideShooter,
} from '../frame/shooter.ts';
import { firingParams, ZERO_FIRING_BUFFS } from '../frame/firing.ts';
import { runSimulation } from '../sim/engine.ts';
import type { ChangedWeapon } from '../skills/buffs.ts';
import type { FrameRange } from '../skills/timeline.ts';
import type { SlotCondition, TeamInput, TeamSlotInput } from '../team.ts';
import type { ShotParams } from '../types.ts';
import { DEFAULT_WEAPON_MODEL, isChargeWeapon } from '../weapons.ts';
import { makeCharacter } from './fixtures.ts';
import { characterOf, ENEMY_PRESETS, fixedEnemy } from './teamHelpers.ts';
import { battleSecondsToFrames, framesToGameSeconds, gameSecondsToFrame } from '../time.ts';

describe('出来事のセット（data/enemies.json）', () => {
  it('has the 3-minute-mode jump on every shooting-range preset', () => {
    expect(ENEMY_PRESETS.eventSets.map((s) => s.id)).toEqual(['range-3min-jump']);
    for (const e of ENEMY_PRESETS.enemies.filter((p) => p.content === 'range'))
      expect(e.eventSets).toEqual(['range-3min-jump']);
    // V-0009: 5 回ともジャンプを読めた録画（0041・0046・0055・0049・0050）の、ゲーム内の秒の中央値。間隔は回ごとに並べる（C-0539）
    expect(ENEMY_PRESETS.eventSets[0]!.events).toEqual([
      { kind: 'untargetable', first: 32.35, duration: 2, every: [36.34, 39.66, 36.34, 33.17] },
    ]);
  });

  it('expands to 5 jumps in 180 game seconds, as every recording read so far (C-0552)', () => {
    const events = enemyEventsOf(ENEMY_PRESETS, ['range-3min-jump'], 180);
    expect(events.map((e) => e.start.toFixed(2))).toEqual(['32.35', '68.69', '108.35', '144.69', '177.86']);
    expect(events.every((e) => e.kind === 'untargetable')).toBe(true);
    expect(events[4]!.end).toBeCloseTo(179.86, 9);
    expect(enemyEventsOf(ENEMY_PRESETS, [], 180)).toEqual([]);
  });

  it('repeats a list of intervals in order and then keeps its last interval (Stage 21)', () => {
    expect(expandEnemyEvents([{ kind: 'untargetable', first: 10, duration: 2, every: [20, 30] }], 100)).toEqual([
      { kind: 'untargetable', start: 10, end: 12 },
      { kind: 'untargetable', start: 30, end: 32 },
      { kind: 'untargetable', start: 60, end: 62 },
      { kind: 'untargetable', start: 90, end: 92 },
    ]);
  });

  it('cuts at the battle duration and repeats only with every', () => {
    expect(expandEnemyEvents([{ kind: 'untargetable', first: 10, duration: 5 }], 60)).toEqual([
      { kind: 'untargetable', start: 10, end: 15 },
    ]);
    expect(expandEnemyEvents([{ kind: 'barrier', first: 10, duration: 5, every: 20 }], 32)).toEqual([
      { kind: 'barrier', start: 10, end: 15 },
      { kind: 'barrier', start: 30, end: 32 },
    ]);
  });

  it('rejects malformed event sets and unknown references', () => {
    const base = ENEMY_PRESETS.enemies[0]!;
    const set = ENEMY_PRESETS.eventSets[0]!;
    const parse =
      (eventSets: unknown[], enemies: unknown[] = [base]) =>
      () =>
        parseEnemyPresets({ formatVersion: 1, source: '', eventSets, enemies });
    expect(parse([])).toThrow(/unknown event set/);
    expect(parse([set, set])).toThrow(/duplicate event set/);
    expect(parse([{ ...set, events: [{ kind: 'untargetable', first: 0, duration: 3, every: 2 }] }])).toThrow(/every/);
    expect(parse([{ ...set, events: [{ kind: 'untargetable', first: 0, duration: 3, every: [5, 2] }] }])).toThrow(
      /every/,
    );
    expect(parse([{ ...set, events: [{ kind: 'untargetable', first: 0, duration: 3, every: [] }] }])).toThrow(/every/);
    expect(parse([{ ...set, events: [{ kind: 'stun', first: 0, duration: 3 }] }])).toThrow(/kind/);
    expect(parse([{ ...set, events: [] }])).toThrow(/non-empty/);
  });
});

describe('untargetableRanges', () => {
  it('rounds seconds to frames, merges overlaps, clips to the battle and ignores the other kinds', () => {
    const events: EnemyEvent[] = [
      { kind: 'untargetable', start: 2, end: 3 },
      { kind: 'invulnerable', start: 0, end: 10 },
      { kind: 'untargetable', start: 2.5, end: 4 },
      { kind: 'untargetable', start: 9, end: 20 },
    ];
    // 秒 → フレームは四捨五入（Stage 21-B: 1 フレーム 0.017 秒）
    expect(untargetableRanges(events, 600)).toEqual([
      { start: gameSecondsToFrame(2), end: gameSecondsToFrame(4) },
      { start: gameSecondsToFrame(9), end: 600 },
    ]);
    expect(untargetableRanges(undefined, 600)).toEqual([]);
  });
});

/**
 * 射手を frames フレーム回し、窓の出入りで hide / unhide を呼ぶ（frame/firstPass.ts の手順 1 と同じ順）。窓の始まりに beginHide、
 * 窓の間は毎フレーム stepHide（待ちが無ければ何もしない。plan/design-hide-reload-detect.md 案 A）
 */
function shotsWithWindow(partial: Partial<ShotParams>, window: FrameRange, frames: number): number[] {
  const shot = makeCharacter(partial).shot;
  const state = initialShooter(shot);
  const fired: number[] = [];
  for (let f = 0; f < frames; f++) {
    const blocked = window.start <= f && f < window.end;
    if (f === window.start) {
      if (beginHide(state, shot) !== null) fired.push(f);
    } else if (blocked && stepHide(state, shot) !== null) fired.push(f);
    if (f === window.end) unhideShooter(state, shot, window.end - window.start);
    for (let n = stepShooter(state, shot, DEFAULT_WEAPON_MODEL, undefined, blocked); n > 0; n--) fired.push(f);
  }
  return fired;
}

describe('射手（ハイドとリロード）', () => {
  it('AR (reload 1 s < 2 s jump): reloads while hiding and resumes with a full magazine at the end of the window', () => {
    // 12…107 で 20 発（構え 12f の後から。Stage 21-C3 で 4〜5f 刻み。窓の始まり 100 から D（108）の前までも撃つ。
    // plan/design-hide-reload-detect.md 10 節）→ 108 でハイドしてリロード（満タンとリロード明けの遅れは窓の中）→ 220 の明けから
    // 構え 12f の 232 で撃ち直し（Stage 22-C）、60 発を 522 まで撃って、リロード 58f（1 回ごとに丸める。plan/design-reload-rounding.md
    // 案 E）+ 24f の 604 に次のマガジン
    const ar = computeCadence(makeCharacter({}).shot).shotFrames;
    const fired = shotsWithWindow({}, { start: 100, end: 220 }, 700);
    const detect = 100 + DEFAULT_WEAPON_MODEL.hideDetectFrames;
    const before = ar.map((f) => 12 + f).filter((f) => f < detect);
    expect(before).toHaveLength(20);
    expect(before.filter((f) => f >= 100)).toHaveLength(2);
    expect(fired).toEqual([...before, ...ar.map((f) => 232 + f), ...ar.map((f) => 604 + f).filter((f) => f < 700)]);
  });

  it('MG (reload 2.5 s > 2 s jump): the reload is cancelled and the spin-up starts over', () => {
    const mg: Partial<ShotParams> = {
      maxAmmo: 300,
      reloadTime: 2.5,
      rateOfFire: 60,
      endRateOfFire: 3600,
      rateOfFireChangePerShot: 100,
      rateOfFireResetTime: 1,
    };
    const fired = shotsWithWindow(mg, { start: 200, end: 320 }, 1200);
    // 窓の始まり 200 から D（208）の前までは撃ち続ける（plan/design-hide-reload-detect.md 10 節）
    const detect = 200 + DEFAULT_WEAPON_MODEL.hideDetectFrames;
    const before = fired.filter((f) => f < detect);
    const after = fired.filter((f) => f >= 320);
    expect(before.filter((f) => f >= 200).length).toBeGreaterThan(0);
    expect(fired.some((f) => f >= detect && f < 320)).toBe(false);
    // 明けから構え 12f の後に撃つ（Stage 22-C。C-0114 の MG は明けから 11f）
    expect(after[0]).toBe(332);
    // 撃ち直しの間隔は戦闘開始のマガジンの間隔と同じ（スピンアップを最初から）
    const gaps = (xs: number[]) => xs.slice(1, 11).map((x, i) => x - xs[i]!);
    expect(gaps(after)).toEqual(gaps(fired));
    // 込め直しは取り消されたので、残弾（300 − 窓の前の発数）を撃ち切るまでリロードが挟まらない
    const magazine = after.findIndex((f, i) => i > 0 && f - after[i - 1]! > 100);
    expect(magazine).toBe(300 - before.length);
  });

  it('SR: reloads while hiding, then charges again from the end of the window (charge does not progress while hidden)', () => {
    const sr: Partial<ShotParams> = {
      maxAmmo: 6,
      reloadTime: 1.5,
      rateOfFire: 60,
      endRateOfFire: 60,
      chargeTime: 1,
      inputType: 'UP',
    };
    // 70 で 1 発（残弾 5）→ 100 で窓（2 発目のチャージの途中）→ D（108）の 1f 後の 109 に部分チャージで撃ち（残弾 4）、108 から数えて
    // リロード（208 で満タン。plan/design-hide-reload-detect.md 案 A）→ 220 から構えてチャージして 290 に 1 発目、以後 82f ごとに 6 発
    // （戦闘開始と窓の明けの 1 発目は、SR は構え 11f + チャージ 59f + 満ちてから撃つまで 1f − 1 = 70f。C-0537・C-0232）
    const fired = shotsWithWindow(sr, { start: 100, end: 220 }, 800);
    expect(fired).toEqual([70, 100 + DEFAULT_WEAPON_MODEL.hideDetectFrames + 1, 290, 372, 454, 536, 618, 700]);
  });

  it('SR: after an empty-magazine reload that finishes in the window, fires at the later of the end + 70f and the usual time (C-0537)', () => {
    // 1 発のマガジン: 70 で撃って弾切れ → リロードの完了から 82f（モデルの分け方）で次の発。ゲームの完了はモデルの完了より遅く、
    // 完了から待ちからの 1 発目（70f）で撃つので、完了が窓の終わりの 12f より前なら明けから 70f、近ければふだんの時刻のまま（V-0135）
    const sr: Partial<ShotParams> = {
      maxAmmo: 1,
      reloadTime: 1.5,
      rateOfFire: 60,
      endRateOfFire: 60,
      chargeTime: 1,
      inputType: 'UP',
    };
    const usual = shotsWithWindow(sr, { start: 1000, end: 1001 }, 300)[1]!;
    const reloadEnd = usual - 82;
    // 完了が窓の終わりの 5f 前: 明けから 70f より、ふだんの時刻のほうが遅い
    expect(shotsWithWindow(sr, { start: 100, end: reloadEnd + 5 }, 400)[1]).toBe(usual);
    // 完了が窓の終わりの 40f 前: 明けから 70f
    expect(shotsWithWindow(sr, { start: 100, end: reloadEnd + 40 }, 400)[1]).toBe(reloadEnd + 40 + 70);
  });

  // C-0828（plan/design-hide-reload.md）: ハイド中のリロードは、バーが満ちる（リロードの秒 + 12f。C-0135）前に明けると取り消す。
  // plan/design-hide-reload-detect.md 案 A: 窓の始まりにチャージが満ちていればその場で撃ってリロードし、ほかは D（8f）から。
  // チャージの途中なら D の H 後に部分チャージで撃ち、射撃姿勢維持型はその発の姿勢の終わりから。窓はマガジンの途中から 118f。
  // startOf は窓の無い列（usual）から窓の始まりを決める。gap を書くと、それより長い間をリロードとみる
  const remainingAfter = (
    shot: ShotParams,
    startOf: (usual: number[]) => number = (usual) => usual[2]! + 30,
    gap?: number,
  ): { before: number; after: number; inWindow: number[] } => {
    const usual = shotFramesUpTo(shot, 2000);
    const start = startOf(usual);
    const fired = shotsWithWindow(shot, { start, end: start + 118 }, start + 2000);
    const after = fired.filter((f) => f >= start + 118);
    // 明けの後、リロード（窓の無い列の、いちばん短い間といちばん長い間の中間を超える間）までに撃った数
    const gaps = usual.slice(1, 20).map((f, i) => f - usual[i]!);
    const threshold = gap ?? (Math.min(...gaps) + Math.max(...gaps)) / 2;
    const reload = after.findIndex((f, i) => i > 0 && f - after[i - 1]! > threshold);
    // 窓の中の発（窓の始まりのフルチャージの発・部分チャージの発）は、ジャンプの前に数える
    const inWindow = fired.filter((f) => f >= start && f < start + 118).map((f) => f - start);
    return { before: fired.filter((f) => f < start + 118).length, after: reload, inWindow };
  };
  const shotOf = (rid: number): ShotParams => characterOf(rid).shot;
  // 3 発目と 4 発目の間の、4 発目の 20f 前（チャージの途中）
  const midCharge = (usual: number[]): number => usual[3]! - 20;

  it('C-0817: a 2 s reload does not finish in a 2 s window; the rest of the magazine is fired after it (Vesti: TU, DOWN_Charge)', () => {
    // 0815・0816: マガジン 8 発のうち 4 発の後のジャンプで、明けの後に残りの 4 発を撃ってからリロード（0815-11・0816-08）
    const { before, after } = remainingAfter(shotOf(94));
    expect(before).toBe(3);
    expect(after).toBe(8 - before);
  });

  it('a fire-stance weapon fires the partial shot D + H into the window and reloads from the end of its stance, so A2 does not finish', () => {
    // A2（H 24f・⌈S⌉ 50f）: 窓の始まりの 8 + 24f 後に部分チャージで撃ち、その 26f 後からリロード（0864-03・0865-03。V-0610）。
    // 明けの後に残りを撃ってからリロード（0864-01・0865-01）
    // 4 発目の 40f 前（チャージの途中。満ちてから撃つまでの 24f より前）に窓が始まる
    const { before, after, inWindow } = remainingAfter(shotOf(811), (usual) => usual[3]! - 40);
    expect(inWindow).toEqual([DEFAULT_WEAPON_MODEL.hideDetectFrames + 24]);
    expect(before).toBe(4);
    expect(after).toBe(6 - before);
  });

  it('logs where the hide reload starts: D for non-stance weapons, the end of the stance for fire-stance ones (C-0842・C-0844)', () => {
    // 窓の始まりからの、ハイド中のリロードの始まり（RELOADING のバーの 0 の点）。射撃姿勢維持型でない武器は D、射撃姿勢維持型は
    // D + H の部分チャージの発の ⌈S⌉ − H 後（= D + ⌈S⌉。レイヴン 49f・紅蓮：ブラックシャドウ 14f）
    const D = DEFAULT_WEAPON_MODEL.hideDetectFrames;
    const startOf = (rid: number, before: number): number => {
      const shot = shotOf(rid);
      const start = shotFramesUpTo(shot, 2000)[3]! - before;
      const events: EnemyEvent[] = [
        { kind: 'untargetable', start: framesToGameSeconds(start), end: framesToGameSeconds(start + 118) },
      ];
      const sim = runSimulation({
        slots: [
          {
            character: characterOf(rid),
            growth: { level: 1, grade: 0, core: 0 },
            condition: { coreHitRate: 1, distanceBonus: false },
          },
        ],
        enemy: { defence: 100, element: null, hasCore: true, events },
        durationSeconds: 60,
        burst: false,
      });
      const window = sim.untargetable[0]!;
      return sim.shots[0]!.hideReloadStarts!.find((f) => f >= window.start - 1 && f < window.end)! - window.start;
    };
    expect(startOf(172, 30)).toBe(D);
    expect(startOf(851, 40)).toBe(D + 49);
    expect(startOf(225, 10)).toBe(D + 14);
  });

  it('values the partial shot at D, whatever the hold (design 9)', () => {
    // plan/design-hide-reload-detect.md 9 節: H によらず D（窓の始まりの約 8f 後）の時点の進み。満ちてから撃つまでの間の分は乗らない
    const progressOf = (rid: number, before: number): { atStart: number; shot: number; frames: number } => {
      const shot = shotOf(rid);
      const params = firingParams(shot);
      const state = initialShooter(shot);
      const start = shotFramesUpTo(shot, 2000)[3]! - before;
      for (let f = 0; f < start; f++) stepShooter(state, shot);
      const atStart = chargeProgressFrames(state, params, DEFAULT_WEAPON_MODEL) / params.chargeFrames;
      expect(beginHide(state, shot)).toBeNull();
      stepShooter(state, shot, DEFAULT_WEAPON_MODEL, undefined, true);
      for (let f = start + 1; f < start + 60; f++) {
        const p = stepHide(state, shot);
        if (p !== null) return { atStart, shot: p, frames: f - start };
        stepShooter(state, shot, DEFAULT_WEAPON_MODEL, undefined, true);
      }
      throw new Error('部分チャージの発が無い');
    };
    const a2 = progressOf(811, 40);
    expect(a2.frames).toBe(DEFAULT_WEAPON_MODEL.hideDetectFrames + 24);
    expect(a2.shot).toBeCloseTo(a2.atStart + DEFAULT_WEAPON_MODEL.hideDetectFrames / 59, 12);
    const delta = progressOf(20, 30);
    expect(delta.frames).toBe(DEFAULT_WEAPON_MODEL.hideDetectFrames + 1);
    expect(delta.shot).toBeCloseTo(delta.atStart + DEFAULT_WEAPON_MODEL.hideDetectFrames / 59, 12);
  });

  it('an UP-charge weapon without the fire stance reloads from D and still finishes a 1.5 s reload (Delta in 0224)', () => {
    // デルタ（SR・1.5 秒）: チャージの途中で窓に入ると D の 1f 後に部分チャージで撃ち、D から 88 + 12f で、118f の窓の中で満ちる（0224-08）
    const { before, after, inWindow } = remainingAfter(shotOf(20), midCharge);
    expect(inWindow).toEqual([DEFAULT_WEAPON_MODEL.hideDetectFrames + 1]);
    expect(before).toBe(4);
    expect(after).toBe(6);
  });

  it('Admi (1.73 s): does not finish when the window comes mid-charge, but finishes when it comes on a full-charge shot (0862・0863)', () => {
    // チャージの途中: D から 101.8 + 12f は窓（D の後 110f）に収まらない（0862-01・0863-01 の 1 回目）
    const mid = remainingAfter(shotOf(172), midCharge);
    expect(mid.before).toBe(4);
    expect(mid.after).toBe(6 - mid.before);
    // 窓の始まりに撃つはずだった（チャージが満ちていた）: その場で撃ち、その発からリロードして窓の中で満ちる（0863-01 の 4 回目）
    const onShot = remainingAfter(shotOf(172), (usual) => usual[3]!);
    expect(onShot.inWindow).toEqual([0]);
    expect(onShot.after).toBe(6);
  });

  it('C-0959: a 1.67 s reload does not finish even in a 118f window; the hide reload rounds the reload up (Mihara, design 10)', () => {
    // ミハラ（AR・60 発・1.67 秒 = 98.24f）: D から ⌈98.24⌉ + 12 = 111f は、118f の窓（D の後 110f）に収まらない。切り捨ての 98f
    // なら明けの 1f 前に満ちていた（0469-15・0470-15・0727-21・0728-22）
    // AR の発と発の間は 4・5f で、remainingAfter の閾値（いちばん短い間と長い間の中間）では数えられないので、30f より長い間で切る
    const { before, after } = remainingAfter(shotOf(161), undefined, 30);
    expect(before).toBeGreaterThan(0);
    expect(after).toBe(60 - before);
  });

  it('C-0959: a 1.5 s AR reload still finishes in a 118f window after rounding up (design 10.3)', () => {
    // リロード 1.5 秒 = 88.24f: D から ⌈88.24⌉ + 12 = 101f は、118f の窓（D の後 110f）に収まり、明けの後に満タンの 60 発を撃つ
    expect(remainingAfter({ ...shotOf(161), reloadTime: 1.5 }, undefined, 30).after).toBe(60);
  });

  it('C-0958: InstantBox aims 6f longer at the end of the window too (V-0675 C: not measured yet)', () => {
    // 紅蓮：神殺の AR（InstantBox）: 明けの構えは戦闘開始と同じ 18f（C-0114 の形に乗せた。V-0675「次に撮るもの」の C）。
    // ほかの AR は 12f（220 の明けから 232。上の「AR (reload 1 s < 2 s jump)」）
    const window = { start: 100, end: 220 };
    const firstAfter = (partial: Partial<ShotParams>) =>
      shotsWithWindow(partial, window, 400).find((f) => f >= window.end)! - window.end;
    expect(firstAfter({})).toBe(DEFAULT_WEAPON_MODEL.aimInFrames);
    expect(firstAfter({ fireType: 'InstantBox' })).toBe(
      DEFAULT_WEAPON_MODEL.aimInFrames + DEFAULT_WEAPON_MODEL.instantBoxAimLongerFrames,
    );
  });

  it('C-0817: a short reload still finishes in the window (reload 1.6 s + 12f < 118f; the magazine is full after it)', () => {
    const shot: ShotParams = { ...shotOf(94), reloadTime: 1.6 };
    const { after } = remainingAfter(shot);
    expect(after).toBe(8);
  });

  it('does nothing when the magazine is full or already empty (the ordinary reload continues)', () => {
    const shot = makeCharacter({}).shot;
    const full = initialShooter(shot);
    hideShooter(full, shot);
    expect(full.phase).toBe('ready');
    expect(full.hideReload).toBeUndefined();
  });

  it('C-1427: does not reload a changed weapon that ends when its magazine is empty (any character)', () => {
    // 撃ち切りで終わる変更後の武器（untilEmpty）は、残弾が減っていても窓で込め直さない。同じ武器で untilEmpty が無ければ込め直す
    const base = makeCharacter({}).shot;
    const changed: ChangedWeapon = { id: 'test.0.0', hits: 1, shot: { ...base, maxAmmo: 6 } };
    const hidden = (weapon: ChangedWeapon) => {
      const params = firingParams(base, { ...ZERO_FIRING_BUFFS, weapon });
      const state = initialShooter(weapon.shot, DEFAULT_WEAPON_MODEL, params);
      state.ammo = 3;
      hideShooter(state, weapon.shot, DEFAULT_WEAPON_MODEL, params);
      return state;
    };
    const kept = hidden({ ...changed, untilEmpty: true });
    expect(kept.hideReload).toBeUndefined();
    expect(kept.phase).toBe('ready');
    expect(kept.ammo).toBe(3);
    const reloaded = hidden(changed);
    expect(reloaded.hideReload).toBe(true);
    expect(reloaded.phase).not.toBe('ready');
  });
});

describe('バースト（狙えない間はオートバーストが発動しない）', () => {
  const unit = (burstStep: 'Step1' | 'Step2' | 'Step3'): BurstUnit => ({
    burstStep,
    nextStep: burstStep === 'Step3' ? 'StepFull' : 'NextStep',
    cooldownFrames: 2400,
  });

  it('holds the chain until the window ends, then fires I → II → III at the usual intervals', () => {
    const state = initialBurstController([unit('Step1'), unit('Step2'), unit('Step3')]);
    for (let f = 0; f < 400; f++) stepBurstController(state, f, f === 0 ? 1_000_000 : 0, f < 100);
    expect(state.gaugeFullFrames).toEqual([0]);
    expect(state.activations.map((a) => [a.frame, a.slotIndex])).toEqual([
      [100, 0],
      [128, 1],
      [156, 2],
    ]);
  });
});

describe('編成', () => {
  const growth = { level: 1, grade: 0, core: 0 };
  const condition: SlotCondition = { coreHitRate: 0.5, distanceBonus: true };
  const slot = (
    resourceId: number,
    shot: Partial<ShotParams>,
    burstStep: 'Step1' | 'Step2' | 'Step3',
  ): TeamSlotInput => ({
    character: makeCharacter(shot, { resourceId, burstStep }),
    growth,
    condition,
  });
  const slots = [
    slot(1, {}, 'Step1'),
    slot(
      2,
      { maxAmmo: 6, reloadTime: 1.5, rateOfFire: 60, endRateOfFire: 60, chargeTime: 1, inputType: 'UP', damage: 6000 },
      'Step2',
    ),
    slot(
      3,
      {
        maxAmmo: 300,
        reloadTime: 2.5,
        rateOfFire: 60,
        endRateOfFire: 3600,
        rateOfFireChangePerShot: 100,
        rateOfFireResetTime: 1,
        damage: 500,
      },
      'Step3',
    ),
  ];
  const baseEnemy: EnemyInput = fixedEnemy({ defence: 100, element: 'Wind' });
  const input = (events?: EnemyEvent[]): TeamInput => ({
    slots,
    enemy: events === undefined ? baseEnemy : { ...baseEnemy, events },
    durationSeconds: 180,
    burst: true,
  });
  const jumps = enemyEventsOf(ENEMY_PRESETS, ['range-3min-jump'], 180);

  it('is unchanged with no events or an empty list', () => {
    const none = runTeam(input());
    expect(runTeam(input([])).totalDamage).toBe(none.totalDamage);
    expect(runSimulation(input([])).totalDamage).toBe(runSimulation(input()).totalDamage);
    expect(none.enemyEvents).toEqual([]);
    expect(none.enemyNotes).toEqual([]);
    // 一本化の段 A-2 から、1 秒ごとのダメージは画面の形（TeamResult）でも常に出る（それまでの calc は null）
    expect(none.damagePerSecond.total).toHaveLength(180);
  });

  it('stops every shot and every burst inside the jumps, in both models', () => {
    const windows = untargetableRanges(jumps, battleSecondsToFrames(180));
    expect(windows).toHaveLength(5);
    const inside = (f: number) => windows.some((w) => w.start <= f && f < w.end);
    const sim = runSimulation(input(jumps));
    // Stage 22-B: 窓の中に出るのは、窓の始まりにチャージが満ちていた発（窓の始まり）と、チャージの途中だった枠の部分チャージの発
    // （C-0109。窓の始まりの D + H 後。H はこの編成の SR で 1f。D の間に満ちていれば値はフルチャージ）だけ
    // （plan/design-hide-reload-detect.md 案 A）と、チャージの無い武器の窓の始まりから D の前までの発（同 10 節）。それ以外は撃たない
    const detect = DEFAULT_WEAPON_MODEL.hideDetectFrames;
    const allowed = (f: number) => windows.some((w) => f === w.start || f === w.start + detect + 1);
    const beforeDetect = (f: number) => windows.some((w) => w.start <= f && f < w.start + detect);
    for (const [i, log] of sim.shots.entries()) {
      const noCharge = !isChargeWeapon(slots[i]!.character.shot);
      expect(log!.frames.filter(inside).every((f) => allowed(f) || (noCharge && beforeDetect(f)))).toBe(true);
      for (const p of log!.partialShots ?? []) expect(allowed(p.frame)).toBe(true);
    }
    expect(sim.schedule!.activations.some((a) => inside(a.frame))).toBe(false);
    expect(sim.untargetable).toEqual(windows);
  });

  it('lowers the total and notes the untargetable windows', () => {
    const calc = runTeam(input(jumps));
    expect(calc.totalDamage).toBeLessThan(runTeam(input()).totalDamage);
    expect(calc.enemyEvents).toEqual(jumps);
    expect(calc.enemyNotes.map((n) => n.code)).toEqual(['enemy-untargetable']);
  });

  it('adds up the per-second damage to the sim total, with nothing inside the jumps', () => {
    const sim = runSimulation(input(jumps));
    const { total, slots: perSlot } = sim.damagePerSecond;
    expect(total).toHaveLength(180);
    expect(total.reduce((a, b) => a + b, 0)).toBeCloseTo(sim.totalDamage, 0);
    expect(perSlot[0]!.reduce((a, b) => a + b, 0)).toBeCloseTo(sim.slots[0]!.totalDamage, 0);
    // 32.35〜34.35 秒は丸ごと狙えない（33 秒目の 1 秒ぶんは 0）
    expect(total[33]).toBe(0);
  });

  it('shows invulnerable and barrier events without changing the numbers', () => {
    const shown: EnemyEvent[] = [
      { kind: 'invulnerable', start: 10, end: 20 },
      { kind: 'barrier', start: 50, end: 60 },
    ];
    expect(runTeam(input(shown)).totalDamage).toBe(runTeam(input()).totalDamage);
    expect(enemyEventNotes(shown).map((n) => [n.level, n.code])).toEqual([
      ['unsupported', 'enemy-invulnerable'],
      ['unsupported', 'enemy-barrier'],
    ]);
  });
});
