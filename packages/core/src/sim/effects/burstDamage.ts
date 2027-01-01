// バーストスロットの倍率ダメージ（burstDamage）の、1 発動あたりの期待ダメージを出す。Lv の数値への解決は skills/resolve/damage.ts。
// 式（射撃場の実測で確認。plan/design-stage5.md 1 節、plan/verification.md Stage 5 節）:
//   burstHit = max(1, 攻撃力(バフ後) − 防御力) × X/100 × (1 + 会心期待値 [+ 0.5]) × (1 + Σ attackDamage) × 属性有利
// 武器倍率・チャージ倍率・コア・距離は掛けない。
// トリガー付きの倍率ダメージ（damage。「10 回攻撃した時 X% のダメージ」など）も同じ式で計算する（computeSkillHit）。
// 分配ダメージには (1 + Σ distributedDamage) を別の乗数で掛ける（録画 0021 のクイーン（真）の 1.9001 倍。plan/design-stage8.md 2.4 節）。
// ただし受けるダメージ▲とは 1 つの和 (1 + Σ distributedDamage + Σ damageTaken) で掛かる（エレグの S1。C-0767）。
// 持続ダメージ（dot）の tick には Σ sustainedDamage を SUSTAINED_DAMAGE_PLACEMENT の置き場所で掛ける。
import {
  type EnemyInput,
  FULL_BURST_BOOST,
  trueDamageBucketMultiplier,
  distributedHitMultiplier,
  type TriggerDamage,
  defenceAfterDown,
  skillElementMultiplier,
  explosionHitMultiplier,
  stickHitMultiplier,
  DISTANCE_BONUS,
  finalMaxHpOf,
} from '../damage.ts';
import { gameSecondsToFrames } from '../../time.ts';
import type { CharacterData } from '../../types.ts';
import { type BuffTotals, applyCritBuffs, applyAttackDamageBuffs } from './buffs.ts';
import { splitsPerCount, type SkillDefinition } from '../../skills/types.ts';
import {
  type SkillLevels,
  type ResolvedDamageEffect,
  type ResolvedSkillDamage,
  resolveBurstDamage,
} from '../../skills/resolve.ts';
import type { SustainedDamagePlacement } from '../../inputTypes.ts';
export type { SustainedDamagePlacement } from '../../inputTypes.ts';

// SKILL_HIT_FULL_BURST_BONUS（倍率ダメージにフルバースト補正を乗せるか）は、1 トリガーの式（damage.ts の射撃ごとの倍率ダメージ）も
// 使うので damage.ts に置く（循環 import を避けるため）。ここからも export する
export { SKILL_HIT_FULL_BURST_BONUS } from '../damage.ts';

/**
 * バースト発動時の即時ダメージにフルバースト補正 +0.5 を乗せるか。
 * **射撃場の実測で「乗せない」と確定**（plan/verification.md Stage 5 節、録画 0018・0019）:
 * ラピのバースト 657.72% が 208,131 × 3 = 624,393 =（素の攻撃力 − 防御）× 6.5772、
 * ノワールのバースト 351.64% が 480,611 =（バフ後 136,777 − 100）× 3.5164 で、どちらも +0.5 が乗っていない。
 * コア・距離も乗らないことを同時に確認した。
 */
export const BURST_SKILL_FULL_BURST_BONUS = false;

/**
 * いまのモデルの置き場所。マナの録画（V-0185）の tick が H2 と合った（C-0299。H1 の C-0279 は棄却）。
 * 検証の予測は TeamInput.sustainedDamagePlacement で切り替える
 */
export const SUSTAINED_DAMAGE_PLACEMENT: SustainedDamagePlacement = 'attackDamage';

/**
 * 発火のフレーム fire の倍率ダメージのヒットのフレーム（plan/design-new-chars-1029.md 5.2 節）。delayFrames の後に
 * N ヒット（hits。無ければ 1）を hitIntervalFrames おきに出し、戦闘の終わりを越えるヒットは出さない。2 パス目（sim/skillHits.ts）のヒットと、
 * 1 パス目（sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit。V-0545）が同じ列を使う
 */
