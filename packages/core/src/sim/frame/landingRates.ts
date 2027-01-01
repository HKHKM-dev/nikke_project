// 的の表から、着地点と命中率▲▼でのコア命中率・弾丸命中率を引く（式の決まりは sim/frame/landing.ts の冒頭）。
import type { HitRateN } from '../effects/buffs.ts';
import { muzzleHitsOf } from '../../weapons.ts';
import type {
  CharacterData,
  TargetRateByProjectile,
  TargetRateTable,
  CoreHitRateTable,
  TargetRateRow,
  LandingPoint,
  TargetProfile,
} from '../../types.ts';

/** 弾の種類のキー `<fireType>:<弾速>`（plan/design-rl-core-by-projectile.md 3.1 節）。飛ぶ弾でなければ null */
export function projectileKeyOf(character: CharacterData): string | null {
  const projectile = character.shot.projectile;
  return projectile === undefined ? null : `${character.shot.fireType}:${projectile.speed}`;
}

/**
 * V-0119: 弾の種類の行のキー。爆発の範囲まで書いた `<fireType>:<弾速>:<爆発の範囲>` の行があればそれ、無ければ
 * `<fireType>:<弾速>`（爆発の範囲で振る舞いの違う弾だけ、行を分ける。C-0424）。飛ぶ弾でなければ null
 */
function projectileRowKeyOf(by: TargetRateByProjectile['byProjectile'], character: CharacterData): string | null {
  const key = projectileKeyOf(character);
  const range = character.shot.projectile?.explosionRange;
  if (key === null) return null;
  const withRange = range === undefined ? null : `${key}:${range}`;
  return withRange !== null && withRange in by ? withRange : key;
}

/** 行を引く表（コア命中率の表だけ fire_type の行 fireTypes を持つ） */
type RateTableLookup = TargetRateTable & Pick<CoreHitRateTable, 'fireTypes' | 'dualWield' | 'shrinkingSg'>;

function isByProjectile(cell: TargetRateRow | TargetRateByProjectile): cell is TargetRateByProjectile {
  return 'byProjectile' in cell;
}

/**
 * キャラの行（武器種の行。弾の種類ごとの行なら、そのキャラの弾の種類の行）。null = 未測定。
 * コア命中率の表に fire_type の行（fireTypes）があれば、それを先に引く（plan/design-new-chars-1029.md 12.2 節の a）。
 * 次に、二丁持ちなら二丁持ちの行（dualWield）、撃つたびに照準円が縮む SG ならその行（shrinkingSg。V-1059）
 */
export function rateRowOf(table: RateTableLookup, character: CharacterData): TargetRateRow | null {
  const byFireType = table.fireTypes?.[character.shot.fireType];
  if (byFireType !== undefined) return byFireType;
  // 二丁持ちの行（コア命中率の表だけ。plan/design-quency-eq.md 2 節の論点 1）
  const dual =
    muzzleHitsOf(character.weaponType, character.shot) > 1 ? table.dualWield?.[character.weaponType] : undefined;
  if (dual !== undefined) return dual;
  const circle = character.shot.accuracy;
  if (character.weaponType === 'SG' && circle !== undefined && circle.autoEnd < circle.autoStart && table.shrinkingSg)
    return table.shrinkingSg;
  const cell = table[character.weaponType];
  if (cell === null || cell === undefined) return null;
  if (!isByProjectile(cell)) return cell;
  const key = projectileRowKeyOf(cell.byProjectile, character);
  return key === null ? null : (cell.byProjectile[key] ?? null);
}

/**
 * 弾の種類ごとの行に、そのキャラの弾の種類が未測定（null）と書いてあるか。測ってはいないが、表とは違うと分かっている
 * 弾の種類（C-0171 の外す側）の注記に使う。表に無いキー（新しい弾の種類）は false
 */
export function projectileRowListedUnmeasured(table: TargetRateTable, character: CharacterData): boolean {
  const cell = table[character.weaponType];
  if (cell === null || cell === undefined || !isByProjectile(cell)) return false;
  const key = projectileRowKeyOf(cell.byProjectile, character);
  return key !== null && key in cell.byProjectile && cell.byProjectile[key] === null;
}

/** 行の値（着地点の id → 帯 → all の順）。無ければ undefined */
export function rateAtLanding(row: TargetRateRow, landing: Pick<LandingPoint, 'id' | 'band'>): number | undefined {
  return row[landing.id] ?? row[landing.band] ?? row.all;
}

/** 表の値（着地点の id → 帯 → all の順）。null = 未測定 */
export function targetRateOf(table: RateTableLookup, character: CharacterData, landing: LandingPoint): number | null {
  const row = rateRowOf(table, character);
  if (row === null) return null;
  return rateAtLanding(row, landing) ?? null;
}

/** 命中率の和 N と値の組の列 */
type ValuesByN = readonly (readonly [n: number, value: number])[];

/**
 * 1 か所の着地点の命中率▼の値。core はコア命中率、coreRatio は的の表のコア命中率に掛ける倍率（最初の段の値 base を持たない行）、
 * bullet は弾丸命中率
 */
