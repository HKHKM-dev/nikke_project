// 条件が「自動」の枠の、着地点ごとの条件（コア命中率・距離ボーナス・弾丸命中率。plan/design-stage18.md 12.3 節）。
// 着地点は敵の出来事（的のジャンプ）だけで決まり、射撃やバフには依らないので、1 パス目の前に決まる。
//
// - 距離ボーナス: 着地点の距離の範囲が、キャラの bonusRange に丸ごと入るか（C-0026・C-0031・C-0044）。
// - コア命中率: 的の表の値 p（着地点の id → 帯 → all の順で引く）に、命中率▲ N で min(1, p ÷ (1 − N)²)。N ≥ 1 なら 1
//   （C-0036・C-0037）。銃口 1 つの SMG の近（近 A・近 B）だけは、外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする（指数・和。C-1109。
//   仮説。plan/design-smg-near-core.md 3 節）。計画（planLandings）は枠の常時の BuffTotals.hitRate（育成の効果層・常時パッシブ）で出し、
//   持続の▲（フルバーストの頭などで配られるもの。C-0170）が効いている区間は、使う時点で区間の N で出し直す（landingPartsWith）。
// - 弾丸命中率: 的の表の値。通常攻撃のダメージと 1 パス目のゲージに掛ける（手入力の condition.hitRate と同じ扱い）。
//   AR・SMG・MG は命中率▲ N で外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする（C-0192・C-0519。確かめたのは SMG の遠と中遠 B・C だけ。plan/design-hit-rate-up-bullet-h2.md）。
//   SG は近（近 A・近 B）だけ同じ式にし（C-0631）、中近・中遠・遠は表の値のまま（C-0527）。
//   コア命中率と同じく、計画は常時の N で出し、持続の▲の区間は landingPartsWith で出し直す（1 パス目のゲージは計画の値のまま）。
// - 命中率▼（N < 0）: 的の▼の表（TargetProfile.hitRateDown。MG・N = −20%・−40%・−60%。plan/design-maids.md 8 節）にある
//   N だけ、コア命中率を「着地点の最初の段の値 × N の倍率」に、弾丸命中率を表の行の値にする。最初の段の値を持たない行（SMG・AR の
//   N = −100%。C-0036 の式 p ÷ (1 − N)²。V-0870）は、的の表の値 p × N の倍率にする。表に無い N・武器種は変えない。
//   MG（最初の段の値と弾丸命中率の行）は、▲と同時に効く区間も▼の側の和で表を引く（▲は効かない。C-1828。和が 0 以上は C-1829（仮説。
//   測ったのは和 +0.28% だけ）。10 節）。倍率だけの行（SMG・AR）は、▲と同時の区間では使わない（和の N で▲の式。未測定）。
// - 表が null（未測定）の項目・的の表の無い敵・並びより後の区間は、手入力の値（slot.condition）を使い、注記を出す。
// - 配分（中遠の 3 か所）の区間は、着地点ごとの 1 トリガーの値を重みで足す（Σ w_k × T_k）。
import {
  computeTriggerDamage,
  conditionNotes,
  type EnemyInput,
  type ModelNote,
  type TriggerDamage,
  type TriggerDamageInput,
} from '../damage.ts';
import { LANDING_BAND_LABEL, LANDING_BANDS } from '../../enemies.ts';
import {
  NO_RANGE_UP,
  ZERO_HIT_RATE,
  hasRangeUp,
  hitRateNOf,
  rangeUpOf,
  type HitRateN,
  type RangeUp,
} from '../effects/buffs.ts';
import { SKILL_SLOTS } from '../../skills/types.ts';
import { muzzleHitsOf } from '../../weapons.ts';
import type { SlotBuffState } from '../effects/timeline.ts';
import type { ObservedCoreHitRate, SlotCondition, TeamSlotInput } from '../../team.ts';
import type {
  CharacterData,
  CoreHitRateTable,
  LandingBand,
  LandingPoint,
  SkillSlot,
  TargetProfile,
  TargetRateByProjectile,
  TargetRateRow,
  TargetRateTable,
} from '../../types.ts';
import { endSecondsToFrame, framesToGameSeconds, gameSecondsToFrame } from '../../time.ts';
export type { ConditionMode } from '../../inputTypes.ts';

/**
 * 着地点の区間 1 つ（フレーム。[start, end)）。landing は着地点か配分の id、null は着地点が未測定。
 * band は距離帯（配分は構成する着地点の帯がそろっていればその帯。表示用）
 */
export type LandingFrameSpan = { start: number; end: number; landing: string | null; band: LandingBand | null };

/** 着地点か配分の id の距離帯。配分の着地点の帯がそろわない・無い id は null */
export function landingBandOf(
  profile: Pick<TargetProfile, 'landings' | 'mixes'>,
  id: string | null,
): LandingBand | null {
  if (id === null) return null;
  const ids = profile.mixes[id]?.map(([landing]) => landing) ?? [id];
  const bands = new Set(ids.map((x) => profile.landings.find((l) => l.id === x)?.band ?? null));
  return bands.size === 1 ? ([...bands][0] ?? null) : null;
}

/**
 * 着地点 1 か所ぶんの条件と重み。手入力の枠・未測定の区間は landing が null で重み 1。
 * measuredHitRate は弾丸命中率を的の表から取ったか（省略 false。SG のゲージの割合を決める。plan/design-sg-hit-rate.md 3 節）。
 * tableCoreHitRate は的の表のコア命中率（命中率▲を掛ける前。表が null・手入力は省略）。区間の N で出し直すのに使う。
 * tableBulletHitRate は的の表の弾丸命中率（命中率▲を掛ける前。▲を効かせる武器種で、表から取ったときだけ）。
 * hitRateDown はその着地点の命中率▼の値（的の▼の表にその武器種の行があるときだけ）
 */
export type LandingPart = {
  landing: LandingPoint | null;
  weight: number;
  condition: SlotCondition;
  measuredHitRate?: boolean;
  tableCoreHitRate?: number;
  /** tableCoreHitRate に命中率▲が効く形（coreHitRateUpFormOf。tableCoreHitRate のある部分だけ） */
  coreHitRateUp?: CoreHitRateUpForm;
  tableBulletHitRate?: number;
  hitRateDown?: HitRateDownAt;
  /** 撃ち始めの外れ（TargetProfile.startMissRatios に武器種の行があり、弾丸命中率を的の表から取ったときだけ。startShotHitRates） */
  startMiss?: StartMiss;
};

/**
 * 的の表の弾丸命中率が何発の完全なクリップの率か（C-0543 の表は完全な 1 クリップ（300 発）の率。`0428-13`）。撃ち始めの外れの量
 * （startShotHitRates）に使う
 */
export const START_MISS_CLIP_SHOTS = 300;

/** 撃ち始めの外れ。base は的の表の弾丸命中率（命中率▲▼を掛ける前）、ratios は撃ち始めの i 発目の外れの割合の形（C-0780） */
export type StartMiss = { readonly base: number; readonly ratios: readonly number[] };

/** 着地点の計画（自動の枠が 1 つも無い、または的の表の無い敵では作らない） */
export type LandingPlan = {
  /** [0, frames) を隙間なく覆う */
  spans: LandingFrameSpan[];
  /** 枠ごと: 条件が自動で、的の表がある */
  autoSlots: boolean[];
  /** 枠ごと: 着地点の id（null = 未測定）→ 条件の配分。自動でない枠は null */
  parts: (ReadonlyMap<string | null, readonly LandingPart[]> | null)[];
  /** 枠ごと: 掛けた常時の命中率の和 N（自動でない枠は 0） */
  hitRate: HitRateN[];
  /** 操作の枠（C-1808: 使用武器の変更の発に、AI の枠の行のある表を引くのに使う）。null は全員 AI */
  controlledSlot: number | null;
};

