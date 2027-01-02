// きっかけの解決と、解決したきっかけの種類の判定。
import type { SkillRaw } from '../../types.ts';
import {
  type BuffTrigger,
  type EventCountTrigger,
  type TimerTrigger,
  type AppliedTrigger,
  type FullStackTrigger,
  type WeaponChangeEndTrigger,
  type ReloadEndTrigger,
  type CoverHealedTrigger,
  type SkillFiredTrigger,
  type ChargeTickTrigger,
  type ChargeFullTrigger,
  type ChargeHeldTrigger,
  type CounterFullTrigger,
  type CounterUpTrigger,
  type SummonAttackTrigger,
  type AdjacentHpFullTrigger,
  type EndedTrigger,
  type BuffAppliedTrigger,
  type ShotCountKind,
  type ShotCountWindow,
  type StateCountWindow,
  type ShotCountReset,
  type FiringWindow,
  type EffectTrigger,
  isSelfHpAtMostTrigger,
  isAdjacentHpAtMostTrigger,
  isStateStacksTrigger,
  isShotCountTrigger,
  isStateCountWindow,
} from '../types.ts';
import type { NamedStateId } from '../states.ts';
import { skillValue } from './common.ts';

/**
 * Lv の数値に解決したトリガー。射撃の回数トリガーは every（1 以上の整数）に解決済み。
 * 文字列のトリガーと発動回数のトリガーはそのまま。時間の周期のトリガー（{ everySeconds }）もそのまま。
 */
export type ResolvedTrigger =
  | BuffTrigger
  | ResolvedShotCountTrigger
  | EventCountTrigger
  | TimerTrigger
  | AppliedTrigger
  | FullStackTrigger
  | WeaponChangeEndTrigger
  // リロードの込め終わり（1 パス目の ShotLog.reloadEnds。sim/effects/triggers.ts）
  | ReloadEndTrigger
  // 遮蔽物 HP 回復を受けた時（1 パス目の FrameEvents.coverHealed。sim/effects/triggers.ts）
  | CoverHealedTrigger
  // 自分の〈スロット〉を発動した時（1 パス目の FrameEvents.skillFired。sim/effects/triggers.ts）
  | SkillFiredTrigger
  // 溜めの周期と、溜めが満ちた時（1 パス目の射撃の記録 ShotLog.chargeTicks・chargeFullFrames。sim/effects/triggers.ts）
  | ChargeTickTrigger
  | ChargeFullTrigger
  // フルチャージを保った時（ShotLog.chargeHeldFrames）
  | ChargeHeldTrigger
  // カウンタが上限に届いた次のフレーム。damage・dot・counterChange・状態の付与だけ。1 パス目のカウンタの記録で決まる
  // （sim/effects/holders/types.ts の counterFullFrames）ので、出来事の列では追わない
  | CounterFullTrigger
  // カウンタが増えた次のフレーム（ammoRefill・heal・timed）と、状態のスタック数が N の倍数を越えたフレーム（counterChange。step は N）。
  // 1 パス目の件の一覧が追う（sim/effects/holders/fires.ts の firesOf）ので、出来事の列では追わない。plan/design-guillotine-ws.md 2.2 節
  | CounterUpTrigger
  | ResolvedStacksTrigger
  // 召喚の攻撃。1 パス目が機数と進みを追って発火を決める（sim/frame/firstPass.ts）ので、出来事の列では追わない
  | SummonAttackTrigger
  // 自分の HP の割合が閾値（比率。説明文の X% ÷ 100。plan/design-mast.md 8 節）以下に下がった時。timed だけ。1 パス目の件の一覧が
  // 追う（sim/effects/holders/fires.ts の firesOf）ので、出来事の列では追わない
  | { selfHpAtMost: number }
  // 両隣の味方の HP の割合が閾値（比率）以下に下がった時・100% に上がった時（plan/design-adjacent-allies.md 2.3・2.4 節）。
  // timed と状態の付与だけ。1 パス目の件の一覧が追う（sim/effects/holders/fires.ts）
  | { adjacentHpAtMost: number }
  | AdjacentHpFullTrigger
  // 自分のその状態の件が外れた時（plan/design-grave.md 2.1 節）。ammoDecrease・状態の付与（と counterChange）だけ。1 パス目の件の一覧が
  // 追う（sim/effects/holders/conditions.ts の endedAt）ので、出来事の列では追わない
  | EndedTrigger
  // その stat の▲が自分に付いた時（plan/design-bready.md 2.1 節）。状態の付与だけ。件の一覧が付いた記録から発火する
  // （sim/effects/holders/fire.ts の dispatchApplied）ので、出来事の列では追わない
  | BuffAppliedTrigger;

/** 状態のスタック数のきっかけ（解決済み。step は N。every の名前は射撃の回数のきっかけの印なので使わない） */
export type ResolvedStacksTrigger = { stateStacks: NamedStateId; step: number };

