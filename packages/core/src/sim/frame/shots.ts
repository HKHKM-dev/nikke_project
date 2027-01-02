// 各枠の射撃の列（純関数）。射撃の列の型（ShotLog）、バフなし（基礎値）の列を作る planShots、区間の発数を二分探索で数える
// countShotsInRanges を置く。1 パス目の列は sim/frame/firstPass.ts が作る（planShots と同じになる条件は、その冒頭）。
import type { CharacterData } from '../../types.ts';
import { DEFAULT_WEAPON_MODEL, isChargeWeapon, lastBulletShotsOf, type WeaponModel } from '../../weapons.ts';
import { firingParams } from './firing.ts';
import { initialShooter, sameFrameShotOf, stepShooter } from './shooter.ts';

export type ShotLog = {
  /** 発射フレーム（昇順）。1 要素 = 1 トリガー（弾薬 1 消費。SG は全ペレットで 1 つ） */
  frames: number[];
  /**
   * チャージ武器なら true。部分チャージの発（partialShots）を除いた frames が fullChargeShot の列
   */
  fullCharge: boolean;
  /**
   * 攻撃できる的がいなくなった瞬間に、チャージの途中で撃った発（frames の部分列）と、そのチャージの進み（0〜1）。
   * 省略・空は無し（C-1001）
   */
  partialShots?: PartialShot[];
  /** 残弾を 0 にした射撃のフレーム（frames の部分列。マガジンの最後の発）。省略は無し（手で作る列のため） */
  lastShotFrames?: number[];
  /**
   * 「最後の弾丸」のきっかけ（回数の種類 lastShot）になる発のフレーム（frames の部分列）。最後の弾丸の発が 1 発でない武器
   * （二丁持ち。weapons.ts の lastBulletShotsOf）だけが書き、省略は lastShotFrames と同じ
   */
  lastBulletFrames?: number[];
  /**
   * 残弾数減少で残弾が 0 になってリロードを始めた時の、その前の最後の発のフレーム（frames の部分列。昇順。V-0735）。
   * 1 パス目が書き、照合の指標のリロードの回（records/observations/metrics/firing.ts の reloadsAt）が最後の弾丸の発と同じに読む。省略は無し
   */
  drainReloadShotFrames?: number[];
  /**
   * 撃ち切りで終わる使用武器の変更が終わったフレーム
   * （最後の弾丸の発 + 1。基礎の武器に戻るフレーム。昇順。plan/design-true-damage-element.md 9 節）。1 パス目が書き、
   * 持ち主ごとの一覧（sim/effects/holders.ts）が件の終わりに使う。省略は無し
   */
  weaponChangeEnds?: number[];
  /**
   * 基礎の武器のリロードが最大装弾数まで込め終わったフレームの次のフレーム
   * （込め終わったフレームまでが「リロード完了時に解除」の窓。昇順。plan/design-cinderella-s1-charge.md 1.1 節）。
   * ハイド中のリロードの込め終わりも入る。弾丸チャージで最大に届いた
   * リロードは入れない（使い手に弾丸チャージが無い）。1 パス目が書き、持ち主ごとの一覧（sim/effects/holders.ts）が件の終わりに使う。省略は無し
   */
  reloadEnds?: number[];
  /**
   * 狙えない窓（と holdFire の区間）の間のハイド中のリロードの始まり（RELOADING のバーの 0 の点）のフレーム（昇順。C-0842・C-0844）。
   * 1 パス目が書く（sim/frame/shooter.ts の hideShooter）。照合の指標 hideReloadToWindowEnd が読む。省略は無し
   */
  hideReloadStarts?: number[];
  /**
   * 同 9.6 節: 使用武器の変更で持ち替えた武器で撃った射撃のフレーム（frames の部分列。回数トリガー weaponChangeShot の列）。
   * 1 パス目が書く。省略は無し
   */
  weaponChangeShotFrames?: number[];
  /**
   * 装弾数無限で撃った射撃のフレーム（frames の部分列。残弾を減らさないので、味方が消費した弾の合計 teamAmmo に数えない。
   * plan/design-little-mermaid.md 2.1 節）。1 パス目が書き、流し直し（sim/effects/triggers.ts の replayEvents）が読む。省略は無し
   */
  infiniteAmmoShotFrames?: number[];
  /**
   * きっかけ { chargeTick } の間隔ごとの、溜めの周期の発火のフレーム（昇順。plan/design-skill-stage14.md 2.1 節）。
   * 定義にそのきっかけを持つ枠だけ、1 パス目が溜めの進み（sim/frame/shooter.ts の chargeProgressFrames）から書く。流し直し
   * （sim/effects/triggers.ts の replayEvents）も同じ列を読む。省略は無し
   */
  chargeTicks?: { everySeconds: number; frames: number[] }[];
  /**
   * 同 2.6 節: 溜めが満ちたフレーム（きっかけ { chargeFull }。昇順）。定義にそのきっかけを持つ枠だけ、1 パス目が書く。省略は無し
   */
  chargeFullFrames?: number[];
  /**
   * フルチャージを保って、きっかけ { chargeHeld } が起きたフレーム（昇順。plan/design-manual-operation.md 7.3 節）。フルチャージを
   * 保つ計算（TeamInput.holdCharge）の操作する枠だけ、1 パス目が書く。省略は無し
   */
  chargeHeldFrames?: number[];
  /**
   * チャージしない変更後の武器（instantFire）で撃った射撃のフレーム（frames の
   * 部分列。plan/design-skill-stage11.md 2.1 節）。fullChargeShot に数えない。1 パス目が書く。省略は無し
   */
  unchargedShotFrames?: number[];
  /**
   * frames と同じ並びの、発ごとの命中の期待値と
   * コアの命中の期待値（1 パス目が書く。plan/design-ludmilla-wo.md 2.2・2.3 節）。省略は命中 1・コア 0（手で作る列・planShots の列）
   */
  hits?: number[];
  coreHits?: number[];
  /**
   * frames と同じ並びの、発ごとの命中の倍率（撃ち始めの外れ。その発の弾丸命中率 ÷ 区間の弾丸命中率。plan/design-mg-start-misses.md 3 節）。
   * 1 パス目が書き、hits・coreHits・発のゲージに掛けてある。2 パス目は通常攻撃のダメージに掛ける。省略はどの発も 1
   */
  hitWeights?: number[];
  /**
   * frames と同じ並びの、発ごとのクリティカルの命中の期待値
   * （命中の期待値 × その発の通常攻撃の会心率。1 パス目が書く。plan/design-new-chars-1029.md 5.7 節）。省略は 0
   */
  critHits?: number[];
  /**
   * frames と同じ並びの、発ごとの当たったペレットのクリティカルの期待値（当たったペレットの数 × その発の会心率。1 パス目が書く。
   * plan/design-k.md 2.2 節）。省略は 0
   */
  critPellets?: number[];
  /**
   * frames と同じ並びの、発ごとに的に当たったペレットの数（期待値か、録画で
   * 数えた入力。1 パス目が書く。plan/design-pellet-hit.md 2 節）。省略は hits
   */
  pelletHits?: number[];
};

