// 通常攻撃のダメージの式。1 トリガーの期待ダメージ（computeTriggerDamage）は sim の 2 パス目が区間ごとに使う。
// 常時・持続のバフ（buffs）を差し込める。フルバースト区間は condition.fullBurst で倍率グループに +0.5 が乗る。
// 射撃ごとの倍率ダメージ（「通常攻撃が命中した時、最終攻撃力の X% の追加ダメージ」）は 1 トリガーの値に足す（perShot）。
// フルチャージの発にだけ乗る項は、フルチャージでない発の値から外す（nonFullChargeTriggerDamage）。
// 使用武器の変更（殲滅モード）が効いている区間は、武器倍率・コア倍率を変更後の武器（buffs.weapon）から取る。
import { elementMultiplier } from '../element.ts';
import { effectiveMaxAmmo } from './frame/firing.ts';
import type { ResolvedSkillDamage } from './effects/burstDamage.ts';
import {
  ZERO_BUFFS,
  applyAttackDamageBuffs,
  applyChargeBuffs,
  scaleBasisPoints,
  applyCritBuffs,
  effectiveCritRate,
  roundedAttack,
  type AttackRounding,
  type BuffTotals,
} from './effects/buffs.ts';
import { computeStat, type GrowthInput } from '../stats.ts';
import type { CharacterData, Element, LocalizedText, ShotParams, TargetProfile } from '../types.ts';
import { hasSpinUp, isChargeWeapon, isDualWieldWeapon, muzzleHitsOf, type DualWieldWeapon } from '../weapons.ts';

/** フルバースト区間中の通常攻撃に、倍率グループ (1 + コア + 会心 + 距離) へ加算される補正 */
export const FULL_BURST_BOOST = 0.5;

/**
 * バースト以外の倍率ダメージ（damage）が**フルバースト中に出たとき**、フルバースト補正 +0.5 を乗せるか。
 * **射撃場の実測で「乗せる」と確定**（plan/verification.md Stage 8 節、録画 0036〜0038）:
 * ドレイク S2 は通常時 118,059 = (攻撃力 − 防御力) × 98.55%、フルバースト中 409,932 で、どちらもペレットとの比が 4.5987 と同じ
 * （ペレットの倍率グループは 1.0 → 1.5）。イサベルの段階 2 の追加ダメージ 758,766 = 299.7% × 1.5 × 受けるダメージ 1.3996。
 * バーストスキルダメージ（burstDamage）には乗らない（BURST_SKILL_FULL_BURST_BONUS）のと違う。
 * 射撃ごとの倍率ダメージ（perShot）にも同じ規則を使う（sim/effects/burstDamage.ts からも export する）
 */
export const SKILL_HIT_FULL_BURST_BONUS = true;

/**
 * 射撃ごとの倍率ダメージ（perShot）にコアの補正を乗せるか（仮）。
 * 倍率ダメージ（sim/effects/burstDamage.ts の computeBurstHit。コアは乗らない）に合わせて false。録画 0044 の 1 で確かめる（plan/design-stage11-modernia.md 7.5 節）
 */
export const PER_SHOT_DAMAGE_CORE = false;

/**
 * 発射体爆発ダメージ▲（projectileExplosionDamage）の式の中の置き場所（plan/design-anis-star-s2-burst.md 2.1 節）。
 * attackDamage = 攻撃ダメージ▲と同じ枠 (1 + Σ攻撃ダメージ + Σ発射体爆発ダメージ)（E1）、separate = 別の乗数 (1 + Σ発射体爆発ダメージ)（E2）、
 * none = RL の通常攻撃には掛けない（E0）。**E1 と確定**: 録画 0162・0163 のフルバーストの 1 ヒット（V-0124。C-0205）
 */
export const PROJECTILE_EXPLOSION_BUCKET: 'attackDamage' | 'separate' | 'none' = 'attackDamage';

/**
 * 発射体の爆発を持つ武器か（shot.projectile.explosionRange > 0。RL）。発射体爆発ダメージ▲はこの武器の通常攻撃にだけ掛ける。
 * 発射体の爆発を持つ使用武器の変更（WeaponChangeEffect.projectileExplosion。ウンファ：TU の炸裂弾。C-0376）が効いていれば、その発も含める
 */
export function hasProjectileExplosion(shot: ShotParams, buffs?: BuffTotals): boolean {
  return (shot.projectile?.explosionRange ?? 0) > 0 || buffs?.weapon?.projectileExplosion === true;
}

/**
 * 発射体爆発ダメージ▲の乗数。通常攻撃の値に、攻撃ダメージ▲の乗数とは別に掛ける形にそろえる（E1 は
 * (1 + Σ攻撃ダメージ + Σ発射体爆発ダメージ) ÷ (1 + Σ攻撃ダメージ)）。爆発の無い武器と▲の無いときは 1
 */
export function projectileExplosionMultiplier(shot: ShotParams, buffs: BuffTotals): number {
  return hasProjectileExplosion(shot, buffs)
    ? projectileHitMultiplier(
        buffs.projectileExplosionDamage,
        PROJECTILE_EXPLOSION_BUCKET,
        normalAttackDamageGroup(buffs),
      )
    : 1;
}

/**
 * 通常攻撃の攻撃ダメージ▲の和の乗数 (1 + Σ攻撃ダメージ)。貫通特化の効いている枠は、貫通ダメージ▲も同じ和に足す
 * （P1。C-1031。plan/design-agent-bunny.md 2.3 節）。発射体爆発ダメージ▲・防御力無視ダメージ▲の乗数の分母もこの和にし、
 * 積が 1 つの和になるようにする。追加効果「貫通特化」の使用武器変更の発も、貫通特化の発（plan/design-zwei.md 2.1 節）
 */