export type HitRateDownAt = { core: ValuesByN; coreRatio: ValuesByN; bullet: ValuesByN };

/** N の値（浮動小数の和のずれを見込んで 1e-9 で比べる）。無ければ undefined */
function valueAtN(values: ValuesByN | undefined, n: number): number | undefined {
  return values?.find(([key]) => Math.abs(key - n) < 1e-9)?.[1];
}

/**
 * plan/design-maids.md 8.2・8.3・8.6 節（V-0683・V-0870）: 武器種と着地点の命中率▼の値。コア命中率は着地点の最初の段の値 × N の倍率
 * （最初の段の値を持たない行は、N の倍率だけを coreRatio に置く。測ったのは武器種の行のキャラだけなので、コア命中率を弾の種類・
 * 二丁持ちの行で引くキャラには置かない）、弾丸命中率は N の行の値（行に無い着地点は持たない）。的の▼の表にその武器種が無ければ undefined
 */
export function hitRateDownAt(
  profile: Pick<TargetProfile, 'hitRateDown' | 'coreHitRate'>,
  character: CharacterData,
  landing: Pick<LandingPoint, 'id' | 'band'>,
): HitRateDownAt | undefined {
  const entry = profile.hitRateDown?.[character.weaponType];
  if (entry === undefined) return undefined;
  const core: [number, number][] = [];
  const coreRatio: [number, number][] = [];
  if (entry.core !== undefined && entry.core.base === undefined) {
    if (rateRowOf(profile.coreHitRate, character) === profile.coreHitRate[character.weaponType])
      for (const [n, r] of Object.entries(entry.core.ratio)) coreRatio.push([Number(n), r]);
  } else if (entry.core?.base !== undefined) {
    const base = rateAtLanding(entry.core.base, landing);
    if (base !== undefined) for (const [n, r] of Object.entries(entry.core.ratio)) core.push([Number(n), base * r]);
  }
  const bullet: [number, number][] = [];
  for (const [n, row] of Object.entries(entry.bullet ?? {})) {
    const v = rateAtLanding(row, landing);
    if (v !== undefined) bullet.push([Number(n), v]);
  }
  return core.length === 0 && coreRatio.length === 0 && bullet.length === 0 ? undefined : { core, coreRatio, bullet };
}

/**
 * ▼の表 values の、▼の側の和 n − up のときの値。▲が同時でも▲は効かない（C-1828。和が 0 以上は C-1829（仮説）。
 * plan/design-maids.md 10 節）。▼が無ければ（n − up = 0）表に行が無いので undefined
 */
export function downValueAt(values: ValuesByN | undefined, hitRate: HitRateN): number | undefined {
  return valueAtN(values, hitRate.n - hitRate.up);
}

/**
 * 命中率▲がコア命中率に効く形（coreHitRateUpFormOf）。sum は和（coreHitRateWithHitRateUp）、exponent は指数・和
 * （exponentSumHitRateUp）、startBody は撃ち始めのヒット順の胴体の割合 ratios から縮める形（startBodyHitRateUp）
 */
export type CoreHitRateUpForm = 'sum' | 'exponent' | { readonly startBody: readonly number[] };

/**
 * 的の表のコア命中率 p を、命中率の和 hitRate で出し直す。命中率▼の値 down に値があればそれ（downValueAt。
 * plan/design-maids.md 8.2・10 節）、▲が無く N の倍率（coreRatio）があれば p × 倍率（同 8.6 節。▲と同時は測っていない）。ほかは N で
 * ▲の式（N ≤ 0 は p のまま）を form の形で当てる
 */
export function coreHitRateAt(
  p: number,
  hitRate: HitRateN,
  down: HitRateDownAt | undefined,
  form: CoreHitRateUpForm = 'sum',
): number {
  const core = downValueAt(down?.core, hitRate);
  if (core !== undefined) return core;
  const ratio = hitRate.up === 0 ? downValueAt(down?.coreRatio, hitRate) : undefined;
  if (ratio !== undefined) return p * ratio;
  if (form === 'sum') return coreHitRateWithHitRateUp(p, hitRate.n);
  if (form === 'exponent') return exponentSumHitRateUp(p, hitRate.n);
  return startBodyHitRateUp(p, hitRate.n, form.startBody);
}

/**
 * 着地点 landing の character のコア命中率に命中率▲が効く形。銃口 1 つの SMG の近は指数・和（coreHitRateUpIsExponent）、的に
 * 武器種の撃ち始めの胴体の割合（TargetProfile.startBodyRatios。MG。C-1554）があればそれから縮める形、ほかは和（C-0036）
 */
export function coreHitRateUpFormOf(
  profile: Pick<TargetProfile, 'startBodyRatios'>,
  character: Pick<CharacterData, 'weaponType' | 'shot'>,
  landing: Pick<LandingPoint, 'band'>,
): CoreHitRateUpForm {
  if (coreHitRateUpIsExponent(character, landing)) return 'exponent';
  const ratios = profile.startBodyRatios?.[character.weaponType];
  return ratios === undefined ? 'sum' : { startBody: ratios };
}

