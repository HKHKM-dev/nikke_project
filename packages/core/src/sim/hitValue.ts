// 1 ヒットの表示の値（plan/design-hit-value-form.md）。会心・コア・距離ボーナスが決まった 1 ヒットを、因子（1e-4 単位の整数）から
// 計算する。通常攻撃の 1 ヒットは C-1688 の形（displayedHit）。総ダメージ（期待値。damage.ts・sim）はこの値を使わない。
// 観測値と比べる指標（records/observations/metrics/damage.ts）と、形の候補を比べる道具（records/hitForm.ts）が使う。
import { DISTANCE_BONUS, type TriggerDamage } from './damage.ts';
import { applyCritBuffs, pelletsPerShot, scaleBasisPoints } from './effects/buffs.ts';
import type { CharacterData } from '../types.ts';

/** 1 ヒットの因子（V-0946「条件」）。倍率はどれも 1e-4 単位の整数 */
export type HitFactors = {
  /** B: 攻撃力 − 防御力（整数。防御力無視の発は攻撃力） */
  base: number;
  /** W: 武器倍率（通常攻撃ダメージ倍率▲込み。SG は 1 トリガーの値）。倍率ダメージは効果の倍率 */
  weapon: number;
  /** SG の 1 発のペレットの数（ほかは 1）。最後に割る */
  pellets: number;
  /** C: フルチャージの倍率のうち、倍率▲を掛けて丸めた素の倍率（チャージ武器でなければ 10000） */
  chargeScaled: number;
  /** C: フルチャージの倍率のうち、足し算の▲ */
  chargeAdd: number;
  /** G の項（1 を含まない） */
  group: { core: number; crit: number; distance: number; fullBurst: number };
  /** A: 攻撃ダメージ▲の和（同じ和に入る▲を含む。1 を含まない） */
  attackDamage: number;
  /** T: 受けるダメージ▲の和（1 を含まない） */
  damageTaken: number;
  /** E: 属性（1 を含まない） */
  element: number;
};

/** 1 ヒットのパターン（コアに当たったか・会心したか・距離ボーナスが付いたか。'model' はその区間のモデルの距離ボーナス） */
export type HitPattern = { core: boolean; crit: boolean; distance: boolean | 'model' };

/**
 * 通常攻撃の 1 ヒットのパターンの項（倍率グループに足すコア・会心・距離。1 を含まない）と、1 発のペレットの数
 * （sim/effects/buffs.ts の pelletsPerShot）
 */
export function hitPatternTerms(
  t: TriggerDamage,
  character: CharacterData,
  enemyHasCore: boolean,
  pattern: HitPattern,
): { core: number; crit: number; distance: number; pellets: number } {
  const shot = t.buffs.weapon?.shot ?? character.shot;
  const core = pattern.core && enemyHasCore ? shot.coreDamageRate - 1 + t.buffs.coreDamage : 0;
  const crit = pattern.crit ? applyCritBuffs(character.crit, t.buffs).damage - 1 : 0;
  // distance 'model' は、その区間のモデルの距離ボーナス（条件が自動の枠では、
  // 着地点と適正最小射程距離▲ で決まる。配分の区間は重みの平均。plan/design-agent-bunny.md 10 節）。帯の中か外かもモデルと比べる
  const distance =
    pattern.distance === 'model'
      ? t.boost.distance
      : pattern.distance && character.bonusRange !== null
        ? DISTANCE_BONUS
        : 0;
  return { core, crit, distance, pellets: pelletsPerShot(shot.shotCount, t.buffs) };
}

const toUnits = (x: number): number => Math.round(x * 10000);
const onUnits = (x: number): boolean => Math.abs(x * 10000 - Math.round(x * 10000)) < 1e-6;

/**
 * 通常攻撃の 1 トリガーの値から、1 ヒットの因子を取り出す。因子が 1e-4 単位の整数に乗らないときは undefined（距離ボーナスが
 * 着地点の配分の平均の区間など）。部分チャージの発は、足し算の▲が負になるものだけ undefined になる（▲の大きい発や進みが 0 の発は通る）
 * ので、使う側が発のフレームで先に除く（形は 1e-4 単位の整数から単精度の値を作るので、計算できない。指標の normalHitFactors）。
 * 取り出した因子が式と合うことは、使う側が decimalHitValue と端数つきの値で確かめる
 */