export function damageHitFramesOf(
  effect: Pick<ResolvedDamageEffect, 'delayFrames' | 'hits' | 'hitIntervalFrames' | 'hitOffsets'>,
  fire: number,
  frames: number,
): number[] {
  // エレグの S1（C-0766）: 等分したヒットは、delayFrames の後の遅れの並び（N ヒットは間隔の倍数の並び）
  const offsets =
    effect.hitOffsets ?? Array.from({ length: effect.hits ?? 1 }, (_, k) => k * (effect.hitIntervalFrames ?? 0));
  const out: number[] = [];
  for (const offset of offsets) {
    const at = fire + (effect.delayFrames ?? 0) + offset;
    if (at >= frames) break;
    out.push(at);
  }
  return out;
}

/**
 * perCount の数だけのヒット（付与）の、発火 frame からのフレーム。k 個目（0 始まり）は、秒の間隔なら
 * delay + floor(k × 間隔 ÷ 0.017) 後（端数を持ち越す。粘着榴弾の起爆。C-0726。オートファイアの順番の攻撃は、フルチャージの発の 44f 後から
 * 0.2 秒ごと。V-0552。plan/design-skill-stage14.md 2.5 節）、フレーム数の間隔なら delay + k × 間隔の後（キャプチャーチェーン。C-0745）。
 * 戦闘の終わり（end）より前だけ。2 パス目（sim/skillHits.ts）のヒットと、1 パス目
 * （sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit）が同じ列を使う
 */
export function perCountFrames(
  frame: number,
  count: number,
  step: { seconds?: number; frames?: number; delay?: number },
  end: number,
): number[] {
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const offset =
      (step.delay ?? 0) + (step.seconds !== undefined ? gameSecondsToFrames(k * step.seconds) : k * step.frames!);
    if (frame + offset < end) out.push(frame + offset);
  }
  return out;
}

/**
 * 発火のフレーム fire の倍率ダメージのヒットのフレーム（plan/design-skill-stage14.md 2.5 節）。perCount の数だけ
 * 1 つずつ出すなら（splitsPerCount。count は発火のフレームの数）perCountFrames、そうでなければ damageHitFramesOf。2 パス目
 * （sim/skillHits.ts）のヒットと、1 パス目（sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit）が同じ列を使う
 */
export function effectHitFrames(
  effect: Pick<
    ResolvedDamageEffect,
    'delayFrames' | 'hits' | 'hitIntervalFrames' | 'hitOffsets' | 'perCountIntervalSeconds' | 'perCountIntervalFrames'
  >,
  fire: number,
  count: number | undefined,
  end: number,
): number[] {
  if (!splitsPerCount(effect) || count === undefined) return damageHitFramesOf(effect, fire, end);
  const step = {
    seconds: effect.perCountIntervalSeconds,
    frames: effect.perCountIntervalFrames,
    delay: effect.delayFrames,
  };
  return perCountFrames(fire, count, step, end);
}