export type PartialShot = { frame: number; progress: number };

/** fullChargeShot に数える発か（チャージ武器で、部分チャージの発でない） */
export function fullChargeFrameSet(log: ShotLog): (frame: number) => boolean {
  if (!log.fullCharge) return () => false;
  // チャージしない変更後の武器の発も除く
  const partial = new Set([...(log.partialShots ?? []).map((p) => p.frame), ...(log.unchargedShotFrames ?? [])]);
  return (frame) => !partial.has(frame);
}

/**
 * 各枠の射手を frames フレーム回し、発射フレームを記録する。空枠は null。本番の計算は呼ばない（1 パス目の射撃の列は
 * sim/frame/firstPass.ts が作る）。バフなしの列として、planDynamicSchedule と 1 パス目の比べ（sim/frame/__tests__/firstPass.test.ts）が使う
 */
export function planShots(
  slots: readonly ({ character: CharacterData } | null)[],
  frames: number,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
): (ShotLog | null)[] {
  if (!Number.isInteger(frames) || frames < 0) {
    throw new RangeError(`frames must be a non-negative integer, got ${frames}`);
  }
  return slots.map((slot) => {
    if (slot === null) return null;
    const shot = slot.character.shot;
    const params = firingParams(shot);
    const state = initialShooter(shot, model, params);
    const fired: number[] = [];
    const lastShotFrames: number[] = [];
    const bullets = lastBulletShotsOf(slot.character.weaponType, shot);
    const lastBulletFrames: number[] = [];
    for (let f = 0; f < frames; f++) {
      // 同じフレームに撃った発（MG の撃ち始めの 2 発）は、発の数だけ並べる。最後の弾丸は最後の発だけ
      const n = stepShooter(state, shot, model, params);
      for (let later = n - 1; later >= 0; later--) {
        const { lastShot, ammoAfter } = sameFrameShotOf(state, later);
        fired.push(f);
        if (lastShot) lastShotFrames.push(f);
        if (lastShot || ammoAfter < bullets) lastBulletFrames.push(f);
      }
    }
    const log: ShotLog = { frames: fired, fullCharge: isChargeWeapon(shot), lastShotFrames };
    if (bullets > 1) log.lastBulletFrames = lastBulletFrames;
    return log;
  });
}