export function normalAttackDamageGroup(buffs: BuffTotals): number {
  const pierce = buffs.pierce > 0 || buffs.weapon?.pierce === true;
  return applyAttackDamageBuffs(buffs) + (pierce ? buffs.pierceDamage : 0);
}

/**
 * 分配ダメージのヒットに掛ける、分配ダメージ▲の乗数。受けるダメージ▲（damageTaken）は分配ダメージ▲と 1 つの和
 * (1 + Σ分配ダメージ + Σ受けるダメージ) で掛かるので、ほかの効果と同じく (1 + Σ受けるダメージ) を掛けた値に、その比を掛ける形にそろえる
 * （エレグの S1 の分配ダメージ C-0767・雪子のバーストの分配ダメージ C-0768・クイーン（真）の S1 の 1more C-0781・紅蓮：ブラックシャドウの
 * S1 の段 B・段 C C-0782・クイーン（真）の S1 の追撃 C-0801・雪子の S1 の 1more C-0802）。引数はどちらも 1 + Σ の乗数。▲の無いときは 1
 */
export function distributedHitMultiplier(distributedMultiplier: number, damageTakenMultiplier: number): number {
  return 1 + (distributedMultiplier - 1) / damageTakenMultiplier;
}

/**
 * 発射体の爆発のヒット 1 つに掛ける、発射体爆発ダメージ▲の乗数（武器によらない形）。通常攻撃（爆発を持つ武器）と、
 * 発射体の爆発の自動攻撃（autoAttack の projectileExplosion。V-0124 の 0162-12）で使う
 */
export function explosionHitMultiplier(buffs: BuffTotals): number {
  return projectileHitMultiplier(
    buffs.projectileExplosionDamage,
    PROJECTILE_EXPLOSION_BUCKET,
    applyAttackDamageBuffs(buffs),
  );
}

/**
 * 発射体の▲ up の、置き場所 bucket での乗数（攻撃ダメージ▲の乗数とは別に掛ける形）。attackDamage は
 * (attackDamage + up) ÷ attackDamage（attackDamage はそのヒットの攻撃ダメージ▲の和の乗数）、separate は 1 + up、none と▲の無いときは 1
 */
function projectileHitMultiplier(
  up: number,
  bucket: 'attackDamage' | 'separate' | 'none',
  attackDamage: number,
): number {
  if (up === 0 || bucket === 'none') return 1;
  if (bucket === 'separate') return 1 + up;
  return (attackDamage + up) / attackDamage;
}

/**
 * 発射体付着ダメージ▲（projectileStickDamage）の式の中の置き場所（plan/design-skill-stage12.md 2.3 節）。
 * attackDamage = 攻撃ダメージ▲と同じ枠 (1 + Σ攻撃ダメージ + Σ発射体付着ダメージ)、separate = 別の乗数 (1 + Σ発射体付着ダメージ)。
 * S2 の常時の▲とバースト III の▲は 1 つの和 (1 + Σ) で掛かる（C-0724）。**attackDamage と確定**: クラウンの攻撃ダメージ▲の乗った
 * 付着が、攻撃ダメージ▲と 1 つの和の値で、別の乗数の値ではない（C-0796）
 */
export const PROJECTILE_STICK_BUCKET: 'attackDamage' | 'separate' = 'attackDamage';

/**
 * 発射体の付着のヒット 1 つに掛ける、発射体付着ダメージ▲の乗数（damage の projectileStick。粘着榴弾の付着）。形は explosionHitMultiplier と同じ
 */
export function stickHitMultiplier(buffs: BuffTotals): number {
  return projectileHitMultiplier(buffs.projectileStickDamage, PROJECTILE_STICK_BUCKET, applyAttackDamageBuffs(buffs));
}

/**
 * 防御力無視ダメージ▲（trueDamage）の式の中の置き場所（plan/design-true-damage-element.md 3.1 節・6 節の論点 1）。
 * separate = 別の乗数 (1 + Σ防御力無視ダメージ)、attackDamage = 攻撃ダメージ▲と同じ枠 (1 + Σ攻撃ダメージ + Σ防御力無視ダメージ)。
 * **attackDamage**: 炸裂弾では発射体爆発ダメージ▲と 1 つの和 (1 + Σ防御力無視ダメージ + Σ発射体爆発ダメージ) で掛かり（C-0376）、
 * 発射体爆発ダメージ▲は攻撃ダメージ▲と同じ枠（C-0205）なので、separate は C-0376 と合わない。攻撃ダメージ▲（ヘルム）の乗った
 * カモフラージュの発でも、防御力無視ダメージ▲は攻撃ダメージ▲と 1 つの和で、「攻撃ダメージ▲を含まない、防御力無視ダメージ▲と
 * 発射体爆発ダメージ▲だけの枠」ではない（C-0525。V-0409。plan/design-true-damage-element.md 10.1 節）
 */
export const TRUE_DAMAGE_BUCKET: 'separate' | 'attackDamage' = 'attackDamage';

/** 通常攻撃の 1 発が防御力無視ダメージか（「通常攻撃が防御力無視ダメージに変化」の窓か、防御力無視の使用武器の変更） */
export function isTrueDamageShot(buffs: BuffTotals): boolean {
  return buffs.trueDamageConversion > 0 || buffs.weapon?.trueDamage === true;
}