export type BurstHitInput = {
  /** バフ後の攻撃力 */
  attack: number;
  enemy: EnemyInput;
  /** バフ後の会心 */
  crit: CharacterData['crit'];
  attackDamageMultiplier: number;
  elementMultiplier: number;
  effects: readonly ResolvedSkillDamage[];
  /** 省略時は BURST_SKILL_FULL_BURST_BONUS */
  fullBurstBonus?: boolean;
  /** 1 + Σ distributedDamage。distributed の効果にだけ、受けるダメージ▲と 1 つの和で掛ける（C-0767）。省略 1 */
  distributedDamageMultiplier?: number;
  /** Σ sequentialAttackDamage。sequential の効果にだけ、攻撃ダメージ▲と同じ和に足す（V-0545）。省略 0 */
  sequentialAttackDamage?: number;
  /** Σ oneEnemyBurstDamage。oneEnemy の効果にだけ、攻撃ダメージ▲と同じ和に足す（plan/design-jackal.md 2.3 節）。省略 0 */
  oneEnemyBurstDamage?: number;
  /** Σ allEnemiesBurstDamage。allEnemies の効果にだけ、攻撃ダメージ▲と同じ和に足す（plan/design-trina.md 2.1 節）。省略 0 */
  allEnemiesBurstDamage?: number;
  /**
   * Σ trueDamage（防御力無視ダメージ▲。plan/design-skill-stage15.md 2.3 節）。damageType true の効果にだけ、攻撃ダメージ▲と
   * 同じ和に足す（damage.ts の TRUE_DAMAGE_BUCKET。C-0525）。省略 0
   */
  trueDamage?: number;
  /** 1 + Σ damageTaken（敵の受けるダメージ▲。別枠。C-0138）。省略 1 */
  damageTakenMultiplier?: number;
  /** 発射体爆発ダメージ▲の乗数（damage.ts の explosionHitMultiplier）。projectileExplosion の効果にだけ掛ける。省略 1 */
  projectileExplosionMultiplier?: number;
  /** 発射体付着ダメージ▲の乗数（damage.ts の stickHitMultiplier）。projectileStick の効果にだけ掛ける。省略 1 */
  projectileStickMultiplier?: number;
  /**
   * distance の効果の距離ボーナス。rate は距離ボーナスの付く割合（撃った枠の通常攻撃と同じ着地点の条件）、bonus は
   * 付いたときに倍率グループに足す値（DISTANCE_BONUS。距離ボーナスの範囲の無い武器は 0）。省略はなし
   */
  distance?: { rate: number; bonus: number };
  /** Σ sustainedDamage。sustained の効果にだけ、sustainedDamagePlacement の置き場所で掛ける。省略 0 */
  sustainedDamage?: number;
  /** Σ dotEffect（持続ダメージの効果▲。plan/design-bready.md 2.4 節）。sustained の効果にだけ、別の乗数 (1 + Σ) で掛ける。省略 0 */
  dotEffect?: number;
  /** 省略は SUSTAINED_DAMAGE_PLACEMENT */
  sustainedDamagePlacement?: SustainedDamagePlacement;
  /**
   * core の効果のコア（plan/design-anis-star-core-path.md 3.1 節）。rate はコアに当たる割合（敵にコアが無ければ 0）、
   * damage は当たったときに boost に足す値（コア倍率 − 1）。省略はコアなし
   */
  core?: { rate: number; damage: number };
};