/** 状態のスタック数のきっかけ（{ stateStacks }）か */
export function isResolvedStacks(t: ResolvedTrigger): t is ResolvedStacksTrigger {
  return typeof t === 'object' && 'stateStacks' in t;
}

/** カウンタが増えた時のきっかけ（{ counterUp }）か */
export function isResolvedCounterUp(t: ResolvedTrigger): t is CounterUpTrigger {
  return typeof t === 'object' && 'counterUp' in t;
}

/** 自分の HP の割合の窓のきっかけ（{ selfHpAtMost }）か */
export function isResolvedSelfHpAtMost(t: ResolvedTrigger): t is { selfHpAtMost: number } {
  return typeof t === 'object' && 'selfHpAtMost' in t;
}

/** 両隣の味方の HP の割合のきっかけ（{ adjacentHpAtMost }・{ adjacentHpFull }）か */
export function isResolvedAdjacentHp(t: ResolvedTrigger): t is { adjacentHpAtMost: number } | AdjacentHpFullTrigger {
  return typeof t === 'object' && ('adjacentHpAtMost' in t || 'adjacentHpFull' in t);
}

/** 使用武器の変更の終わりのきっかけ（{ weaponChangeEnd }）か */
export function isResolvedWeaponChangeEnd(t: ResolvedTrigger): t is WeaponChangeEndTrigger {
  return typeof t === 'object' && 'weaponChangeEnd' in t;
}

/** リロードの込め終わりのきっかけ（{ reloadEnd }）か */
export function isResolvedReloadEnd(t: ResolvedTrigger): t is ReloadEndTrigger {
  return typeof t === 'object' && 'reloadEnd' in t;
}

/** 遮蔽物 HP 回復を受けた時のきっかけ（{ coverHealed }）か */
export function isResolvedCoverHealed(t: ResolvedTrigger): t is CoverHealedTrigger {
  return typeof t === 'object' && 'coverHealed' in t;
}

/** 自分の〈スロット〉を発動した時のきっかけ（{ skillFired }）か */
export function isResolvedSkillFired(t: ResolvedTrigger): t is SkillFiredTrigger {
  return typeof t === 'object' && 'skillFired' in t;
}

/** フルスタックの消費のきっかけ（{ fullStack }）か */
export function isResolvedFullStack(t: ResolvedTrigger): t is FullStackTrigger {
  return typeof t === 'object' && 'fullStack' in t;
}

/** 「〈stat〉増加効果が適用された時」（{ buffApplied }）か */
export function isResolvedBuffApplied(t: ResolvedTrigger): t is BuffAppliedTrigger {
  return typeof t === 'object' && 'buffApplied' in t;
}

/** 付いた記録から件の一覧が発火するきっかけ（{ applied }・{ buffApplied }。出来事では発火しない）か */
export function isRecordTriggered(t: ResolvedTrigger): t is AppliedTrigger | BuffAppliedTrigger {
  return isResolvedApplied(t) || isResolvedBuffApplied(t);
}

/** 効果名のトリガー（{ applied }）か */
export function isResolvedApplied(t: ResolvedTrigger): t is AppliedTrigger {
  return typeof t === 'object' && 'applied' in t;
}

/**
 * 射撃の回数トリガー（解決済み）。every は発火の間隔（回）。
 * stacksRef があれば every = 1 スタックの回数 × スタック数 で、stacks にスタック数を残す（表示用）
 */
export type ResolvedShotCountTrigger = {
  count: ShotCountKind;
  every: number;
  stacks?: number;
  /**
   * 数える窓と数え直し（plan/design-kurumi-s2.md 2.1 節）。'fullBurst' ならどちらも有る。自分の状態の窓（{ state }）は
   * reset を持たず、状態が付くたびに数え直す（plan/design-grave.md 2.4 節）
   */
  during?: ShotCountWindow | StateCountWindow;
  reset?: ShotCountReset;
  /** 周期の中の位置（自分の状態の窓・即値の every だけ。1 以上 every 未満。plan/design-fortune-mate.md 2.1 節） */
  phase?: number;
  /** ソーダ：トゥインクルバニー S1 の数え方（V-0443）: 戦闘中ずっと数え、発火だけこの窓の中に限る */
  firesDuring?: FiringWindow;
  /** 使用武器の変更の発では発火しない（plan/design-new-chars-1029.md 5.7 節） */
  firesOutside?: 'weaponChange';
  /**
   * 確率のきっかけの確率（比率。0 より大きく 1 以下。plan/design-soldier-eg.md 3.1 節）。有れば every は 1 で、
   * 回数の量が正の射撃のたびに発火する（sim/effects/triggers.ts）。窓の値は sim/effects/chance.ts が期待値にする
   */
  chance?: number;
  /** その発の当たったペレットの数がこの数以上の発だけを数える（plan/design-privaty-um-s2.md 2.1 節） */
  minPellets?: number;
};

/** 確率のきっかけ（解決済み）か */
export function isResolvedChance(t: ResolvedTrigger): t is ResolvedShotCountTrigger & { chance: number } {
  return isResolvedShotCount(t) && t.chance !== undefined;
}