export function hitFactorsOf(
  t: TriggerDamage,
  character: CharacterData,
  enemyHasCore: boolean,
  pattern: HitPattern,
): HitFactors | undefined {
  const shot = t.buffs.weapon?.shot ?? character.shot;
  const { core, crit, distance, pellets } = hitPatternTerms(t, character, enemyHasCore, pattern);
  const weapon = t.weaponMultiplier * t.normalAttackMultiplier;
  const attackDamage = t.attackDamageMultiplier * t.projectileExplosionMultiplier * t.trueDamageMultiplier - 1;
  const damageTaken = t.damageTakenMultiplier - 1;
  const element = t.elementMultiplier - 1;
  const charge = t.chargeMultiplier !== 1;
  const chargeScaled = charge ? scaleBasisPoints(shot.fullChargeDamage * 10000, t.buffs.chargeDamageMultiplier) : 10000;
  const chargeAdd = t.chargeMultiplier - chargeScaled / 10000;
  const base = t.trueDamage ? Math.max(1, t.attack) : t.baseHit;
  // 足し算の▲が負になるのは部分チャージの発（フルチャージの倍率に届かない）。C はフルチャージの倍率の作り方なので、計算しない
  if (toUnits(chargeAdd) < 0) return undefined;
  const terms = {
    weapon,
    chargeAdd,
    core,
    crit,
    distance,
    fullBurst: t.boost.fullBurst,
    attackDamage,
    damageTaken,
    element,
  };
  return unitFactors(base, pellets, chargeScaled, terms);
}

/** 小数の項を 1e-4 単位の整数にした因子。B が整数でないか、項が 1e-4 単位の整数に乗らないときは undefined */
export function unitFactors(
  base: number,
  pellets: number,
  chargeScaled: number,
  terms: Record<
    'weapon' | 'chargeAdd' | 'core' | 'crit' | 'distance' | 'fullBurst' | 'attackDamage' | 'damageTaken' | 'element',
    number
  >,
): HitFactors | undefined {
  if (!Number.isInteger(base) || !Object.values(terms).every(onUnits)) return undefined;
  return {
    base,
    weapon: toUnits(terms.weapon),
    pellets,
    chargeScaled,
    chargeAdd: toUnits(terms.chargeAdd),
    group: {
      core: toUnits(terms.core),
      crit: toUnits(terms.crit),
      distance: toUnits(terms.distance),
      fullBurst: toUnits(terms.fullBurst),
    },
    attackDamage: toUnits(terms.attackDamage),
    damageTaken: toUnits(terms.damageTaken),
    element: toUnits(terms.element),
  };
}

const groupSum = (x: HitFactors): number => x.group.core + x.group.crit + x.group.distance + x.group.fullBurst;

/** 十進の値を倍精度で掛けた端数つきの値（期待値の式と同じ掛け方。形で計算できないヒットの値） */
export function decimalHitValue(x: HitFactors): number {
  return (
    (x.base *
      (x.weapon / 10000) *
      ((x.chargeScaled + x.chargeAdd) / 10000) *
      (1 + groupSum(x) / 10000) *
      (1 + x.attackDamage / 10000) *
      (1 + x.damageTaken / 10000) *
      (1 + x.element / 10000)) /
    x.pellets
  );
}

/**
 * 1 ヒットの計算の形（作り方の組。軸の定義は V-0946「条件」）。
 * - range: P = 単精度(B × W) の後に、単精度で順に掛ける因子の並び（A・T・E の文字。'' は、P の後を全部倍精度で掛ける）
 * - group: 倍率グループの和の作り方。G1 = m(10000 + 項の和)、G2 = 単精度(1 + m(項の和))、G3 = 1 に m(項) を順に単精度で足す
 * - charge: チャージダメージ▲の乗ったフルチャージの倍率の作り方。C1 = m(合計)、C2 = m(素の倍率) + m(足し算の▲)（倍精度の和）、C3 = 十進の値
 * - taken: 受けるダメージ▲の乗数の作り方。single = 単精度(1 + m(和))、sum = 1 + m(和) の倍精度の和（単精度に丸めない）、
 *   decimal = 十進の値（1 + 和 ÷ 10000）
 */