export type BurstHitResult = {
  /** max(1, 攻撃力 − 防御力) */
  baseHit: number;
  /** 効果の倍率の合計（X/100 の和） */
  multiplier: number;
  /**
   * 1 + 会心期待値 + フルバースト補正（乗せる設定のときだけ 0.5）+ コアの期待値。距離は入らない。
   * critDamage はバフ後の会心ダメージ倍率（会心した 1 ヒットを組み直すのに使う）。
   * core はコアの期待値（割合 × coreDamage）、coreDamage はコアに当たったときに足す値（コア倍率 − 1）。どちらも core の
   * 効果があるときだけで、無ければ 0（core の効果と無い効果を 1 回の結果に混ぜる定義は無い）。
   * sustained は、置き場所が boost のとき sustained の効果の倍率グループに足した Σ sustainedDamage（ほかは 0。
   * total には入れない。持続ダメージの tick は効果 1 つずつ計算するので、1 回の結果に sustained の効果とほかの効果は混ざらない）。
   * distance は距離ボーナスの期待値（割合 × distanceBonus）、distanceBonus は付いたときに足す値。どちらも
   * distance の効果があるときだけで、無ければ 0（core と同じく、distance の効果と無い効果を 1 回の結果に混ぜる定義は無い）
   */
  boost: {
    crit: number;
    critDamage: number;
    fullBurst: number;
    core: number;
    coreDamage: number;
    distance: number;
    distanceBonus: number;
    total: number;
    sustained: number;
  };
  attackDamageMultiplier: number;
  elementMultiplier: number;
  /** 1 + Σ distributedDamage（distributed の効果にだけ掛かる） */
  distributedDamageMultiplier: number;
  /** 順番攻撃ダメージ▲の乗数（sequential の効果にだけ掛かる。攻撃ダメージ▲の和に足した比。V-0545） */
  sequentialAttackDamageMultiplier: number;
  /** 「〜敵1機に」で終わるバーストスキルダメージ▲の乗数（oneEnemy の効果にだけ掛かる。攻撃ダメージ▲の和に足した比） */
  oneEnemyBurstDamageMultiplier: number;
  /** 「敵全体に」で終わるバーストスキルダメージ▲の乗数（allEnemies の効果にだけ掛かる。攻撃ダメージ▲の和に足した比） */
  allEnemiesBurstDamageMultiplier: number;
  /** 1 + Σ damageTaken（すべての効果に掛かる） */
  damageTakenMultiplier: number;
  /** sustained の効果に掛けた乗数（置き場所によらず、▲なしに対する比）。sustained の効果が無ければ 1 */
  sustainedDamageMultiplier: number;
  /** 効果ごとの 1 発動あたり期待ダメージ */
  perEffect: { effect: ResolvedSkillDamage; expected: number }[];
  /** 1 発動あたりの合計 */
  perActivation: number;
  /**
   * 倍率ダメージの会心をきっかけにするヒット（onSkillCrit）の会心率（期待値に掛けた確率）。ヒットが出た時の 1 ヒットの値（oneHitValue）は
   * これを外して組み直す。onSkillCrit の効果だけのヒットにある
   */
  onSkillCritRate?: number;
  /**
   * 確率のきっかけの持続ダメージの tick が出る確率（期待値の perActivation・perEffect に掛けた重み。plan/design-chance-dot-damage.md 3.1 節）。
   * 1 ヒットの値（oneHitValue）はこれを外して組み直す
   */
  chance?: number;
};

/** 1 回の結果のヒットの回数の期待値（確率のきっかけの持続ダメージの tick は出る確率。ほかは 1） */
export function expectedHitCount(hit: BurstHitResult): number {
  return hit.chance ?? 1;
}

/** 1 回の結果に、出る確率 weight（0 より大きく 1 以下）を掛けた期待値の結果（確率のきっかけの持続ダメージの tick） */
export function withChanceWeight(hit: BurstHitResult, weight: number): BurstHitResult {
  return {
    ...hit,
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: p.expected * weight })),
    perActivation: hit.perActivation * weight,
    chance: weight,
  };
}

/** 1 回の結果に倍率を掛ける（敵のダメージの入らない・減る時間に出たヒット。sim/frame/events.ts の damageBlocksOf） */
export function withDamageFactor(hit: BurstHitResult, factor: number): BurstHitResult {
  return {
    ...hit,
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: p.expected * factor })),
    perActivation: hit.perActivation * factor,
  };
}

export type SkillHitResult = BurstHitResult;

