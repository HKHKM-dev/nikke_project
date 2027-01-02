import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../../__tests__/fixtures.ts';
import { computeCadence } from '../../cadence.ts';
import type { ShotParams } from '../../../types.ts';
import { DEFAULT_WEAPON_MODEL } from '../../../weapons.ts';
import { ZERO_FIRING_BUFFS, chargeShotIntervalFrames, firingParams, type FiringParams } from '../firing.ts';
import {
  hideShooter,
  initialShooter,
  shotFramesUpTo,
  stepShooter,
  unhideShooter,
  weaponFreeFrameAtSwap,
} from '../shooter.ts';

const fixtures: Record<string, Partial<ShotParams>> = {
  AR: {},
  SMG: { maxAmmo: 120, rateOfFire: 1440, endRateOfFire: 1440 },
  SR: { maxAmmo: 6, reloadTime: 1.5, rateOfFire: 60, endRateOfFire: 60, chargeTime: 1, inputType: 'UP' },
  RL: { maxAmmo: 6, reloadTime: 2, rateOfFire: 60, endRateOfFire: 60, chargeTime: 1.5, inputType: 'UP' },
  MG: { maxAmmo: 300, reloadTime: 2.5, rateOfFire: 60, endRateOfFire: 3600, rateOfFireChangePerShot: 100 },
  SG: { maxAmmo: 9, reloadTime: 1.5, rateOfFire: 90, endRateOfFire: 90, shotCount: 10 },
  'SG chunked reload': { maxAmmo: 9, reloadTime: 0.6, reloadBullet: 0.34, rateOfFire: 90, endRateOfFire: 90 },
};

/**
 * cadence.ts から作った期待列: k × cycleFrames + firstShotFrames + shotFrames[i]。全弾リロードの 1 回分は 1 回ごとに丸めた整数で
 * 端数を持ち越さない（plan/design-reload-rounding.md 案 E）ので、k 番目のマガジンの始まりは周期の k 倍
 */
function expectedFrames(shot: ShotParams, magazines: number): number[] {
  const c = computeCadence(shot);
  const frames: number[] = [];
  for (let k = 0; k < magazines; k++)
    for (const f of c.shotFrames) frames.push(k * c.cycleFrames + c.firstShotFrames + f);
  return frames;
}

describe('stepShooter', () => {
  describe.each(Object.entries(fixtures))('%s', (_name, partial) => {
    const shot = makeCharacter(partial).shot;

    it('fires on exactly the frames computeCadence predicts, for 3 magazines', () => {
      const expected = expectedFrames(shot, 3);
      const last = expected[expected.length - 1]!;
      expect(shotFramesUpTo(shot, last + 1)).toEqual(expected);
    });
  });

  // Stage 21-C3: rpm はゲーム内の時計（C-0058）。SR の戦闘開始の 1 発目は構え 11f + チャージ 59f + 満ちてから撃つまで 1f − 1 = 70f（C-0232）。
  // リロードはゲーム内の時計で数え、1 回ごとに丸める（plan/design-reload-rounding.md 案 E。AR 58f・SR 89f・MG 147f）、リロード明けは 24f（C-0148）
  it('matches the absolute frames fixed in the design (AR 12…302 → 384, SR 70…480 → 651, MG 12…399 → 570)', () => {
    // Stage 22-C: チャージの無い武器は戦闘開始から構え 12f の後に撃つ
    const ar = shotFramesUpTo(makeCharacter(fixtures.AR).shot, 400);
    expect(ar.slice(0, 3)).toEqual([12, 17, 22]);
    expect(ar[59]).toBe(302);
    expect(ar[60]).toBe(384);

    const sr = shotFramesUpTo(makeCharacter(fixtures.SR).shot, 700);
    expect(sr).toEqual([70, 152, 234, 316, 398, 480, 651]);

    const mg = shotFramesUpTo(makeCharacter(fixtures.MG).shot, 600);
    expect(mg[0]).toBe(12);
    expect(mg[299]).toBe(399);
    expect(mg[300]).toBe(570);
  });

  it('consumes the initial wait before the first shot (MG: frames 0..11 wait, 12 fires)', () => {
    const shot = makeCharacter(fixtures.MG).shot;
    const state = initialShooter(shot);
    expect(state.wait).toBe(DEFAULT_WEAPON_MODEL.aimInFrames);
    for (let f = 0; f < 12; f++) expect(stepShooter(state, shot), `frame ${f}`).toBe(0);
    expect(stepShooter(state, shot)).toBe(1);
    expect(state.ammo).toBe(299);
  });

  it('honours the weapon model (chargeReleaseFrames・aimInFrames・srHideAimShorterFrames)', () => {
    const shot = makeCharacter(fixtures.SR).shot;
    // Stage 23: 1 秒チャージは 59f（C-0140）。発と発の間は chargeReleaseFrames を足した長さ
    expect(shotFramesUpTo(shot, 200, { ...DEFAULT_WEAPON_MODEL, chargeReleaseFrames: 0 })).toEqual([70, 129, 188]);
    // ハイドからの構え（aimInFrames。SR は srHideAimShorterFrames だけ短い）は戦闘開始の 1 発目だけを動かす（C-0232）
    expect(shotFramesUpTo(shot, 200, { ...DEFAULT_WEAPON_MODEL, aimInFrames: 20 })).toEqual([78, 160]);
    expect(shotFramesUpTo(shot, 200, { ...DEFAULT_WEAPON_MODEL, srHideAimShorterFrames: 0 })).toEqual([71, 153]);
  });

  // V-1087: リロードの長さが 0 なら、入力が UP の SR は 1 発ごとに満タンに戻り、最後の弾が起きない
  it.each<[string, Partial<ShotParams>, number, boolean]>([
    ['SR at 100%', fixtures.SR!, 1, true],
    ['SR at 95.51%', fixtures.SR!, 0.9551, false],
    ['press-to-charge SR', { ...fixtures.SR, inputType: 'DOWN_Charge' }, 1, false],
    ['SR that keeps its stance', { ...fixtures.SR, maintainFireStance: 0.5 }, 1, false],
    ['RL', { ...fixtures.RL, fireType: 'ProjectileDirect' }, 1, false],
  ])('refills between shots only for an UP SR with no reload time (%s)', (_name, partial, reloadSpeed, refills) => {
    const shot = makeCharacter(partial).shot;
    const params = firingParams(shot, { ...ZERO_FIRING_BUFFS, reloadSpeed });
    const state = initialShooter(shot);
    let last = false;
    let frame = 0;
    for (let shots = 0; shots < shot.maxAmmo; frame++)
      if (stepShooter(state, shot, DEFAULT_WEAPON_MODEL, params) > 0) {
        shots += 1;
        last ||= state.lastShot;
      }
    expect(last).toBe(!refills);
    if (refills) expect(state.ammo).toBe(params.maxAmmo);
  });

  it('rejects invalid shot params', () => {
    expect(() => initialShooter(makeCharacter({ maxAmmo: 0 }).shot)).toThrow(RangeError);
    expect(() => initialShooter(makeCharacter({ rateOfFire: 0 }).shot)).toThrow(RangeError);
  });
});

