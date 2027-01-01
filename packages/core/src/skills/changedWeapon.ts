// 使用武器の変更を解決した後の武器の型。作るのは skills/resolve/weapon.ts、読むのは計算（sim/）。
import type { ShotParams } from '../types.ts';

/**
 * 使用武器の変更（殲滅モード）で持ち替えた武器。shot は基礎の武器を写して、1 発のダメージとレートを差し替えたもの
 * （CDN に無いパラメータは仮の定数。skills/resolve/weapon.ts の changedWeaponShot）
 */
export type ChangedWeapon = {
  /** 区間の鍵・同一性の判定用（resourceId.slot.effectIndex） */
  id: string;
  /** 1 発のヒット数（shot.damage はヒット数ぶんを合計した武器倍率。表示用に残す） */
  hits: number;
  shot: ShotParams;
  /** 変更後の武器の 1 発が防御力無視ダメージか（WeaponChangeEffect.trueDamage） */
  trueDamage?: true;
  /** 変更後の武器の発が発射体の爆発を持つか（WeaponChangeEffect.projectileExplosion。発射体爆発ダメージ▲が乗る） */
  projectileExplosion?: true;
  /** 変更後の武器の発が貫通特化か（WeaponChangeEffect.pierce。貫通ダメージ▲が乗る） */
  pierce?: true;
  /**
   * 変更の窓が射手に見える最初のフレームから最初の発までの待ち
   * （WeaponChangeEffect.firstShotDelayFrames。plan/design-skill-stage11.md 2.1 節）。省略は weaponChangeShooter の待ち
   */
  firstShotDelayFrames?: number;
  /** 変更後の武器の 1 ヒット（SG は 1 ペレット）のゲージ（WeaponChangeEffect.gaugePerShot）。省略は基礎の武器の 1 発の量 */
  gaugePerShot?: number;
  /** 持ち替えから最初の発まで（WeaponChangeEffect.firstShotAfterSwapFrames） */
  firstShotAfterSwapFrames?: number;
  /** 構えたままの持ち替えで構え解除 1 回分を待たない（WeaponChangeEffect.aimedSwapNoAimOut） */
  aimedSwapNoAimOut?: true;
  /** 持ち替えを窓の始まりでなく変更の始まりにする（WeaponChangeEffect.swapAtActivation） */
  swapAtActivation?: true;
  /** 撃ち切りの最後の弾丸から基礎の武器の最初の発まで（WeaponChangeEffect.returnFirstShotFrames） */
  returnFirstShotFrames?: number;
  /** 基礎の武器を持ち替えの時の残弾で戻す（WeaponChangeEffect.returnKeepsAmmo） */
  returnKeepsAmmo?: true;
  /** 撃ち切りの最後の弾丸から、同じ枠のクールタイムの周期の発動の待ちが明けるまで（WeaponChangeEffect.returnCooldownFrames） */
  returnCooldownFrames?: number;
  /** 変更後の武器は撃っても残弾を減らさない（WeaponChangeEffect.infiniteAmmo） */
  infiniteAmmo?: true;
  /** 変更後の武器の解放の長さ（フレーム。端数あり。WeaponChangeEffect.chargeReleaseSeconds） */
  chargeReleaseFrames?: number;
  /**
   * 同: 的の表の変更後の武器の行の鍵（`<resourceId>:<スロット>`。coreHitRate.weaponChanges・bulletHitRate.weaponChanges）。どの変更も
   * 持ち、行のある変更（即着弾に替えた変更と、チャージ武器に替えた変更）は通常攻撃のコア命中率・弾丸命中率をこの行から引く
   * （行が無ければ基礎の武器の行のまま）
   */
  targetRowKey?: string;
  /** チャージ時間の固定（WeaponChangeEffect.chargeTimeFixed。plan/design-nayuta.md 2.4 節）。shot.chargeTime がチャージ速度▲を受けない */
  fixedChargeTime?: true;
  /**
   * 撃ち切りで終わる変更（WeaponChangeEffect.maxAmmoRef・maxAmmo）。変更後の武器はリロードせず、狙えない窓のハイドでも込め直さない
   * （sim/frame/shooter.ts の hideShooter。C-1427）
   */
  untilEmpty?: true;
  /** 撃ち切りの変更後の武器の装弾数に、最大装弾数の▲▼を当てる（WeaponChangeEffect.maxAmmoBuffed） */
  maxAmmoBuffed?: true;
};
