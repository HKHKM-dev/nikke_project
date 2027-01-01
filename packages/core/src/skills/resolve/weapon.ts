// 使用武器の変更の解決。stat 'weapon' の持続効果として解決する。
import type { ShotParams, CharacterData } from '../../types.ts';
import { GAME_SECONDS_PER_FRAME, gameSecondsToFrames } from '../../time.ts';
import { isChargeWeapon } from '../../weapons.ts';
import { type SkillDefinition, SKILL_SLOTS, type SkillSlot } from '../types.ts';
import type { ResolvedTimedEffect } from './item.ts';
import { skillValue, durationSecondsOf } from './common.ts';
import { resolveTrigger } from './trigger.ts';
import { resolveCondition } from './condition.ts';

/**
 * 使用武器の変更で、CDN に無い変更後の武器のパラメータをどう置くか（plan/design-stage11-modernia.md 3.4 節）。
 * 変更後の武器は基礎の武器を写し、1 発のダメージを damageRef の値 × ヒット数に、レートを changeWeapon.rateOfFire（スピンアップなし）に
 * 差し替える。リロードは基礎の武器のまま。コア倍率・装弾数・ゲージの量（gaugePerShot）は、定義に書かなければ基礎の武器のまま。
 * **録画 0044 で確定**: 殲滅モードのコア 6,753 = (120,694 − 100) × 2.24% × (1 + コア 1.0 + FB 0.5)（コア倍率は基礎と同じ）、
 * 1 発目から毎フレーム 1 発（スピンアップなし・4200 rpm は 1 フレーム 1 発で止まる）。1 発に 2 ヒット（hitsPerShot）
 */
export const WEAPON_CHANGE_CORE = 'base' as const;

/**
 * 説明文に書かれた変更後の武器のパラメータ（plan/design-true-damage-element.md 9 節）。
 * 省略した欄は基礎の武器のまま
 */
export type ChangedWeaponOverrides = {
  /** チャージ時間（秒） */
  chargeTime?: number;
  /** フルチャージダメージ（倍率。3 = 300%） */
  fullChargeDamage?: number;
  /** フルチャージの発のゲージの倍率（操作キャラだけ。V-1020） */
  fullChargeBurstEnergy?: number;
  maxAmmo?: number;
  /** コアの倍率（2 = ×2.0。plan/design-eh.md 8.1 節） */
  coreDamageRate?: number;
  /** 1 発の弾の数（ペレット数。plan/design-zwei.md 2.2 節） */
  shotCount?: number;
  /** 即着弾でチャージしない武器にする（instantFire。plan/design-skill-stage11.md 2.1 節） */
  instantFire?: boolean;
  /**
   * チャージしない基礎の武器から、押下チャージ型のチャージ武器（入力 DOWN_Charge。chargeTime と
   * 組む。plan/design-nayuta.md 2.6 節）にする。発と発の間はチャージ時間だけで、
   * 持ち替えの後の最初の発だけ解放の分を足す（記憶燃焼の 106f おきの発と、持ち替えから 129f の
   * 最初の発。V-0666）。敵のジャンプの始まりには、入力が UP のチャージ武器と同じく部分チャージで撃つ（jumpPartialCharge。V-0840）。
   * チャージ時間が固定の武器（chargeTimeFixed。ナユタ・ドレイク：グレイトヴィラン）は撃たない（C-1814）。
   * フルチャージのゲージの倍率（fullChargeBurstEnergy を書かない変更）・精度・弾は基礎の武器のまま
   */
  chargeInput?: boolean;
  /** チャージ時間の固定（WeaponChangeEffect.chargeTimeFixed） */
  chargeTimeFixed?: boolean;
};

/** 変更後の武器の ShotParams（WEAPON_CHANGE_CORE と、スピンアップなし = rateOfFire と endRateOfFire を同じにする） */
export function changedWeaponShot(
  base: ShotParams,
  damageRatio: number,
  rateOfFire: number,
  hitsPerShot = 1,
  overrides: ChangedWeaponOverrides = {},
): ShotParams {
  return {
    ...base,
    damage: Math.round(damageRatio * 10000) * hitsPerShot,
    rateOfFire,
    endRateOfFire: rateOfFire,
    rateOfFireChangePerShot: 0,
    ...(overrides.chargeTime !== undefined ? { chargeTime: overrides.chargeTime } : {}),
    ...(overrides.fullChargeDamage !== undefined ? { fullChargeDamage: overrides.fullChargeDamage } : {}),
    ...(overrides.fullChargeBurstEnergy !== undefined
      ? { fullChargeBurstEnergy: overrides.fullChargeBurstEnergy }
      : {}),
    ...(overrides.maxAmmo !== undefined ? { maxAmmo: overrides.maxAmmo } : {}),
    ...(overrides.coreDamageRate !== undefined ? { coreDamageRate: overrides.coreDamageRate } : {}),
    ...(overrides.shotCount !== undefined ? { shotCount: overrides.shotCount } : {}),
    ...(overrides.chargeInput === true
      ? { inputType: 'DOWN_Charge', ...(overrides.chargeTimeFixed ? {} : { jumpPartialCharge: true }) }
      : {}),
    // 即着弾でチャージしない（チャージ時間 0・押下型・Instant。飛ぶ弾の欄は外す）
    ...(overrides.instantFire === true
      ? { chargeTime: 0, fullChargeDamage: 1, inputType: 'DOWN', fireType: 'Instant', projectile: undefined }
      : {}),
  };
}

