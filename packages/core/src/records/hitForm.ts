// 1 ヒットの値の計算の形の候補（V-0946「条件」が正。候補 H は V-0945・C-1675）。
// 通常攻撃と倍率ダメージの 1 ヒットの因子を 1e-4 単位の整数で取り出し、候補ごとの整数の値を出す。モデルの計算（damage.ts・
// skills/burstDamage.ts）は変えない。倍率ダメージへの当てはめは V-0959「条件」が正。
// 録画から読んだ 1 ヒットの整数と候補を比べる道具（scripts/records-hit-form.ts）が使う。
import { DISTANCE_BONUS, partialChargeTriggerDamage, type TriggerDamage } from '../damage.ts';
import type { SimResult } from '../sim/engine.ts';
import { applyCritBuffs, pelletsPerShot, scaleBasisPoints } from '../skills/buffs.ts';
import type { BurstHitResult } from '../skills/burstDamage.ts';
import type { CharacterData } from '../types.ts';

/** 1 ヒットの因子（V-0946「条件」）。倍率はどれも 1e-4 単位の整数 */
export type HitFactors = {
  /** B: 攻撃力 − 防御力（整数。防御力無視の発は攻撃力） */
  base: number;
  /** W: 武器倍率（通常攻撃ダメージ倍率▲込み。SG は 1 トリガーの値） */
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

/** 1 ヒットのパターン（指標 hitDamage の引数と同じ） */
type HitPattern = { core: boolean; crit: boolean; distance: boolean | 'model' };

const toUnits = (x: number): number => Math.round(x * 10000);
const onUnits = (x: number): boolean => Math.abs(x * 10000 - Math.round(x * 10000)) < 1e-6;

/**
 * フレーム frame の発の 1 トリガーの値（部分チャージの発はその発の値）。指標 hitDamage の引き方
 * （observations/metrics/damage.ts の shotTriggerAt）と同じ形
 */
export function shotTriggerOf(result: SimResult, slotIndex: number, frame: number): TriggerDamage {
  const segment = result.slots[slotIndex]?.segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  const partial = result.shots[slotIndex]?.partialShots?.find((p) => p.frame === frame);
  return partial === undefined ? segment.trigger : partialChargeTriggerDamage(segment.trigger, partial.progress);
}

/** フレーム frame の発が部分チャージの発か（フルチャージの倍率に届かない発。進みが 0 の発も含む） */
export function isPartialChargeShot(result: SimResult, slotIndex: number, frame: number): boolean {
  return result.shots[slotIndex]?.partialShots?.some((p) => p.frame === frame) === true;
}

/**
 * 1 トリガーの値から、1 ヒットの因子を取り出す。因子が 1e-4 単位の整数に乗らないときは undefined。部分チャージの発は、足し算の▲が
 * 負になるものだけ undefined になる（▲の大きい発や進みが 0 の発は通る）ので、使う側が isPartialChargeShot で先に除く
 * （候補は 1e-4 単位の整数から単精度の値を作るので、計算できない）。パターンの項（コア・会心・距離）とペレットの数は、指標 hitDamage
 * （observations/metrics/damage.ts）と同じ式。取り出した因子がモデルと合うことは、使う側が decimalHitValue とモデルの値で確かめる
 */
export function hitFactorsOf(
  t: TriggerDamage,
  character: CharacterData,
  enemyHasCore: boolean,
  pattern: HitPattern,
): HitFactors | undefined {
  const shot = t.buffs.weapon?.shot ?? character.shot;
  const core = pattern.core && enemyHasCore ? shot.coreDamageRate - 1 + t.buffs.coreDamage : 0;
  const crit = pattern.crit ? applyCritBuffs(character.crit, t.buffs).damage - 1 : 0;
  const distance =
    pattern.distance === 'model'
      ? t.boost.distance
      : pattern.distance && character.bonusRange !== null
        ? DISTANCE_BONUS
        : 0;
  const weapon = t.weaponMultiplier * t.normalAttackMultiplier;
  const attackDamage = t.attackDamageMultiplier * t.projectileExplosionMultiplier * t.trueDamageMultiplier - 1;
  const damageTaken = t.damageTakenMultiplier - 1;
  const element = t.elementMultiplier - 1;
  const charge = t.chargeMultiplier !== 1;
  const chargeScaled = charge ? scaleBasisPoints(shot.fullChargeDamage * 10000, t.buffs.chargeDamageMultiplier) : 10000;
  const chargeAdd = t.chargeMultiplier - chargeScaled / 10000;
  const base = t.trueDamage ? Math.max(1, t.attack) : t.baseHit;
  // 足し算の▲が負になるのは部分チャージの発（フルチャージの倍率に届かない）。候補の C はフルチャージの倍率の作り方なので、計算しない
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
  return unitFactors(base, pelletsPerShot(shot.shotCount, t.buffs), chargeScaled, terms);
}

/** 小数の項を 1e-4 単位の整数にした因子。B が整数でないか、項が 1e-4 単位の整数に乗らないときは undefined */
function unitFactors(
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

/** 倍率ダメージの 1 ヒットの因子か、候補で計算しない理由 */
export type SkillHitFactors = { factors: HitFactors } | { skip: string };

/**
 * 倍率ダメージ 1 回の内訳（computeBurstHit の結果）から、1 ヒットの因子を取り出す（V-0959「条件」）。B = 攻撃力 − 防御力、W = 効果の倍率、
 * G の項 = 会心・コア・距離（パターン）とフルバースト、A = 攻撃ダメージ▲の和（順番攻撃・対象の句ごとのバーストスキルダメージ▲は同じ和）、
 * T = 受けるダメージ▲の和、E = 属性。フルチャージの倍率は無い（10000）。効果が 1 つの倍率ダメージ・追加ダメージだけを扱い、分配・
 * 防御力無視・持続ダメージ▲の乗る tick・確率のきっかけは計算しない（V-0945 の集まり B と同じ）。内訳に無い乗数（発射体の▲・スタックの数・
 * 式の外で決めた値）は因子に入らないので、使う側が decimalHitValue とモデルの値で確かめて除く
 */
export function skillHitFactorsOf(
  hit: BurstHitResult,
  pattern: { crit: boolean; core: boolean; distance: boolean },
): SkillHitFactors {
  const only = hit.perEffect.length === 1 ? hit.perEffect[0]!.effect : undefined;
  if (only === undefined) return { skip: '効果が 1 つでない' };
  if (only.damageType === 'distributed' || only.damageType === 'true') return { skip: '分配か防御力無視' };
  if (only.sustained === true) return { skip: '持続ダメージ▲の乗る tick' };
  if (hit.chance !== undefined || hit.onSkillCritRate !== undefined) return { skip: '確率のきっかけ' };
  const attackDamage =
    hit.attackDamageMultiplier *
      (only.sequential === true ? hit.sequentialAttackDamageMultiplier : 1) *
      (only.oneEnemy === true ? hit.oneEnemyBurstDamageMultiplier : 1) *
      (only.allEnemies === true ? hit.allEnemiesBurstDamageMultiplier : 1) -
    1;
  const crit = pattern.crit ? hit.boost.critDamage - 1 : 0;
  const core = pattern.core ? hit.boost.coreDamage : 0;
  const distance = pattern.distance ? hit.boost.distanceBonus : 0;
  const factors = unitFactors(hit.baseHit, 1, 10000, {
    weapon: hit.multiplier,
    chargeAdd: 0,
    core,
    crit,
    distance,
    fullBurst: hit.boost.fullBurst,
    attackDamage,
    damageTaken: hit.damageTakenMultiplier - 1,
    element: hit.elementMultiplier - 1,
  });
  return factors === undefined ? { skip: '因子が 1e-4 単位の整数に乗らない' } : { factors };
}

const groupSum = (x: HitFactors): number => x.group.core + x.group.crit + x.group.distance + x.group.fullBurst;

/** D（いまのモデル）: 十進の値を倍精度で掛けた端数つきの値 */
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

// ---- 候補（V-0946「条件」の R・G・C の軸） ----

/** R: P = 単精度(B × W) の後に、単精度で順に掛ける因子の並び（A・T・E。'' は R0 = H） */
const HIT_FORM_RANGES = [
  '',
  'A',
  'T',
  'E',
  'AT',
  'TA',
  'AE',
  'EA',
  'TE',
  'ET',
  'ATE',
  'AET',
  'TAE',
  'TEA',
  'EAT',
  'ETA',
] as const;
/** G: 倍率グループの和の作り方 */
const HIT_FORM_GROUPS = ['G1', 'G2', 'G3'] as const;
/** C: チャージダメージ▲の乗ったフルチャージの倍率の作り方 */
const HIT_FORM_CHARGES = ['C1', 'C2', 'C3'] as const;

export type HitFormCandidate = {
  range: (typeof HIT_FORM_RANGES)[number];
  group: (typeof HIT_FORM_GROUPS)[number];
  charge: (typeof HIT_FORM_CHARGES)[number];
  /**
   * 受けるダメージ▲の乗数の作り方（C-1688）。省略は 単精度(1 + m(和))。sum は 1 + m(和) の倍精度の和（単精度に丸めない）、
   * decimal は十進の値（1 + 和 ÷ 10000）。HIT_FORM_CANDIDATES の候補には無い
   */
  taken?: 'sum' | 'decimal';
};

/** 候補の全部（R × G × C）。D は含めない（decimalHitValue） */
export const HIT_FORM_CANDIDATES: readonly HitFormCandidate[] = HIT_FORM_RANGES.flatMap((range) =>
  HIT_FORM_GROUPS.flatMap((group) => HIT_FORM_CHARGES.map((charge) => ({ range, group, charge }))),
);

/** 候補 H（V-0945。C-1675）: R0・G1・C1 */
export const HIT_FORM_H: HitFormCandidate = { range: '', group: 'G1', charge: 'C1' };

/** C-1688 の形（H'）: H から、受けるダメージ▲の乗数だけを 1 + m(和) の倍精度の和にした形 */
export const HIT_FORM_C1688: HitFormCandidate = { ...HIT_FORM_H, taken: 'sum' };
/** C-1688 の形の、受けるダメージ▲の乗数を十進の値にした形（C-1688 は sum と見分けていない） */
export const HIT_FORM_C1688_DECIMAL: HitFormCandidate = { ...HIT_FORM_H, taken: 'decimal' };

const rangeName = (range: string): string => (range === '' ? 'R0' : `R-${range}`);
export const hitFormName = (c: HitFormCandidate): string =>
  `${rangeName(c.range)}/${c.group}/${c.charge}${c.taken === undefined ? '' : `/T-${c.taken}`}`;

const f = Math.fround;
const UNIT = f(0.0001);
/** m(n) = 単精度(n × 0.0001f) */
const single = (units: number): number => f(units * UNIT);
/** 単精度(1 + m(n)) */
const onePlus = (units: number): number => f(1 + single(units));

function chargeValue(x: HitFactors, form: HitFormCandidate['charge']): number {
  const total = x.chargeScaled + x.chargeAdd;
  if (form === 'C3') return total / 10000;
  if (form === 'C1' || x.chargeAdd === 0) return single(total);
  return single(x.chargeScaled) + single(x.chargeAdd);
}

function groupValue(x: HitFactors, form: HitFormCandidate['group']): number {
  if (form === 'G1') return single(10000 + groupSum(x));
  if (form === 'G2') return onePlus(groupSum(x));
  // G3: コア・会心・距離・フルバーストの順に単精度で足す
  const terms = [x.group.core, x.group.crit, x.group.distance, x.group.fullBurst].filter((v) => v !== 0);
  return terms.reduce((sum, v) => f(sum + single(v)), 1);
}

function takenValue(x: HitFactors, form: HitFormCandidate['taken']): number {
  if (form === 'sum') return 1 + single(x.damageTaken);
  if (form === 'decimal') return 1 + x.damageTaken / 10000;
  return onePlus(x.damageTaken);
}

/** 候補の、四捨五入する前の値 */
function hitFormValue(x: HitFactors, c: HitFormCandidate): number {
  const factor: Record<string, number> = {
    A: onePlus(x.attackDamage),
    T: takenValue(x, c.taken),
    E: onePlus(x.element),
    C: chargeValue(x, c.charge),
    G: groupValue(x, c.group),
  };
  let value = f(x.base * single(x.weapon));
  for (const k of c.range) value = f(value * factor[k]!);
  for (const k of 'CGATE') if (!c.range.includes(k)) value *= factor[k]!;
  // SG は 1 トリガーの値（武器倍率は全ペレットの合計）を最後にペレットの数で割る。武器倍率を先に割る形とは見分けていない（V-0945）
  return value / x.pellets;
}

/** 候補の 1 ヒットの整数（四捨五入） */
export const hitFormHit = (x: HitFactors, c: HitFormCandidate): number => Math.round(hitFormValue(x, c));

function groupBy<K, V>(items: Iterable<V>, keyOf: (v: V) => K): Map<K, V[]> {
  const map = new Map<K, V[]>();
  for (const v of items) {
    const key = keyOf(v);
    const list = map.get(key);
    if (list === undefined) map.set(key, [v]);
    else list.push(v);
  }
  return map;
}

/** 値ごとの候補の組を 1 行の文にする（「値 = 範囲 ×（G・C の組）」。V-0946 の予測の指標の note と同じ形） */
export function hitFormGroupsText(x: HitFactors): string {
  const byValue = [...groupBy(HIT_FORM_CANDIDATES, (c) => hitFormHit(x, c))].sort(([a], [b]) => a - b);
  if (byValue.length === 1) return `どの候補も ${byValue[0]![0]}`;
  const all = HIT_FORM_GROUPS.length * HIT_FORM_CHARGES.length;
  return byValue
    .map(([value, candidates]) => {
      // G・C の組ごとの範囲の集まり → 同じ集まりの組をまとめる
      const byForm = groupBy(candidates, (c) => `${c.group}${c.charge}`);
      const byRanges = groupBy(byForm, ([, cs]) =>
        cs.length === HIT_FORM_RANGES.length ? '範囲はどれでも' : cs.map((c) => rangeName(c.range)).join(' '),
      );
      const parts = [...byRanges].map(
        ([ranges, forms]) => `${ranges}${forms.length === all ? '' : ` ×（${forms.map(([form]) => form).join(' ')}）`}`,
      );
      return `${value} = ${parts.join('、')}`;
    })
    .join(' ／ ');
}