/**
 * 防御力無視ダメージ▲の乗数。攻撃ダメージ▲の乗数・発射体爆発ダメージ▲の乗数とは別に掛ける形にそろえる（attackDamage の枠は
 * (1 + Σ攻撃ダメージ + Σ発射体爆発ダメージ + Σ防御力無視ダメージ) ÷ (1 + Σ攻撃ダメージ + Σ発射体爆発ダメージ)。発射体爆発ダメージ▲は
 * 同じ枠に入る発（hasProjectileExplosion）のときだけ分母に入れる。projectileExplosionMultiplier との積が 1 つの和になる。C-0376）。
 * 防御力無視ダメージでない発と▲の無いときは 1
 */
export function trueDamageMultiplier(shot: ShotParams, buffs: BuffTotals): number {
  const up = buffs.trueDamage;
  if (!isTrueDamageShot(buffs) || up === 0) return 1;
  const explosion =
    PROJECTILE_EXPLOSION_BUCKET === 'attackDamage' && hasProjectileExplosion(shot, buffs)
      ? buffs.projectileExplosionDamage
      : 0;
  return trueDamageBucketMultiplier(normalAttackDamageGroup(buffs) + explosion, up);
}

/**
 * 防御力無視ダメージ▲ up の、▲なしに対する比（TRUE_DAMAGE_BUCKET の置き場所。group は同じ枠の和 (1 + Σ攻撃ダメージ …)）。
 * 通常攻撃（trueDamageMultiplier）と防御力無視の倍率ダメージ（sim/effects/burstDamage.ts の computeBurstHit）が使う
 */
export function trueDamageBucketMultiplier(group: number, up: number): number {
  if (up === 0) return 1;
  return TRUE_DAMAGE_BUCKET === 'separate' ? 1 + up : (group + up) / group;
}

/**
 * 有利コードの攻撃ダメージ▲（elementDamage）を倍率ダメージ（damage / perShot / burstDamage）にも乗せるか（仮定）。
 * 設計時点の仮定は「乗る」（plan/design-stage12.md 3.3 節）。射撃場の実測 3.5 節の 7 で確かめる
 */
export const ELEMENT_DAMAGE_APPLIES_TO_SKILL_DAMAGE = true;

/** 倍率ダメージに使う属性の乗数（ELEMENT_DAMAGE_APPLIES_TO_SKILL_DAMAGE で有利コードの攻撃ダメージ▲を乗せるか決める） */
export function skillElementMultiplier(character: CharacterData, enemy: EnemyInput, buffs: BuffTotals): number {
  return elementMultiplier(
    character.element,
    enemy.element,
    ELEMENT_DAMAGE_APPLIES_TO_SKILL_DAMAGE ? buffs.elementDamage : 0,
    buffs.elementAdvantage > 0,
  );
}

/**
 * 敵の出来事 1 つ（plan/design-stage16.md 9.2 節）。秒で [start, end)。
 * untargetable = 狙えない（射撃場 3 分モードの的のジャンプなど）。invulnerable = 撃ってもダメージが入らない。barrier = コードバリア。
 * damageReduction = ボスの防御率が上がり、受けるダメージが減る（C-1810。仮説）
 */
export type EnemyEvent = { start: number; end: number } & (
  | {
      kind: 'untargetable';
      /** スキルのダメージ（バースト・倍率ダメージ・持続ダメージ）も入らない（ボスの退場）。省略は入る（的のジャンプ） */
      blocksSkills?: true;
    }
  | { kind: 'invulnerable' }
  | {
      kind: 'barrier';
      /** バリアを通る攻撃の属性（通るかの判定は sim/frame/events.ts の passesBarrier） */
      passes: Element;
    }
  | {
      kind: 'damageReduction';
      /** 防御率の増加（%。0〜100）。受けるダメージが (1 − percent / 100) 倍になる */
      percent: number;
    }
);

/**
 * 着地点の区間 1 つ。秒で [start, end)。landing は TargetProfile の着地点か配分（中遠の 3 か所など）の id。
 * null は「着地点が未測定」（出来事のセットの並びより後の区間）
 */
export type LandingSpan = { start: number; end: number; landing: string | null };

export type EnemyInput = {
  defence: number;
  element: Element | null;
  hasCore: boolean;
  /** 敵の出来事（省略・空なら出来事なし） */
  events?: readonly EnemyEvent[];
  /**
   * 的の条件の表（射撃場の BigArms など）。条件が「自動」の枠だけが読む。省略は「この敵の条件は未測定」
   * （自動の枠も手入力の値で計算する）
   */
  target?: TargetProfile;
  /** 着地点の時間割り（enemies.ts の enemyLandingsOf）。省略は戦闘時間全体を target の初期位置とする */
  landings?: readonly LandingSpan[];
  /**
   * 防御力▼の後の防御力の丸めの向き（defenceAfterDown。C-0790）。省略は 'round'（いまのモデル）。
   * ほかの向きは検証の予測の仮説（records/predictions の setup）だけが使う。利用者の計算には出さない
   */
  defenceRounding?: DefenceRounding;
  /**
   * バーストのヒットが敵の側のデバフ（受けるダメージ▲・防御力▼）を見る時点（burstHitBuffs）。省略は 'activation'（いまのモデル。
   * 発動の時点。C-0795）。'hit'（ヒットの直前。plan/design-burst-landing.md 9 節の形）は検証の予測の仮説（records/predictions の
   * setup）だけが使う。利用者の計算には出さない。バースト使用時の追加ダメージ（damage）は切り替えに依らず効果の発火の直前の値で見る
   * （plan/design-burst-landing.md 12 節。C-0838）
   */
  burstHitEnemyDebuffs?: EnemyDebuffTiming;
  /**
   * バースト使用時の追加ダメージ（効果の発火で出る damage。perBurstHit でないもの）が敵の側のデバフを見る時点。省略は 'hit'
   * （いまのモデル。効果の発火の直前。C-0838）。'activation'（発動の時点）は検証の予測の仮説（V-0619 の H-snap）だけが使う。
   * 利用者の計算には出さない
   */
  burstEffectEnemyDebuffs?: EnemyDebuffTiming;
};

