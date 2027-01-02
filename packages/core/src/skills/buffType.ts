// バフかデバフかの欄（buffType。plan/design-buff-state-alignment.md 4.3 節）と、それを読む判定。デバフ解除・デバフ効果免疫・スタック可能な
// 効果の増減・読む側の印が、どの効果を相手にするかは、ここだけで決める。欄の値は説明文だけで決めるので、録画で確かめていない所は、
// いまの計算のままにする例外として、下に課題の番号つきで置く
import type { NamedStateId } from './states.ts';
import { isEnemyHeldStat } from './types/stat.ts';

/**
 * 付いた相手にとって有利か（説明文だけで決める。plan/skills-guide.md「バフかデバフか」）。unknown は有利と不利の両方が書いてある、
 * none はどちらとも書いていない
 */
export const BUFF_TYPES = ['buff', 'debuff', 'none', 'unknown'] as const;
export type BuffType = (typeof BUFF_TYPES)[number];

/** 判定が読む欄。stat があれば名前の無い効果（timed）、state があれば名前のある付与 */
type Judged = {
  buffType: BuffType;
  stat?: string;
  state?: NamedStateId;
  enemy?: true;
  undispellable?: true;
  maxStacks?: number;
  stackImmutable?: true;
  perCount?: unknown;
};

/**
 * デバフ効果解除で外れ、デバフ効果免疫が防ぐ、▲も含めて 1 つの状態（C-1846〜C-1849・C-1852・C-1873。騒音公害は仮説の C-1851）。同じ「〜と引き換えに」でも
 * アスカ：WILLE の殲滅態勢とセブンスドワーフ・フルアクティブは外れず（C-1850・C-1874）、免疫はアンコールも防がない（C-1888）ので、欄の値では決めずに名前で並べる。
 * 不利なことだけが書いてある誓約違反立証も外れない（C-1889）。
 * 二日酔いは、解除と免疫が元のほろ酔いを先に無くすのでふつうは起きず、確かめていないので外さない（V-1070）
 */
const REMOVED_STATES: ReadonlySet<NamedStateId> = new Set([
  'fulfillmentOfRighteousness',
  'specialModification',
  'prediction',
  'modeB',
  'heatEmission',
  'noisePollution',
  'freezingWitch',
]);

/**
 * 例外: 説明文ではデバフだが、スタック量▼が減らすか（二日酔いは、解除と免疫で外れるかも）を録画で確かめていない状態。デバフとして
 * 扱わない（二日酔いは上の REMOVED_STATES の注記。誓約違反立証は解除で外れない（C-1889）。スタック量▼で減るかは未確認で、誓約解除の時期を通じて、回復を受けると効果が出る味方がいる時だけダメージに効く）
 */
const UNVERIFIED_DEBUFF_STATES: ReadonlySet<NamedStateId> = new Set([
  'hangover',
  'heatEmission',
  'noisePollution',
  'proofOfViolation',
]);

/** 味方に付くデバフとして計算するか */
function isAllyDebuff(e: Judged): boolean {
  if (e.enemy === true || (e.stat !== undefined && isEnemyHeldStat(e.stat))) return false;
  return e.buffType === 'debuff' && !(e.state !== undefined && UNVERIFIED_DEBUFF_STATES.has(e.state));
}

/**
 * 状態の中身の 1 項目を、名前の無い timed に直す時の値（読み込みの検査と感度の計算）。付与の値は写さない: 付与の debuff を写すと、
 * ▲の項目までデバフになる
 */
export function buffTypeOfContent(item: { decrease?: unknown }): BuffType {
  return item.decrease === true ? 'debuff' : 'buff';
}

/** デバフ解除が外し、デバフ効果免疫が防ぐ・外す効果か（解除不可を除く。plan/design-ade.md 11 節）。読む側の印 debuff も同じ */
export function isRemovableDebuff(e: Judged): boolean {
  return (isAllyDebuff(e) || (e.state !== undefined && REMOVED_STATES.has(e.state))) && e.undispellable !== true;
}

/**
 * スタック量を増減できる効果か: 上限があり、敵に付かず、スタック量増減効果無効でない。perCount は件ごとの倍率で持つので、始まりを足すと
 * 前の件が切れる。相手にしない
 */
function isStackable(e: Judged): boolean {
  return e.maxStacks !== undefined && e.enemy !== true && e.stackImmutable !== true && e.perCount === undefined;
}

/**
 * 上限はあるが、スタック可能バフのスタック量▲では増えない状態: 説明文が「最大 N 個」（C-1842。クッキーと誓約違反立証は仮説の C-1844）と
 * 「使用回数 N 回」（C-1843）。「最大 N 段階」の過電流は増える（C-1841）ので、書き方では決めずに名前で並べる
 */
const NOT_INCREASED_STATES: ReadonlySet<NamedStateId> = new Set([
  'gingerbreadCookie',
  'lovelyPresent',
  'proofOfViolation',
  'sevenDwarvesFullyActive',
]);

/** スタック可能バフのスタック量▲が増やす効果か */
export function isStackableBuff(e: Judged): boolean {
  return isStackable(e) && !isAllyDebuff(e) && !(e.state !== undefined && NOT_INCREASED_STATES.has(e.state));
}

/** スタック可能デバフのスタック量▼が減らす効果か。名前の無い効果も減らす */
export function isStackableDebuff(e: Judged): boolean {
  return isStackable(e) && isAllyDebuff(e);
}