export function computeBurstHit(input: BurstHitInput): BurstHitResult {
  const fullBurstBonus = input.fullBurstBonus ?? BURST_SKILL_FULL_BURST_BONUS;
  const distributed = input.distributedDamageMultiplier ?? 1;
  const damageTaken = input.damageTakenMultiplier ?? 1;
  const explosion = input.projectileExplosionMultiplier ?? 1;
  const stick = input.projectileStickMultiplier ?? 1;
  const baseHit = Math.max(1, input.attack - input.enemy.defence);
  const boostCrit = input.crit.rate * (input.crit.damage - 1);
  const boostFullBurst = fullBurstBonus ? FULL_BURST_BOOST : 0;
  const boostBase = 1 + boostCrit + boostFullBurst;
  const anyCore = input.core !== undefined && input.effects.some((e) => e.core === true);
  const coreDamage = anyCore ? input.core!.damage : 0;
  const boostCore = anyCore ? input.core!.rate * input.core!.damage : 0;
  // 距離ボーナスはコアと同じ倍率グループの加算（distance の効果だけ）
  const anyDistance = input.distance !== undefined && input.effects.some((e) => e.distance === true);
  const distanceBonus = anyDistance ? input.distance!.bonus : 0;
  const boostDistance = anyDistance ? input.distance!.rate * input.distance!.bonus : 0;
  const boostTotal = boostBase + boostCore + boostDistance;
  const groupOf = (effect: ResolvedSkillDamage): number =>
    boostBase + (effect.core === true ? boostCore : 0) + (effect.distance === true ? boostDistance : 0);
  const common = baseHit * input.attackDamageMultiplier * damageTaken * input.elementMultiplier;
  // 防御力無視ダメージ（damageType true）は防御力を引かず（max(1, 攻撃力)）、防御力無視ダメージ▲を攻撃ダメージ▲と
  // 同じ和に足す（使用武器の変更の防御力無視の発と同じ。damage.ts の trueDamageMultiplier）
  const trueFactor =
    (Math.max(1, input.attack) / baseHit) *
    trueDamageBucketMultiplier(input.attackDamageMultiplier, input.trueDamage ?? 0);
  // 持続ダメージ▲は持続ダメージ（自動攻撃を除く）にだけ掛かり、コアは自動攻撃にだけ掛かるので、持続ダメージ▲の倍率グループはコアなし
  const placement = input.sustainedDamagePlacement ?? SUSTAINED_DAMAGE_PLACEMENT;
  const sustained = sustainedMultiplier(input.sustainedDamage ?? 0, placement, boostBase, input.attackDamageMultiplier);
  const hasSustained = input.effects.some((e) => e.sustained === true);
  // V-0545: 順番攻撃ダメージ▲は攻撃ダメージ▲と同じ和に足す（▲なしに対する比。持続ダメージ▲の attackDamage の置き場所と同じ形）
  const sequential =
    (input.attackDamageMultiplier + (input.sequentialAttackDamage ?? 0)) / input.attackDamageMultiplier;
  // 「〜敵1機に」で終わるバーストスキルダメージ▲も攻撃ダメージ▲と同じ和に足す（plan/design-jackal.md 2.3 節。論点 3）
  const oneEnemy = (input.attackDamageMultiplier + (input.oneEnemyBurstDamage ?? 0)) / input.attackDamageMultiplier;
  // 「敵全体に」で終わるバーストスキルダメージ▲も同じ和に足す（plan/design-trina.md 2.1 節）
  const allEnemies = (input.attackDamageMultiplier + (input.allEnemiesBurstDamage ?? 0)) / input.attackDamageMultiplier;
  // 分配ダメージ▲は受けるダメージ▲と 1 つの和（common に掛けた受けるダメージ▲に対する比。damage.ts の distributedHitMultiplier。C-0767）
  const distributedFactor = distributedHitMultiplier(distributed, damageTaken);
  const perEffect = input.effects.map((effect) => ({
    effect,
    expected:
      common *
      groupOf(effect) *
      effect.multiplier *
      (effect.damageType === 'distributed' ? distributedFactor : 1) *
      (effect.damageType === 'true' ? trueFactor : 1) *
      (effect.sequential === true ? sequential : 1) *
      (effect.oneEnemy === true ? oneEnemy : 1) *
      (effect.allEnemies === true ? allEnemies : 1) *
      (effect.projectileExplosion === true ? explosion : 1) *
      (effect.projectileStick === true ? stick : 1) *
      (effect.sustained === true ? sustained * (1 + (input.dotEffect ?? 0)) : 1) *
      (effect.onSkillCrit === true ? input.crit.rate : 1),
  }));
  const onSkillCrit = input.effects.length > 0 && input.effects.every((e) => e.onSkillCrit === true);
  let multiplier = 0;
  let perActivation = 0;
  for (const p of perEffect) {
    multiplier += p.effect.multiplier;
    perActivation += p.expected;
  }
  return {
    baseHit,
    multiplier,
    boost: {
      crit: boostCrit,
      critDamage: input.crit.damage,
      fullBurst: boostFullBurst,
      core: boostCore,
      coreDamage,
      distance: boostDistance,
      distanceBonus,
      total: boostTotal,
      sustained: hasSustained && placement === 'boost' ? (input.sustainedDamage ?? 0) : 0,
    },
    attackDamageMultiplier: input.attackDamageMultiplier,
    elementMultiplier: input.elementMultiplier,
    distributedDamageMultiplier: distributed,
    sequentialAttackDamageMultiplier: sequential,
    oneEnemyBurstDamageMultiplier: oneEnemy,
    allEnemiesBurstDamageMultiplier: allEnemies,
    damageTakenMultiplier: damageTaken,
    sustainedDamageMultiplier: hasSustained ? sustained : 1,
    perEffect,
    perActivation,
    ...(onSkillCrit ? { onSkillCritRate: input.crit.rate } : {}),
  };
}

