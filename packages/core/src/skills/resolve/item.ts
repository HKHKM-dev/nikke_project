// 窓を持つ効果（件）の種類の型と、timed・状態の付与に共通の欄の解決。
import type { CharacterData, SkillRaw } from '../../types.ts';
import { gameSecondsToFrames } from '../../time.ts';
import type { BuffType } from '../buffType.ts';
import type { CounterId } from '../counters.ts';
import type {
  EffectCondition,
  Amplifies,
  EdgeShift,
  DurationUntil,
  TimedEffect,
  StateGrantEffect,
  BurstStepModeField,
  SkillSlot,
} from '../types.ts';
import type { NamedStateId } from '../states.ts';
import type { ResolvedEffect } from './effect.ts';
import { type ResolvedTrigger, resolveTrigger } from './trigger.ts';
import { durationSecondsOf, BATTLE_END_FRAMES, skillValue } from './common.ts';
import { copyTargetFields, TARGET_KEYS, resolveTargetCount } from './target.ts';
import { resolveCondition } from './condition.ts';

/** トリガー付きの持続バフ。ResolvedEffect に「いつ付いて、何フレーム続くか」が付いた形 */
export type ResolvedTimedEffect = ResolvedEffect & {
  trigger: ResolvedTrigger;
  /**
   * gameSecondsToFrames(維持秒数)。0 なら効果なし。
   * 発数の維持（durationShots）では 0 にする（件の終わりは、持ち主ごとの一覧が持ち主の射撃の列から決める。sim/effects/holders.ts）
   */
  durationFrames: number;
  /** 「N 発間維持」の N（解決済み）。有れば durationFrames は 0 */
  durationShots?: number;
  /** 上書き延長の同一性判定に使う（同じスロットの何番目の効果か） */
  effectIndex: number;
  /** 定義の buffType を写したもの（使用武器の変更は none） */
  buffType: BuffType;
  /** 効果のあるスタックの最大数（解決済み）。無ければスタックしない（和集合 = 上書き延長） */
  maxStacks?: number;
  /** 「自分が 〈stat〉 増加状態なら」・「フルバーストタイムなら」 */
  condition?: EffectCondition;
  /**
   * 維持の終わりの出来事（「解除条件：フルバーストタイムが終了した時」）。有れば durationFrames は 0
   * （件の終わりは、持ち主ごとの一覧がフルバーストの終わりから決める。sim/effects/holders.ts）。
   * battleEnd（戦闘の終わりまで）は durationFrames が BATTLE_END_FRAMES で、窓はほかの秒の維持と同じに作る
   */
  durationUntil?: ResolvedDurationUntil;
  /**
   * 増やす相手の効果。有れば value は割合（percent ÷ 100）で、窓ごとの値（参照する窓が効いている所は
   * その値 × 割合、切れた所は発動の瞬間の値 × (1 + 割合)）は sim/effects/holders/history.ts の amplify が作る
   */
  amplifies?: Amplifies;
  /** 定義の edgeShift を写したもの（plan/design-minimal-edge.md 3.3 節） */
  edgeShift?: EdgeShift;
  /** 定義の delayFrames を写したもの（sim/effects/holders/items.ts の startOfFire。plan/design-shot-count-trigger-frame.md 6 節） */
  delayFrames?: number;
  /**
   * 定義の perCount を写したもの（値 × 発火のフレームのスタック数かカウンタの値。sim/effects/holders/fire.ts の fireGrant。
   * plan/design-maids.md 2.1 節・plan/design-guillotine-ws.md 2.3 節）
   */
  perCount?: { state: NamedStateId } | { counter: CounterId };
  /**
   * 定義の decrease（▼）を写したもの（値は負にした後。plan/design-debuff-removal-timed.md 2.1 節）
   */
  decrease?: true;
  /**
   * 定義の holderHit の秒を解いたフレーム（plan/design-killer-wife.md 2.2 節）。有れば件は、発火からこのフレーム数の間の
   * 持ち主の最初の射撃の次のフレームから durationFrames（sim/effects/holders/items.ts の grantItems）
   */
  holderHitWithinFrames?: number;
};