/** バーストのヒット・追加ダメージが敵の側のデバフを見る時点: 発動の時点・ヒット（効果の発火）の直前（バーストのヒットでは、ヒットの直前は C-0795 で外れた） */
export type EnemyDebuffTiming = 'activation' | 'hit';

/** 防御力▼の後の防御力の丸めの向き: 丸めない・四捨五入・切り上げ（四捨五入のほかは C-0790 で外れた。切り捨ては型に無い） */
export type DefenceRounding = 'none' | 'round' | 'ceil';

/** 1 トリガーの式に効く条件（時間を含まない） */
export type TriggerCondition = {
  /** コア命中率 0..1（敵にコアがない場合は無視） */
  coreHitRate: number;
  /** 距離ボーナス（キャラに bonusRange がない場合は無視） */
  distanceBonus: boolean;
  /** フルバースト区間中か。省略 false。true なら倍率グループに FULL_BURST_BOOST を足す */
  fullBurst?: boolean;
  /**
   * 弾丸命中率 0..1（省略 1。命中率▲とは別物）。**射撃場（静止の的）を 1 とした相対値**で、通常攻撃の期待ダメージ（射撃ごとの倍率ダメージを含む）と
   * ゲージ（sim/burst/dynamic.ts の energyPerTrigger）に掛ける。SG では当たったペレットの割合（C-0150）。手入力の枠のゲージだけ、SG のペレットの割合の置き値（SG_PELLET_GAUGE_HIT_RATE）を外側に掛ける。
   * スキルの倍率ダメージ・バーストスキルには掛けない。命中を数えるトリガーは命中の期待値で数える
   * （sim/effects/triggers.ts の shotCountWeight。SG は 1 トリガーを 1 回）
   */
  hitRate?: number;
  /**
   * V-0119: 1 発の通常攻撃が的に何ヒットするかの期待値（省略 1）。射撃場の的の表（TargetProfile.hitsPerShot）から自動の条件で入る。
   * 通常攻撃の分（normal）だけに掛け、射撃ごとの倍率ダメージ（perShot）とゲージには掛けない（2 ヒット目はゲージを溜めない。C-0198）
   */
  hitsPerShot?: number;
};

export type TriggerDamageInput = {
  character: CharacterData;
  growth: GrowthInput;
  enemy: EnemyInput;
  condition: TriggerCondition;
  /** 戦闘中の攻撃力（バフ前）を直接指定する（射撃場スペック固定など）。指定時は growth からの算出をしない */
  attackOverride?: number;
  /** 常時発動パッシブなどのバフ合計。省略は ZERO_BUFFS */
  buffs?: BuffTotals;
  /** その枠の射撃ごとの倍率ダメージ（resolvePerShotDamage の結果）。省略は無し */
  perShot?: readonly ResolvedSkillDamage[];
  /** その枠の与えたダメージ量の X% の固定ダメージの X/100 の和（resolveFixedShare の結果）。省略は 0 */
  fixedShare?: number;
  /** 攻撃力▲の丸め（TeamInput.attackRounding）。省略は ATTACK_ROUNDING（いまのモデル） */
  attackRounding?: AttackRounding;
};

export type ModelNoteLevel = 'unsupported' | 'approx';
export type ModelNote = { level: ModelNoteLevel; code: string; message: LocalizedText };

/** 1 トリガー（SG は全ペレット）の期待ダメージと内訳。発射サイクルには依らない */
export type TriggerDamage = {
  /** バフ前の攻撃力（素、またはスペック固定値） */
  baseAttack: number;
  /** バフ後の最終攻撃力。バフを全部足してから整数に四捨五入する（C-0027） */
  attack: number;
  buffs: BuffTotals;
  /** max(1, 攻撃力 − 防御力)。防御力は敵の防御力▼の後（defenceAfterDown） */
  baseHit: number;
  weaponMultiplier: number;
  /** 通常攻撃ダメージ倍率の乗数（丸めた武器倍率 ÷ 素の武器倍率。通常攻撃だけ。perShot には掛けない。C-0121） */
  normalAttackMultiplier: number;
  chargeMultiplier: number;
  /** 加算グループ 1 + コア + 会心 + 距離 + フルバースト。攻撃ダメージバフはここに入らない */
  boost: { core: number; crit: number; distance: number; fullBurst: number; total: number };
  /** 攻撃ダメージバフの乗数 1 + Σ attackDamage（倍率グループとは別枠。射撃場の実測で確認） */
  attackDamageMultiplier: number;
  /** 敵の受けるダメージ▲の乗数 1 + Σ damageTaken（ほかのどの群とも別枠。C-0138。発射体爆発ダメージ▲とも別の乗数。C-0789） */
  damageTakenMultiplier: number;
  /** 発射体爆発ダメージ▲の乗数（通常攻撃だけ。projectileExplosionMultiplier） */
  projectileExplosionMultiplier: number;
  /**
   * 通常攻撃の 1 発が防御力無視ダメージか（isTrueDamageShot）。true なら normal の基礎は max(1, 攻撃力)
   * （baseHit は射撃ごとの倍率ダメージが使う max(1, 攻撃力 − 防御力) のまま）
   */
  trueDamage: boolean;
  /** 防御力無視ダメージ▲の乗数（通常攻撃だけ。trueDamageMultiplier） */
  trueDamageMultiplier: number;
  elementMultiplier: number;
  /** 通常攻撃の分 */
  normal: number;
  /** 射撃ごとの倍率ダメージの分（無ければ 0）。倍率グループは 1 + 会心 + フルバースト（コア・距離なし） */
  perShot: number;
  /**
   * perShot のうち、きっかけが fullChargeShot の効果（ResolvedSkillDamage の fullChargeOnly）の分。perShot に含まれている。
   * フルチャージでない発では 0（nonFullChargeTriggerDamage。plan/design-full-charge-fold.md 3.1 節）
   */
  perShotFullCharge: number;
  /**
   * 与えたダメージ量の X% の固定ダメージの分（damageType fixedShare。無ければ 0。plan/design-emilia.md 2.2 節）。フルチャージの発の
   * normal × ΣX で、何も乗せ直さない。perShot と違い、着弾の区間でなく撃った区間の値（その発の normal）で決まる
   */
  fixedShare: number;
  /** 1 トリガー（SG は全ペレット）あたりの期待ダメージ = normal + perShot + fixedShare */
  perTrigger: number;
  /** 掛けた命中率（condition.hitRate。省略は 1）。normal と perShot に含まれている */
  hitRate: number;
  /**
   * V-0119: 掛けた 1 発のヒット数（condition.hitsPerShot。省略は 1）× 二丁持ちのヒット数（muzzleHitsOf）。normal にだけ含まれている。
   * 的の表のヒット数はきっかけ・ゲージに数えない（C-0198）が、二丁持ちのヒットは数える（sim/frame/firstPass.ts。C-1023・C-1019）
   */
  hitsPerShot: number;
};