describe('UP charge weapons carry the charge elapsed over a mid-charge charge speed change (C-0523)', () => {
  // アリス（1.5 秒の SR）とバーストのチャージ速度▲ 80.15%（191.json の burst の effects[0]）
  const shot = makeCharacter(fixtures.SR!).shot;
  const alice = { ...shot, chargeTime: 1.5 };
  const base = firingParams(alice);
  const buffed = firingParams(alice, { ...ZERO_FIRING_BUFFS, chargeSpeed: 0.8015 });
  const slow = chargeShotIntervalFrames(base, DEFAULT_WEAPON_MODEL);
  const fast = chargeShotIntervalFrames(buffed, DEFAULT_WEAPON_MODEL);

  /** 1 発目の後、switchAt フレーム目から after に切り替えたときの、1 発目から 2 発目までのフレーム数 */
  const secondShotAfter = (before: FiringParams, after: FiringParams, switchAt: number): number => {
    const state = initialShooter(alice, DEFAULT_WEAPON_MODEL, before);
    const fired: number[] = [];
    for (let f = 0; fired.length < 2; f++) {
      const params = fired.length === 1 && f - fired[0]! >= switchAt ? after : before;
      for (let n = stepShooter(state, alice, DEFAULT_WEAPON_MODEL, params); n > 0; n--) fired.push(f);
    }
    return fired[1]! - fired[0]!;
  };

  it('shortens the wait when the buff starts mid-charge', () => {
    expect(fast).toBeLessThan(slow);
    // 切り替えが無ければ、撃った時点の待ちのまま
    expect(secondShotAfter(base, buffed, 1000)).toBe(slow);
    // 経過がまだ▲の間隔に届いていない: 届いたところで撃つ
    expect(secondShotAfter(base, buffed, fast - 10)).toBe(fast);
    // 経過がもう届いている: 切り替えのフレームに撃つ（V-0403・V-0407 の 00.00 の 1f 前の発）
    expect(secondShotAfter(base, buffed, fast + 20)).toBe(fast + 20);
  });

  it('lengthens the wait when the buff ends mid-charge (same rule as C-0541, not measured for UP)', () => {
    // ▲の間隔に届く前に切れれば、基礎の間隔まで待つ
    expect(secondShotAfter(buffed, base, fast - 10)).toBe(slow);
  });

  /** switchAt フレーム目から after に切り替えたときの、1 発目のフレーム（始まりから数える） */
  const firstShotFrom = (
    start: () => ReturnType<typeof initialShooter>,
    after: FiringParams,
    switchAt: number,
    before: FiringParams,
  ) => {
    const state = start();
    for (let f = 0; f < 1000; f++)
      if (stepShooter(state, alice, DEFAULT_WEAPON_MODEL, f >= switchAt ? after : before) > 0) return f;
    throw new Error('撃たない');
  };
  /** 最終弾を撃ち、リロードを込め終えて 1 発目を待ち始めた射手 */
  const primed = (params: FiringParams) => () => {
    const state = initialShooter(alice, DEFAULT_WEAPON_MODEL, params);
    while (state.phase !== 'priming') stepShooter(state, alice, DEFAULT_WEAPON_MODEL, params);
    return state;
  };
  /** 満タンのまま狙えない窓が明けた射手 */
  const unhidden = (params: FiringParams) => () => {
    const state = initialShooter(alice, DEFAULT_WEAPON_MODEL, params);
    unhideShooter(state, alice, 118, DEFAULT_WEAPON_MODEL, params);
    return state;
  };

  it.each([
    ['after a reload', primed],
    ['after the enemy is back in sight', unhidden],
  ])('applies the same rule to the first shot %s (V-1058)', (_name, start) => {
    const slowFirst = firstShotFrom(start(base), base, 0, base);
    const fastFirst = firstShotFrom(start(buffed), buffed, 0, buffed);
    expect(slowFirst - fastFirst).toBe(slow - fast);
    // 速くなる: 新しい待ちに届いたところで撃ち、もう過ぎていれば切り替えのフレームに撃つ
    expect(firstShotFrom(start(base), buffed, fastFirst - 10, base)).toBe(fastFirst);
    expect(firstShotFrom(start(base), buffed, fastFirst + 20, base)).toBe(fastFirst + 20);
    // 遅くなる: 新しい待ちまで溜める
    expect(firstShotFrom(start(buffed), base, fastFirst - 10, buffed)).toBe(slowFirst);
  });

  it.each([
    ['faster', base, buffed],
    ['slower', buffed, base],
  ])(
    'does not lose a change on the very frame the window ends while waiting for the first shot (%s)',
    (_name, before, after) => {
      // 込め終わりの 3f 後に窓が明ける。switchAt は明けから数える
      const firstShot = (switchAt: number) => {
        const state = primed(before)();
        for (let f = -3; f < 1000; f++) {
          const params = f >= switchAt ? after : before;
          if (f === 0) unhideShooter(state, alice, 118, DEFAULT_WEAPON_MODEL, params);
          if (stepShooter(state, alice, DEFAULT_WEAPON_MODEL, params, f < 0) > 0) return f;
        }
        throw new Error('撃たない');
      };
      expect(firstShot(0)).toBe(firstShot(1));
      expect(firstShot(-1)).toBe(firstShot(1));
    },
  );

  it('keeps the first shot of the battle on the wait decided at the start (not measured)', () => {
    const start = (params: FiringParams) => () => initialShooter(alice, DEFAULT_WEAPON_MODEL, params);
    expect(firstShotFrom(start(buffed), base, 1, buffed)).toBe(firstShotFrom(start(buffed), buffed, 0, buffed));
  });

  it('does not move the end of the reload when the charge time changes while waiting for the first shot', () => {
    // 込め終わり（reloadEndWait）までの残りは、待ちが延びても同じ
    const free = (after: FiringParams) => {
      const state = primed(buffed)();
      let f = 0;
      while (weaponFreeFrameAtSwap(state, undefined, 0, { aimOutFrames: 11 }, true) === 0) {
        stepShooter(state, alice, DEFAULT_WEAPON_MODEL, after);
        f += 1;
      }
      return f;
    };
    expect(free(buffed)).toBeGreaterThan(0);
    expect(free(base)).toBe(free(buffed));
  });

  it('counts the fire stance from the last shot, not from the re-aim, when it hides again before the first shot', () => {
    const stance: FiringParams = { ...base, stance: { frames: 60, holdFrames: 5 } };
    const state = initialShooter(alice, DEFAULT_WEAPON_MODEL, stance);
    while (stepShooter(state, alice, DEFAULT_WEAPON_MODEL, stance) === 0);
    for (let f = 0; f < 70; f++) stepShooter(state, alice, DEFAULT_WEAPON_MODEL, stance, true);
    unhideShooter(state, alice, 70, DEFAULT_WEAPON_MODEL, stance);
    hideShooter(state, alice, DEFAULT_WEAPON_MODEL, stance);
    expect(state.hideReloadStartIn).toBe(0);
  });
});