/**
 * 枠がフルチャージの発を撃ちうるか（基礎の武器か、使用武器の変更の武器がチャージ武器。plan/design-nayuta.md 2.6 節）。
 * 1 パス目の発の記録（ShotLog.fullCharge）が見る。どの発がフルチャージかは、発の武器で決まる（sim/frame/firstPass.ts）
 */
export function firesChargeShots(def: SkillDefinition | null, character: CharacterData): boolean {
  if (isChargeWeapon(character.shot)) return true;
  // チャージしない基礎の武器は、チャージ時間を書いた使用武器の変更だけがチャージ武器になる（resolveWeaponChange の toChargeWeapon）
  return (
    def !== null &&
    SKILL_SLOTS.some((slot) => def.skills[slot].effects.some((e) => e.kind === 'weaponChange' && setsChargeTime(e)))
  );
}

/** 使用武器の変更が変更後の武器のチャージ時間を書くか（即値か説明文の値） */
function setsChargeTime(effect: { chargeTimeSeconds?: number; chargeTimeRef?: number }): boolean {
  return effect.chargeTimeSeconds !== undefined || effect.chargeTimeRef !== undefined;
}

/** 使用武器の変更を、自分に付く stat 'weapon' の持続効果に解決する */
export function resolveWeaponChange(
  effect: Extract<SkillDefinition['skills'][SkillSlot]['effects'][number], { kind: 'weaponChange' }>,
  character: CharacterData,
  slot: SkillSlot,
  level: number,
  effectIndex: number,
): ResolvedTimedEffect {
  const skill = character.skills[slot];
  // CDN に変更後のレートが無い変更は、定義の即値（rateOfFire。録画で読む。plan/design-skill-stage11.md 2.1 節）
  const cdn = slot === 'burst' ? character.burstSkill.changeWeapon : undefined;
  if (cdn != null && effect.rateOfFire !== undefined) {
    throw new RangeError(`skill ${skill.id}: rateOfFire is given by CDN (burstSkill.changeWeapon); do not write it`);
  }
  // チャージ武器にする変更は、発の間をチャージ時間で決める（レートを使わない）ので、レートは
  // 基礎の武器のまま（書かない。plan/design-nayuta.md 2.6 節）
  const toChargeWeapon = !isChargeWeapon(character.shot) && setsChargeTime(effect);
  const rateOfFire = cdn?.rateOfFire ?? effect.rateOfFire ?? (toChargeWeapon ? character.shot.rateOfFire : undefined);
  if (rateOfFire === undefined) {
    throw new RangeError(
      `character ${character.resourceId}: weaponChange needs burstSkill.changeWeapon (CDN data) or rateOfFire`,
    );
  }
  const damage = skillValue(skill, effect.damageRef, level) / 100;
  const hits = effect.hitsPerShot ?? 1;
  const overrides: ChangedWeaponOverrides = {};
  if (setsChargeTime(effect) || effect.fullChargeDamage !== undefined || effect.chargeReleaseSeconds !== undefined) {
    // チャージしない基礎の武器（SMG の記憶燃焼）は、チャージ時間を書けば変更後の武器を
    // チャージ武器（入力 UP）にする（plan/design-nayuta.md 2.6 節。論点 4）
    if (!isChargeWeapon(character.shot) && !toChargeWeapon) {
      throw new RangeError(
        `skill ${skill.id}: fullChargeDamage/chargeReleaseSeconds need a charge weapon (or a charge time to make the changed weapon one)`,
      );
    }
    if (toChargeWeapon) overrides.chargeInput = true;
    if (effect.chargeTimeFixed) overrides.chargeTimeFixed = true;
    // 説明文の値（chargeTimeRef）は Lv の値（plan/design-maxwell-om.md 2.1 節）
    if (effect.chargeTimeSeconds !== undefined) overrides.chargeTime = effect.chargeTimeSeconds;
    else if (effect.chargeTimeRef !== undefined) {
      const seconds = skillValue(skill, effect.chargeTimeRef, level);
      if (!(seconds > 0)) throw new RangeError(`skill ${skill.id}: charge time must be positive, got ${seconds}`);
      overrides.chargeTime = seconds;
    }
    if (effect.fullChargeDamage !== undefined) overrides.fullChargeDamage = effect.fullChargeDamage / 100;
  }
  if (effect.maxAmmoRef !== undefined) {
    const n = skillValue(skill, effect.maxAmmoRef, level);
    if (!Number.isInteger(n) || n < 1) {
      throw new RangeError(`skill ${skill.id}: max ammo must be a positive integer, got ${n}`);
    }
    overrides.maxAmmo = n;
  }
  if (effect.maxAmmo !== undefined) overrides.maxAmmo = effect.maxAmmo;
  if (effect.fullChargeBurstEnergy !== undefined) overrides.fullChargeBurstEnergy = effect.fullChargeBurstEnergy;
  if (effect.coreDamageRate !== undefined) overrides.coreDamageRate = effect.coreDamageRate;
  if (effect.instantFire === true) overrides.instantFire = true;
  if (effect.shotCount !== undefined) overrides.shotCount = effect.shotCount;
  const untilEmpty = effect.maxAmmoRef !== undefined || effect.maxAmmo !== undefined;
  const r: ResolvedTimedEffect = {
    source: { resourceId: character.resourceId, skill: slot, name: skill.name },
    target: 'self',
    stat: 'weapon',
    scaling: 'ratio',
    value: damage,
    weapon: {
      id: `${character.resourceId}.${slot}.${effectIndex}`,
      hits,
      shot: changedWeaponShot(character.shot, damage, rateOfFire, hits, overrides),
      ...(effect.trueDamage ? { trueDamage: true as const } : {}),
      ...(effect.projectileExplosion ? { projectileExplosion: true as const } : {}),
      ...(effect.pierce ? { pierce: true as const } : {}),
      ...(effect.firstShotDelayFrames !== undefined ? { firstShotDelayFrames: effect.firstShotDelayFrames } : {}),
      ...(effect.gaugePerShot !== undefined ? { gaugePerShot: effect.gaugePerShot } : {}),
      ...(effect.firstShotAfterSwapFrames !== undefined
        ? { firstShotAfterSwapFrames: effect.firstShotAfterSwapFrames }
        : {}),
      ...(effect.aimedSwapNoAimOut ? { aimedSwapNoAimOut: true as const } : {}),
      ...(effect.swapAtActivation ? { swapAtActivation: true as const } : {}),
      ...(effect.returnFirstShotFrames !== undefined ? { returnFirstShotFrames: effect.returnFirstShotFrames } : {}),
      ...(effect.returnKeepsAmmo ? { returnKeepsAmmo: true as const } : {}),
      ...(effect.returnCooldownFrames !== undefined ? { returnCooldownFrames: effect.returnCooldownFrames } : {}),
      ...(effect.infiniteAmmo ? { infiniteAmmo: true as const } : {}),
      ...(effect.chargeTimeFixed ? { fixedChargeTime: true as const } : {}),
      ...(untilEmpty ? { untilEmpty: true as const } : {}),
      ...(effect.maxAmmoBuffed ? { maxAmmoBuffed: true as const } : {}),
      // 解放の秒はフレームの端数のまま渡す（射手が発ごとに持ち越す。plan/design-red-hood.md 7.1 節の論点 10）
      ...(effect.chargeReleaseSeconds !== undefined
        ? { chargeReleaseFrames: effect.chargeReleaseSeconds / GAME_SECONDS_PER_FRAME }
        : {}),
      // 的の表の変更後の武器の行（コア命中率・弾丸命中率）の鍵。行の無い変更は基礎の武器の行のまま（sim/frame/landing.ts の weaponChangeParts）
      targetRowKey: `${character.resourceId}:${slot}`,
    },
    trigger: resolveTrigger(effect.trigger, skill, level),
    durationFrames: untilEmpty ? 0 : gameSecondsToFrames(durationSecondsOf(effect, skill, level)),
    effectIndex,
    buffType: 'none',
  };
  if (effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
  // 撃ち切りで終わる変更は、窓の終わりを 1 パス目の最後の弾丸の発で決める（論点 8）
  if (untilEmpty) r.durationUntil = 'ammoSpent';
  // 使った段階の条件（件を見ないので段 1 のまま。plan/design-red-hood.md 2.1 節）と、自分の状態のスタック数の条件（段 1.5。
  // plan/design-maxwell-om.md 2.2 節）
  if (effect.condition) r.condition = resolveCondition(effect.condition, skill, level);
  if (effect.assumes) r.assumes = effect.assumes;
  return r;
}