/**
 * 命中率▲がコア命中率に効く形が指数・和か。銃口 1 つの SMG の近（近 A・近 B）だけ指数・和（C-1109。仮説）で、
 * 二丁持ちの SMG・ほかの帯・ほかの武器種は和（C-0036。plan/design-smg-near-core.md 3.2 節）か、撃ち始めの外れを縮める形（MG）
 */
export function coreHitRateUpIsExponent(
  character: Pick<CharacterData, 'weaponType' | 'shot'>,
  landing: Pick<LandingPoint, 'band'>,
): boolean {
  return (
    character.weaponType === 'SMG' &&
    landing.band === 'near' &&
    muzzleHitsOf(character.weaponType, character.shot) === 1
  );
}

/**
 * 弾丸命中率で coreHitRateAt と同じ（▲の式は bulletHitRateWithHitRateUp。plan/design-maids.md 8.3 節）。▼の表に弾丸命中率の値の無い
 * 着地点（近など）でも、コア命中率が▼の表の値なら▲は効かせず p のまま（10 節）
 */
export function bulletHitRateAt(p: number, hitRate: HitRateN, down: HitRateDownAt | undefined): number {
  return (
    downValueAt(down?.bullet, hitRate) ??
    (downValueAt(down?.core, hitRate) === undefined ? bulletHitRateWithHitRateUp(p, hitRate.n) : p)
  );
}

/**
 * C-0036・C-0037: 常時の命中率▲ N で、コア命中率 p を min(1, p ÷ (1 − N)²) にする。N ≥ 1 なら 1。
 * N ≤ 0 は変えない（命中率▼は coreHitRateAt が的の▼の表で引く）
 */
export function coreHitRateWithHitRateUp(p: number, hitRateUp: number): number {
  if (hitRateUp <= 0) return p;
  if (hitRateUp >= 1) return 1;
  return Math.min(1, p / (1 - hitRateUp) ** 2);
}

/**
 * C-1554: 表のコア命中率 p の外れ 1 − p を、リロードの明けの撃ち始めの外れとみて、命中率▲ N を 1 ヒットずつ当てて縮める。撃ち始めの
 * ヒット順の胴体の割合 m_i（ratios）の各ヒットのコア命中率 1 − m_i に C-0036 の式（÷ (1 − N)²、上限 1）を当て、胴体の和が減る割合
 * r = Σ max(0, 1 − (1 − m_i) ÷ (1 − N)²) ÷ Σ m_i を 1 − p に掛ける（plan/design-mg-hit-rate-up.md 2 節）。N ≥ 1 なら 1、N ≤ 0 は変えない
 */
export function startBodyHitRateUp(p: number, hitRateUp: number, ratios: readonly number[]): number {
  if (hitRateUp <= 0) return p;
  if (hitRateUp >= 1) return 1;
  const scale = 1 / (1 - hitRateUp) ** 2;
  let body = 0;
  let left = 0;
  for (const m of ratios) {
    body += m;
    left += Math.max(0, 1 - (1 - m) * scale);
  }
  return 1 - (1 - p) * (left / body);
}

/**
 * 指数・和: 命中率▲ N で、率 p の外れの割合 1 − p を (1 − p) ^ (1 ÷ (1 − N)²) にする。N ≥ 1 なら 1、N ≤ 0 は変えない。
 * 弾丸命中率（bulletHitRateWithHitRateUp）と、銃口 1 つの SMG の近のコア命中率（coreHitRateAt。C-1109）が使う
 */
export function exponentSumHitRateUp(p: number, hitRateUp: number): number {
  if (hitRateUp <= 0) return p;
  if (hitRateUp >= 1) return 1;
  return 1 - (1 - p) ** (1 / (1 - hitRateUp) ** 2);
}

/**
 * C-0192: 命中率▲ N で、弾丸命中率 p を指数・和（exponentSumHitRateUp）で上げる（H2）。
 * 確かめたのは SMG の遠と中遠 B・C（C-0519）と SG の近（C-0631）だけ（plan/design-hit-rate-up-bullet-h2.md）。
 * N ≤ 0 は変えない（命中率▼は bulletHitRateAt が的の▼の表で引く）
 */
export function bulletHitRateWithHitRateUp(p: number, hitRateUp: number): number {
  return exponentSumHitRateUp(p, hitRateUp);
}

/**
 * 命中率▲を弾丸命中率に効かせるか。AR・SMG・MG はどの着地点も。SG は近（近 A・近 B）だけ（C-0631）で、中近・中遠・遠は
 * 効かせない（中近・遠では H2 ほど上がらない（C-0527）が、効き方の式は決まっていない）
 */
export function hitRateUpRaisesBulletHitRate(
  character: Pick<CharacterData, 'weaponType'>,
  landing: Pick<LandingPoint, 'band'>,
): boolean {
  const weapon = character.weaponType;
  if (weapon === 'SG') return landing.band === 'near';
  return weapon === 'AR' || weapon === 'SMG' || weapon === 'MG';
}
