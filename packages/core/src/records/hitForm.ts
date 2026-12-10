// 1 ヒットの値の計算の形の候補（V-0946「条件」が正。出どころは V-0945 の候補 H。C-1675 は仮説）。
// 通常攻撃の 1 ヒットの因子を 1e-4 単位の整数で取り出し、候補ごとの整数の値を出す。モデルの計算（damage.ts）は変えない。
// 録画から読んだ 1 ヒットの整数と候補を比べる道具（scripts/records-hit-form.ts）が使う。
import { DISTANCE_BONUS, partialChargeTriggerDamage, type TriggerDamage } from '../damage.ts';
import type { SimResult } from '../sim/engine.ts';
import { applyCritBuffs, pelletsPerShot, scaleBasisPoints } from '../skills/buffs.ts';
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
export type HitPattern = { core: boolean; crit: boolean; distance: boolean | 'model' };

const toUnits = (x: number): number => Math.round(x * 10000);
const onUnits = (x: number): boolean => Math.abs(x * 10000 - Math.round(x * 10000)) < 1e-6;

/** フレーム frame の発の 1 トリガーの値（部分チャージの発はその発の値。指標 hitDamage と同じ引き方） */
export function shotTriggerOf(result: SimResult, slotIndex: number, frame: number): TriggerDamage {
  const segment = result.slots[slotIndex]?.segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  const partial = result.shots[slotIndex]?.partialShots?.find((p) => p.frame === frame);
  return partial === undefined ? segment.trigger : partialChargeTriggerDamage(segment.trigger, partial.progress);
}

/**
 * 1 トリガーの値から、1 ヒットの因子を取り出す。因子が 1e-4 単位の整数に乗らないとき（部分チャージの発など）は undefined
 * （候補は 1e-4 単位の整数から単精度の値を作るので、計算できない）
 */
export function hitFactorsOf(
  trigger: TriggerDamage,
  character: CharacterData,
  enemyHasCore: boolean,
  pattern: HitPattern,
): HitFactors | undefined {
  const t = trigger;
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
  const parts = [weapon, attackDamage, damageTaken, element, core, crit, distance, t.boost.fullBurst, chargeAdd];
  if (!Number.isInteger(base) || !parts.every(onUnits)) return undefined;
  return {
    base,
    weapon: toUnits(weapon),
    pellets: pelletsPerShot(shot.shotCount, t.buffs),
    chargeScaled,
    chargeAdd: toUnits(chargeAdd),
    group: {
      core: toUnits(core),
      crit: toUnits(crit),
      distance: toUnits(distance),
      fullBurst: toUnits(t.boost.fullBurst),
    },
    attackDamage: toUnits(attackDamage),
    damageTaken: toUnits(damageTaken),
    element: toUnits(element),
  };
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
export const HIT_FORM_RANGES = [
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
export const HIT_FORM_GROUPS = ['G1', 'G2', 'G3'] as const;
/** C: チャージダメージ▲の乗ったフルチャージの倍率の作り方 */
export const HIT_FORM_CHARGES = ['C1', 'C2', 'C3'] as const;

export type HitFormCandidate = {
  range: (typeof HIT_FORM_RANGES)[number];
  group: (typeof HIT_FORM_GROUPS)[number];
  charge: (typeof HIT_FORM_CHARGES)[number];
};

/** 候補の全部（R × G × C）。D は含めない（decimalHitValue） */
export const HIT_FORM_CANDIDATES: readonly HitFormCandidate[] = HIT_FORM_RANGES.flatMap((range) =>
  HIT_FORM_GROUPS.flatMap((group) => HIT_FORM_CHARGES.map((charge) => ({ range, group, charge }))),
);

/** 候補 H（V-0945。C-1675）: R0・G1・C1 */
export const HIT_FORM_H: HitFormCandidate = { range: '', group: 'G1', charge: 'C1' };

export const rangeName = (range: string): string => (range === '' ? 'R0' : `R-${range}`);
export const hitFormName = (c: HitFormCandidate): string => `${rangeName(c.range)}/${c.group}/${c.charge}`;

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

/** 候補の、四捨五入する前の値 */
export function hitFormValue(x: HitFactors, c: HitFormCandidate): number {
  const factor: Record<string, number> = {
    A: onePlus(x.attackDamage),
    T: onePlus(x.damageTaken),
    E: onePlus(x.element),
    C: chargeValue(x, c.charge),
    G: groupValue(x, c.group),
  };
  let value = f(x.base * single(x.weapon));
  for (const k of c.range) value = f(value * factor[k]!);
  for (const k of 'CGATE') if (!c.range.includes(k)) value *= factor[k]!;
  return value / x.pellets;
}

/** 候補の 1 ヒットの整数（四捨五入） */
export const hitFormHit = (x: HitFactors, c: HitFormCandidate): number => Math.round(hitFormValue(x, c));

/** 値ごとの候補の組を 1 行の文にする（「値 = 範囲 ×（G・C の組）」。V-0946 の予測の指標の note と同じ形） */
export function hitFormGroupsText(x: HitFactors): string {
  const byValue = new Map<number, HitFormCandidate[]>();
  for (const c of HIT_FORM_CANDIDATES) {
    const v = hitFormHit(x, c);
    byValue.set(v, [...(byValue.get(v) ?? []), c]);
  }
  const values = [...byValue.keys()].sort((a, b) => a - b);
  if (values.length === 1) return `どの候補も ${values[0]}`;
  const all = HIT_FORM_GROUPS.length * HIT_FORM_CHARGES.length;
  return values
    .map((v) => {
      // G・C の組ごとの範囲の集まり → 同じ集まりの組をまとめる
      const byForm = new Map<string, string[]>();
      for (const c of byValue.get(v)!) {
        const key = `${c.group}${c.charge}`;
        byForm.set(key, [...(byForm.get(key) ?? []), rangeName(c.range)]);
      }
      const byRanges = new Map<string, string[]>();
      for (const [form, ranges] of byForm) {
        const key = ranges.length === HIT_FORM_RANGES.length ? '範囲はどれでも' : ranges.join(' ');
        byRanges.set(key, [...(byRanges.get(key) ?? []), form]);
      }
      const parts = [...byRanges].map(
        ([ranges, forms]) => `${ranges}${forms.length === all ? '' : ` ×（${forms.join(' ')}）`}`,
      );
      return `${v} = ${parts.join('、')}`;
    })
    .join(' ／ ');
}