/** バフ前の攻撃力。attackOverride（射撃場スペック固定など）があればそれ、無ければ育成値から算出する */
export function baseAttackOf(input: Pick<TriggerDamageInput, 'character' | 'growth' | 'attackOverride'>): number {
  return input.attackOverride ?? computeStat(input.character, 'attack', input.growth);
}

/**
 * バフ前の最大HP（plan/design-skill-stage6.md 1.1 節）。hpOverride（射撃場スペック固定・育成入力）があればそれ、
 * 無ければ育成値から算出する（baseAttackOf と同じ流儀）
 */
export function baseMaxHpOf(input: { character: CharacterData; growth: GrowthInput; hpOverride?: number }): number {
  return input.hpOverride ?? computeStat(input.character, 'hp', input.growth);
}

/** 最終最大HP（バフ前の最大HP × (1 + 最大HP▲ と最大HP のみ▲ の比率の和)。plan/design-skill-stage6.md 1.2 節）。maxHpRatio はその枠のバフの合計 */
export function finalMaxHpOf(
  input: { character: CharacterData; growth: GrowthInput; hpOverride?: number },
  buffs: { maxHpRatio: number },
): number {
  return baseMaxHpOf(input) * (1 + buffs.maxHpRatio);
}

/**
 * バフ前の防御力（plan/design-skill-stage7.md 1.1 節）。defenceOverride（射撃場スペック固定・育成入力）があればそれ、
 * 無ければ育成値から算出する（baseMaxHpOf と同じ流儀）
 */
export function baseDefenceOf(input: {
  character: CharacterData;
  growth: GrowthInput;
  defenceOverride?: number;
}): number {
  return input.defenceOverride ?? computeStat(input.character, 'defence', input.growth);
}

/** 弾の種類（CDN の fire_type）のうち、モデルが知っているもの（types.ts の ShotParams.fireType） */
const KNOWN_FIRE_TYPES: readonly string[] = ['Instant', 'ProjectileDirect', 'HomingProjectile', 'ProjectileCurve'];

/** 二丁持ち（weapons.ts の DUAL_WIELD_WEAPONS）の近似の注記 */
const DUAL_WIELD_NOTES: Record<DualWieldWeapon, { ja: string; en: string }> = {
  SMG: {
    ja: '二丁持ちの SMG は 1 発 2 ヒットで、2 ヒットともゲージを溜める（C-1023）。二丁持ちの近のコア命中率の行は、近の着地点（近 A・近 B）を分けない値（近 B が高い。C-1721）',
    en: 'Dual-wield SMG: 2 hits per shot, both building burst gauge (C-1023); its near-range core hit rate does not separate the two near landings (higher at near B; C-1721)',
  },
  RL: {
    ja: '二丁持ちの RL は 1 発 2 ヒットで、2 ヒットともゲージを溜める（C-1019）。コア命中率は銃口 1 つの RL の行（着地点ごとに見分けられない。C-1030 は仮説）',
    en: 'Dual-wield RL: 2 hits per shot, both building burst gauge (C-1019); core hit rate uses the single-muzzle RL row (indistinguishable by landing; C-1030 is a hypothesis)',
  },
  SG: {
    ja: '二丁持ちの SG は 1 発 2 ヒット（2 × ペレット数）で、どのペレットもゲージを溜める（C-1068）。当たりの割合とコア命中率は銃口 1 つの SG の行',
    en: 'Dual-wield SG: 2 hits per shot (2 × pellets), every pellet building burst gauge (C-1068); hit and core rates use the single-muzzle SG row',
  },
};