/**
 * 持続ダメージの tick に掛ける、▲なしに対する比。置き場所ごとに
 * separate = 1 + up、attackDamage = (攻撃ダメージの乗数 + up) / 攻撃ダメージの乗数、boost = (倍率グループ + up) / 倍率グループ
 */
export function sustainedMultiplier(
  up: number,
  placement: SustainedDamagePlacement,
  boostTotal: number,
  attackDamageMultiplier: number,
): number {
  if (up === 0) return 1;
  if (placement === 'separate') return 1 + up;
  if (placement === 'attackDamage') return (attackDamageMultiplier + up) / attackDamageMultiplier;
  return (boostTotal + up) / boostTotal;
}

/**
 * oneHitValue のパターンの項（倍率グループに足す会心・コア・距離。1 を含まない）。records:hit-form の因子の取り出しも同じものを呼ぶ
 */
export function oneHitPatternTerms(
  hit: BurstHitResult,
  pattern: { crit: boolean; core: boolean; distance: boolean },
): { crit: number; core: number; distance: number } {
  return {
    crit: pattern.crit ? hit.boost.critDamage - 1 : 0,
    core: pattern.core ? hit.boost.coreDamage : 0,
    distance: pattern.distance ? hit.boost.distanceBonus : 0,
  };
}

/**
 * 1 回の結果を、会心の期待値を外して会心したか（crit）で組み直した 1 ヒットの値（観測値と比べる指標が使う）。
 * 持続ダメージ▲が倍率グループにある（boost.sustained > 0）ときは、それも倍率グループに入れて組み直す。
 * core はコアに当たったヒットの値（plan/design-anis-star-core-path.md 3.1 節）。
 * distance は距離ボーナスの付いたヒットの値（distance の効果。コアと同じく期待値を外して組み直す）
 */
export function oneHitValue(hit: BurstHitResult, crit: boolean, core = false, distance = false): number {
  // total はコアの期待値を含むので、割ってから、コアに当たったとき（core）だけ coreDamage を足して組み直す
  const { crit: critTerm, core: coreTerm, distance: distanceTerm } = oneHitPatternTerms(hit, { crit, core, distance });
  const expectedGroup = hit.boost.total + hit.boost.sustained;
  // 倍率ダメージの会心をきっかけにするヒットは、出た時の値（会心率を掛けない。会心率 0 なら出ないので 0）
  // 確率のきっかけの持続ダメージの tick も、出た時の値（出る確率を掛けない）
  const weighted = hit.chance === undefined ? hit.perActivation : hit.perActivation / hit.chance;
  const fired =
    hit.onSkillCritRate === undefined ? weighted : hit.onSkillCritRate > 0 ? weighted / hit.onSkillCritRate : 0;
  return (fired / expectedGroup) * (1 + critTerm + hit.boost.fullBurst + hit.boost.sustained + coreTerm + distanceTerm);
}