/**
 * 解決後の維持の終わりの出来事。'ammoSpent' は、最大装弾数を書いた使用武器の変更（weaponChange の maxAmmoRef・maxAmmo）が、
 * 最後の弾丸を撃ったフレームの次のフレームに終わる（plan/design-true-damage-element.md 9 節）。
 * DSL の timed には書けない（weaponChange を解決したときだけ付く）
 */
export type ResolvedDurationUntil = DurationUntil | 'ammoSpent';

/**
 * 解決した中身の 1 項目（plan/design-named-state.md 5.3 節・実装の別紙 1.1 節）。状態の窓の間だけ持ち主に
 * 効く stat の▲▼で、同じ stat の timed とどこでも同じに扱う（同 3.2 節）。トリガーと維持は持たず、窓は状態の窓（同じ定義の付与で
 * その持ち主に付いた窓。sim/effects/timeline.ts）。対象の欄は付与のもの（表示用。窓は状態の持ち主に付く）
 */
export type ResolvedStateContent = ResolvedEffect & {
  /** 付与の、同じスロットの何番目の効果か（下位効果のスタック適用の順にも使う） */
  effectIndex: number;
  /** 付与の中身の何番目か */
  subIndex: number;
  /** どの状態の窓の間だけ効くか */
  whileState: NamedStateId;
  /** 付与のスタックの最大数（解決済み）。値は 1 スタックあたり */
  maxStacks?: number;
};

/**
 * 解決した、状態の間だけ効く常時の効果（while。plan/design-skill-stage9.md 1.3 節）。状態の中身と同じく
 * whileState を持つ件の効果で、違いは、窓が効果を出した枠（自分）のその状態の件（段 1）から作られ（sim/effects/holders.ts）、効く相手が
 * 効果の対象であること。値はスタックごとではない（maxStacks を持たない）。effectIndex は常時の効果のスロットの何番目か、subIndex は 0
 */
export type ResolvedWhileEffect = ResolvedStateContent & {
  /** 状態の窓が効果を出した枠のものであることの印（状態の中身は状態の持ち主のもの） */
  whileSource: true;
  /** スタックの条件（解決済み。'full' は付与の上限の段、N は N 段以上）。無ければ状態が付いている間 */
  whileStacks?: 'full' | number;
};

/**
 * 解決した、カウンタが N 以上の間だけ効く常時の効果（while の selfCounter。plan/design-skill-stage11.md 2.4 節）。
 * 窓は効果を出した枠（自分）のカウンタの記録から作る（sim/effects/holders.ts）。状態の中身ではない（whileState を持たない）。effectIndex は
 * 常時の効果のスロットの何番目か、subIndex は 0
 */
export type ResolvedCounterWhileEffect = ResolvedEffect & {
  effectIndex: number;
  subIndex: 0;
  whileSource: true;
  whileCounter: { counter: CounterId; atLeast: number };
};

/** カウンタの while の効果か */
export function isCounterWhileEffect(effect: ItemEffect): effect is ResolvedCounterWhileEffect {
  return 'whileCounter' in effect;
}

/**
 * 解決した、自分の HP の割合が閾値以上の間だけ効く常時の効果（plan/design-hp-ratio-readers.md 2.1 節）
 * （条件 selfHp の「以上」の形のうち、編成の段で決めずに残ったもの。skills/composition.ts の hpRatioMovesOf）。窓は効果を出した枠（自分）の
 * HP の割合から作る（sim/effects/holders.ts）。effectIndex は常時の効果のスロットの何番目か、subIndex は 0
 */
export type ResolvedHpWhileEffect = ResolvedEffect & {
  effectIndex: number;
  subIndex: 0;
  whileSource: true;
  /** 閾値（割合。説明文の % ÷ 100） */
  whileSelfHp: { atLeast: number };
};

/** HP の割合の while の効果か */
export function isHpWhileEffect(effect: ItemEffect): effect is ResolvedHpWhileEffect {
  return 'whileSelfHp' in effect;
}