export function isResolvedShotCount(t: ResolvedTrigger): t is ResolvedShotCountTrigger {
  return typeof t === 'object' && 'every' in t;
}

export function isResolvedEventCount(t: ResolvedTrigger): t is EventCountTrigger {
  return typeof t === 'object' && 'atLeast' in t;
}

/** 時間の周期のトリガーか */
export function isResolvedTimer(t: ResolvedTrigger): t is TimerTrigger {
  return typeof t === 'object' && 'everySeconds' in t;
}

/** 自分の HP の割合の閾値（% の description_value_NN）を割合にする（きっかけ { selfHpAtMostRef } と維持 { selfHpAtMostRef }） */
export function selfHpRatioOfRef(skill: SkillRaw, ref: number, level: number): number {
  return skillValue(skill, ref, level) / 100;
}

/** everyRef・stacksRef を Lv の数値に解決する。回数・スタック数は整数でなければ RangeError */
export function resolveTrigger(trigger: EffectTrigger, skill: SkillRaw, level: number): ResolvedTrigger {
  // HP の割合の閾値は % → 比率
  if (isSelfHpAtMostTrigger(trigger)) return { selfHpAtMost: selfHpRatioOfRef(skill, trigger.selfHpAtMostRef, level) };
  if (isAdjacentHpAtMostTrigger(trigger))
    return { adjacentHpAtMost: selfHpRatioOfRef(skill, trigger.adjacentHpAtMostRef, level) };
  // 状態のスタック数の N（plan/design-guillotine-ws.md 2.2 節）
  if (isStateStacksTrigger(trigger)) {
    const step = skillValue(skill, trigger.everyRef, level);
    if (!Number.isInteger(step) || step < 1) {
      throw new RangeError(`skill ${skill.id}: stacks trigger must be a positive integer, got ${step}`);
    }
    return { stateStacks: trigger.stateStacks, step };
  }
  if (!isShotCountTrigger(trigger)) return typeof trigger === 'object' ? { ...trigger } : trigger;
  // 確率のきっかけは 1 発ごとに引く（every 1）。確率は % → 比率
  if (trigger.chance !== undefined || trigger.chanceRef !== undefined) {
    const percent = trigger.chance ?? skillValue(skill, trigger.chanceRef!, level);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      throw new RangeError(`skill ${skill.id}: chance must be a percentage in (0, 100], got ${percent}`);
    }
    return { count: trigger.count, every: 1, chance: percent / 100 };
  }
  const every = trigger.everyRef === undefined ? (trigger.every ?? 1) : skillValue(skill, trigger.everyRef, level);
  if (!Number.isInteger(every) || every < 1) {
    throw new RangeError(`skill ${skill.id}: count trigger must be a positive integer, got ${every}`);
  }
  // 1 発の当たったペレットの数のしきい値は、数える窓・発火の窓・スタック・確率と組まない（skills/parse/trigger.ts）
  if (trigger.minPellets !== undefined || trigger.minPelletsRef !== undefined) {
    const minPellets = trigger.minPellets ?? skillValue(skill, trigger.minPelletsRef!, level);
    if (!Number.isInteger(minPellets) || minPellets < 1) {
      throw new RangeError(`skill ${skill.id}: minPellets must be a positive integer, got ${minPellets}`);
    }
    return { count: trigger.count, every, minPellets };
  }
  if (isStateCountWindow(trigger.during)) {
    // phase は即値の every より小さいことを読み込みで確かめてある（skills/parse/trigger.ts の parsePhase）
    return {
      count: trigger.count,
      every,
      during: { ...trigger.during },
      ...(trigger.phase !== undefined ? { phase: trigger.phase } : {}),
    };
  }
  if (trigger.during !== undefined)
    return { count: trigger.count, every, during: trigger.during, reset: trigger.reset! };
  if (trigger.firesDuring !== undefined) return { count: trigger.count, every, firesDuring: trigger.firesDuring };
  if (trigger.firesOutside !== undefined) return { count: trigger.count, every, firesOutside: trigger.firesOutside };
  if (trigger.stacksRef === undefined) return { count: trigger.count, every };
  const stacks = skillValue(skill, trigger.stacksRef, level);
  if (!Number.isInteger(stacks) || stacks < 1) {
    throw new RangeError(`skill ${skill.id}: stack count must be a positive integer, got ${stacks}`);
  }
  // 数えるだけのスタック（効果なし）なので、N 回 × スタック数 ごとの発火と同じ（plan/design-stage11.md 2.2 節）
  return { count: trigger.count, every: every * stacks, stacks };
}

/** 自分のバーストの使用（burstUse・{ count: burstUse }）で発火するトリガーか */
export function isBurstUseTrigger(t: ResolvedTrigger): boolean {
  return t === 'burstUse' || (typeof t === 'object' && 'count' in t && t.count === 'burstUse');
}