/** 自動で使った条件の平均（発数で重みを付けた）。画面の条件欄と CLI の表示用 */
export type AutoConditionSummary = {
  /** 射撃の数（1 パス目の射撃の列） */
  shots: number;
  /** コア命中率 P(コア｜命中) の発数平均 */
  coreHitRate: number;
  /** 距離ボーナスが乗った発の割合 */
  distanceBonus: number;
  /** 弾丸命中率の発数平均 */
  hitRate: number;
  /** 掛けた命中率▲ N（常時 + 持続。発数で重みを付けた平均） */
  hitRateUp: number;
  /** 持続の命中率▲が効いている区間で撃った発があったか */
  timedHitRateUp: boolean;
};

/** 枠の条件が自動か（省略は手入力）。的の表が無い敵では、自動でも手入力の値を使う（注記を出す） */
export function isAutoCondition(slot: Pick<TeamSlotInput, 'conditionMode'>): boolean {
  return slot.conditionMode === 'auto';
}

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
function rateAtLanding(row: TargetRateRow, landing: Pick<LandingPoint, 'id' | 'band'>): number | undefined {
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
function downValueAt(values: ValuesByN | undefined, hitRate: HitRateN): number | undefined {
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

function sameRangeUp(a: RangeUp, b: RangeUp): boolean {
  return a.min === b.min && a.max === b.max;
}

/**
 * 着地点の距離の範囲が bonusRange に丸ごと入るか（RL のように bonusRange が無ければ false）。
 * 着地点に代表の距離があり、適正射程距離の▲（range）があれば、▲のある端だけを代表の距離で比べ、▲の無い端はいまと同じく範囲で比べる。
 * 下端は 下端 × (1 − min) に縮め（C-1043。式は R1 の仮説 C-1033。plan/design-agent-bunny.md 2.1 節）、
 * 上端は 上端 × (1 + max) に広げる（plan/design-leona.md 2.1 節の M1）
 */
export function distanceBonusAt(
  character: Pick<CharacterData, 'bonusRange'>,
  landing: LandingPoint,
  range: RangeUp = NO_RANGE_UP,
): boolean {
  const bonus = character.bonusRange;
  if (bonus === null) return false;
  const distance = landing.distance;
  const lower =
    range.min > 0 && distance !== undefined
      ? bonus.min * (1 - Math.min(1, range.min)) <= distance
      : bonus.min <= landing.range[0];
  const upper =
    range.max > 0 && distance !== undefined ? distance <= bonus.max * (1 + range.max) : landing.range[1] <= bonus.max;
  return lower && upper;
}

/** 着地点 1 か所での自動の条件。表が null の項目は手入力の値。hitRate は掛ける命中率の和（coreHitRateAt） */
export function autoConditionAt(
  profile: TargetProfile,
  landing: LandingPoint,
  character: CharacterData,
  hitRate: HitRateN,
  manual: SlotCondition,
  down: HitRateDownAt | undefined = hitRateDownAt(profile, character, landing),
): SlotCondition {
  const core = targetRateOf(profile.coreHitRate, character, landing);
  const bullet = targetRateOf(profile.bulletHitRate, character, landing);
  // V-0119: 1 発のヒット数は表にある弾の種類だけ（無ければ 1 発 1 ヒット）。手入力の条件には無い
  const hits = profile.hitsPerShot === undefined ? null : targetRateOf(profile.hitsPerShot, character, landing);
  return {
    coreHitRate:
      core === null
        ? manual.coreHitRate
        : coreHitRateAt(core, hitRate, down, coreHitRateUpFormOf(profile, character, landing)),
    distanceBonus: distanceBonusAt(character, landing),
    hitRate:
      bullet === null
        ? (manual.hitRate ?? 1)
        : hitRateUpRaisesBulletHitRate(character, landing)
          ? bulletHitRateAt(bullet, hitRate, down)
          : bullet,
    ...(hits === null || hits === 1 ? {} : { hitsPerShot: hits }),
  };
}

/** 着地点か配分の id を、着地点と重みの列にする。無い id は RangeError */
export function landingMix(profile: TargetProfile, id: string): { landing: LandingPoint; weight: number }[] {
  const mix = profile.mixes[id];
  const find = (landingId: string): LandingPoint => {
    const landing = profile.landings.find((l) => l.id === landingId);
    if (landing === undefined) throw new RangeError(`unknown landing ${landingId} in ${profile.id}`);
    return landing;
  };
  if (mix === undefined) return [{ landing: find(id), weight: 1 }];
  return mix.map(([landingId, weight]) => ({ landing: find(landingId), weight }));
}

/** 秒 → フレーム（sim/frame/events.ts の狙えない窓と同じ四捨五入） */
function frameOf(seconds: number): number {
  return gameSecondsToFrame(seconds);
}

/**
 * 敵の着地点の区間（秒）をフレームにし、[0, frames) を隙間なく覆う列にする。着地点の区間が無ければ、全体を初期位置にする。
 * 区間の外（着地点の列が戦闘時間より短いなど）は null（未測定）
 */
export function landingFrameSpans(enemy: EnemyInput, frames: number): LandingFrameSpan[] {
  const target = enemy.target;
  if (target === undefined || frames <= 0) return [];
  const source = enemy.landings ?? [{ start: 0, end: framesToGameSeconds(frames), landing: target.initialLanding }];
  const spans: LandingFrameSpan[] = [];
  let at = 0;
  const push = (end: number, landing: string | null): void => {
    const last = spans[spans.length - 1];
    if (last !== undefined && last.landing === landing) last.end = end;
    else spans.push({ start: at, end, landing, band: landingBandOf(target, landing) });
    at = end;
  };
  for (const s of [...source].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, Math.min(frames, frameOf(s.start)));
    const end = endSecondsToFrame(s.end, frames);
    if (start > at) push(start, null);
    if (end > start) push(end, s.landing);
  }
  if (at < frames) push(frames, null);
  return spans;
}

/**
 * 自動の枠の着地点の計画。自動の枠が無い、または的の表が無ければ null（手入力と同じ計算になる）。
 * passive は枠ごとの常時の状態（resolvePassiveStates の結果。命中率の和 N を取る）
 */
export function planLandings(
  slots: readonly (TeamSlotInput | null)[],
  enemy: EnemyInput,
  frames: number,
  passive: readonly (SlotBuffState | null)[],
  controlledSlot: number | null = null,
): LandingPlan | null {
  const profile = enemy.target;
  if (profile === undefined) return null;
  const autoSlots = slots.map((slot) => slot !== null && isAutoCondition(slot));
  if (!autoSlots.some(Boolean)) return null;
  const spans = landingFrameSpans(enemy, frames);
  const ids = [...new Set(spans.map((s) => s.landing))];
  const hitRate = slots.map((_, i) => {
    const buffs = passive[i]?.buffs;
    return autoSlots[i] && buffs !== undefined ? hitRateNOf(buffs) : ZERO_HIT_RATE;
  });
  const parts = slots.map((slot, i) => {
    if (slot === null || !autoSlots[i]) return null;
    const startMiss = profile.startMissRatios?.[slot.character.weaponType];
    const map = new Map<string | null, LandingPart[]>();
    for (const id of ids) {
      map.set(
        id,
        id === null
          ? [{ landing: null, weight: 1, condition: slot.condition }]
          : landingMix(profile, id).map(({ landing, weight }) => {
              const table = targetRateOf(profile.coreHitRate, slot.character, landing);
              const bullet = targetRateOf(profile.bulletHitRate, slot.character, landing);
              const down = hitRateDownAt(profile, slot.character, landing);
              return {
                landing,
                weight,
                condition: autoConditionAt(profile, landing, slot.character, hitRate[i]!, slot.condition, down),
                measuredHitRate: bullet !== null,
                ...(table === null
                  ? {}
                  : {
                      tableCoreHitRate: table,
                      coreHitRateUp: coreHitRateUpFormOf(profile, slot.character, landing),
                    }),
                ...(bullet === null || !hitRateUpRaisesBulletHitRate(slot.character, landing)
                  ? {}
                  : { tableBulletHitRate: bullet }),
                ...(down === undefined ? {} : { hitRateDown: down }),
                ...(startMiss === undefined || bullet === null
                  ? {}
                  : { startMiss: { base: bullet, ratios: startMiss } }),
              };
            }),
      );
    }
    return map;
  });
  return { spans, autoSlots, parts, hitRate, controlledSlot };
}

const MANUAL_PART_CACHE = new WeakMap<SlotCondition, readonly LandingPart[]>();

/** 枠 slotIndex の、着地点 landing での条件の配分。計画が無い・自動でない枠は手入力の値 1 つ */
export function landingPartsOf(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition'>,
  slotIndex: number,
  landing: string | null | undefined,
): readonly LandingPart[] {
  const found = plan?.parts[slotIndex]?.get(landing ?? null);
  if (found !== undefined) return found;
  let manual = MANUAL_PART_CACHE.get(slot.condition);
  if (manual === undefined) {
    manual = [{ landing: null, weight: 1, condition: slot.condition }];
    MANUAL_PART_CACHE.set(slot.condition, manual);
  }
  return manual;
}

const PARTS_WITH_CACHE = new WeakMap<LandingPlan, Map<string, readonly LandingPart[]>>();

/** 命中率の和が同じか（▲の側も見る。▼の表を使うかが変わる。ペレットの数の固定も見る） */
function sameHitRate(a: HitRateN, b: HitRateN): boolean {
  return a.n === b.n && a.up === b.up && a.singlePellet === b.singlePellet;
}

/**
 * C-0170: landingPartsOf の条件のコア命中率を、命中率の和 hitRate（常時 + その区間の持続の▲▼。区間の状態の hitRateNOf）で
 * 出し直す。C-0192: ▲を効かせる武器種は弾丸命中率も出し直す。▼の表に値があればその値（plan/design-maids.md 8・10 節。coreHitRateAt）。
 * C-1074: ペレットの数を 1 個に固定した発は、弾丸命中率が的の表の値の区間なら、どの帯でも外れない（弾丸命中率 1）。
 * 計画の常時の和と同じなら計画の配分をそのまま返す。
 * 適正射程距離の▲（range。区間の状態の minEffectiveRange・maxEffectiveRange）が
 * あれば、着地点のある配分の距離ボーナスを▲で動かした適正射程距離で出し直す（distanceBonusAt。plan/design-agent-bunny.md 2.1 節・
 * plan/design-leona.md 2.1 節）。無ければ距離ボーナスは変えない
 */
export function landingPartsWith(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  landing: string | null | undefined,
  hitRate: HitRateN,
  range: RangeUp = NO_RANGE_UP,
): readonly LandingPart[] {
  const parts = landingPartsOf(plan, slot, slotIndex, landing);
  if (plan === null || !plan.autoSlots[slotIndex]) return parts;
  const rehit =
    !sameHitRate(hitRate, plan.hitRate[slotIndex] ?? ZERO_HIT_RATE) &&
    parts.some(
      (p) =>
        p.tableCoreHitRate !== undefined ||
        p.tableBulletHitRate !== undefined ||
        (hitRate.singlePellet === true && p.measuredHitRate === true),
    );
  const redistance = hasRangeUp(range) && slot.character.bonusRange !== null && parts.some((p) => p.landing !== null);
  if (!rehit && !redistance) return parts;
  let cache = PARTS_WITH_CACHE.get(plan);
  if (cache === undefined) {
    cache = new Map();
    PARTS_WITH_CACHE.set(plan, cache);
  }
  const key = `${slotIndex}|${landing === null || landing === undefined ? '' : `L:${landing}`}|${rehit ? `${hitRate.n}|${hitRate.up}|${hitRate.singlePellet === true ? 1 : 0}` : ''}|${redistance ? `${range.min}/${range.max}` : 0}`;
  let found = cache.get(key);
  if (found === undefined) {
    found = parts.map((p) => {
      const core = rehit && p.tableCoreHitRate !== undefined;
      const bullet = rehit && p.tableBulletHitRate !== undefined;
      const single = rehit && hitRate.singlePellet === true && p.measuredHitRate === true;
      const distance = redistance && p.landing !== null;
      if (!core && !bullet && !single && !distance) return p;
      return {
        ...p,
        condition: {
          ...p.condition,
          ...(core
            ? {
                coreHitRate: coreHitRateAt(p.tableCoreHitRate!, hitRate, p.hitRateDown, p.coreHitRateUp),
              }
            : {}),
          ...(bullet ? { hitRate: bulletHitRateAt(p.tableBulletHitRate!, hitRate, p.hitRateDown) } : {}),
          ...(single ? { hitRate: 1 } : {}),
          ...(distance ? { distanceBonus: distanceBonusAt(slot.character, p.landing!, range) } : {}),
        },
      };
    });
    cache.set(key, found);
  }
  return found;
}

/**
 * 条件「適正射程距離内なら」（inEffectiveRange。plan/design-agent-bunny.md 2.2 節）。枠 slotIndex のフレーム
 * frame の着地点が、適正射程距離の▲ range で動かした適正射程距離の中か（距離ボーナスと同じ判定。distanceBonusAt）。配分の着地点で
 * 割れたら重みの和が 0.5 以上の側。計画が無い・自動でない枠と、着地点の無い配分（未測定）は手入力の距離ボーナスの有無
 */
export function inEffectiveRangeAt(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  frame: number,
  range: RangeUp,
): boolean {
  if (plan === null || !plan.autoSlots[slotIndex]) return slot.condition.distanceBonus;
  const landing = spanAt(plan.spans, frame)?.landing ?? null;
  let weight = 0;
  for (const p of landingPartsWith(plan, slot, slotIndex, landing, plan.hitRate[slotIndex] ?? ZERO_HIT_RATE, range))
    if (p.condition.distanceBonus) weight += p.weight;
  return weight >= 0.5;
}

/** 使用武器の変更の行の鍵のうち、操作でない枠だけに使う行の印（C-1808） */
const AI_ROW_SUFFIX = ':ai';

/**
 * 即着弾に替えた使用武器の変更（ChangedWeapon.targetRowKey）が効いている区間の
 * 配分（plan/design-skill-stage11.md 2.1 節）。条件のコア命中率を、的の表の coreHitRate.weaponChanges の行（着地点の id
 * → 帯 → all）に替える。行が無い・null、着地点の無い
 * 配分（手入力）はそのまま。命中率▲は掛けない（使い手のいる変更の行は 1 で、▲の効き方を確かめていない）。
 * 弾丸命中率も、bulletHitRate.weaponChanges に行があればそれに替える（チャージ武器に替えた
 * SMG の発。基礎の武器種の帯の値を使わない。plan/design-nayuta.md 2.6 節）。操作でない枠（controlled が false）は、AI の枠の行
 * （鍵に AI_ROW_SUFFIX を付けたもの）があればそちらを引く（C-1808）
 */
export function weaponChangeParts(
  enemy: EnemyInput,
  parts: readonly LandingPart[],
  rowKey: string | undefined,
  controlled: boolean,
): readonly LandingPart[] {
  if (rowKey === undefined) return parts;
  const coreRows = enemy.target?.coreHitRate.weaponChanges;
  const row = (controlled ? null : coreRows?.[rowKey + AI_ROW_SUFFIX]) ?? coreRows?.[rowKey] ?? null;
  const bulletRow = enemy.target?.bulletHitRate.weaponChanges?.[rowKey] ?? null;
  if (row === null && bulletRow === null) return parts;
  return parts.map((p) => {
    if (p.landing === null) return p;
    const core = row === null ? undefined : rateAtLanding(row, p.landing);
    const bullet = bulletRow === null ? undefined : rateAtLanding(bulletRow, p.landing);
    if (core === undefined && bullet === undefined) return p;
    return {
      ...p,
      condition: {
        ...p.condition,
        ...(core === undefined ? {} : { coreHitRate: core }),
        ...(bullet === undefined ? {} : { hitRate: bullet }),
      },
    };
  });
}

/**
 * AI の枠（操作していない枠）の、フルバーストの窓の中のコア命中率（TargetProfile.aiFullBurstCoreHitRate）。的の表のコア命中率に対する
 * 比を掛けるので、命中率▲▼は表の値と同じ割合で残る。行の無い武器種・着地点と、手入力・未測定の部分はそのまま（C-1781。仮説）。
 * shortcut: 通常攻撃のダメージにだけ効き、1 パス目のコアの命中の回数（コアヒットのきっかけ）と autoConditionSummary の平均は表の値のまま。
 * 使い手のいる録画で差が見えたら 1 パス目にも渡す
 */
export function aiFullBurstCoreParts(
  enemy: EnemyInput,
  parts: readonly LandingPart[],
  character: CharacterData,
): readonly LandingPart[] {
  const table = enemy.target?.aiFullBurstCoreHitRate;
  if (table === undefined) return parts;
  return parts.map((p) => {
    const rate = p.landing === null ? null : targetRateOf(table, character, p.landing);
    if (rate === null || !p.tableCoreHitRate) return p;
    return { ...p, condition: { ...p.condition, coreHitRate: (p.condition.coreHitRate * rate) / p.tableCoreHitRate } };
  });
}

/**
 * 録画で読んだコア命中率（TeamSlotInput.observedCoreHitRates。plan/design-observed-core-rates.md 3 節）で、配分の部分のうち着地点の距離帯と
 * フルバーストの有無が合う部分のコア命中率を置き換える。着地点の無い部分（手入力・未測定）と、合う組の無い部分はそのまま。
 * 命中率▲▼は掛けない（録画の割合はそれを含んだ結果）
 */
export function observedCoreParts(
  parts: readonly LandingPart[],
  rates: readonly ObservedCoreHitRate[] | undefined,
  fullBurst: boolean,
): readonly LandingPart[] {
  if (rates === undefined || rates.length === 0) return parts;
  return parts.map((p) => {
    const found =
      p.landing === null ? undefined : rates.find((r) => r.band === p.landing!.band && r.fullBurst === fullBurst);
    return found === undefined ? p : { ...p, condition: { ...p.condition, coreHitRate: found.rate } };
  });
}

/**
 * 配分の 1 発のコアの命中の期待値
 * （Σ w × 弾丸命中率 × コア命中率。plan/design-ludmilla-wo.md 2.2 節）。敵のコアの有無は見ない（1 パス目が掛ける）
 */
export function mixedCoreHits(parts: readonly LandingPart[]): number {
  return parts.reduce((sum, p) => sum + p.weight * (p.condition.hitRate ?? 1) * p.condition.coreHitRate, 0);
}

/**
 * 着地点 1 か所の、撃ち始めの i 発目（0 始まり。マガジンの中の発の数）の弾丸命中率の列（plan/design-mg-start-misses.md 3 節）。最後の要素は
 * 形より後の発の値（外れない。1）。外れの量は、表の値の外れの数 (1 − base) × START_MISS_CLIP_SHOTS を撃ち始め 1 回に形 ratios で配る
 * （同 2 節の案 5B）。的の▼の表の値を使うときは undefined（▼の表は撃ち始めの外れを含む。案 4A）。命中率▲は、発ごとの率に
 * 弾丸命中率と同じ式（bulletHitRateAt。C-0192）を当てる。撃ち始めの外れの無い部分は undefined
 */
function partShotHitRates(part: LandingPart, hitRate: HitRateN): number[] | undefined {
  const miss = part.startMiss;
  if (miss === undefined) return undefined;
  if (downValueAt(part.hitRateDown?.bullet, hitRate) !== undefined) return undefined;
  const sum = miss.ratios.reduce((a, r) => a + r, 0);
  const misses = (1 - miss.base) * START_MISS_CLIP_SHOTS;
  const raises = part.tableBulletHitRate !== undefined;
  return [...miss.ratios.map((r) => Math.max(0, 1 - (misses * r) / sum)), 1].map((h) =>
    raises ? bulletHitRateAt(h, hitRate, part.hitRateDown) : h,
  );
}

/** 撃ち始めの k 発目（0 始まり）の弾丸命中率（startShotHitRates の列。列より後の発は最後の要素） */
export function shotHitRateAt(rates: readonly number[], k: number): number {
  return rates[Math.min(k, rates.length - 1)]!;
}

/**
 * 配分の、撃ち始めの i 発目の弾丸命中率の列（Σ w × 部分の率。撃ち始めの外れの無い部分は条件の弾丸命中率）。どの部分にも撃ち始めの外れが
 * 無ければ undefined。命中率の和 hitRate は、配分の条件を出した和（計画の常時の和か、持続の▲▼を足した和）
 */
export function startShotHitRates(parts: readonly LandingPart[], hitRate: HitRateN): readonly number[] | undefined {
  const rows = parts.map((p) => partShotHitRates(p, hitRate));
  if (rows.every((r) => r === undefined)) return undefined;
  const length = Math.max(...rows.map((r) => r?.length ?? 0));
  return Array.from({ length }, (_, k) =>
    parts.reduce((sum, p, j) => {
      const row = rows[j];
      return sum + p.weight * (row === undefined ? (p.condition.hitRate ?? 1) : shotHitRateAt(row, k));
    }, 0),
  );
}

/** 配分の弾丸命中率（Σ w × 弾丸命中率）。1 パス目のゲージに使う */
export function mixedHitRate(parts: readonly LandingPart[]): number {
  if (parts.length === 1) return parts[0]!.condition.hitRate ?? 1;
  return parts.reduce((sum, p) => sum + p.weight * (p.condition.hitRate ?? 1), 0);
}

/**
 * 枠ごとの弾丸命中率の区間（1 パス目のゲージ・命中の期待値用）。自動でない枠は null（TimelineSlot.hitRate の定数のまま）。
 * 値は計画の値（常時の命中率▲だけ）。持続の▲の効いているフレームは、1 パス目が hitRateSpanWith で出し直す
 * （plan/design-sustained-hit-rate-gauge.md）
 */
export function hitRateSpansOf(plan: LandingPlan | null, slotCount: number): (LandingHitRateSpan[] | null)[] {
  return Array.from({ length: slotCount }, (_, i) => {
    const parts = plan?.parts[i];
    if (plan === null || parts === null || parts === undefined) return null;
    const hitRate = plan.hitRate[i] ?? ZERO_HIT_RATE;
    return plan.spans.map((s) => {
      const landingParts = parts.get(s.landing)!;
      const shotHits = startShotHitRates(landingParts, hitRate);
      return {
        start: s.start,
        end: s.end,
        landing: s.landing,
        hitRate: mixedHitRate(landingParts),
        coreHits: mixedCoreHits(landingParts),
        measured: landingParts.every((p) => p.measuredHitRate === true),
        ...(shotHits === undefined ? {} : { shotHits }),
      };
    });
  });
}

/**
 * measured: 区間の弾丸命中率を的の表から取ったか（配分は全部の着地点で）。SG のゲージの割合を決める。
 * coreHits: 1 発のコアの命中の期待値（mixedCoreHits。coreHit の回数トリガーに使う）。
 * landing: 区間の着地点（hitRateSpanWith で出し直すときの鍵。省略は着地点なし）。
 * shotHits: 撃ち始めの i 発目の弾丸命中率の列（startShotHitRates。撃ち始めの外れの無い区間は省略）
 */
export type LandingHitRateSpan = SpanHitRates & {
  start: number;
  end: number;
  landing?: string | null;
  measured: boolean;
};

/** 区間の弾丸命中率と 1 発のコアの命中の期待値と、撃ち始めの i 発目の弾丸命中率の列（1 パス目が読む） */
export type SpanHitRates = { hitRate: number; coreHits: number; shotHits?: readonly number[] };

/**
 * plan/design-sustained-hit-rate-gauge.md: 区間 span の弾丸命中率とコアの命中の期待値を、計画の常時の和に持続の命中率▲▼の和
 * timed を足した和で出し直す（2 パス目の landingPartsWith と同じ式。C-0170・C-0192）。timed が▲も▼も 0 で
 * ペレットの数の固定も無ければ span の値のまま
 */
export function hitRateSpanWith(
  plan: LandingPlan,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  span: LandingHitRateSpan,
  timed: HitRateN,
): SpanHitRates {
  if (timed.n === 0 && timed.up === 0 && timed.singlePellet !== true) return span;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  const hitRate = { ...timed, n: constant.n + timed.n, up: constant.up + timed.up };
  const parts = landingPartsWith(plan, slot, slotIndex, span.landing ?? null, hitRate);
  const shotHits = startShotHitRates(parts, hitRate);
  return {
    hitRate: mixedHitRate(parts),
    coreHits: mixedCoreHits(parts),
    ...(shotHits === undefined ? {} : { shotHits }),
  };
}

/**
 * 区間 span の使用武器の変更の発（的の表の変更後の武器の行の鍵 rowKey）の弾丸命中率とコアの命中の期待値。hitRateSpanWith の配分を
 * weaponChangeParts で変更後の武器の行に替える（2 パス目の slotTriggerDamage と同じ式。plan/design-k.md 2.5 節）。行の無い変更は undefined
 */
export function weaponChangeHitRateWith(
  plan: LandingPlan,
  enemy: EnemyInput,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  span: LandingHitRateSpan,
  rowKey: string,
  timed: HitRateN,
): { hitRate: number; coreHits: number } | undefined {
  if (
    (enemy.target?.coreHitRate.weaponChanges?.[rowKey] ?? null) === null &&
    (enemy.target?.bulletHitRate.weaponChanges?.[rowKey] ?? null) === null
  )
    return undefined;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  const parts = weaponChangeParts(
    enemy,
    landingPartsWith(plan, slot, slotIndex, span.landing ?? null, {
      ...timed,
      n: constant.n + timed.n,
      up: constant.up + timed.up,
    }),
    rowKey,
    slotIndex === plan.controlledSlot,
  );
  return { hitRate: mixedHitRate(parts), coreHits: mixedCoreHits(parts) };
}

/**
 * 条件の配分で 1 トリガーの値を出す。配分が 1 つならそのまま computeTriggerDamage（手入力と 1 の位まで同じ）、
 * 複数なら Σ w_k × T_k（攻撃力・バフなど条件に依らない項目は同じ値）
 */
export function landingTriggerDamage(
  input: Omit<TriggerDamageInput, 'condition'>,
  parts: readonly LandingPart[],
  fullBurst: boolean,
): TriggerDamage {
  if (parts.length === 1) return computeTriggerDamage({ ...input, condition: { ...parts[0]!.condition, fullBurst } });
  const triggers = parts.map((p) => ({
    weight: p.weight,
    t: computeTriggerDamage({ ...input, condition: { ...p.condition, fullBurst } }),
  }));
  const sum = (f: (t: TriggerDamage) => number): number => triggers.reduce((a, { weight, t }) => a + weight * f(t), 0);
  const first = triggers[0]!.t;
  return {
    ...first,
    boost: {
      core: sum((t) => t.boost.core),
      crit: first.boost.crit,
      distance: sum((t) => t.boost.distance),
      fullBurst: first.boost.fullBurst,
      total: sum((t) => t.boost.total),
    },
    normal: sum((t) => t.normal),
    perShot: sum((t) => t.perShot),
    perShotFullCharge: sum((t) => t.perShotFullCharge),
    fixedShare: sum((t) => t.fixedShare),
    perTrigger: sum((t) => t.perTrigger),
    hitRate: sum((t) => t.hitRate),
  };
}

/**
 * 区間ごとの命中率の和（区間の状態の hitRateNOf）と、適正射程距離の▲（区間の状態の minEffectiveRange・maxEffectiveRange。plan/design-agent-bunny.md 2.1 節）。
 * autoConditionSummary に渡す
 */
export type HitRateNSpan = { start: number; end: number; hitRate: HitRateN; range: RangeUp };

/** 持続バフの区間から、枠 slotIndex の区間ごとの命中率の和を取る */
export function hitRateNSpansOf(
  timeline: { segments: readonly { start: number; end: number; slots: readonly (SlotBuffState | null)[] }[] },
  slotIndex: number,
): HitRateNSpan[] {
  return timeline.segments.map((s) => {
    const buffs = s.slots[slotIndex]?.buffs;
    return {
      start: s.start,
      end: s.end,
      hitRate: buffs === undefined ? ZERO_HIT_RATE : hitRateNOf(buffs),
      range: buffs === undefined ? NO_RANGE_UP : rangeUpOf(buffs),
    };
  });
}

/**
 * 自動で使った条件の平均（1 パス目の射撃の列で発数の重みを付ける）。自動でない枠は null。
 * hitRateSpans（区間ごとの N。省略は計画の常時の N）を渡すと、持続の命中率▲が効いている発のコア命中率をその N で出す。
 * 適正射程距離の▲の効いている発の距離ボーナスは、区間の range で出し直す
 */
export function autoConditionSummary(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  shotFrames: readonly number[],
  hitRateSpans?: readonly HitRateNSpan[],
): AutoConditionSummary | null {
  const parts = plan?.parts[slotIndex];
  if (plan === null || parts === null || parts === undefined) return null;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  let shots = 0;
  let core = 0;
  let distance = 0;
  let hit = 0;
  let upSum = 0;
  let timed = false;
  let k = 0;
  let h = 0;
  /** フレームの区間（命中率の和と適正射程距離の▲）。区間の外は計画の常時の N */
  const timedAt = (frame: number): HitRateNSpan | undefined => {
    if (hitRateSpans === undefined) return undefined;
    while (h < hitRateSpans.length && hitRateSpans[h]!.end <= frame) h += 1;
    const span = hitRateSpans[h];
    return span !== undefined && span.start <= frame ? span : undefined;
  };

  for (const span of plan.spans) {
    while (k < shotFrames.length && shotFrames[k]! < span.start) k += 1;
    // 同じ N（と適正射程距離の▲）が続く発をまとめて足す（持続の▲が無ければ着地点の区間ごとに 1 回で、今までと同じ足し方）
    while (k < shotFrames.length && shotFrames[k]! < span.end) {
      const first = timedAt(shotFrames[k]!);
      const at = first?.hitRate ?? constant;
      const range = first?.range ?? NO_RANGE_UP;
      let n = 0;
      while (k < shotFrames.length && shotFrames[k]! < span.end) {
        const t = timedAt(shotFrames[k]!);
        if (!sameHitRate(t?.hitRate ?? constant, at) || !sameRangeUp(t?.range ?? NO_RANGE_UP, range)) break;
        n += 1;
        k += 1;
      }
      for (const p of landingPartsWith(plan, slot, slotIndex, span.landing, at, range)) {
        core += n * p.weight * p.condition.coreHitRate;
        distance += n * p.weight * (p.condition.distanceBonus && slot.character.bonusRange !== null ? 1 : 0);
        hit += n * p.weight * (p.condition.hitRate ?? 1);
      }
      if (at.n !== constant.n) timed = true;
      upSum += n * at.n;
      shots += n;
    }
  }
  const mean = (v: number) => (shots > 0 ? v / shots : 0);
  return {
    shots,
    coreHitRate: mean(core),
    distanceBonus: mean(distance),
    hitRate: mean(hit),
    hitRateUp: timed ? mean(upSum) : constant.n,
    timedHitRateUp: timed,
  };
}

/**
 * 枠の条件の注記。弾丸命中率の近似（damage.ts の conditionNotes）は、自動の枠なら使った弾丸命中率の
 * 発数平均で出す。自動の枠の注記（landingNotes）を続ける
 */
export function slotConditionNotes(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character' | 'conditionMode'>,
  slotIndex: number,
  enemy: EnemyInput,
  summary: AutoConditionSummary | null,
): ModelNote[] {
  // 配分の重みの和の丸めで 1 をわずかに下回らないように、平均は 1e-9 で丸める
  const hitRate =
    summary !== null && summary.shots > 0 ? { hitRate: Math.round(summary.hitRate * 1e9) / 1e9 } : slot.condition;
  return [...conditionNotes(hitRate), ...landingNotes(plan, slot, slotIndex, enemy)];
}

const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;

function mixLabel(profile: TargetProfile, id: string): { ja: string; en: string } {
  const band = (LANDING_BANDS as readonly string[]).includes(id) ? LANDING_BAND_LABEL[id as LandingBand] : null;
  const weights = profile.mixes[id]!.map(([, w]) => Math.round(w * 100) / 10).join(' : ');
  const n = profile.mixes[id]!.length;
  return {
    ja: `${band?.ja ?? id}の着地点は ${n} か所を ${weights} で配分`,
    en: `${band?.en ?? id} landings are split over ${n} points (${weights})`,
  };
}

/**
 * 自動の枠の注記のうち、命中率▲を弾丸命中率に効かせたかの文。判定はモデルの値と同じ hitRateUpRaisesBulletHitRate で、
 * 帯のどれに効かせる武器種か（全部・一部・無し）と、枠の計画の着地点（parts。未測定の区間は除く）に効かせたものがあるかで分ける
 */
function bulletHitRateUpNote(
  character: CharacterData,
  parts: ReadonlyMap<string | null, readonly LandingPart[]>,
): { ja: string; en: string } {
  const raisedBands = LANDING_BANDS.filter((band) => hitRateUpRaisesBulletHitRate(character, { band }));
  const raisedInPlan = [...parts.values()]
    .flat()
    .some((p) => p.landing !== null && hitRateUpRaisesBulletHitRate(character, p.landing));
  const someBands = raisedBands.length > 0 && raisedBands.length < LANDING_BANDS.length;
  if (raisedInPlan && !someBands) {
    return {
      ja: '命中率▲（常時 + 持続）で弾丸命中率の外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（C-0192・C-0519。確かめたのは SMG の遠と中遠 B・C だけで、ほかの帯と AR・MG には同じ式を当てた）。持続の▲による上がりも、1 パス目のゲージ（C-0362）と命中の回数（C-0363。仮説）に入れた',
      en: 'hit rate buffs (constant + timed) turn the bullet miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) (C-0192, C-0519; checked only for SMG at far range and mid-far landings B and C, and the same formula is used for the other bands and for AR and MG); the rise from timed buffs is also fed into the burst gauge (C-0362) and the hit counts (C-0363; hypothesis)',
    };
  }
  if (raisedInPlan) {
    return {
      ja: '命中率▲（常時 + 持続）で、近（近 A・近 B）の弾丸命中率の外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（C-0631。確かめたのは常時の▲ 5.09% だけ）。中近・中遠・遠の弾丸命中率には効かせていない（未実装。中近・遠では H2 ほど上がらない（C-0527）が、効き方の式は決まっていない）',
      en: 'hit rate buffs (constant + timed) turn the bullet miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) at near range (landings A and B) (C-0631; checked only for a constant 5.09% buff); they do not change bullet hit rate at mid-near, mid-far or far range (not modeled; the rise there is smaller than this formula (C-0527), but the formula is unknown)',
    };
  }
  if (someBands) {
    const raised = raisedBands.map((band) => LANDING_BAND_LABEL[band]);
    return {
      ja: `命中率▲は弾丸命中率に効かせていない（未実装。この枠の計画に${raised.map((l) => l.ja).join('・')}の着地点が無い。中近・中遠・遠の効き方の式は決まっていない（中近・遠では H2 ほど上がらない。C-0527））`,
      en: `hit rate buffs do not change bullet hit rate (not modeled; this slot's plan has no ${raised.map((l) => l.en.toLowerCase()).join(' or ')} landing, and the formula at mid-near, mid-far and far range is unknown (the rise at mid-near and far range is smaller than the H2 formula, C-0527))`,
    };
  }
  return {
    ja: '命中率▲は弾丸命中率に効かせていない（未実装）',
    en: 'hit rate buffs do not change bullet hit rate (not modeled)',
  };
}

/**
 * 自動の枠の注記。的の表が無い敵では「この敵の条件は未測定」、未測定の項目・区間は手入力の値を使ったこと、
 * MG の撃ち始めを近似として知らせる。自動でない枠は空。着地の後の照準の動きは枠ごとに出さず、画面の一覧の「モデル全体」に
 * 1 行だけ出す（plan/design-landing-aim.md 10 節）
 */
export function landingNotes(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character' | 'conditionMode'>,
  slotIndex: number,
  enemy: EnemyInput,
): ModelNote[] {
  if (!isAutoCondition(slot)) return [];
  const manual = slot.condition;
  const manualText = {
    ja: `コア命中率 ${pct(manual.coreHitRate)}・距離ボーナス ${manual.distanceBonus ? 'あり' : 'なし'}・弾丸命中率 ${pct(manual.hitRate ?? 1)}`,
    en: `core hit rate ${pct(manual.coreHitRate)}, distance bonus ${manual.distanceBonus ? 'on' : 'off'}, bullet hit rate ${pct(manual.hitRate ?? 1)}`,
  };
  const profile = enemy.target;
  const parts = plan?.parts[slotIndex];
  if (profile === undefined || plan === null || parts === null || parts === undefined) {
    return [
      {
        level: 'unsupported',
        code: 'auto-condition-no-target',
        message: {
          ja: `この敵の条件（コア命中率・距離・弾丸命中率）は未測定。手入力の値（${manualText.ja}）で計算した`,
          en: `Conditions for this enemy are not measured; manual values are used (${manualText.en})`,
        },
      },
    ];
  }
  const notes: ModelNote[] = [];
  const weapon = slot.character.weaponType;
  const mixes = [...new Set(plan.spans.map((s) => s.landing))].filter(
    (id): id is string => id !== null && id in profile.mixes,
  );
  const n = plan.hitRate[slotIndex]?.n ?? 0;
  const bullet = bulletHitRateUpNote(slot.character, parts);
  // 計画に、コア命中率を指数・和で上げる着地点（銃口 1 つの SMG の近。C-1109）と、撃ち始めの外れを縮める着地点（MG。C-1554）があるか
  const forms = [...parts.values()].flat().map((p) => p.coreHitRateUp);
  const exponentCore = forms.includes('exponent');
  const startBodyCore = forms.some((f) => typeof f === 'object');
  // ▲と同時でも▼の表の値を使う武器種（MG）か
  const downTable = [...parts.values()].flat().some((p) => (p.hitRateDown?.core.length ?? 0) > 0);
  // 撃ち始めの外れを配る着地点（MG。C-0780）があるか
  const startMissLength = Math.max(0, ...[...parts.values()].flat().map((p) => p.startMiss?.ratios.length ?? 0));
  const startMiss = startMissLength > 0;
  // 和（1/(1 − N)² 倍）で上げる着地点が無い（MG だけの計画）なら、常時の▲の文に倍率を書かない
  const sumCore = forms.includes('sum');
  const ja = [
    `${profile.name.ja}の表（単騎 AUTO の実測）でコア命中率・距離ボーナス・弾丸命中率を決めた`,
    ...mixes.map((id) => mixLabel(profile, id).ja),
    ...(n > 0
      ? [
          sumCore
            ? `常時の命中率▲ ${pct(n)} でコア命中率を 1/(1 − N)² 倍（上限 1）`
            : `常時の命中率▲ ${pct(n)} をコア命中率に効かせた`,
        ]
      : []),
    'フルバースト中などに配られる持続の命中率▲も、効いている区間で N に足してコア命中率に効かせた（C-0170。仮説）',
    ...(downTable
      ? ['命中率▼の表の値を使う区間は除く（常時・持続の命中率▲を、コア命中率にも弾丸命中率にも効かせない）']
      : []),
    ...(exponentCore
      ? [
          '近（近 A・近 B）のコア命中率は、命中率▲で 1/(1 − N)² 倍にせず、外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にした（銃口 1 つの SMG の近だけ。C-1109。仮説）',
        ]
      : []),
    ...(startBodyCore
      ? [
          'MG のコア命中率は、命中率▲が効くとき 1/(1 − N)² 倍にせず、表の外れを撃ち始めの外れとみて、撃ち始めのヒット順の胴体の割合に 1 ヒットずつ 1/(1 − N)² を当てて縮める（C-1554。割合はアリアで測った形を、ほかの MG と着地点にも当てる）',
        ]
      : []),
    ...(startMiss
      ? [
          `MG の弾丸命中率の外れは、表の外れの数（完全な 1 クリップぶん）を撃ち始め（戦闘開始・リロード明け・ジャンプなどで連射が戻った明け）の 1〜${startMissLength} 発目に配り（命中率▼の表の値を使う区間は除く）、連射の途中の発は外れないものとした（C-0780。仮説。配り方はエレグで測った形を、ほかの MG と着地点にも当てる）`,
        ]
      : []),
    bullet.ja,
  ];
  const en = [
    `Core hit rate, distance bonus and bullet hit rate come from the ${profile.name.en} table (solo AUTO recordings)`,
    ...mixes.map((id) => mixLabel(profile, id).en),
    ...(n > 0
      ? [
          sumCore
            ? `constant hit rate up ${pct(n)} scales core hit rate by 1/(1 − N)² (max 1)`
            : `constant hit rate up ${pct(n)} is applied to core hit rate`,
        ]
      : []),
    'timed hit rate buffs (e.g. given at full burst) are added to N while active and change core hit rate (C-0170; hypothesis)',
    ...(downTable
      ? [
          'except where the hit-rate-down table value is used (there, constant and timed hit rate buffs change neither core nor bullet hit rate)',
        ]
      : []),
    ...(exponentCore
      ? [
          'at near range (landings A and B), hit rate buffs turn the core miss rate 1 − p into (1 − p) ^ (1 ÷ (1 − N)²) instead of scaling core hit rate by 1/(1 − N)² (single-muzzle SMG at near range only; C-1109; hypothesis)',
        ]
      : []),
    ...(startBodyCore
      ? [
          'for MG, hit rate buffs, when active, do not scale core hit rate by 1/(1 − N)²; the table core misses are taken as start-of-firing misses and shrunk by applying 1/(1 − N)² hit by hit to the per-hit body ratio at the start of firing (C-1554; the ratio measured on Aria is applied to other MGs and landings too)',
        ]
      : []),
    ...(startMiss
      ? [
          `for MG, the table bullet misses (one full clip worth) are placed on shots 1–${startMissLength} after each start of firing (battle start, reload, or resuming after jumps and other stops; not where the hit-rate-down table value is used), and shots in sustained fire do not miss (C-0780; hypothesis; the shape measured on Elegg is applied to other MGs and landings too)`,
        ]
      : []),
    bullet.en,
  ];
  notes.push({ level: 'approx', code: 'auto-condition', message: { ja: ja.join('。'), en: en.join('; ') } });
  if (n < 0) {
    notes.push({
      level: 'unsupported',
      code: 'hit-rate-down',
      message: {
        ja: `常時の命中率▼（${pct(n)}）は、的の▼の表（plan/design-maids.md 8 節）にある武器種と N だけ効かせ、ほかはコア命中率・弾丸命中率に効かせていない（効き方を測っていない）`,
        en: `Constant hit rate down (${pct(n)}) only applies where the target's hit-rate-down table has the weapon type and N; otherwise it does not change core or bullet hit rate (not measured)`,
      },
    });
  }
  const landings = profile.landings;
  const unmeasured: { ja: string; en: string }[] = [];
  if (landings.some((l) => targetRateOf(profile.coreHitRate, slot.character, l) === null)) {
    unmeasured.push({
      ja: `コア命中率（${pct(manual.coreHitRate)}）`,
      en: `core hit rate (${pct(manual.coreHitRate)})`,
    });
  }
  if (landings.some((l) => targetRateOf(profile.bulletHitRate, slot.character, l) === null)) {
    unmeasured.push({
      ja: `弾丸命中率（${pct(manual.hitRate ?? 1)}）`,
      en: `bullet hit rate (${pct(manual.hitRate ?? 1)})`,
    });
  }
  if (unmeasured.length > 0) {
    notes.push({
      level: 'unsupported',
      code: 'auto-condition-unmeasured',
      message: {
        ja: `${weapon} の${unmeasured.map((u) => u.ja).join('・')}はこの的で未測定なので、手入力の値を使った`,
        en: `${weapon} ${unmeasured.map((u) => u.en).join(', ')} not measured on this target; manual values are used`,
      },
    });
  }
  if (projectileRowListedUnmeasured(profile.coreHitRate, slot.character)) {
    const key = projectileKeyOf(slot.character);
    notes.push({
      level: 'unsupported',
      code: 'core-miss-by-projectile',
      message: {
        ja: `この弾の種類（${key}）の ${weapon} は、近の区間ではほとんど外さず、遠の区間で多くコアを外す（C-0171）。割合は未測定なので、手入力のコア命中率（${pct(manual.coreHitRate)}）は実際より高い`,
        en: `${weapon} with this projectile (${key}) rarely misses the core at near range but often misses it at far range (C-0171); the rate is not measured, so the manual core hit rate (${pct(manual.coreHitRate)}) is higher than actual`,
      },
    });
  }
  const unknown = plan.spans.find((s) => s.landing === null);
  if (unknown !== undefined) {
    notes.push({
      level: 'unsupported',
      code: 'landing-unmeasured',
      message: {
        ja: `${framesToGameSeconds(unknown.start).toFixed(1)} 秒以降の着地点は未測定なので、手入力の値（${manualText.ja}）で計算した`,
        en: `Landing points after ${framesToGameSeconds(unknown.start).toFixed(1)} s are not measured; manual values are used (${manualText.en})`,
      },
    });
  }
  if (weapon === 'MG') {
    notes.push({
      level: 'approx',
      code: 'mg-spin-up-core',
      message: {
        ja: 'MG の撃ち始め（約 10 ヒット）のコアの外れは、表の値（帯の平均）に含めた。撃ち始めの回数が、表の値を測ったときと違う場面（ジャンプの無い初期位置・装弾数▲）では 0.5〜1% ずれうる',
        en: 'Core misses in the first ~10 MG hits are folded into the band averages; scenes with a different number of fire starts can differ by 0.5-1%',
      },
    });
  }
  return notes;
}

// ---- 飛ぶ時間（plan/design-anis-star-gauge-timing.md 3・4 節） ----

/** 飛ぶ時間の区間（フレーム）。[start, end) に撃った発・刻みのヒットは、frames 後に着く */
export type FlightFrameSpan = { start: number; end: number; frames: number };

/**
 * 枠の飛ぶ時間。shot は通常攻撃の発、autoAttacks はスキルのスロットごとの周期の自動攻撃、weaponChanges は使用武器の変更の発
 * （鍵は的の表の行の鍵 `<resourceId>:<スロット>`。ChangedWeapon.targetRowKey と同じ。行のある変更の発は shot の代わりにこれを引く）。
 * 無いもの・どこも 0 のものは省く（どこも 0 の変更の行は、無い行と同じく shot を引く）
 */
export type SlotFlight = {
  shot: FlightFrameSpan[] | null;
  autoAttacks: Partial<Record<SkillSlot, FlightFrameSpan[]>>;
  weaponChanges: Readonly<Record<string, FlightFrameSpan[]>>;
};

/** 着地点の区間ごとに、行の値（着地点・配分の id → 帯 → all の順。無ければ 0）を引く。どこも 0 なら null */
function flightSpansOf(
  spans: readonly LandingFrameSpan[],
  row: TargetRateRow | null | undefined,
): FlightFrameSpan[] | null {
  if (row === null || row === undefined) return null;
  const out = spans.map((s) => ({
    start: s.start,
    end: s.end,
    frames:
      (s.landing === null ? undefined : row[s.landing]) ?? (s.band === null ? undefined : row[s.band]) ?? row.all ?? 0,
  }));
  return out.some((s) => s.frames > 0) ? out : null;
}

/**
 * 枠ごとの飛ぶ時間。的の表の flightFrames と着地点の時間割り（landingFrameSpans）で決まり、条件の決め方（自動・手入力）には
 * 依らない（3.3 節）。的の表の無い敵・表の無い枠は null（飛ぶ時間 0。発射・刻みのフレームに着く）
 */
export function slotFlightsOf(
  slots: readonly (Pick<TeamSlotInput, 'character'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (SlotFlight | null)[] {
  const table = enemy.target?.flightFrames;
  if (table === undefined) return slots.map(() => null);
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const shot = table.shots === undefined ? null : flightSpansOf(spans, rateRowOf(table.shots, slot.character));
    const autoAttacks: SlotFlight['autoAttacks'] = {};
    const weaponChanges: Record<string, FlightFrameSpan[]> = {};
    for (const skill of SKILL_SLOTS) {
      const key = `${slot.character.resourceId}:${skill}`;
      const s = flightSpansOf(spans, table.autoAttacks?.[key]);
      if (s !== null) autoAttacks[skill] = s;
      const w = flightSpansOf(spans, table.weaponChanges?.[key]);
      if (w !== null) weaponChanges[key] = w;
    }
    return shot === null && Object.keys(autoAttacks).length === 0 && Object.keys(weaponChanges).length === 0
      ? null
      : { shot, autoAttacks, weaponChanges };
  });
}

/**
 * 枠ごと・スキルのスロットごとの、周期の自動攻撃のヒットのコアに当たる割合の区間
 * （plan/design-anis-star-core-path.md 3.2 節）。的の表の coreHitRate.autoAttacks と着地点の時間割りで決まる（飛ぶ
 * 時間と同じ引き方。値は frames に入れる）。行の無いスロットは省き、どこにも無ければ null（コアに当たらない）
 */
export function slotAutoAttackCoreRatesOf(
  slots: readonly (Pick<TeamSlotInput, 'character'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (Partial<Record<SkillSlot, FlightFrameSpan[]>> | null)[] {
  const rows = enemy.target?.coreHitRate.autoAttacks;
  if (rows === undefined) return slots.map(() => null);
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const out: Partial<Record<SkillSlot, FlightFrameSpan[]>> = {};
    for (const skill of SKILL_SLOTS) {
      const s = flightSpansOf(spans, rows[`${slot.character.resourceId}:${skill}`]);
      if (s !== null) out[skill] = s;
    }
    return Object.keys(out).length === 0 ? null : out;
  });
}

/** 注記のスキルのスロットの名前（日本語・英語） */
const SKILL_SLOT_TEXT = {
  skill1: ['スキル 1', 'Skill 1'],
  skill2: ['スキル 2', 'Skill 2'],
  burst: ['バースト', 'Burst'],
} as const;

/**
 * plan/design-anis-star-unimplemented.md 4 節: コアに当たりうるスキルのヒット（効果の core）のうち、敵の的の表に
 * coreHitRate.autoAttacks の行が無いスロットを知らせる（コアに当たらないとして計算した）。行のある敵・コアの無い敵・該当の効果の無い枠は空
 */
export function autoAttackCoreRowNotes(
  slot: Pick<TeamSlotInput, 'character' | 'skills'>,
  enemy: EnemyInput,
): ModelNote[] {
  const definition = slot.skills?.definition;
  if (!definition || !enemy.hasCore) return [];
  const rows = enemy.target?.coreHitRate.autoAttacks;
  const missing = SKILL_SLOTS.filter(
    (skill) =>
      definition.skills[skill].effects.some((e) => 'core' in e && e.core === true) &&
      (rows?.[`${slot.character.resourceId}:${skill}`] ?? null) === null,
  );
  if (missing.length === 0) return [];
  return [
    {
      level: 'unsupported',
      code: 'auto-attack-core-no-row',
      message: {
        ja: `この敵の表に、${missing.map((m) => SKILL_SLOT_TEXT[m][0]).join('・')}のヒットがコアに当たる割合が無い（未測定）。コアに当たらないとして計算した`,
        en: `This enemy's table has no core hit rate for the ${missing.map((m) => SKILL_SLOT_TEXT[m][1]).join(' and ')} hits (not measured); they are treated as never hitting the core`,
      },
    },
  ];
}

/**
 * 枠ごとの、通常攻撃に距離ボーナスの付く割合の区間（倍率ダメージの distance の
 * ヒットが読む。値は frames に入れる。plan/design-skill-stage12.md 2.2 節）。
 * 条件が自動の枠は着地点の計画の配分（autoConditionSummary と同じ足し方）、手入力の枠は条件の
 * distanceBonus で、[0, frames) を覆う 1 つの区間。距離ボーナスの範囲の無い武器は 0
 */
export function slotDistanceRatesOf(
  plan: LandingPlan | null,
  slots: readonly (Pick<TeamSlotInput, 'condition' | 'character'> | null)[],
  frames: number,
): (FlightFrameSpan[] | null)[] {
  return slots.map((slot, slotIndex) => {
    if (slot === null || slot.character.bonusRange === null) return null;
    if (plan === null || !plan.autoSlots[slotIndex]) {
      return slot.condition.distanceBonus ? [{ start: 0, end: frames, frames: 1 }] : null;
    }
    return plan.spans.map((span) => ({
      start: span.start,
      end: span.end,
      frames: landingPartsOf(plan, slot, slotIndex, span.landing).reduce(
        (sum, p) => sum + p.weight * (p.condition.distanceBonus ? 1 : 0),
        0,
      ),
    }));
  });
}

/**
 * 枠ごと・スキルのスロットごとの、使用武器変更の最初の発の、発動の印
 * （hexagonFrameOf）から着弾までのフレームの区間（plan/design-eunhwa-tu-burst-shot-timing.md 4 節）。
 * 的の表の weaponChangeFirstHitFrames と着地点の時間割りで決まる（飛ぶ時間と同じ引き方）。
 * 行の無いスロットは省き、どこにも無ければ null（チャージ武器の最初の発の待ち）
 */
export function slotWeaponChangeFirstHitsOf(
  slots: readonly (Pick<TeamSlotInput, 'character'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (Partial<Record<SkillSlot, FlightFrameSpan[]>> | null)[] {
  const rows = enemy.target?.weaponChangeFirstHitFrames;
  if (rows === undefined) return slots.map(() => null);
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const out: Partial<Record<SkillSlot, FlightFrameSpan[]>> = {};
    for (const skill of SKILL_SLOTS) {
      const s = flightSpansOf(spans, rows[`${slot.character.resourceId}:${skill}`]);
      if (s !== null) out[skill] = s;
    }
    return Object.keys(out).length === 0 ? null : out;
  });
}

/** フレーム frame に撃った発・刻みのヒットの飛ぶ時間（区間の外・spans なしは 0） */
export function flightFramesAt(spans: readonly FlightFrameSpan[] | null | undefined, frame: number): number {
  return (spans && spanAt(spans, frame)?.frames) ?? 0;
}

/** 始まりの順に並んだ重ならない区間 [start, end) のうち、frame を含むもの（二分探索。無ければ undefined） */
export function spanAt<T extends { start: number; end: number }>(spans: readonly T[], frame: number): T | undefined {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid]!;
    if (frame < s.start) hi = mid - 1;
    else if (frame >= s.end) lo = mid + 1;
    else return s;
  }
  return undefined;
}