export function modelNotes(character: Pick<CharacterData, 'shot' | 'weaponType'>): ModelNote[] {
  const { shot, weaponType } = character;
  const notes: ModelNote[] = [];
  const unsupported = (code: string, ja: string, en: string): void => {
    notes.push({ level: 'unsupported', code, message: { ja, en } });
  };
  const approx = (code: string, ja: string, en: string): void => {
    notes.push({ level: 'approx', code, message: { ja, en } });
  };
  if (muzzleHitsOf(weaponType, shot) !== shot.muzzleCount)
    unsupported(
      'multi-muzzle',
      `複数銃口（${weaponType} の二丁持ち）は未対応`,
      `Multiple muzzles not modeled (dual-wield ${weaponType})`,
    );
  else if (shot.muzzleCount > 1 && isDualWieldWeapon(weaponType)) {
    const note = DUAL_WIELD_NOTES[weaponType];
    approx('dual-wield', note.ja, note.en);
  }
  if (shot.inputType === 'DOWN_Charge')
    unsupported(
      'down-charge',
      '押下チャージ型の入力は一部だけ対応（発と発の間に解放を足さない刻みと、リロードを挟む間は 6 体とも確かめた（C-0222）。チャージの途中でチャージ時間が変わったときの扱い（C-0223）と、自分の発で満タンになったときの発動の時刻（C-0224）は仮説）',
      'DOWN_Charge input only partly modeled (no release frames between shots and the reload interval are verified on all six characters, C-0222; mid-charge charge-time changes, C-0223, and burst activation timing, C-0224, are hypotheses)',
    );
  // 射撃姿勢維持型の刻みは CDN の項目からの式（sim/frame/firing.ts の stanceFrames。C-0217 は仮説）なので近似として扱う。
  // 紅蓮BS・レイヴン・A2 に同じ注記を出す（plan/design-fire-stance-cadence.md 5.4 節）
  if (shot.maintainFireStance !== 0)
    approx(
      'fire-stance',
      '射撃姿勢維持型の刻みは、CDN の射撃姿勢維持の項目からの式（仮説。射撃場の AUTO で紅蓮：ブラックシャドウ・レイヴン・A2 を実測）',
      'Fire-stance weapon cadence from the CDN stance parameters (hypothesis; measured on range AUTO for 3 characters)',
    );
  if (shot.fireType === 'ProjectileCurve')
    unsupported('projectile-curve', '曲射型の弾は未対応', 'Curved projectiles not modeled');
  // 知らない種類（紅蓮：神殺（AR）の InstantBox など。plan/design-cdn-refresh.md 5 節）は中身が分かっていないので、注記だけ出す
  if (!KNOWN_FIRE_TYPES.includes(shot.fireType))
    unsupported(
      'fire-type-unknown',
      `弾の種類 ${shot.fireType} は未対応（即着弾の弾と同じに計算した）`,
      `Fire type ${shot.fireType} not modeled (computed as an instant-hit shot)`,
    );
  if (shot.penetration > 0) unsupported('penetration', '貫通は未対応', 'Penetration not modeled');
  if (shot.reloadBullet < 1)
    approx(
      'chunked-reload',
      '分割リロードは、込めない 1 段 + 段の数を、切り上げた段の長さで数える（9 発の SG で実測。6 発の SG・グレイブと、リロード速度のバフでの縮み方は未確認。C-0154）',
      'Chunked reload: one empty stage plus each stage, rounded up to whole frames (measured on 9-round SGs only; C-0154)',
    );
  if (hasSpinUp(shot))
    approx(
      'spin-up',
      'MG のスピンアップはレート蓄積モデル（エマで測った値に合わせた。誤差 1% 程度）',
      'MG spin-up uses an accumulator model calibrated on one recording',
    );
  return notes;
}

/** 条件の弾丸命中率（省略は 1 = 射撃場）。0..1 の外は RangeError */
export function hitRateOf(condition: Pick<TriggerCondition, 'hitRate'>): number {
  const hitRate = condition.hitRate ?? 1;
  if (!Number.isFinite(hitRate) || hitRate < 0 || hitRate > 1) {
    throw new RangeError(`hitRate must be in [0, 1], got ${hitRate}`);
  }
  return hitRate;
}

/** V-0119: 条件の 1 発のヒット数（省略は 1）。1 未満・有限でない値は RangeError */
export function hitsPerShotOf(condition: Pick<TriggerCondition, 'hitsPerShot'>): number {
  const hits = condition.hitsPerShot ?? 1;
  if (!Number.isFinite(hits) || hits < 1) throw new RangeError(`hitsPerShot must be >= 1, got ${hits}`);
  return hits;
}

/** 条件から来る注記。弾丸命中率が 1 未満なら、どこに掛けたか（命中を数えるトリガーは期待値で数える）を知らせる */
export function conditionNotes(condition: Pick<TriggerCondition, 'hitRate'>): ModelNote[] {
  const hitRate = hitRateOf(condition);
  if (hitRate >= 1) return [];
  return [
    {
      level: 'approx',
      code: 'hit-rate',
      message: {
        ja: `弾丸命中率 ${Math.round(hitRate * 1000) / 10}%: 通常攻撃のダメージとゲージに掛ける。命中を数えるトリガー（通常攻撃の命中 N 回ごと等）は命中の期待値で数える。スキルの倍率ダメージは全弾命中のまま`,
        en: `Bullet hit rate ${Math.round(hitRate * 1000) / 10}%: applied to normal-attack damage and gauge; hit-count triggers count expected hits; skill damage assumes every shot hits`,
      },
    },
  ];
}

/** 距離ボーナス（適正距離のとき倍率グループに足す。キャラに bonusRange がなければ乗らない） */
export const DISTANCE_BONUS = 0.3;

