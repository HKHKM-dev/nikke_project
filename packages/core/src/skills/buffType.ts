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
 * デバフ効果解除で▲も一緒に丸ごと外れる状態（C-1846〜C-1849。騒音公害・氷結の魔女・誓約違反立証は仮説の C-1851〜C-1853）。同じ「〜と引き換えに」でも
 * アスカ：WILLE の殲滅態勢は外れない（C-1850）ので、欄の値では決めずに名前で並べる。ここに無い unknown・none と二日酔いは、確かめて
 * いないので外さない（課題 2-112）
 */
const REMOVED_STATES: ReadonlySet<NamedStateId> = new Set([
  'fulfillmentOfRighteousness',
  'specialModification',
  'prediction',
  'heatEmission',
  'noisePollution',
  'freezingWitch',
  'proofOfViolation',
]);

/** 例外: 説明文ではデバフだが、免疫が防ぐか・スタック量▼が減らすかを録画で確かめていない状態。デバフとして扱わない（課題 2-112・2-113） */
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

/** デバフ解除が外す効果か（解除不可を除く）。読む側の印 debuff も同じ */
export function isRemovableDebuff(e: Judged): boolean {
  return (isAllyDebuff(e) || (e.state !== undefined && REMOVED_STATES.has(e.state))) && e.undispellable !== true;
}

/** デバフ効果免疫が防ぐ・外す効果か。例外: 名前の無い効果と、解除だけで確かめた状態は防がない（課題 2-112） */
export function isImmunityTarget(e: Judged): boolean {
  return e.state !== undefined && isAllyDebuff(e) && e.undispellable !== true;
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

/** スタック可能バフのスタック量▲が増やす効果か。トーブのスタックコピーは確かめていない（課題 2-113） */
export function isStackableBuff(e: Judged): boolean {
  return isStackable(e) && !isAllyDebuff(e) && !(e.state !== undefined && NOT_INCREASED_STATES.has(e.state));
}

/** スタック可能デバフのスタック量▼が減らす効果か。名前の無い効果は減らさない（課題 2-113） */
export function isStackableDebuff(e: Judged): boolean {
  return e.state !== undefined && isStackable(e) && isAllyDebuff(e);
}
