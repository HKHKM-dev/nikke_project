// Stage 10: 射手の射撃に効くバフと、1 回分ずつの分割リロード（plan/design-stage10.md 3 節・8.2 節）。
// 退化（基礎値で Stage 9 と 1 フレームも変わらない）は、Stage 9 の stepShooter をこのファイルに凍結した写しと全キャラで比べる。
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../../__tests__/fixtures.ts';
import {
  ACC_EPSILON,
  computeCadence,
  firstShotFrames as stage9FirstShotFrames,
  fullReloadFrames,
  rateAfterShots,
  uncappedRateAfterShots,
  reloadChunks,
  reloadFirstShotFrames,
  reloadStartOffset,
} from '../../cadence.ts';
import type { CharacterData, ShotParams } from '../../../types.ts';
import {
  DEFAULT_WEAPON_MODEL,
  MAX_RPM,
  chargeSecondsToFrames,
  isChargeWeapon,
  reloadSecondsToFrames,
  type WeaponModel,
} from '../../../weapons.ts';
import { ZERO_FIRING_BUFFS, effectiveMaxAmmo, firingParams, stanceFrames, type FiringBuffs } from '../firing.ts';
import { initialShooter, refillAmmo, shotFramesUpTo, stepShooter } from '../shooter.ts';

const CHARACTERS_DIR = new URL('../../../../data/characters/', import.meta.url);
const characters: CharacterData[] = readdirSync(CHARACTERS_DIR)
  .filter((f) => /^\d+\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(new URL(f, CHARACTERS_DIR), 'utf8')) as CharacterData);

/**
 * Stage 9 の stepShooter の写し（リロードを「回数 × 時間」の 1 つの待ちにしていた版）。退化の基準として凍結する。
 * Stage 21-C3 で意図して変えた 2 点（rpm の蓄積はゲーム内の時計 = MAX_RPM の値と誤差の幅、リロード明けの 1 発目の遅れ）と、
 * Stage 23・24 で変えた 2 点（チャージの秒はゲーム内の時計 = chargeSecondsToFrames、リロードの秒はゲーム内の時計 = reloadSecondsToFrames）と、
 * 分割リロードの込めない 1 段と段の切り上げ（C-0154）と、全弾リロードを 1 回ごとに丸める形（fullReloadFrames。
 * plan/design-reload-rounding.md 案 E）と、蓄積の余りを時間で持ち越す形（V-0912。plan/design-mg-spinup-carry.md）だけ写しにも入れた
 */
function stage9ShotFrames(shot: ShotParams, frames: number, model: WeaponModel = DEFAULT_WEAPON_MODEL): number[] {
  const state = {
    ammo: shot.maxAmmo,
    shotsInMagazine: 0,
    wait: stage9FirstShotFrames(shot, model),
    acc: 0,
    reloading: false,
  };
  const fired: number[] = [];
  for (let f = 0; f < frames; f++) {
    if (state.wait > 0) {
      state.wait -= 1;
      continue;
    }
    if (state.reloading) {
      state.reloading = false;
      state.ammo = shot.maxAmmo;
      state.shotsInMagazine = 0;
      state.acc = 0;
    }
    const charge = isChargeWeapon(shot);
    // 1 フレームに足す蓄積は 1 発分まで、たまった分をこのフレームにすべて撃ち、余りは頭打ちの前のレートで持ち越す
    // （plan/design-mg-two-shots-frame.md 2 節）
    const before = state.shotsInMagazine;
    if (state.shotsInMagazine > 0 && !charge) {
      state.acc += rateAfterShots(shot, state.shotsInMagazine) / MAX_RPM;
      if (state.acc < 1 - ACC_EPSILON) continue;
    }
    do {
      if (state.shotsInMagazine > 0 && !charge) state.acc -= 1;
      state.shotsInMagazine += 1;
      state.ammo -= 1;
      fired.push(f);
    } while (!charge && state.ammo > 0 && state.acc >= 1 - ACC_EPSILON);
    if (state.ammo > 0 && !charge)
      state.acc *= uncappedRateAfterShots(shot, state.shotsInMagazine) / uncappedRateAfterShots(shot, before);
    if (state.ammo <= 0) {
      state.reloading = true;
      let reloadFrames: number;
      if (shot.reloadBullet < 1) {
        // C-0154: 分割リロードは、込めない 1 段 + 段の数を、それぞれ切り上げた整数で（端数は持ち越さない）
        reloadFrames = Math.ceil(reloadSecondsToFrames(shot.reloadTime) - 1e-9) * (reloadChunks(shot) + 1);
      } else {
        // 全弾リロードは 1 回ごとに丸める。リロードの始まりは最終弾の発射レートの蓄積の余りから（案 E）
        const params = firingParams(shot);
        const startOffset = reloadStartOffset(shot, model, params, state.acc, state.shotsInMagazine - 1);
        reloadFrames = fullReloadFrames(shot, model, params, startOffset);
      }
      state.wait = Math.max(0, reloadFrames + reloadFirstShotFrames(shot, model) - 1);
    } else if (charge) {
      state.wait = Math.max(0, chargeSecondsToFrames(shot.chargeTime) + model.chargeReleaseFrames - 1);
    }
  }
  return fired;
}