/**
 * 敵の防御力▼の後の防御力（plan/design-skill-stage2.md）。防御力 × (1 − Σ enemyDefenseDown)（Σ は 0〜1 に収める）。
 * 四捨五入で整数にする（C-0790）。通常攻撃・倍率ダメージ・持続ダメージで、攻撃力から引くのはこの値。丸めの向きは enemy.defenceRounding
 * 未確定: .5 ちょうど（防御力を手入力する敵など）は Math.round で切り上げるが、C-0790 は 64.36 と 91.6 だけで見分けていて、
 * .5 の向きの根拠は無い（plan/backlog.md 2-43）。
 * 発動者基準の▼（enemyDefenseDownFlat。防御力の値。plan/design-mast.md 2.2 節）は、割合の▼の後に引いて 0 で止め、丸めはその後。
 * 割合の▼との順と 0 で止めるのは未確定（射撃場の防御力 100 では、マストの 1 スタックで 0 になり見分けられない。論点 3）
 */
export function defenceAfterDown(enemy: EnemyInput, buffs: BuffTotals): number {
  const down = Math.min(1, Math.max(0, buffs.enemyDefenseDown));
  const flat = Math.max(0, buffs.enemyDefenseDownFlat);
  if (down === 0 && flat === 0) return enemy.defence;
  const raw = Math.max(0, enemy.defence * (1 - down) - flat);
  const rounding = enemy.defenceRounding ?? 'round';
  if (rounding === 'none') return raw;
  // 浮動小数の誤差（100 × (1 − 0.3) = 70.00000000000001 など）で切り上げが 1 ずれないよう、先に 1e-9 の桁にそろえる
  const settled = Math.round(raw * 1e9) / 1e9;
  return rounding === 'round' ? Math.round(settled) : Math.ceil(settled);
}

/** 1 トリガーの期待ダメージ。sim の 2 パス目は、区間の発数にこの値を掛ける */
export function computeTriggerDamage(input: TriggerDamageInput): TriggerDamage {
  const { character, enemy, condition } = input;
  const buffs = input.buffs ?? ZERO_BUFFS;
  // 使用武器の変更が効いていれば、変更後の武器の倍率で撃つ
  const shot = buffs.weapon?.shot ?? character.shot;
  if (condition.coreHitRate < 0 || condition.coreHitRate > 1) {
    throw new RangeError(`coreHitRate must be in [0, 1], got ${condition.coreHitRate}`);
  }
  const hitRate = hitRateOf(condition);

  const baseAttack = baseAttackOf(input);
  // C-0027: 最終攻撃力は整数に丸めてから防御力を引く。向きは四捨五入（136,777.36 → 136,777 が切り上げを、
  // 265,497.70 → 265,498 が切り捨てを否定する。V-0185）。倍率ダメージ・持続ダメージもこの値を使う。
  // どの単位で丸めるか（▲の合計か、効果ごとか）は attackRounding（V-0265）
  const attack = roundedAttack(baseAttack, buffs, input.attackRounding);
  const baseHit = Math.max(1, attack - defenceAfterDown(enemy, buffs));
  const weaponMultiplier = shot.damage / 10000;
  // チャージ武器はフルチャージで撃つ（オートの射撃の撃ち方。plan/requirements.md 4.2 節）。部分チャージの発は partialChargeTriggerDamage で発ごとに出し直す
  const charge = isChargeWeapon(shot);
  const chargeMultiplier = applyChargeBuffs(
    shot.fullChargeDamage,
    charge,
    buffs,
    effectiveMaxAmmo(shot.maxAmmo, buffs),
  );

  // 通常攻撃ダメージ倍率▲（SG・SMG のコレクション）は、通常攻撃の武器倍率（1e-4 単位の整数）に (1 + Σ) を掛けて
  // 四捨五入した値に置き換える（C-0121・C-0127。SG は 1 トリガーの値で丸める。C-0330）。乗数はその比
  const normalAttackMultiplier =
    buffs.normalAttackDamage === 0 ? 1 : scaleBasisPoints(shot.damage, buffs.normalAttackDamage) / shot.damage;

  const coreRate = enemy.hasCore ? condition.coreHitRate : 0;
  // コアダメージ▲はコア倍率に加算する（コレクション（AR）は C-0327。殲滅モードなら変更後の武器のコア倍率が基点）
  const boostCore = coreRate * (shot.coreDamageRate - 1 + buffs.coreDamage);
  const crit = applyCritBuffs(character.crit, buffs);
  // 通常攻撃のクリティカル確率▲は通常攻撃の会心率にだけ足す（射撃ごとの倍率ダメージは boostSkillCrit）
  const boostCrit = effectiveCritRate(character.crit.rate, buffs, true) * (crit.damage - 1);
  const boostSkillCrit = crit.rate * (crit.damage - 1);
  const boostDistance = condition.distanceBonus && character.bonusRange !== null ? DISTANCE_BONUS : 0;
  const boostFullBurst = condition.fullBurst ? FULL_BURST_BOOST : 0;
  const boostTotal = 1 + boostCore + boostCrit + boostDistance + boostFullBurst;
  // 貫通特化の効いている枠は、貫通ダメージ▲も同じ和（normalAttackDamageGroup）
  const attackDamageMultiplier = normalAttackDamageGroup(buffs);
  const damageTakenMultiplier = 1 + buffs.damageTaken;
  const explosionMultiplier = projectileExplosionMultiplier(shot, buffs);
  // 通常攻撃だけ、防御力を引かない基礎と▲の乗数（射撃ごとの倍率ダメージは baseHit のまま）
  const trueDamage = isTrueDamageShot(buffs);
  const normalBaseHit = trueDamage ? Math.max(1, attack) : baseHit;
  const trueMultiplier = trueDamageMultiplier(shot, buffs);

  const element = elementMultiplier(character.element, enemy.element, buffs.elementDamage, buffs.elementAdvantage > 0);
  // 二丁持ちは 1 発 2 ヒット（muzzleHitsOf）。的の表の 1 発のヒット数（V-0119）と掛ける。銃口の数は、1 パス目（ゲージ・命中の数え）と
  // 同じく基礎の武器のもの（使用武器の変更の武器の銃口は確かめていない）
  const hitsPerShot = hitsPerShotOf(condition) * muzzleHitsOf(character.weaponType, character.shot);
  const normal =
    hitRate *
    hitsPerShot *
    normalBaseHit *
    weaponMultiplier *
    normalAttackMultiplier *
    chargeMultiplier *
    boostTotal *
    attackDamageMultiplier *
    explosionMultiplier *
    trueMultiplier *
    damageTakenMultiplier *
    element;
  // 固定ダメージは通常攻撃の値（命中率・会心とコアの期待値を含む）の X%。フルチャージの発にだけ出る（きっかけが fullChargeShot。下の charge）
  const fixedShare = normal * (input.fixedShare ?? 0);
  const skillElement = skillElementMultiplier(character, enemy, buffs);
  const perShotOf = (effects: readonly ResolvedSkillDamage[] | undefined): number =>
    hitRate * perShotDamage(effects, baseHit, boostCore, boostSkillCrit, boostFullBurst, buffs, skillElement);
  const perShot = perShotOf(input.perShot);
  const perShotFullCharge = input.perShot?.some((e) => e.fullChargeOnly === true)
    ? perShotOf(input.perShot.filter((e) => e.fullChargeOnly === true))
    : 0;

  const full: TriggerDamage = {
    baseAttack,
    attack,
    buffs,
    baseHit,
    weaponMultiplier,
    normalAttackMultiplier,
    chargeMultiplier,
    boost: {
      core: boostCore,
      crit: boostCrit,
      distance: boostDistance,
      fullBurst: boostFullBurst,
      total: boostTotal,
    },
    attackDamageMultiplier,
    damageTakenMultiplier,
    projectileExplosionMultiplier: explosionMultiplier,
    trueDamage,
    trueDamageMultiplier: trueMultiplier,
    elementMultiplier: element,
    normal,
    perShot,
    perShotFullCharge,
    fixedShare,
    perTrigger: normal + perShot + fixedShare,
    hitRate,
    hitsPerShot,
  };
  // 区間の武器がチャージ武器でない（使用武器の変更の発も区間の武器で決める）発は、フルチャージの発でない
  return charge ? full : nonFullChargeTriggerDamage(full);
}