/**
 * 1 回の発動の、当たったヒットを足し合わせる（plan/design-burst-split-hits.md 4.2 節）。各ヒットは倍率の
 * share ぶん。撃つ側のバフも敵の側のデバフも発動の直前の値で見る（sim/skillHits.ts の burstHitBuffs。plan/design-burst-landing.md 11 節）
 * ので、ヒットごとに違いうるのは、同じ発動で自分に付いた効果がヒットまで続いているか（同じ発動の▲がヒットに乗るキャラ。同 10 節）
 * だけ。perActivation・perEffect は share で重みをつけて足し、受けるダメージ（damageTakenMultiplier）は share で重みをつけた平均に
 * する（ほかの欄は最初のヒットのまま）。1 ヒット（share 1）ならそのまま返す
 */
export function combineBurstHitParts(parts: readonly { hit: BurstHitResult; share: number }[]): BurstHitResult {
  const first = parts[0];
  if (first === undefined) throw new RangeError('no burst hit parts');
  if (parts.length === 1 && first.share === 1) return first.hit;
  const sum = (value: (hit: BurstHitResult) => number): number =>
    parts.reduce((total, p) => total + value(p.hit) * p.share, 0);
  const weight = parts.reduce((total, p) => total + p.share, 0);
  return {
    ...first.hit,
    damageTakenMultiplier: sum((hit) => hit.damageTakenMultiplier) / weight,
    perEffect: first.hit.perEffect.map((e, i) => ({
      effect: e.effect,
      expected: sum((hit) => hit.perEffect[i]!.expected),
    })),
    perActivation: sum((hit) => hit.perActivation),
  };
}

/**
 * 倍率ダメージ 1 回ぶん（effects をまとめて）。攻撃力・会心・攻撃ダメージ・分配ダメージは通常攻撃と同じバフ後の値を使う。
 * 攻撃ダメージ▲の和には、貫通特化の枠でも貫通ダメージ▲を足さない（通常攻撃の和 normalAttackDamageGroup と違い、射撃ごとの
 * 倍率ダメージと同じ。倍率ダメージは C-1243。バーストのダメージは確かめていない）。burstDamage（slotBurstHit）と damageで共通。
 */
export function computeSkillHit(
  effects: readonly ResolvedSkillDamage[],
  character: CharacterData,
  enemy: EnemyInput,
  trigger: Pick<TriggerDamage, 'attack'>,
  buffs: BuffTotals,
  fullBurstBonus: boolean,
  sustainedDamagePlacement: SustainedDamagePlacement = SUSTAINED_DAMAGE_PLACEMENT,
  coreHitRate = 0,
  /** distance の効果の距離ボーナスの付く割合（撃った枠の通常攻撃と同じ。省略 0） */
  distanceRate = 0,
): SkillHitResult {
  return computeBurstHit({
    attack: trigger.attack,
    // 敵の防御力▼は、ヒットが見る敵の側のバフ（buffs。バーストのヒットは発動の時点の値。C-0795）で防御力を下げる
    enemy: { ...enemy, defence: defenceAfterDown(enemy, buffs) },
    crit: applyCritBuffs(character.crit, buffs),
    attackDamageMultiplier: applyAttackDamageBuffs(buffs),
    elementMultiplier: skillElementMultiplier(character, enemy, buffs),
    effects,
    fullBurstBonus,
    distributedDamageMultiplier: 1 + buffs.distributedDamage,
    sequentialAttackDamage: buffs.sequentialAttackDamage,
    oneEnemyBurstDamage: buffs.oneEnemyBurstDamage,
    allEnemiesBurstDamage: buffs.allEnemiesBurstDamage,
    trueDamage: buffs.trueDamage,
    damageTakenMultiplier: 1 + buffs.damageTaken,
    projectileExplosionMultiplier: explosionHitMultiplier(buffs),
    projectileStickMultiplier: stickHitMultiplier(buffs),
    sustainedDamage: buffs.sustainedDamage,
    sustainedDamagePlacement,
    dotEffect: buffs.dotEffect,
    distance: { rate: distanceRate, bonus: character.bonusRange === null ? 0 : DISTANCE_BONUS },
    // コアダメージ▲（buffs.coreDamage）は、通常攻撃と同じく
    // コアの項に足す（論点 4。アニス：スターのシューティングスター。C-0594。plan/design-anis-star-core-path.md 3.1 節・11.3 節）
    core: { rate: enemy.hasCore ? coreHitRate : 0, damage: character.shot.coreDamageRate - 1 + buffs.coreDamage },
  });
}