/** バフを 1 つのフレーム範囲だけ掛けて回す。ammo の推移も返す */
function runWithWindow(
  shot: ShotParams,
  frames: number,
  window: { start: number; end: number; buffs: FiringBuffs },
): { fired: number[]; ammo: number[]; lastShots: number[] } {
  const base = firingParams(shot);
  const buffed = firingParams(shot, window.buffs);
  const state = initialShooter(shot, DEFAULT_WEAPON_MODEL, window.start <= 0 && 0 < window.end ? buffed : base);
  const fired: number[] = [];
  const ammo: number[] = [];
  const lastShots: number[] = [];
  for (let f = 0; f < frames; f++) {
    const params = window.start <= f && f < window.end ? buffed : base;
    for (let n = stepShooter(state, shot, DEFAULT_WEAPON_MODEL, params); n > 0; n--) {
      fired.push(f);
      if (state.lastShot && n === 1) lastShots.push(f);
    }
    ammo.push(state.ammo);
  }
  return { fired, ammo, lastShots };
}

/** 連続する同じ値をまとめた列（弾数表示の読み取りと比べる） */
function distinct(values: readonly number[]): number[] {
  return values.filter((v, i) => i === 0 || v !== values[i - 1]);
}

const DRAKE: Partial<ShotParams> = {
  maxAmmo: 9,
  reloadTime: 0.5,
  reloadBullet: 0.33,
  rateOfFire: 90,
  endRateOfFire: 90,
  shotCount: 10,
};

describe('stage 10 shooter: degeneration (8.2)', () => {
  it('loads the characters', () => {
    expect(characters.length).toBeGreaterThan(0);
  });

  it('fires on exactly the Stage 9 frames for all characters over 180 s (base params)', () => {
    const mismatched: number[] = [];
    for (const c of characters) {
      const expected = stage9ShotFrames(c.shot, 10_800);
      const actual = shotFramesUpTo(c.shot, 10_800);
      if (actual.length !== expected.length || actual.some((f, i) => f !== expected[i])) mismatched.push(c.resourceId);
    }
    // 射撃姿勢維持型（sim/frame/firing.ts の stanceFrames。Stage 11 の紅蓮BS の較正表を置き換えた）は Stage 9 と違う（意図した差分。
    // plan/design-fire-stance-cadence.md）。項目を持つのは 3 体だけで、増えたら式の外挿になるので気づけるようにする。
    // V-0134: 押下チャージ型（DOWN_Charge）も、発と発の間に解放を足さないので違う（意図した差分。C-0222）
    const stance = characters.filter((c) => stanceFrames(c.shot) !== null).map((c) => c.resourceId);
    expect([...stance].sort((a, b) => a - b)).toEqual([225, 811, 851]);
    const downCharge = characters.filter((c) => c.shot.inputType === 'DOWN_Charge').map((c) => c.resourceId);
    expect(downCharge).toHaveLength(6);
    expect(mismatched).toEqual(
      characters.map((c) => c.resourceId).filter((id) => stance.includes(id) || downCharge.includes(id)),
    );
  });

  it('includes the chunked-reload weapons (reloadBullet < 1), which match too', () => {
    const chunked = characters.filter((c) => c.shot.reloadBullet < 1);
    expect(chunked.length).toBe(15);
    for (const c of chunked) {
      expect(shotFramesUpTo(c.shot, 10_800), `${c.resourceId}`).toEqual(stage9ShotFrames(c.shot, 10_800));
    }
  });

  it('matches computeCadence with base params passed explicitly', () => {
    for (const c of characters.slice(0, 40)) {
      expect(computeCadence(c.shot, DEFAULT_WEAPON_MODEL, firingParams(c.shot, ZERO_FIRING_BUFFS))).toEqual(
        computeCadence(c.shot),
      );
    }
  });
});