/**
 * フルチャージでない発の 1 トリガーの値。フルチャージの発にだけ乗る項（射撃ごとの倍率ダメージのうちきっかけが fullChargeShot の
 * 分 perShotFullCharge と、固定ダメージ fixedShare）を外す。フルチャージの発ごとの項を足すときは、ここで外す
 * （plan/design-full-charge-fold.md 3.2 節。部分チャージの発に追加ダメージが乗らないのは V-0624・V-0038）
 */
export function nonFullChargeTriggerDamage<T extends TriggerDamage>(trigger: T): T {
  const perShot = trigger.perShot - trigger.perShotFullCharge;
  return { ...trigger, perShot, perShotFullCharge: 0, fixedShare: 0, perTrigger: trigger.normal + perShot };
}

/**
 * 部分チャージの発（チャージの進み progress）の 1 トリガーの値。フルチャージ倍率 M（チャージのバフ込み）を
 * 1 + (M − 1) × progress に置き換える（C-0843。紅蓮BS・ラムで確かめたのは素の倍率だけで、バフのある場合の比例は仮定）。
 * 部分チャージの発はフルチャージでないので、フルチャージの発にだけ乗る項を外す（nonFullChargeTriggerDamage）
 */
export function partialChargeTriggerDamage<T extends TriggerDamage>(trigger: T, progress: number): T {
  if (progress >= 1) return trigger;
  const full = trigger.chargeMultiplier;
  if (full <= 1) return nonFullChargeTriggerDamage(trigger);
  const chargeMultiplier = 1 + (full - 1) * Math.max(0, progress);
  return nonFullChargeTriggerDamage({
    ...trigger,
    chargeMultiplier,
    normal: (trigger.normal * chargeMultiplier) / full,
  });
}

/**
 * 射撃ごとの倍率ダメージ。式は倍率ダメージ（sim/effects/burstDamage.ts の computeBurstHit）と同じ:
 * max(1, 攻撃力 − 防御力) × X × (1 + 会心期待値 + フルバースト補正) × (1 + Σ攻撃ダメージ) × 属性。距離は乗らず、コアは PER_SHOT_DAMAGE_CORE。
 * 確率のきっかけの効果は確率を掛ける（期待値。plan/design-chance-dot-damage.md 3.2 節）
 */
function perShotDamage(
  effects: readonly ResolvedSkillDamage[] | undefined,
  baseHit: number,
  boostCore: number,
  boostCrit: number,
  boostFullBurst: number,
  buffs: BuffTotals,
  element: number,
): number {
  if (effects === undefined || effects.length === 0) return 0;
  const boost =
    1 + boostCrit + (SKILL_HIT_FULL_BURST_BONUS ? boostFullBurst : 0) + (PER_SHOT_DAMAGE_CORE ? boostCore : 0);
  const common = baseHit * boost * applyAttackDamageBuffs(buffs) * (1 + buffs.damageTaken) * element;
  const distributed = distributedHitMultiplier(1 + buffs.distributedDamage, 1 + buffs.damageTaken);
  let total = 0;
  for (const e of effects)
    total += common * e.multiplier * (e.damageType === 'distributed' ? distributed : 1) * (e.chance ?? 1);
  return total;
}