/**
 * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1 節）: 値を式の外で決めたヒット（爆発の値には式の補正を掛けない。
 * C-0901・C-0903）。内訳の乗数は computeSkillHit のまま、1 発動の値を value にし、補正（会心・フルバースト・コア・距離）を
 * 掛けない形にする（会心やコアを指定した 1 ヒットの値も value）
 */
export function withSkillHitValue(hit: SkillHitResult, value: number): SkillHitResult {
  return {
    ...hit,
    boost: {
      crit: 0,
      critDamage: 1,
      fullBurst: 0,
      core: 0,
      coreDamage: 0,
      distance: 0,
      distanceBonus: 0,
      total: 1,
      sustained: 0,
    },
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: value })),
    perActivation: value,
  };
}

/**
 * 枠のバーストヒット。定義がない・unsupported・倍率ダメージなしなら null。
 * 攻撃力・会心・攻撃ダメージは通常攻撃と同じバフ後の値（trigger / buffs）を使う。
 */
export function slotBurstHit(
  definition: SkillDefinition | null | undefined,
  levels: SkillLevels,
  character: CharacterData,
  enemy: EnemyInput,
  trigger: Pick<TriggerDamage, 'attack' | 'attackDamageMultiplier'>,
  buffs: BuffTotals,
  /**
   * 撃つ枠（最終最大HP を buffs で求める）。最大HP を攻撃力に合算・換算する burstDamage（addCasterMaxHpRef・convertCasterMaxHpRef）の
   * ときだけ要る
   */
  caster?: Parameters<typeof finalMaxHpOf>[0],
): BurstHitResult | null {
  if (!definition) return null;
  const effects = resolveBurstDamage(definition, character, levels);
  if (effects.length === 0) return null;
  // 最大HP の合算・換算はスロットの burstDamage が 1 つのときだけ（parse/crossChecks.ts）なので、攻撃力を差し替えてよい
  const { addCasterMaxHpRatio: add, convertCasterMaxHpRatio: convert } = effects[0]!;
  if ((add !== undefined || convert !== undefined) && caster === undefined)
    throw new RangeError(
      `character ${character.resourceId}: addCasterMaxHpRef and convertCasterMaxHpRef need the caster`,
    );
  // 最大HP から作る攻撃力は、最終攻撃力と同じく整数に丸めてから防御力を引く（C-0027。キロの換算で 1 の位まで合う。V-0811）
  const hpAttack = (ratio: number) => Math.round(ratio * finalMaxHpOf(caster!, buffs));
  const attacked =
    add !== undefined
      ? { ...trigger, attack: trigger.attack + hpAttack(add) }
      : convert !== undefined
        ? { ...trigger, attack: hpAttack(convert) }
        : trigger;
  return computeSkillHit(effects, character, enemy, attacked, buffs, BURST_SKILL_FULL_BURST_BONUS);
}