/** 件を持つ効果のうち、きっかけと維持を持つ持続バフか（状態の中身・カウンタの while でない） */
export function isTimedItem(effect: ItemEffect): effect is ResolvedTimedEffect {
  return 'trigger' in effect;
}

/**
 * 件を持つ効果（持続バフと、状態の中身）。値の小片（ValuePiece）・AppliedTimedEffect の元。
 * カウンタの while の効果も
 */
export type ItemEffect =
  ResolvedTimedEffect | ResolvedStateContent | ResolvedCounterWhileEffect | ResolvedHpWhileEffect;

/** 状態の中身か（トリガーと維持を持たない） */
export function isStateContent(effect: ItemEffect): effect is ResolvedStateContent {
  return 'whileState' in effect;
}

/** 持続バフが枠へ適用された記録。状態の中身も入る（isStateContent） */
export type AppliedTimedEffect = ItemEffect & {
  sourceSlotIndex: number;
  appliedAmount: number;
};

/** timed と付与で共通の、値を除いた件の欄 */
export type ResolvedItemFields = Omit<ResolvedTimedEffect, 'stat' | 'scaling' | 'value' | 'weapon' | 'amplifies'>;

/**
 * timed と付与で共通の件の欄（トリガー・対象・維持・スタック・条件）を
 * Lv の数値に解く（plan/design-named-state.md 3.1 節）。付与は「値を持たない持続効果」なので、件の欄は timed と同じ関数で解く
 */
export function resolveItemFields(
  effect: (TimedEffect | (Omit<StateGrantEffect, 'durationUntil'> & Pick<TimedEffect, 'durationUntil'>)) &
    BurstStepModeField,
  character: CharacterData,
  slot: SkillSlot,
  level: number,
  effectIndex: number,
): ResolvedItemFields {
  const skill = character.skills[slot];
  const shots = resolveDurationShots(effect, skill, level);
  const seconds = shots === undefined ? durationSecondsOf(effect, skill, level) : 0;
  const r: ResolvedItemFields = {
    source: { resourceId: character.resourceId, skill: slot, name: skill.name },
    target: effect.target,
    trigger: resolveTrigger(effect.trigger, skill, level),
    durationFrames: effect.durationUntil === 'battleEnd' ? BATTLE_END_FRAMES : gameSecondsToFrames(seconds),
    effectIndex,
    buffType: effect.buffType,
  };
  copyTargetFields(r, effect, TARGET_KEYS.item);
  const count = resolveTargetCount(effect, skill, level);
  if (count !== undefined) r.targetCount = count;
  const maxStacks = resolveMaxStacks(effect, skill, level);
  if (maxStacks !== undefined) r.maxStacks = maxStacks;
  if (effect.condition) r.condition = resolveCondition(effect.condition, skill, level);
  if (shots !== undefined) r.durationShots = shots;
  if (effect.durationUntil !== undefined) r.durationUntil = effect.durationUntil;
  if (effect.burstStepMode) r.burstStepMode = effect.burstStepMode;
  if (effect.assumes) r.assumes = effect.assumes;
  return r;
}

/** 「N 発間維持」の N を Lv の数値に解決する。無ければ undefined、正の整数でなければ RangeError */
function resolveDurationShots(
  effect: { durationShots?: number; durationShotsRef?: number },
  skill: SkillRaw,
  level: number,
): number | undefined {
  if (effect.durationShots === undefined && effect.durationShotsRef === undefined) return undefined;
  const n = effect.durationShots ?? skillValue(skill, effect.durationShotsRef!, level);
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`skill ${skill.id}: a duration in shots must be a positive integer, got ${n}`);
  }
  return n;
}

/** スタックの最大数を Lv の数値に解決する。無ければ undefined、整数でなければ RangeError */
function resolveMaxStacks(
  effect: { maxStacks?: number; maxStacksRef?: number },
  skill: SkillRaw,
  level: number,
): number | undefined {
  if (effect.maxStacks === undefined && effect.maxStacksRef === undefined) return undefined;
  const n = effect.maxStacks ?? skillValue(skill, effect.maxStacksRef!, level);
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`skill ${skill.id}: max stacks must be a positive integer, got ${n}`);
  }
  return n;
}