export type HitForm = {
  range: string;
  group: 'G1' | 'G2' | 'G3';
  charge: 'C1' | 'C2' | 'C3';
  taken: 'single' | 'sum' | 'decimal';
};

/**
 * モデルが通常攻撃の 1 ヒットに使う形。
 * - 確定（C-1688）: （攻撃力 − 防御力）× 武器倍率だけを単精度で掛け（range ''）、残りを倍精度で掛けて四捨五入する。因子は
 *   1e-4 単位の整数 × 0.0001f の単精度で、攻撃ダメージ▲の和・属性は 単精度(1 + その値)。受けるダメージ▲の和の乗数は単精度に丸めない。
 * - 置いただけの作り方（見分けられていない。V-0946「条件」）: 倍率グループの和は G1、フルチャージの倍率は C1、受けるダメージ▲の
 *   乗数は倍精度の和（sum。十進の値とは見分けられない）。いまの観測値では、G の 3 つと sum・decimal は C1 の下でどのセルでも同じ整数
 *   （plan/design-hit-value-form.md 3.1 節）
 */
export const DISPLAYED_HIT_FORM = { range: '', group: 'G1', charge: 'C1', taken: 'sum' } as const satisfies HitForm;

const f = Math.fround;
const UNIT = f(0.0001);
/** m(n) = 単精度(n × 0.0001f) */
const single = (units: number): number => f(units * UNIT);
/** 単精度(1 + m(n)) */
const onePlus = (units: number): number => f(1 + single(units));

function chargeValue(x: HitFactors, form: HitForm['charge']): number {
  const total = x.chargeScaled + x.chargeAdd;
  if (form === 'C3') return total / 10000;
  if (form === 'C1' || x.chargeAdd === 0) return single(total);
  return single(x.chargeScaled) + single(x.chargeAdd);
}

function groupValue(x: HitFactors, form: HitForm['group']): number {
  if (form === 'G1') return single(10000 + groupSum(x));
  if (form === 'G2') return onePlus(groupSum(x));
  // G3: コア・会心・距離・フルバーストの順に単精度で足す
  const terms = [x.group.core, x.group.crit, x.group.distance, x.group.fullBurst].filter((v) => v !== 0);
  return terms.reduce((sum, v) => f(sum + single(v)), 1);
}

function takenValue(x: HitFactors, form: HitForm['taken']): number {
  if (form === 'sum') return 1 + single(x.damageTaken);
  if (form === 'decimal') return 1 + x.damageTaken / 10000;
  return onePlus(x.damageTaken);
}

/** 形 form の、四捨五入する前の値 */
function hitFormValue(x: HitFactors, form: HitForm): number {
  const factor: Record<string, number> = {
    A: onePlus(x.attackDamage),
    T: takenValue(x, form.taken),
    E: onePlus(x.element),
    C: chargeValue(x, form.charge),
    G: groupValue(x, form.group),
  };
  let value = f(x.base * single(x.weapon));
  for (const k of form.range) value = f(value * factor[k]!);
  for (const k of 'CGATE') if (!form.range.includes(k)) value *= factor[k]!;
  // SG は 1 トリガーの値（武器倍率は全ペレットの合計）を最後にペレットの数で割る。武器倍率を先に割る形とは見分けていない（V-0945）
  return value / x.pellets;
}

/** 形 form の 1 ヒットの整数（四捨五入。C-0803） */
export const hitFormHit = (x: HitFactors, form: HitForm): number => Math.round(hitFormValue(x, form));

/** 通常攻撃の 1 ヒットの表示の整数（DISPLAYED_HIT_FORM。C-1688） */
export const displayedHit = (x: HitFactors): number => hitFormHit(x, DISPLAYED_HIT_FORM);
