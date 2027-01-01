// スキル定義の読み込みの検査のうち、使用武器の変更（weaponChange）の読み込み。型は ../types/weapon.ts
import { isStacksCondition, type WeaponChangeEffect } from '../types.ts';
import {
  assertPositiveFinite,
  fail,
  type Json,
  parseAssumes,
  parseDuration,
  parseNamedStateId,
  parseNonNegativeInt,
  parsePositiveInt,
  parseRef,
  parseTrue,
  rejectUnknownKeys,
} from './common.ts';
import { CONDITION_KEYS_OF, parseCondition, validateBurstStep } from './condition.ts';
import { parseTrigger } from './trigger.ts';

/** 使用武器の変更 */
export function parseWeaponChangeEffect(v: Record<string, Json>, path: string): WeaponChangeEffect {
  rejectUnknownKeys(
    v,
    [
      'kind',
      'trigger',
      'damageRef',
      'hitsPerShot',
      'trueDamage',
      'projectileExplosion',
      'pierce',
      'shotCount',
      'chargeTimeSeconds',
      'chargeTimeRef',
      'chargeTimeFixed',
      'fullChargeDamage',
      'coreDamageRate',
      'chargeReleaseSeconds',
      'maxAmmoRef',
      'maxAmmo',
      'durationRef',
      'durationSeconds',
      'rateOfFire',
      'instantFire',
      'gaugePerShot',
      'fullChargeBurstEnergy',
      'delayFrames',
      'firstShotDelayFrames',
      'firstShotAfterSwapFrames',
      'aimedSwapNoAimOut',
      'swapAtActivation',
      'returnFirstShotFrames',
      'returnKeepsAmmo',
      'returnCooldownFrames',
      'infiniteAmmo',
      'maxAmmoBuffed',
      'state',
      'condition',
      'assumes',
      'claims',
    ],
    path,
  );
  // 最大装弾数（番号か即値。plan/design-eh.md 2.3 節）を書いた変更は撃ち切りで終わる（維持の欄を書かない。
  // design-true-damage-element.md 9 節）
  if (v.maxAmmoRef !== undefined && v.maxAmmo !== undefined)
    fail(`${path}.maxAmmo`, 'expected at most one of maxAmmoRef and maxAmmo');
  const untilEmpty = v.maxAmmoRef !== undefined || v.maxAmmo !== undefined;
  if (untilEmpty && (v.durationRef !== undefined || v.durationSeconds !== undefined)) {
    fail(
      path,
      'a weapon change with maxAmmoRef or maxAmmo ends when its magazine is empty; durationRef/durationSeconds are not allowed',
    );
  }
  const effect: WeaponChangeEffect = {
    kind: 'weaponChange',
    // 状態のフルスタックで起こす変更（plan/design-skill-stage11.md 2.1 節）
    trigger: parseTrigger(v.trigger, `${path}.trigger`, { fullStack: true }),
    damageRef: parseRef(v.damageRef, `${path}.damageRef`),
    ...(v.maxAmmoRef !== undefined
      ? { maxAmmoRef: parseRef(v.maxAmmoRef, `${path}.maxAmmoRef`) }
      : v.maxAmmo !== undefined
        ? { maxAmmo: parsePositiveInt(v.maxAmmo, `${path}.maxAmmo`) }
        : parseDuration(v, path)),
  };
  if (v.chargeTimeSeconds !== undefined) {
    const seconds = v.chargeTimeSeconds;
    assertPositiveFinite(seconds, `${path}.chargeTimeSeconds`);
    effect.chargeTimeSeconds = seconds;
  }
  // チャージ時間を説明文の値で書く（plan/design-maxwell-om.md 2.1 節）
  if (v.chargeTimeRef !== undefined) {
    if (effect.chargeTimeSeconds !== undefined)
      fail(`${path}.chargeTimeRef`, 'expected at most one of chargeTimeSeconds and chargeTimeRef');
    effect.chargeTimeRef = parseRef(v.chargeTimeRef, `${path}.chargeTimeRef`);
  }
  // チャージ時間の固定（チャージ速度▲を受けない。plan/design-nayuta.md 2.4 節）
  if (v.chargeTimeFixed !== undefined) {
    parseTrue(v.chargeTimeFixed, `${path}.chargeTimeFixed`);
    if (effect.chargeTimeSeconds === undefined && effect.chargeTimeRef === undefined)
      fail(`${path}.chargeTimeFixed`, 'chargeTimeFixed needs chargeTimeSeconds or chargeTimeRef');
    effect.chargeTimeFixed = true;
  }
  if (v.fullChargeDamage !== undefined) {
    const percent = v.fullChargeDamage;
    assertPositiveFinite(percent, `${path}.fullChargeDamage`);
    effect.fullChargeDamage = percent;
  }
  // 変更後の武器のコアの倍率（録画で読む即値。plan/design-eh.md 8.1 節）
  if (v.coreDamageRate !== undefined) {
    const rate = v.coreDamageRate;
    assertPositiveFinite(rate, `${path}.coreDamageRate`);
    if (rate < 1) fail(`${path}.coreDamageRate`, `expected at least 1, got ${rate}`);
    effect.coreDamageRate = rate;
  }
  if (v.chargeReleaseSeconds !== undefined) {
    const seconds = v.chargeReleaseSeconds;
    if (seconds !== 0) assertPositiveFinite(seconds, `${path}.chargeReleaseSeconds`);
    effect.chargeReleaseSeconds = seconds;
  }
  if (v.hitsPerShot !== undefined) effect.hitsPerShot = parsePositiveInt(v.hitsPerShot, `${path}.hitsPerShot`);
  // 使った段階（『バーストⅢで使用時』。plan/design-red-hood.md 2.1 節）と、自分の状態のスタック数（「過電流の段階別の効果」。
  // plan/design-maxwell-om.md 2.2 節）の条件
  if (v.condition !== undefined) {
    const condition = parseCondition(v.condition, `${path}.condition`, CONDITION_KEYS_OF.weaponChange);
    validateBurstStep(condition, effect.trigger, `${path}.condition`);
    if (condition.selfState !== undefined && !isStacksCondition(condition.selfState))
      fail(
        `${path}.condition.selfState`,
        'a weapon change can only look at a stack count (stacks, stacksRef or stacksBelow)',
      );
    effect.condition = condition;
  }
  // CDN に無い変更後の武器の形（録画で読む即値。plan/design-skill-stage11.md 2.1 節）
  if (v.rateOfFire !== undefined) effect.rateOfFire = parsePositiveInt(v.rateOfFire, `${path}.rateOfFire`);
  if (v.instantFire !== undefined) {
    parseTrue(v.instantFire, `${path}.instantFire`);
    if (
      effect.chargeTimeSeconds !== undefined ||
      effect.chargeTimeRef !== undefined ||
      effect.fullChargeDamage !== undefined
    ) {
      fail(
        `${path}.instantFire`,
        'instantFire cannot be combined with chargeTimeSeconds, chargeTimeRef or fullChargeDamage',
      );
    }
    effect.instantFire = true;
  }
  if (v.gaugePerShot !== undefined) {
    if (effect.instantFire === undefined && v.fullChargeBurstEnergy === undefined)
      fail(`${path}.gaugePerShot`, 'gaugePerShot needs instantFire or fullChargeBurstEnergy');
    effect.gaugePerShot = parsePositiveInt(v.gaugePerShot, `${path}.gaugePerShot`);
  }
  if (v.fullChargeBurstEnergy !== undefined) {
    if (v.gaugePerShot === undefined || effect.fullChargeDamage === undefined)
      fail(`${path}.fullChargeBurstEnergy`, 'fullChargeBurstEnergy needs gaugePerShot and fullChargeDamage');
    assertPositiveFinite(v.fullChargeBurstEnergy, `${path}.fullChargeBurstEnergy`);
    effect.fullChargeBurstEnergy = v.fullChargeBurstEnergy;
  }
  if (v.delayFrames !== undefined) {
    if (effect.trigger !== 'burstUse')
      fail(`${path}.delayFrames`, 'delayFrames of a weapon change needs the trigger burstUse');
    effect.delayFrames = parsePositiveInt(v.delayFrames, `${path}.delayFrames`);
  }
  if (v.firstShotDelayFrames !== undefined) {
    effect.firstShotDelayFrames = parseNonNegativeInt(v.firstShotDelayFrames, `${path}.firstShotDelayFrames`);
  }
  if (v.firstShotAfterSwapFrames !== undefined) {
    if (effect.firstShotDelayFrames !== undefined) {
      fail(`${path}.firstShotAfterSwapFrames`, 'firstShotAfterSwapFrames cannot be combined with firstShotDelayFrames');
    }
    effect.firstShotAfterSwapFrames = parseNonNegativeInt(
      v.firstShotAfterSwapFrames,
      `${path}.firstShotAfterSwapFrames`,
    );
  }
  if (v.aimedSwapNoAimOut !== undefined) {
    parseTrue(v.aimedSwapNoAimOut, `${path}.aimedSwapNoAimOut`);
    if (effect.firstShotAfterSwapFrames === undefined) {
      fail(`${path}.aimedSwapNoAimOut`, 'aimedSwapNoAimOut needs firstShotAfterSwapFrames');
    }
    effect.aimedSwapNoAimOut = true;
  }
  if (v.swapAtActivation !== undefined) {
    parseTrue(v.swapAtActivation, `${path}.swapAtActivation`);
    if (effect.firstShotAfterSwapFrames === undefined) {
      fail(`${path}.swapAtActivation`, 'swapAtActivation needs firstShotAfterSwapFrames');
    }
    effect.swapAtActivation = true;
  }
  // 撃ち切りで戻った後の基礎の武器の最初の発までの待ち（plan/design-snow-white.md 8.1 節の論点 4）
  if (v.returnFirstShotFrames !== undefined) {
    if (!untilEmpty) fail(`${path}.returnFirstShotFrames`, 'returnFirstShotFrames needs maxAmmoRef');
    effect.returnFirstShotFrames = parsePositiveInt(v.returnFirstShotFrames, `${path}.returnFirstShotFrames`);
  }
  if (v.returnKeepsAmmo !== undefined) {
    parseTrue(v.returnKeepsAmmo, `${path}.returnKeepsAmmo`);
    if (effect.returnFirstShotFrames === undefined)
      fail(`${path}.returnKeepsAmmo`, 'returnKeepsAmmo needs returnFirstShotFrames');
    effect.returnKeepsAmmo = true;
  }
  // 撃ち切りの後に、同じ枠のクールタイムの周期の発動を待たせる長さ（plan/design-snow-white.md 8.3 節の論点 7）
  if (v.returnCooldownFrames !== undefined) {
    if (!untilEmpty) fail(`${path}.returnCooldownFrames`, 'returnCooldownFrames needs maxAmmoRef');
    effect.returnCooldownFrames = parsePositiveInt(v.returnCooldownFrames, `${path}.returnCooldownFrames`);
  }

  if (v.infiniteAmmo !== undefined) {
    parseTrue(v.infiniteAmmo, `${path}.infiniteAmmo`);
    if (untilEmpty) fail(`${path}.infiniteAmmo`, 'infiniteAmmo cannot be combined with maxAmmoRef or maxAmmo');
    effect.infiniteAmmo = true;
  }
  if (v.maxAmmoBuffed !== undefined) {
    parseTrue(v.maxAmmoBuffed, `${path}.maxAmmoBuffed`);
    if (!untilEmpty) fail(`${path}.maxAmmoBuffed`, 'maxAmmoBuffed needs maxAmmoRef or maxAmmo');
    effect.maxAmmoBuffed = true;
  }
  // 追加効果「貫通特化」（pierce）も、true だけを受ける旗（plan/design-zwei.md 2.1 節）
  for (const key of ['trueDamage', 'projectileExplosion', 'pierce'] as const) {
    if (v[key] === undefined) continue;
    effect[key] = parseTrue(v[key], `${path}.${key}`);
  }
  // 持ち替えた武器の弾の数（録画で読む即値。plan/design-zwei.md 2.2 節）
  if (v.shotCount !== undefined) effect.shotCount = parsePositiveInt(v.shotCount, `${path}.shotCount`);
  // 変更の窓の間の状態（付与は parse/definition.ts の parseEntry が足す。plan/design-nayuta.md 2.5 節）
  if (v.state !== undefined) {
    if (untilEmpty)
      fail(`${path}.state`, 'state cannot be combined with maxAmmoRef or maxAmmo (the window ends on the last shot)');
    effect.state = parseNamedStateId(v.state, `${path}.state`, 'ally');
  }
  parseAssumes(v, effect, path);
  return effect;
}
