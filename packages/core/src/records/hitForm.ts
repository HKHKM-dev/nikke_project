// 1 ヒットの値の計算の形の候補（V-0946「条件」が正。候補 H は V-0945・C-1675）。
// 形の式と因子は hitValue.ts（モデルが通常攻撃の 1 ヒットに使う形 DISPLAYED_HIT_FORM もそこ）。ここは候補の軸と一覧、倍率ダメージの
// 1 ヒットの因子の取り出し（V-0959「条件」。モデルは倍率ダメージの 1 ヒットに形を使わない。C-1689 は仮説）を持つ。
// 録画から読んだ 1 ヒットの整数と候補を比べる道具（scripts/records-hit-form.ts）が使う。
import { DISPLAYED_HIT_FORM, hitFormHit, unitFactors, type HitFactors, type HitForm } from '../hitValue.ts';
import type { SimResult } from '../sim/engine.ts';
import { oneHitPatternTerms, type BurstHitResult } from '../skills/burstDamage.ts';
import { partialShotAt } from './observations/metrics/damage.ts';

/** フレーム frame の発が部分チャージの発か（フルチャージの倍率に届かない発。指標と同じ partialShotAt で引く） */
export function isPartialChargeShot(result: SimResult, slotIndex: number, frame: number): boolean {
  return partialShotAt(result, slotIndex, frame) !== undefined;
}

/** 倍率ダメージの 1 ヒットの因子か、候補で計算しない理由 */
export type SkillHitFactors = { factors: HitFactors } | { skip: string };

/**
 * 倍率ダメージ 1 回の内訳（computeBurstHit の結果）から、1 ヒットの因子を取り出す（V-0959「条件」）。B = 攻撃力 − 防御力、W = 効果の倍率、
 * G の項 = 会心・コア・距離（パターン。指標と同じ oneHitPatternTerms）とフルバースト、A = 攻撃ダメージ▲の和（順番攻撃・対象の句ごとのバーストスキルダメージ▲は同じ和）、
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
  const { crit, core, distance } = oneHitPatternTerms(hit, pattern);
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

/** 候補（形の作り方の組。hitValue.ts の HitForm） */
export type HitFormCandidate = HitForm & { range: (typeof HIT_FORM_RANGES)[number] };

/** 候補の全部（R × G × C。受けるダメージ▲の乗数は 単精度(1 + m(和))）。十進の倍精度（hitValue.ts の decimalHitValue）は含めない */
export const HIT_FORM_CANDIDATES: readonly HitFormCandidate[] = HIT_FORM_RANGES.flatMap((range) =>
  HIT_FORM_GROUPS.flatMap((group) =>
    HIT_FORM_CHARGES.map((charge) => ({ range, group, charge, taken: 'single' as const })),
  ),
);

/** 候補 H（V-0945。C-1675）: R0・G1・C1 */
export const HIT_FORM_H: HitFormCandidate = { range: '', group: 'G1', charge: 'C1', taken: 'single' };

/** C-1688 の形（H'）: H から、受けるダメージ▲の乗数だけを 1 + m(和) の倍精度の和にした形。モデルが使う形と同じもの */
export const HIT_FORM_C1688: HitFormCandidate = { ...DISPLAYED_HIT_FORM, range: '' };
/** C-1688 の形の、受けるダメージ▲の乗数を十進の値にした形（C-1688 は sum と見分けていない） */
export const HIT_FORM_C1688_DECIMAL: HitFormCandidate = { ...HIT_FORM_H, taken: 'decimal' };

const rangeName = (range: string): string => (range === '' ? 'R0' : `R-${range}`);
export const hitFormName = (c: HitFormCandidate): string =>
  `${rangeName(c.range)}/${c.group}/${c.charge}${c.taken === 'single' ? '' : `/T-${c.taken}`}`;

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