/**
 * 射撃の列 frames（昇順）のうち、区間の列 ranges（[start, end)、昇順・重なりなし）に入る発数。
 * 区間は BuffTimeline の [0, frames) を隙間・重なりなく覆う区間から作るので、どの射撃もちょうど 1 つの区間に入る
 * （sim の 2 パス目が区間ごとに引く）
 */
export function countShotsInRanges(
  frames: readonly number[],
  ranges: readonly { start: number; end: number }[],
): number {
  let count = 0;
  for (const r of ranges) count += lowerBound(frames, r.end) - lowerBound(frames, r.start);
  return count;
}

/**
 * countShotsInRanges の、発ごとの重み weights（frames と同じ並び。省略はどの発も 1）を足した値。撃ち始めの外れの命中の倍率
 * （ShotLog.hitWeights）で、区間の当たった発の数の期待値を出す
 */
export function weightedShotsInRanges(
  frames: readonly number[],
  weights: readonly number[] | undefined,
  ranges: readonly { start: number; end: number }[],
): number {
  if (weights === undefined) return countShotsInRanges(frames, ranges);
  let sum = 0;
  for (const r of ranges) {
    const to = lowerBound(frames, r.end);
    for (let k = lowerBound(frames, r.start); k < to; k++) sum += weights[k]!;
  }
  return sum;
}

/**
 * 区間ごとに数えた発数の和 counted が、枠の射撃の列の発数 total と同じかを確かめ、違えば投げる。区間に隙間か重なりがあると、
 * 発が落ちるか二重に数えられ、ダメージが誤る（plan/design-workflow-simplification-20.md 1 節）。where は確かめた所（エラーの文に出す）
 */
export function assertEveryShotCounted(where: string, slotIndex: number, counted: number, total: number): void {
  if (counted !== total) {
    throw new Error(`${where}: slot ${slotIndex} counted ${counted} shots in its ranges, but fired ${total}`);
  }
}

/** 部分チャージの発のうち、区間の列 ranges に入るもののチャージの進み（発の順） */
export function partialShotsInRanges(
  partial: readonly PartialShot[] | undefined,
  ranges: readonly { start: number; end: number }[],
): number[] {
  if (!partial || partial.length === 0) return [];
  return partial.filter((p) => ranges.some((r) => r.start <= p.frame && p.frame < r.end)).map((p) => p.progress);
}

/** frames の中で value 以上の最初の添字 */
export function lowerBound(frames: readonly number[], value: number): number {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (frames[mid]! < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