/** 違うスキルの最大装弾数▲▼を 1 件ずつ持つ */
const ammoBuffs = (...ratios: number[]): FiringBuffs => ({
  ...ZERO_FIRING_BUFFS,
  maxAmmoParts: ratios.map((ratio, i) => ({ source: `${i}.skill1`, ratio })),
});

describe('stage 10 shooter: firing buffs (8.2)', () => {
  it('rounds each max-ammo effect on its own, then adds the rounds (V-1016)', () => {
    expect(effectiveMaxAmmo(9, ammoBuffs(0.7218, 0.5014))).toBe(20); // 録画 0037: 9 + 6 + 5
    expect(effectiveMaxAmmo(9, { ...ZERO_FIRING_BUFFS, maxAmmoFlat: 5 })).toBe(14);
    expect(effectiveMaxAmmo(120, ammoBuffs(0.4517))).toBe(174);
    // 録画 0039: デルタ 6 + 2.71 → 9、ドレイク 9 + 4 + 6 + 5 = 24
    expect(effectiveMaxAmmo(6, ammoBuffs(0.4517))).toBe(9);
    expect(effectiveMaxAmmo(9, ammoBuffs(0.4517, 0.7218, 0.5014))).toBe(24);
    // 録画 1598: 紅蓮：神殺にリターの▲とプリバティの▼（9 + 4 − 5。比率を足してから丸めると 9）
    expect(effectiveMaxAmmo(9, ammoBuffs(0.4517, -0.5066))).toBe(8);
  });

  it('rounds the stacks of one effect as one, and an exact half up even with floating-point error', () => {
    const stacks = (n: number, ratio: number) => ({
      ...ZERO_FIRING_BUFFS,
      maxAmmoParts: Array.from({ length: n }, () => ({ source: '260.skill1', ratio })),
    });
    // 300 × −5.06% × 5 = −75.9 → −76（1 段ずつ丸めると −75）
    expect(effectiveMaxAmmo(300, stacks(5, -0.0506))).toBe(224);
    // 6 × 35% × 5 = 10.5 → 11（浮動小数の和は 10.5 より小さい）
    expect(effectiveMaxAmmo(6, stacks(5, 0.35))).toBe(17);
  });

  it('merges Overload lines of the same level only, apart from the collection item', () => {
    const lines = (...ratios: number[]) => ({
      ...ZERO_FIRING_BUFFS,
      maxAmmoParts: ratios.map((ratio, i) => ({ source: `build:overload:body:${i}`, ratio })),
    });
    // 9 × 20% = 1.8、9 × 25% = 2.25: 同じ Lv の 2 行は 4.5 → 5、違う Lv は 2 + 2
    expect(effectiveMaxAmmo(9, lines(0.25, 0.25))).toBe(14);
    expect(effectiveMaxAmmo(9, lines(0.2, 0.25))).toBe(13);
    const collection = { source: 'build:collection::1', ratio: 0.25 };
    const both = { ...ZERO_FIRING_BUFFS, maxAmmoParts: [...lines(0.25).maxAmmoParts, collection] };
    expect(effectiveMaxAmmo(9, both)).toBe(13);
  });

  it('ignores max-ammo buffs on a changed weapon that ends when its magazine is empty (recording 1591)', () => {
    const base = makeCharacter(DRAKE).shot;
    const buffs = { ...ammoBuffs(0.5), maxAmmoFlat: 6 };
    const weapon = { shot: { ...base, maxAmmo: 1 } } as NonNullable<FiringBuffs['weapon']>;
    expect(firingParams(base, { ...buffs, weapon: { ...weapon, untilEmpty: true } }).maxAmmo).toBe(1);
    expect(
      firingParams(base, { ...buffs, weapon: { ...weapon, untilEmpty: true, maxAmmoBuffed: true } }).maxAmmo,
    ).toBeGreaterThan(1);
    expect(firingParams(base, { ...buffs, weapon }).maxAmmo).toBeGreaterThan(1);
  });

  it('reproduces recording 37: a max-ammo buff mid-reload keeps loading to the new max (3 → 10 → 17 → 20)', () => {
    const shot = makeCharacter(DRAKE).shot;
    // 1 マガジン目の最終弾（9 発目）は 326f（Stage 21-C3: 90 rpm はゲーム内の時計で 39〜40f ごと。Stage 22-C: 1 発目は構え 12f の後）。
    // 1 回目の 1 回分（+3）を込めた後（L + 60 の次のフレーム以降）から最大 20 にする
    const base = shotFramesUpTo(shot, 400);
    const L = base[8]!;
    expect(L).toBe(326);
    const run = runWithWindow(shot, 700, {
      start: L + 62,
      end: 10_000,
      buffs: ammoBuffs(0.7218, 0.5014),
    });
    // C-0154: 段は 0.5 秒 ÷ 0.017 = 29.4f を切り上げた 30f。込めない 1 段（L → L + 30）の後、L から +60・+90・+120・+150 に込め、
    // +150 で満タン → 24f 後に 1 発目（C-0148）。（基礎値なら +60・+90・+120 で 9 になり +144 に撃つ）
    expect(distinct(run.ammo.slice(L, L + 180))).toEqual([0, 3, 10, 17, 20, 19]);
    expect(run.ammo[L + 59]).toBe(0);
    expect(run.ammo[L + 60]).toBe(3);
    expect(run.ammo[L + 90]).toBe(10);
    expect(run.ammo[L + 120]).toBe(17);
    expect(run.ammo[L + 150]).toBe(20);
    expect(run.fired).toContain(L + 174);
  });

  it('reproduces recording 19: a reload started at max 14 finishes at max 9 once the buff ends (0 → 5 → 8 → 9)', () => {
    const shot = makeCharacter(DRAKE).shot; // 装弾数 9・0.33 の SG（ノワールと同じ形）
    const buffs = { ...ZERO_FIRING_BUFFS, maxAmmoFlat: 5 };
    // 最大 14 で撃ち切る → 1 回目（+5）の直後にバフが切れる
    const withBuff = runWithWindow(shot, 1_200, { start: 0, end: 10_000, buffs });
    const lastOfFirst = withBuff.fired[13]!;
    const run = runWithWindow(shot, 1_200, { start: 0, end: lastOfFirst + 61 + 1, buffs });
    // 段は 30f で、込めない 1 段の後に込める（C-0154）。最大 14 の 1 回分 5 → バフが切れて最大 9 の 1 回分 3 → 残り 1 発分で 9（満タン）
    // → 24f 後に撃って 8
    expect(run.ammo[lastOfFirst + 59]).toBe(0);
    expect(run.ammo[lastOfFirst + 60]).toBe(5);
    expect(run.ammo[lastOfFirst + 90]).toBe(8);
    expect(run.ammo[lastOfFirst + 120]).toBe(9);
    expect(run.fired).toContain(lastOfFirst + 144);
    expect(run.ammo[lastOfFirst + 144]).toBe(8);
    expect(run.fired.filter((f) => f > lastOfFirst + 144 && f <= lastOfFirst + 144 + 40 * 8)).toHaveLength(8); // 9 発のマガジン
  });

  // C-0154（V-0068）: 分割リロードは、込めない 1 段 + 3 段（どれも切り上げた整数）+ 24f（C-0148）。
  // 実測の最終弾 → 次の 1 発目はプロダクト23 183f・ドレイク 143f・ノワール 80f（足す長さは 23〜24f）
  it.each([
    ['プロダクト23', 0.67, 40],
    ['ドレイク', 0.5, 30],
    ['ノワール', 0.23, 14],
  ])('%s (%f s): waits one empty stage, then loads 3 stages of %i f (C-0154)', (_, reloadTime, stage) => {
    const shot = makeCharacter({ ...DRAKE, reloadTime }).shot;
    const run = runWithWindow(shot, 1_500, { start: 0, end: 0, buffs: ZERO_FIRING_BUFFS });
    const L = run.lastShots[0]!;
    expect(run.ammo[L + stage * 2 - 1]).toBe(0);
    expect(run.ammo[L + stage * 2]).toBe(3);
    expect(run.ammo[L + stage * 3]).toBe(6);
    expect(run.ammo[L + stage * 4]).toBe(9);
    const next = run.fired.find((f) => f > L)!;
    expect(next - L).toBe(stage * 4 + 24);
    // 2 マガジン目も同じ（端数を持ち越さない）
    const L2 = run.lastShots[1]!;
    expect(run.fired.find((f) => f > L2)! - L2).toBe(stage * 4 + 24);
  });

  it('does not add current ammo when the max rises, and clamps it when the max falls', () => {
    const shot = makeCharacter(DRAKE).shot;
    const run = runWithWindow(shot, 200, { start: 62, end: 162, buffs: { ...ZERO_FIRING_BUFFS, maxAmmoFlat: 5 } });
    // f12（構えの後）で 1 発撃って 8、f52 で 7。f62 に最大 14 になっても残弾は 7 のまま
    expect(run.ammo[61]).toBe(7);
    expect(run.ammo[62]).toBe(7);
    // 残弾が 9 を超えることはない（満タンからのバフでも増えない）ので削りは別に確かめる
    const state = initialShooter(
      shot,
      DEFAULT_WEAPON_MODEL,
      firingParams(shot, { ...ZERO_FIRING_BUFFS, maxAmmoFlat: 5 }),
    );
    expect(state.ammo).toBe(14);
    stepShooter(state, shot, DEFAULT_WEAPON_MODEL, firingParams(shot)); // f0（構えの間で撃たない）に最大 9 へ削る
    expect(state.ammo).toBe(9);
  });

  it('marks only the shot that empties the magazine as the last bullet, and a longer magazine delays it', () => {
    const shot = makeCharacter(DRAKE).shot;
    const base = runWithWindow(shot, 1_000, { start: 0, end: 0, buffs: ZERO_FIRING_BUFFS });
    expect(base.lastShots.length).toBeGreaterThan(1);
    for (const f of base.lastShots) expect(base.fired.indexOf(f) % 9).toBe(8);
    const buffed = runWithWindow(shot, 1_000, {
      start: 0,
      end: 10_000,
      buffs: { ...ZERO_FIRING_BUFFS, maxAmmoFlat: 5 },
    });
    expect(buffed.lastShots[0]).toBe(buffed.fired[13]);
    expect(buffed.lastShots[0]!).toBeGreaterThan(base.lastShots[0]!);
  });

  it('scales one reload chunk by (1 − reloadSpeed) and the charge by (1 − chargeSpeed) (provisional)', () => {
    const sr = makeCharacter({
      maxAmmo: 6,
      reloadTime: 2,
      rateOfFire: 60,
      endRateOfFire: 60,
      chargeTime: 1,
      inputType: 'UP',
    }).shot;
    // Stage 24: リロードは端数つき（2 秒 × 0.4909 ÷ 0.017 = 57.75f）
    expect(firingParams(sr, { ...ZERO_FIRING_BUFFS, reloadSpeed: 0.5091 }).reloadChunkFrames).toBeCloseTo(
      (2 * 0.4909) / 0.017,
      9,
    );
    // Stage 23: チャージは 0.9103 秒 ÷ 0.017 = 53.5 → 54f（C-0140）
    expect(firingParams(sr, { ...ZERO_FIRING_BUFFS, chargeSpeed: 0.0897 }).chargeFrames).toBe(54);
    // 100% 以上は 0 フレーム。チャージ武器は解放遅延 23f だけ残る（戦闘開始の 1 発目は SR の構え 11f + 満ちてから撃つまで 1f − 1。C-0232）
    expect(firingParams(sr, { ...ZERO_FIRING_BUFFS, reloadSpeed: 1.2 }).reloadChunkFrames).toBe(0);
    const instant = firingParams(sr, { ...ZERO_FIRING_BUFFS, chargeSpeed: 1 });
    expect(instant.chargeFrames).toBe(0);
    const state = initialShooter(sr, DEFAULT_WEAPON_MODEL, instant);
    const fired: number[] = [];
    for (let f = 0; f < 100; f++)
      for (let n = stepShooter(state, sr, DEFAULT_WEAPON_MODEL, instant); n > 0; n--) fired.push(f);
    expect(fired.slice(0, 3)).toEqual([11, 34, 57]);
  });

  it('with a 0-frame reload chunk, the next magazine fires no earlier than the frame after the last shot', () => {
    const ar = makeCharacter({ maxAmmo: 3, reloadTime: 1, rateOfFire: 720, endRateOfFire: 720 }).shot;
    const params = firingParams(ar, { ...ZERO_FIRING_BUFFS, reloadSpeed: 1 });
    // リロード明けの遅れ（C-0059）と戦闘開始の構え（Stage 22-C）も 0 にして、0 フレームのつなぎ目だけを見る（込め終わりの前後の長さも 0）
    const model = {
      ...DEFAULT_WEAPON_MODEL,
      reloadFirstShotFrames: 0,
      aimInFrames: 0,
      reloadCompleteExtraFrames: 0,
      reloadCompleteToShotFrames: 0,
    };
    const state = initialShooter(ar, model, params);
    const fired: number[] = [];
    for (let f = 0; f < 20; f++) for (let n = stepShooter(state, ar, model, params); n > 0; n--) fired.push(f);
    // 0・5・10 で撃ち切り、11 に次のマガジンの 1 発目（Stage 9 の Math.max(0, 0 + 0 − 1) = 0 と同じ）
    expect(fired).toEqual([0, 5, 10, 11, 16]);
  });

  it('refills ammo up to the max, and finishes a reload if the refill fills the magazine', () => {
    const shot = makeCharacter(DRAKE).shot;
    const state = initialShooter(shot);
    for (let f = 0; f <= 52; f++) stepShooter(state, shot); // f12・f52 に撃って 7（Stage 22-C: 1 発目は構え 12f の後）
    expect(state.ammo).toBe(7);
    refillAmmo(state, 5, shot);
    expect(state.ammo).toBe(9);

    const reloading = initialShooter(shot);
    while (reloading.phase !== 'reloading') stepShooter(reloading, shot, DEFAULT_WEAPON_MODEL);
    refillAmmo(reloading, 9, shot);
    expect(reloading.phase).toBe('priming');
    // SG はリロード明けの遅れ 24f（C-0148）→ 次のフレームから数えて 24 フレーム目に撃つ
    for (let f = 1; f < 24; f++) expect(stepShooter(reloading, shot), `frame ${f}`).toBe(0);
    expect(stepShooter(reloading, shot)).toBe(1);
  });
});
