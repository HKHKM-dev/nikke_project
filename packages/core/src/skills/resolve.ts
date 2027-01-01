// スキル定義の ref を Lv の数値に解決する。単位変換（% → 比率）はここで一律に行う。
// 使用武器の変更は stat 'weapon' の持続効果として解決する。resolveTimed は timed と weaponChange（どれもトリガーを持つ）だけで、
// 状態の付与（resolveStateGrants）と中身（resolveStateContents）は別に解決する（plan/design-named-state-impl.md 1.2 節）。
// 静的な付与の中身は resolvePassives が常時パッシブとして集める。
import type { CharacterData, Locale, LocalizedText, ShotParams, SkillRaw } from '../types.ts';
import { burstWindowTrimOf } from '../burstDelays.ts';
import { GAME_SECONDS_PER_FRAME, gameSecondsToFrames } from '../time.ts';
import { isChargeWeapon } from '../weapons.ts';
import type { ChangedWeapon } from './changedWeapon.ts';
import type { BuffType } from './buffType.ts';
import type { CounterId } from './counters.ts';
import {
  isStateGrant,
  isUnnamedTimed,
  SKILL_SLOTS,
  selfHpThreshold,
  isEndedTrigger,
  isCounterFullTrigger,
  isStateStacksTrigger,
  isFlagStat,
  isSelfHpAtMostTrigger,
  isAdjacentHpAtMostTrigger,
  type AdjacentHpFullTrigger,
  isShotCountTrigger,
  isStateCountWindow,
  isTimerTrigger,
  isStateEndUntil,
  isMaxStacksUpContent,
  isSkillCooldownDownContent,
  isStatContent,
  statContentsOf,
  type BuffScaling,
  type BuffStat,
  type BuffTarget,
  type AppliedTrigger,
  type BuffAppliedTrigger,
  type FullStackTrigger,
  type WeaponChangeEndTrigger,
  type ReloadEndTrigger,
  type CoverHealedTrigger,
  type SkillFiredTrigger,
  type CoverHealEffect,
  type RemoveDebuffEffect,
  type StateExtendEffect,
  type ChargeTickTrigger,
  type ChargeFullTrigger,
  type BurstStepMode,
  type BurstStepModeField,
  type BuffTrigger,
  type Amplifies,
  type EdgeShift,
  type DurationUntil,
  type EffectCondition,
  type EffectTrigger,
  type EndedTrigger,
  type CounterFullTrigger,
  type CounterUpTrigger,
  type EventCountTrigger,
  type SummonAttackTrigger,
  type InstantKind,
  type ShotCountKind,
  type ShotCountReset,
  type FiringWindow,
  type ShotCountWindow,
  type StateCountWindow,
  type SkillDefinition,
  type SkillSlot,
  type TargetCountFields,
  type TimerTrigger,
  type PassiveEffect,
  type StacksFrom,
  type StateGrantEffect,
  type TimedEffect,
  isAllStackableChange,
  staticStatesOf,
} from './types.ts';
import type { NamedStateId } from './states.ts';
import type { TargetFields } from './targets.ts';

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
 * 「戦闘の終わりまで」（durationUntil: battleEnd）の維持フレーム（plan/design-persona.md 3.4 節）。どの戦闘時間より長い値で、
 * 窓の終わりは戦闘時間（frames）で切られる
 */
export const BATTLE_END_FRAMES = Number.MAX_SAFE_INTEGER;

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
function selfHpRatioOfRef(skill: SkillRaw, ref: number, level: number): number {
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

/** 「最終攻撃力が最も高い味方 N 機」の N を Lv の数値に解決する。無ければ undefined、整数でなければ RangeError */
export function resolveTargetCount(effect: TargetCountFields, skill: SkillRaw, level: number): number | undefined {
  if (effect.targetCount === undefined && effect.targetCountRef === undefined) return undefined;
  const n = effect.targetCount ?? skillValue(skill, effect.targetCountRef!, level);
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`skill ${skill.id}: target count must be a positive integer, got ${n}`);
  }
  return n;
}

export const SKILL_LEVEL_MIN = 1;
export const SKILL_LEVEL_MAX = 10;

/** 各スキルの Lv（1..10） */
export type SkillLevels = Record<SkillSlot, number>;

export const MAX_SKILL_LEVELS: Readonly<SkillLevels> = Object.freeze({
  skill1: SKILL_LEVEL_MAX,
  skill2: SKILL_LEVEL_MAX,
  burst: SKILL_LEVEL_MAX,
});

export function validateSkillLevel(level: number): void {
  if (!Number.isInteger(level) || level < SKILL_LEVEL_MIN || level > SKILL_LEVEL_MAX) {
    throw new RangeError(`skill level must be an integer in [${SKILL_LEVEL_MIN}, ${SKILL_LEVEL_MAX}], got ${level}`);
  }
}

/**
 * values[ref-1][level-1] を Number() した生の値を返す（"20.1" → 20.1）。単位変換はしない。
 * 段階 B 以降で「秒」「発」を参照するときもこの関数を使う。無ければ RangeError
 */
export function skillValue(skill: SkillRaw, ref: number, level: number): number {
  validateSkillLevel(level);
  if (!Number.isInteger(ref) || ref < 1 || ref > skill.values.length) {
    throw new RangeError(`skill ${skill.id}: ref must be in [1, ${skill.values.length}], got ${ref}`);
  }
  const entry = skill.values[ref - 1];
  if (entry === null || entry === undefined)
    throw new RangeError(`skill ${skill.id}: description_value_${ref} is empty`);
  const text = entry[level - 1];
  if (text === undefined) throw new RangeError(`skill ${skill.id}: description_value_${ref} has no level ${level}`);
  const value = Number(text);
  if (!Number.isFinite(value))
    throw new RangeError(`skill ${skill.id}: description_value_${ref} is not numeric: ${text}`);
  return value;
}

/**
 * 条件の Lv で決まる値を解く（selfState の stacksRef を、スロットの Lv の
 * 説明文の値を整数に丸めた stacks にする。plan/design-skill-stage3.md 1.4 節）。解いた後の条件は stacksRef を持たない。selfHp の
 * atMostRef も、スロットの Lv の値（% 表記）の atMost にする（plan/design-scarlet.md 2.2 節）。atLeastRef も atLeast にする（damage の条件）
 */
export function resolveCondition(condition: EffectCondition, skill: SkillRaw, level: number): EffectCondition {
  let out = condition;
  const self = condition.selfState;
  if (self?.stacksRef !== undefined) {
    const { stacksRef, ...rest } = self;
    out = { ...out, selfState: { ...rest, stacks: Math.round(skillValue(skill, stacksRef, level)) } };
  }
  const hp = condition.selfHp;
  if (hp?.atMostRef !== undefined) out = { ...out, selfHp: { atMost: skillValue(skill, hp.atMostRef, level) } };
  // damage の「以上」の形も、発火のフレームで見るので値（% 表記）にする（plan/design-soline.md 2.1 節）
  if (hp?.atLeastRef !== undefined) out = { ...out, selfHp: { atLeast: skillValue(skill, hp.atLeastRef, level) } };
  return out;
}

/**
 * % 表記の値を比率にする。flat（発数・秒・個）はそのまま。
 * casterChargeTime は 発動者の基礎チャージ時間 × 比率 の秒数にする。
 * decrease（「▼」）なら符号を反転する。
 * fixedChargeTime（チャージ時間の固定）は秒のまま
 */
function scaledValue(
  raw: number,
  stat: BuffStat,
  scaling: BuffScaling | undefined,
  caster: CharacterData,
  decrease: boolean | undefined,
): number {
  const sign = decrease ? -1 : 1;
  if (stat === 'fixedChargeTime') return raw;
  if (scaling === 'flat') return sign * raw;
  if (scaling === 'casterChargeTime') return (raw / 100) * caster.shot.chargeTime;
  return (sign * raw) / 100;
}

/**
 * 解決後の stat。'weapon' は使用武器の変更（weaponChange）を持続効果として解決したもの
 * （BuffTotals.weapon を差し替える。DSL の timed には書けない）
 */
export type EffectStat = BuffStat | 'weapon';

/** 武器種・コード・クラスの絞り込み（対象を持つどの効果にも書ける） */
const FILTER_TARGET_KEYS = ['targetWeapon', 'targetElement', 'targetClass'] as const;

/**
 * 解決済みの効果に写す対象の絞り込みの欄（写す所ごと。並びは書く順）。元の効果に書けない欄は載せない。欄の一部だけを持つ
 * 解決済みの効果の型（ResolvedInstantEffect・ResolvedAllStackableChange）は、持つ欄をここから取る
 */
const TARGET_KEYS = {
  /** 常時の効果（passiveValueOf） */
  passive: [...FILTER_TARGET_KEYS, 'targetSquad', 'targetCharacter', 'excludeSelf', 'fixedTargets'],
  /** timed と状態の付与（resolveItemFields）。N（targetCount）は Lv の値に解いて、この後に書く */
  item: [
    ...FILTER_TARGET_KEYS,
    'targetSquad',
    'targetCharacter',
    'excludeSelf',
    'rankTie',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'targetLeftmost',
    'targetRandom',
    'targetDefense',
    'fixedTargets',
    'targetStateHeld',
  ],
  /**
   * 状態の中身（resolveStateContents）。解決済みの付与から写す。付与に書けない欄（targetLeftmost・targetDefense）と、timed にだけ付く
   * targetStateHeld は無い
   */
  content: [
    ...FILTER_TARGET_KEYS,
    'targetCount',
    'targetSquad',
    'targetCharacter',
    'excludeSelf',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'fixedTargets',
  ],
  /** スタック可能バフのスタック量の増減（resolveAllStackableChanges）と、即時効果（resolveInstant） */
  filter: FILTER_TARGET_KEYS,
  /**
   * heal だけが持つ欄（resolveInstant）: 編成で決まる対象の枠（HP の割合・値と最終防御力の順位・両隣・基本バースト段階・自分を除く。
   * skills/composition.ts が書く。plan/design-skill-stage8.md 1.1 節）と、「基本バースト段階が N の」「両隣の味方」「自分を除く」
   * （どれも、fixedTargets の無い呼び出しを skills/targets.ts が落とす印。枠は fixedTargets に入る）。対象の HP の割合の閾値
   * （targetHpAtMost）は Lv の値に解いて、この後に書く
   */
  heal: ['fixedTargets', 'targetBurstStep', 'targetAdjacent', 'excludeSelf'],
} as const satisfies Record<string, readonly (keyof TargetFields)[]>;

/**
 * from にある対象の絞り込みの欄を、keys の順に to へ写す（無い欄はキーごと書かない）。keys は、元の効果の型と解決済みの効果の型の
 * 両方が持つ欄だけ（写す所に合わない一覧を渡すと、型の検査で落ちる）
 */
function copyTargetFields<To extends TargetFields, From extends TargetFields>(
  to: To,
  from: From,
  keys: readonly (keyof To & keyof From & keyof TargetFields)[],
): void {
  for (const key of keys) copyTargetField<keyof TargetFields>(to, from, key);
}

function copyTargetField<K extends keyof TargetFields>(to: TargetFields, from: TargetFields, key: K): void {
  const value = from[key];
  if (value !== undefined) to[key] = value;
}

export type ResolvedEffect = TargetFields & {
  source: { resourceId: number; skill: SkillSlot; name: LocalizedText };
  target: BuffTarget;
  stat: EffectStat;
  /** 省略を 'ratio' に埋めた後の値 */
  scaling: BuffScaling;
  /**
   * 比率。0.201 のように 100 で割った後の値（% 表記の stat は一律に割る）。scaling 'flat' は発数のまま。
   * 「▼」（decrease）は負の値。フラグの stat（装弾数無限）は 1、使用武器の変更は変更後の 1 発の比率（0.0224）
   */
  value: number;
  /** stat が 'weapon' のときの変更後の武器 */
  weapon?: ChangedWeapon;
  /** 名前の付いたバースト段階の変更のどちらの側の効果か（画面の出どころの表示）。定義に無ければキーごと無い */
  burstStepMode?: BurstStepMode;
  /**
   * 値の固定（timed の lock。plan/design-stat-lock.md 3.1 節）。持ち主の stat の和を value で上書きする（sim/effects/buffs.ts の
   * applyStatLocks）。定義に無ければキーごと無い
   */
  lock?: true;
  /** 同一効果は重複不可（StatContentItem.noOverlap） */
  noOverlap?: true;
  assumes?: LocalizedText;
};

/** 解決済みの効果が実際に枠へ適用された記録。発動元の枠と、BuffTotals へ足した量を添える */
export type AppliedEffect = ResolvedEffect & {
  /** 発動元の枠（slots 内の位置） */
  sourceSlotIndex: number;
  /** 実際に BuffTotals へ足した量。ratio なら value そのもの（0.1535）、casterAttack なら攻撃力の実数 */
  appliedAmount: number;
};

/** 定義の各 passive 効果を Lv の数値に解決する。support が 'unsupported' のスキルは空。burstDamage は resolveBurstDamage が扱う */
export function resolvePassives(def: SkillDefinition, character: CharacterData, levels: SkillLevels): ResolvedEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedEffect[] = [];
  const statics = new Set(staticStatesOf(def));
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      // 静的な付与の中身は常時パッシブ（効果の並びの位置で足す。plan/design-named-state.md 3.4 節）。
      // 静的かは状態ごと（staticStatesOf）
      if (isStateGrant(effect)) {
        if (statics.has(effect.state)) resolved.push(...staticContentsOf(effect, character, slot, levels[slot]));
        continue;
      }
      // 状態の間だけ効く常時の効果（while）は常時の値に入れない（resolveWhileEffects）
      // 編成の段で決めずに残った selfHp の常時の効果も、常時の値に入れない（resolveHpWhileEffects。
      // plan/design-hp-ratio-readers.md 2.1 節）
      if (effect.kind !== 'passive' || effect.while !== undefined || effect.condition?.selfHp !== undefined) continue;
      resolved.push(passiveValueOf(effect, character, slot, levels[slot]));
    }
  }
  return resolved;
}

/** 常時の効果 1 つを Lv の数値に解く（対象・値・仮定） */
function passiveValueOf(
  effect: PassiveEffect & BurstStepModeField,
  character: CharacterData,
  slot: SkillSlot,
  level: number,
): ResolvedEffect {
  const skill = character.skills[slot];
  const r: ResolvedEffect = {
    source: { resourceId: character.resourceId, skill: slot, name: skill.name },
    target: effect.target,
    stat: effect.stat,
    scaling: effect.scaling ?? 'ratio',
    // passive のフラグの stat（有利コードのダメージ適用）は値 1
    value:
      effect.ref === undefined
        ? 1
        : scaledValue(skillValue(skill, effect.ref, level), effect.stat, effect.scaling, character, effect.decrease),
  };
  copyTargetFields(r, effect, TARGET_KEYS.passive);
  if (effect.burstStepMode) r.burstStepMode = effect.burstStepMode;
  if (effect.assumes) r.assumes = effect.assumes;
  return r;
}

/** 静的な付与の中身（常時パッシブ。対象は持ち主 = 自分） */
function staticContentsOf(
  effect: StateGrantEffect,
  character: CharacterData,
  slot: SkillSlot,
  level: number,
): ResolvedEffect[] {
  const skill = character.skills[slot];
  // 最大スタック数▲の項目は stat の値を持たない（静的な状態の上限は変わらない。使い手がいない）
  return statContentsOf(effect.contents).map((item) => {
    const r: ResolvedEffect = {
      source: { resourceId: character.resourceId, skill: slot, name: skill.name },
      target: 'self',
      stat: item.stat,
      scaling: item.scaling ?? 'ratio',
      value: contentValue(item, character, slot, level),
      ...(item.noOverlap ? { noOverlap: true as const } : {}),
    };
    if (effect.assumes) r.assumes = effect.assumes;
    return r;
  });
}

/**
 * timed と状態の中身の 1 項目の値。定数 value の stat（fireStanceScale）はその値、フラグの stat は 1、ほかは説明文の値（ref）。
 * kind は ref の無い時の知らせに出す
 */
function contentValue(
  item: { stat: BuffStat; ref?: number; value?: number; scaling?: BuffScaling; decrease?: true },
  character: CharacterData,
  slot: SkillSlot,
  level: number,
  kind = 'state content',
): number {
  const skill = character.skills[slot];
  if (item.value !== undefined) return item.value;
  if (item.ref === undefined) {
    if (!isFlagStat(item.stat)) throw new RangeError(`skill ${skill.id}: ${kind} ${item.stat} needs ref`);
    return 1;
  }
  return scaledValue(skillValue(skill, item.ref, level), item.stat, item.scaling, character, item.decrease);
}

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

/**
 * 「ランダムな味方 N 機」（targetRandom）の期待値の割合 N / 候補の数（plan/design-lily.md 2 節）。候補（fixedTargets）が N 機以下なら 1。
 * targetRandom でない効果と、候補の決まっていない効果（skills/targets.ts の fixedTargetOk が落とす）も 1
 */
function randomShareOf(effect: Pick<ResolvedTimedEffect, 'targetRandom' | 'targetCount' | 'fixedTargets'>): number {
  const n = effect.targetCount;
  const k = effect.fixedTargets?.length;
  if (effect.targetRandom !== true || n === undefined || k === undefined || k <= n) return 1;
  return n / k;
}

/** 定義の各 timed 効果を Lv の数値に解決する。support が 'unsupported' のスキルは空 */
export function resolveTimed(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedTimedEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedTimedEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    const skill = character.skills[slot];
    entry.effects.forEach((effect, effectIndex) => {
      if (effect.kind === 'weaponChange') {
        resolved.push(resolveWeaponChange(effect, character, slot, levels[slot], effectIndex));
        return;
      }
      if (!isUnnamedTimed(effect)) return;
      const window = resolveItemFields(effect, character, slot, levels[slot], effectIndex);
      window.trigger = resolveTimedTrigger(effect, slot, window.trigger);
      const value =
        effect.amplifies !== undefined
          ? effect.amplifies.percent / 100 // 参照する効果の値に掛ける割合（窓ごとの値は sim/effects/holders/history.ts の amplify）
          : effect.lock === true && effect.ref === undefined
            ? 0 // 「増加効果無効」「減少効果無効」の組は値 0 の固定
            : contentValue(effect, character, slot, levels[slot], 'timed') * randomShareOf(window);
      const r: ResolvedTimedEffect = { ...window, stat: effect.stat, scaling: effect.scaling ?? 'ratio', value };
      if (effect.amplifies !== undefined) r.amplifies = effect.amplifies;
      if (effect.edgeShift !== undefined) r.edgeShift = effect.edgeShift;
      if (effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      if (effect.perCount !== undefined) r.perCount = effect.perCount;
      if (effect.decrease === true) r.decrease = true;
      if (effect.lock === true) r.lock = true;
      if (effect.holderHit !== undefined)
        r.holderHitWithinFrames = gameSecondsToFrames(skillValue(skill, effect.holderHit.withinRef, levels[slot]));
      resolved.push(r);
    });
  }
  // 効果の窓の終わり（plan/design-burst-effect-window-end.md 案 B）: 遅れの表の行に印のあるキャラは、burstUse で発火する効果の
  // 窓の終わりを発動から数える（効果の発火が遅れる分だけ維持フレームを縮める）
  const trim = burstWindowTrimOf(character);
  if (trim === 0) return resolved;
  return resolved.map((r) =>
    isBurstUseTrigger(r.trigger) &&
    r.holderHitWithinFrames === undefined &&
    r.durationFrames > 0 &&
    r.durationFrames !== BATTLE_END_FRAMES
      ? { ...r, durationFrames: Math.max(0, r.durationFrames - trim) }
      : r,
  );
}

/**
 * timed のきっかけ。クールタイムの印のある周期（parse/crossChecks.ts が skill1・skill2 の timed に限る）は、自分のスロットの発動のきっかけ
 * { skillFired } にする（1 パス目の発動の記録を読む。plan/design-centi.md 2.3 節）。ほかは resolveTrigger で解いたもの
 */
function resolveTimedTrigger(effect: TimedEffect, slot: SkillSlot, resolved: ResolvedTrigger): ResolvedTrigger {
  if (!isTimerTrigger(effect.trigger) || effect.trigger.cooldown !== true) return resolved;
  if (slot === 'burst') throw new RangeError('a cooldown timer is only allowed in skill1 and skill2');
  return { skillFired: slot };
}

/** timed と付与で共通の、値を除いた件の欄 */
type ResolvedItemFields = Omit<ResolvedTimedEffect, 'stat' | 'scaling' | 'value' | 'weapon' | 'amplifies'>;

/**
 * timed と付与で共通の件の欄（トリガー・対象・維持・スタック・条件）を
 * Lv の数値に解く（plan/design-named-state.md 3.1 節）。付与は「値を持たない持続効果」なので、件の欄は timed と同じ関数で解く
 */
function resolveItemFields(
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

/**
 * 解決した付与（plan/design-named-state.md 5.2 節・実装の別紙 1.2 節）。件の欄は timed と同じに解いたもので、
 * 値を持たない。effectIndex は付与のスロットの何番目の効果か
 */
export type ResolvedStateGrant = ResolvedItemFields & {
  state: NamedStateId;
  /** 静的な状態の付与（staticStatesOf）。持ち主は編成の段で決まり、中身は常時パッシブ（resolvePassives） */
  isStatic: boolean;
  /** 解除不可の印（同じ定義の同じ状態の付与で揃う。plan/design-skill-stage1.md 1.3 節） */
  undispellable?: true;
  /** スタック量増減効果無効（ほかの枠のスタック量▲も受けない。plan/design-nayuta.md 2.5 節・plan/design-adjacent-allies.md 2.5 節） */
  stackImmutable?: true;
  /**
   * 1 回の発火で付けるスタックの数を、自分のカウンタの値か、自分の状態の
   * スタック数にする（plan/design-skill-stage10.md 2.1 節）。HP の割合が閾値以上の味方の数（allies）の閾値は、Lv の値を割合に解いたもの
   * （plan/design-bready-santa-stollen.md 2.1 節）
   */
  stacksFrom?: ResolvedStacksFrom;
  /**
   * 1 回の発火で付けるスタックの数（stacksPerFireRef を解いた整数。1 以上
   * maxStacks 以下。plan/design-skill-stage14.md 2.7 節）。無ければ 1（stacksFrom があればその数）
   */
  stacksPerFire?: number;
  /** 徹甲炸裂弾の▲の付く時刻（plan/design-explosive-round-lead.md 3 節）: 定義の leadFrames を写したもの（sim/effects/holders/fire.ts の fireGrant） */
  leadFrames?: number;
  /** 敵に付く状態の付与（件の列の持ち主は敵。target は "allies" に読み替えてある。plan/design-elegg.md 8.2 節） */
  enemy?: true;
  /** スタックの維持の数え方（skills/types/state.ts の StateGrantEffect.stackRefresh。plan/design-mast.md 2.1 節） */
  stackRefresh?: 'each';
  /**
   * 定義の durationUntil: { counterEmpty } のカウンタ（plan/design-skill-stage19.md 2.1 節）。持ち主（自分）のそのカウンタが 0 に
   * 届いたフレームで件の列を閉じる（sim/effects/holders/register.ts の registerCounters。durationFrames は BATTLE_END_FRAMES）
   */
  untilCounterEmpty?: CounterId;
  /**
   * 定義の durationUntil: { selfHpAtMostRef } の閾値（割合。plan/design-hp-down-interval.md 2.2 節）。持ち主（自分）の HP の割合が
   * これ以下と読めたフレームの次のフレームで件の列を閉じる（sim/effects/holders.ts。durationFrames は BATTLE_END_FRAMES）
   */
  untilSelfHpAtMost?: number;
  /**
   * 定義の durationUntil: { stateEnd } の状態（plan/design-grave.md 2.5 節）。持ち主（自分）のその状態の件が外れたフレームで件を閉じる
   * （sim/effects/holders.ts の件の列の untilEnds。durationFrames は BATTLE_END_FRAMES）
   */
  untilStateEnd?: NamedStateId;
};

/**
 * 件の列の付与（名前の無い持続バフと状態の付与に共通の形。値は中身（contents）が持つ）。state があれば名前のある状態。
 * plan/design-buff-state-alignment.md 4.1 節
 */
export type ResolvedGrant = ResolvedItemFields &
  Pick<ResolvedTimedEffect, 'amplifies'> &
  Partial<Omit<ResolvedStateGrant, keyof ResolvedItemFields | 'isStatic'>>;

/**
 * スタックしない秒の維持の付与か（発数・出来事・HP・ほかの状態の終わりまでの維持と、戦闘の終わりまでの維持を除く）。
 * 同じ状態のこの形の付与どうしは、維持の値が違ってよい（plan/design-rosanna.md 2 節）
 */
function secondsOnly(g: ResolvedStateGrant): boolean {
  return (
    g.maxStacks === undefined &&
    g.durationShots === undefined &&
    g.durationUntil === undefined &&
    g.untilSelfHpAtMost === undefined &&
    g.untilStateEnd === undefined &&
    g.untilCounterEmpty === undefined &&
    g.durationFrames !== BATTLE_END_FRAMES
  );
}

/** 付与のスタックの数の出どころ（解いたもの）。allies の hpAtLeast は割合（説明文の % ÷ 100） */
export type ResolvedStacksFrom = Exclude<StacksFrom, { allies: unknown }> | { allies: { hpAtLeast: number } };

function resolveStacksFrom(from: StacksFrom, skill: SkillRaw, level: number): ResolvedStacksFrom {
  if (!('allies' in from)) return from;
  return { allies: { hpAtLeast: skillValue(skill, from.allies.hpAtLeastRef, level) / 100 } };
}

/**
 * 定義の付与を Lv の数値に解く（静的な付与も入る）。維持は timed と同じに解き、バーストの効果の窓の終わり
 * （burstWindowTrimOf）も同じに縮める。同じ状態の付与どうしは、解いた維持とスタックの上限が同じでなければ RangeError
 * （窓を 1 つの状態としてまとめるため。plan/design-named-state.md 5.2 節）。スタックしない秒の維持の付与どうしは、維持の値が
 * 違ってよい（secondsOnly）
 */
export function resolveStateGrants(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateGrant[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const trim = burstWindowTrimOf(character);
  const statics = new Set(staticStatesOf(def));
  const untrimmed: ResolvedStateGrant[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (!isStateGrant(effect)) return;
      const until = effect.durationUntil;
      const counterEmpty = typeof until === 'object' && 'counterEmpty' in until ? until.counterEmpty : undefined;
      // HP の割合で解除される付与も、閉じる（untilSelfHpAtMost）までは「持続」と同じ窓
      const hpUntil = isSelfHpAtMostTrigger(until) ? until : undefined;
      // ほかの状態の終わりまで続く付与も、閉じる（untilStateEnd）までは「持続」と同じ窓
      const stateEnd = isStateEndUntil(until) ? until.stateEnd : undefined;
      const window = resolveItemFields(
        { ...effect, durationUntil: typeof until === 'object' ? 'battleEnd' : until },
        character,
        slot,
        levels[slot],
        effectIndex,
      );
      const grant: ResolvedStateGrant = { ...window, state: effect.state, isStatic: statics.has(effect.state) };
      if (effect.undispellable) grant.undispellable = true;
      if (effect.stackImmutable) grant.stackImmutable = true;
      if (effect.stacksFrom !== undefined)
        grant.stacksFrom = resolveStacksFrom(effect.stacksFrom, character.skills[slot], levels[slot]);
      if (effect.stacksPerFireRef !== undefined) {
        const n = amountOf({ amountRef: effect.stacksPerFireRef }, character.skills[slot], levels[slot]);
        if (n < 1 || n > (window.maxStacks ?? 1))
          throw new RangeError(
            `character ${character.resourceId}: ${slot} effects[${effectIndex}] stacksPerFireRef resolves to ${n} (needs 1 to the max stacks ${window.maxStacks})`,
          );
        grant.stacksPerFire = n;
      }
      if (effect.enemy) grant.enemy = true;
      if (effect.stackRefresh !== undefined) grant.stackRefresh = effect.stackRefresh;
      if (effect.delayFrames !== undefined) grant.delayFrames = effect.delayFrames;
      if (effect.leadFrames !== undefined) grant.leadFrames = effect.leadFrames;
      if (counterEmpty !== undefined) grant.untilCounterEmpty = counterEmpty;
      if (stateEnd !== undefined) grant.untilStateEnd = stateEnd;
      if (hpUntil !== undefined)
        grant.untilSelfHpAtMost = selfHpRatioOfRef(character.skills[slot], hpUntil.selfHpAtMostRef, levels[slot]);
      untrimmed.push(grant);
    });
  }
  const resolved = untrimmed.map((g) =>
    trim > 0 && isBurstUseTrigger(g.trigger) && g.durationFrames > 0 && g.durationFrames !== BATTLE_END_FRAMES
      ? { ...g, durationFrames: Math.max(0, g.durationFrames - trim) }
      : g,
  );
  const where = (g: ResolvedStateGrant): string => `${g.source.skill} effects[${g.effectIndex}]`;
  untrimmed.forEach((g, i) => {
    const k = untrimmed.findIndex((x) => x.state === g.state);
    const first = untrimmed[k]!;
    // スタックしない状態の秒の維持は、付与ごとに値が違ってよい（件の列が始まりごとの維持で窓を開く。plan/design-rosanna.md 2 節）
    const same =
      (g.durationFrames === first.durationFrames || (secondsOnly(g) && secondsOnly(first))) &&
      g.durationShots === first.durationShots &&
      g.durationUntil === first.durationUntil &&
      g.untilSelfHpAtMost === first.untilSelfHpAtMost &&
      g.untilStateEnd === first.untilStateEnd &&
      g.maxStacks === first.maxStacks;
    if (!same) {
      throw new RangeError(
        `character ${character.resourceId}: grants of "${g.state}" need the same duration and max stacks (${where(first)} and ${where(g)})`,
      );
    }
    // 窓の終わりを発動から数えるキャラで、バーストの使用の付与とほかの付与が混ざると、状態の維持が付与で分かれる（未対応）
    const trimmed = (j: number): boolean => resolved[j]!.durationFrames !== untrimmed[j]!.durationFrames;
    if (trimmed(i) !== trimmed(k)) {
      throw new RangeError(
        `character ${character.resourceId}: grants of "${g.state}" mix burstUse and other triggers on a burst whose effect windows end from the activation (not supported: ${where(first)} and ${where(g)})`,
      );
    }
  });
  return resolved;
}

/**
 * 解決した中身の「〈状態〉の最大スタック数 N▲」（plan/design-skill-stage14.md 2.7 節。論点 5）。whileState の件が持ち主に
 * 付いている間、持ち主の state の上限に amount を足す（sim/effects/holders.ts）
 */
export type ResolvedMaxStacksUp = { whileState: NamedStateId; state: NamedStateId; amount: number };

/** 定義の中身の最大スタック数▲を Lv の数値に解く（静的な状態のものは無い。値は付与のスロットの Lv の説明文の値の整数） */
export function resolveMaxStacksUps(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedMaxStacksUp[] {
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedMaxStacksUp[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (!isStateGrant(effect) || statics.has(effect.state)) continue;
      for (const item of effect.contents ?? []) {
        if (!isMaxStacksUpContent(item)) continue;
        const amount = amountOf(item.maxStacksUp, character.skills[slot], levels[slot]);
        out.push({ whileState: effect.state, state: item.maxStacksUp.state, amount });
      }
    }
  }
  return out;
}

/**
 * 解決した中身の「スキル N クールタイム X%▼」（plan/design-arcana-magician.md 2.1 節）。state の件が持ち主に付いている間、
 * 持ち主の slot のクールタイムの印のある周期を 元の周期 × (1 − percent / 100) にする（sim/frame/firstPass.ts）
 */
export type ResolvedSkillCooldownDown = { state: NamedStateId; slot: SkillSlot; percent: number };

/**
 * 定義の中身のスキルのクールタイム▼を Lv の数値に解く（値は付与のスロットの Lv の説明文の値）。静的な状態の中身には
 * 書けない（付いたフレームが無い）。100% 以上は周期が 0 秒以下になるので止める
 */
export function resolveSkillCooldownDowns(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedSkillCooldownDown[] {
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedSkillCooldownDown[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (!isStateGrant(effect)) continue;
      for (const item of effect.contents ?? []) {
        if (!isSkillCooldownDownContent(item)) continue;
        if (statics.has(effect.state))
          throw new RangeError(`skillCooldownDown cannot be in a static state (${effect.state})`);
        const percent = skillValue(character.skills[slot], item.skillCooldownDown.percentRef, levels[slot]);
        if (!(percent > 0 && percent < 100))
          throw new RangeError(`skillCooldownDown needs a percent in (0, 100), got ${percent}`);
        out.push({ state: effect.state, slot: item.skillCooldownDown.slot, percent });
      }
    }
  }
  return out;
}

/**
 * 解決した「スキル N のクールタイム X%▼」（維持なし。plan/design-centi.md 2.1 節）。きっかけの射撃のフレームの発動の後に、自分の slot の
 * クールタイムの印のある周期の残りを (1 − percent / 100) 倍にする（sim/frame/firstPass/gaugeEffects.ts）
 */
export type ResolvedSkillCooldownReduction = {
  trigger: ResolvedShotCountTrigger;
  slot: 'skill1' | 'skill2';
  percent: number;
};

/** 定義の即時のスキルのクールタイム▼を Lv の数値に解く（値は効果のあるスロットの Lv の説明文の値）。100% 以上は止める */
export function resolveSkillCooldownReductions(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedSkillCooldownReduction[] {
  return SKILL_SLOTS.flatMap((slot) => {
    const skill = character.skills[slot];
    return def.skills[slot].effects.flatMap((effect) => {
      if (effect.kind !== 'skillCooldownReduction') return [];
      const percent = skillValue(skill, effect.percentRef, levels[slot]);
      if (!(percent > 0 && percent < 100))
        throw new RangeError(`skillCooldownReduction needs a percent in (0, 100), got ${percent}`);
      const trigger = resolveTrigger(effect.trigger, skill, levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('skillCooldownReduction needs a shot count trigger');
      return [{ trigger, slot: effect.slot, percent }];
    });
  });
}

/**
 * 時間で変わる状態の中身を Lv の数値に解く（静的な付与の中身は resolvePassives。plan/design-named-state.md 5.3 節）。
 * 値は付与のあるスロットの説明文の値で、そのスロットの Lv で解く。対象の欄・スタックの上限・仮定は付与のもの
 */
export function resolveStateContents(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateContent[] {
  const grants = resolveStateGrants(def, character, levels);
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedStateContent[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (!isStateGrant(effect) || effect.contents === undefined || statics.has(effect.state)) return;
      const grant = grants.find((g) => g.source.skill === slot && g.effectIndex === effectIndex)!;
      effect.contents.forEach((item, subIndex) => {
        // 最大スタック数▲の項目は resolveMaxStacksUps（subIndex は JSON の並びのまま）
        if (!isStatContent(item)) return;
        const r: ResolvedStateContent = {
          source: grant.source,
          target: grant.target,
          stat: item.stat,
          scaling: item.scaling ?? 'ratio',
          value: contentValue(item, character, slot, levels[slot]),
          effectIndex,
          subIndex,
          whileState: effect.state,
          ...(item.noOverlap ? { noOverlap: true as const } : {}),
        };
        copyTargetFields(r, grant, TARGET_KEYS.content);
        if (grant.maxStacks !== undefined) r.maxStacks = grant.maxStacks;
        if (grant.assumes) r.assumes = grant.assumes;
        out.push(r);
      });
    });
  }
  return out;
}

/**
 * 定義の while の常時の効果を Lv の数値に解く（plan/design-skill-stage9.md 1.3 節）。値と対象は常時の効果と同じに
 * 解き、スタックの条件の stacksRef は、そのスロットの Lv の説明文の値を整数に丸めた stacks にする（条件の selfState と同じ）
 */
export function resolveWhileEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedWhileEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedWhileEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'passive' || effect.while === undefined || !('selfState' in effect.while)) return;
      const { state, stacks, stacksRef } = effect.while.selfState;
      const r: ResolvedWhileEffect = {
        ...passiveValueOf(effect, character, slot, levels[slot]),
        effectIndex,
        subIndex: 0,
        whileState: state,
        whileSource: true,
      };
      if (stacks !== undefined) r.whileStacks = stacks;
      else if (stacksRef !== undefined)
        r.whileStacks = Math.round(skillValue(character.skills[slot], stacksRef, levels[slot]));
      out.push(r);
    });
  }
  return out;
}

/** 定義のカウンタの while の常時の効果を Lv の数値に解く */
export function resolveCounterWhileEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedCounterWhileEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedCounterWhileEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'passive' || effect.while === undefined || !('selfCounter' in effect.while)) return;
      out.push({
        ...passiveValueOf(effect, character, slot, levels[slot]),
        effectIndex,
        subIndex: 0,
        whileSource: true,
        whileCounter: { ...effect.while.selfCounter },
      });
    });
  }
  return out;
}

/**
 * 編成の段で決めずに残った、条件 selfHp（以上）の常時の効果を Lv の数値に解く（plan/design-hp-ratio-readers.md 2.1 節）。閾値は selfHpThreshold（説明文の % ÷ 100）。「以下」の形は常時の効果に書けない（skills/parse/timed.ts）
 */
export function resolveHpWhileEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedHpWhileEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedHpWhileEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'passive' || effect.while !== undefined) return;
      const hp = effect.condition?.selfHp;
      if (hp === undefined) return;
      const atLeast = selfHpThreshold(hp, (ref) => skillValue(character.skills[slot], ref, levels[slot]));
      out.push({
        ...passiveValueOf(effect, character, slot, levels[slot]),
        effectIndex,
        subIndex: 0,
        whileSource: true,
        whileSelfHp: { atLeast },
      });
    });
  }
  return out;
}

/**
 * 解決した解除（removeState。plan/design-skill-stage1.md 1.2 節）。対象は自分（印で味方全体・敵）。effectIndex は解除のスロットの
 * 何番目の効果か
 */
export type ResolvedRemoveState = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  condition?: EffectCondition;
  /** 自分の状態の消去（cancelState の self。plan/design-mint-prika.md 2.1 節）。解除不可の件も閉じる */
  cancel?: true;
  /** 自分の状態の消去を、発火のフレームの delayFrames 後に閉じる（同じ発動の遅れたヒットの後。plan/design-bready-santa-stollen.md 2.2 節） */
  delayFrames?: number;
  /** 敵の状態の解除（removeState の enemy。plan/design-phantom.md 2.3 節） */
  enemy?: true;
  /** 味方全体の状態の解除（removeState の allies。plan/design-k.md 2.1 節） */
  allies?: true;
};

/** 定義の解除を Lv の数値に解く（解くのはトリガーの回数の参照だけ） */
export function resolveRemoveStates(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedRemoveState[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedRemoveState[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      // 自分の状態の消去（cancelState の self）も同じ形で解く
      if (effect.kind !== 'removeState' && !(effect.kind === 'cancelState' && effect.target === 'self')) return;
      const r: ResolvedRemoveState = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
      };
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      if (effect.kind === 'cancelState') r.cancel = true;
      if (effect.kind === 'cancelState' && effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      if (effect.target === 'enemy') r.enemy = true;
      if (effect.target === 'allies') r.allies = true;
      out.push(r);
    });
  }
  return out;
}

/** 解決したデバフ解除（removeDebuff。plan/design-debuff-removal.md 2.2 節）。対象と個数は定義のまま */
export type ResolvedRemoveDebuff = Pick<RemoveDebuffEffect, 'target' | 'count' | 'immunity'> & {
  source: ResolvedEffect['source'];
  effectIndex: number;
  trigger: ResolvedTrigger;
  delayFrames?: number;
  /** debuffedRandom の機数（resolveTargetCount） */
  pick?: number;
};

/** 定義のデバフ解除を Lv の数値に解く（解くのはトリガーの回数の参照だけ） */
export function resolveRemoveDebuffs(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedRemoveDebuff[] {
  const out: ResolvedRemoveDebuff[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'removeDebuff') return;
      const pick = resolveTargetCount(effect, skill, levels[slot]);
      out.push({
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        count: effect.count,
        ...(pick === undefined ? {} : { pick }),
        ...(effect.delayFrames === undefined ? {} : { delayFrames: effect.delayFrames }),
        ...(effect.immunity === true ? { immunity: true } : {}),
      });
    });
  }
  return out;
}

/**
 * 解決した消去（cancelState。plan/design-skill-stage13.md 2.5 節）。消す状態は、同じ定義の firstTick halfAfterLatest
 * の dot の state か、敵にスタックで付ける付与の状態（delayFrames は付与の状態だけ。plan/design-asuka-wille.md 2.3 節。定義の読みで見る。skills/parse/crossChecks.ts の validateDotStateRefs）。sim/skillHits.ts の planSkillHits と sim/effects/holders.ts の敵の状態の件が読む
 */
export type ResolvedDotCancel = { state: NamedStateId; trigger: ResolvedTrigger; delayFrames?: number };

export function resolveDotCancels(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDotCancel[] {
  return SKILL_SLOTS.flatMap((slot) =>
    def.skills[slot].effects.flatMap((effect) =>
      effect.kind === 'cancelState' && effect.target === 'enemy'
        ? [
            {
              state: effect.state,
              trigger: resolveTrigger(effect.trigger, character.skills[slot], levels[slot]),
              delayFrames: effect.delayFrames,
            },
          ]
        : [],
    ),
  );
}

/**
 * 解決した状態の維持の延長（plan/design-mint-prika.md 2.5 節）。frames は延ばすフレーム（gameSecondsToFrames）
 */
export type ResolvedStateExtend = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  target: StateExtendEffect['target'];
  frames: number;
  condition?: EffectCondition;
};

/** 定義の状態の維持の延長を Lv の数値に解く */
export function resolveStateExtends(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateExtend[] {
  return SKILL_SLOTS.flatMap((slot) => {
    const skill = character.skills[slot];
    return def.skills[slot].effects.flatMap((effect, effectIndex) => {
      if (effect.kind !== 'stateExtend') return [];
      const r: ResolvedStateExtend = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        frames: gameSecondsToFrames(skillValue(skill, effect.secondsRef, levels[slot])),
      };
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      return [r];
    });
  });
}

/** スタック量・カウンタの増減の数（即値の amount か、description_value_NN の amountRef を整数に丸めたもの） */
function amountOf(effect: { amount?: number; amountRef?: number }, skill: SkillRaw, level: number): number {
  return effect.amount ?? Math.round(skillValue(skill, effect.amountRef!, level));
}

/**
 * 解決した敵のスタック量▲（stackChange の target enemy。plan/design-skill-stage13.md 2.6 節）。sim/skillHits.ts の
 * planSkillHits が、同じ state の dot の付与として数える（対象がその状態のフレームだけ）
 */
export type ResolvedDotStackUp = ResolvedDotCancel & { amount: number; condition: EffectCondition };

export function resolveDotStackUps(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDotStackUp[] {
  return resolveEnemyStackChanges(def, character, levels, true);
}

/**
 * 敵のスタック量▲（stackChange の target enemy）を解く。onDot なら同じ定義にその状態の dot があるもの（resolveDotStackUps）、
 * そうでなければ無いもの（resolveEnemyStackUps）。どの効果もちょうど片方に入る
 */
function resolveEnemyStackChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
  onDot: boolean,
): ResolvedEnemyStackUp[] {
  return SKILL_SLOTS.flatMap((slot) => {
    const skill = character.skills[slot];
    return def.skills[slot].effects.flatMap((effect, effectIndex) =>
      effect.kind === 'stackChange' && effect.target === 'enemy' && hasDotOfState(def, effect.state) === onDot
        ? [
            {
              source: { resourceId: character.resourceId, skill: slot, name: skill.name },
              effectIndex,
              state: effect.state,
              trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
              amount: amountOf(effect, skill, levels[slot]),
              condition: resolveCondition(effect.condition!, skill, levels[slot]),
            },
          ]
        : [],
    );
  });
}

/**
 * 解決したスタック量の増減（stackChange。plan/design-skill-stage3.md 1.1・1.5 節）。対象は自分。amount は足す
 * （decrease なら減らす）スタックの数（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）
 */
export type ResolvedStackChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  amount: number;
  /** スタック量の減少（▼） */
  decrease?: true;
  /** 減少で最後の 1 段も切る（0 になったら件を閉じる。plan/design-skill-stage14.md 2.7 節） */
  closesAtZero?: true;
  /** 付いている時だけ足す（plan/design-diesel.md 8.1 節） */
  existingOnly?: true;
  condition?: EffectCondition;
};

/** 定義のスタック量の増減を Lv の数値に解く */
export function resolveStackChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStackChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedStackChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      // 敵のスタック量▲は resolveDotStackUps・resolveEnemyStackUps、味方の全部のスタック可能バフへの▲は resolveAllStackableChanges
      if (effect.kind !== 'stackChange' || isAllStackableChange(effect) || effect.target === 'enemy') return;
      const amount = amountOf(effect, skill, levels[slot]);
      const r: ResolvedStackChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        amount,
      };
      if (effect.decrease) r.decrease = true;
      if (effect.closesAtZero) r.closesAtZero = true;
      if (effect.existingOnly) r.existingOnly = true;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}

/** 定義に、その状態を付ける dot があるか（敵のスタック量▲が持続ダメージのものか、付与の状態のものかを分ける） */
function hasDotOfState(def: SkillDefinition, state: NamedStateId): boolean {
  return SKILL_SLOTS.some((slot) => def.skills[slot].effects.some((e) => e.kind === 'dot' && e.state === state));
}

/**
 * 解決した、敵に付いた付与の状態へのスタック量▲（stackChange の target enemy で、同じ定義にその状態の dot が無いもの。
 * plan/design-rei-tentative.md 2.1 節）。足す先は、編成のどの枠の付与が敵に付けた件でもよい（sim/effects/holders/fire.ts の fireAllStackable）
 */
export type ResolvedEnemyStackUp = ResolvedDotStackUp & { source: ResolvedEffect['source']; effectIndex: number };

export function resolveEnemyStackUps(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedEnemyStackUp[] {
  return resolveEnemyStackChanges(def, character, levels, false);
}

/**
 * 解決した、味方の全部のスタック可能バフへのスタック量▲か、スタック可能デバフのスタック量▼（decrease）（stackChange の allStackable。plan/design-adjacent-allies.md 2.5 節）。
 * amount は足すスタックの数（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）
 */
export type ResolvedAllStackableChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  trigger: ResolvedTrigger;
  target: 'allies' | 'self';
  amount: number;
  decrease?: true;
  condition?: EffectCondition;
} & Pick<TargetFields, (typeof TARGET_KEYS.filter)[number]>;

/** 定義の、味方の全部のスタック可能バフへのスタック量▲・スタック可能デバフのスタック量▼を Lv の数値に解く */
export function resolveAllStackableChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedAllStackableChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedAllStackableChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'stackChange' || !isAllStackableChange(effect)) return;
      const r: ResolvedAllStackableChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        amount: amountOf(effect, skill, levels[slot]),
      };
      copyTargetFields(r, effect, TARGET_KEYS.filter);
      if (effect.decrease) r.decrease = true;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}

/**
 * 解決したカウンタの増減（counterChange。plan/design-skill-stage10.md 2.3 節）。対象は自分。amount は足す（decrease なら
 * 減らす）値（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）。trigger の { ended }・{ counterFull } はそのまま
 */
export type ResolvedCounterChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  counter: CounterId;
  trigger: ResolvedTrigger | EndedTrigger | CounterFullTrigger;
  amount: number;
  decrease?: true;
  /** 減らした結果の下限（CounterChangeEffect.floor） */
  floor?: number;
  condition?: EffectCondition;
};

/** 定義のカウンタの増減を Lv の数値に解く */
export function resolveCounterChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedCounterChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedCounterChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'counterChange') return;
      const amount = amountOf(effect, skill, levels[slot]);
      const r: ResolvedCounterChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        counter: effect.counter,
        trigger:
          isEndedTrigger(effect.trigger) || isCounterFullTrigger(effect.trigger)
            ? effect.trigger
            : resolveTrigger(effect.trigger, skill, levels[slot]),
        amount,
      };
      if (effect.decrease) r.decrease = true;
      if (effect.floor !== undefined) r.floor = effect.floor;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}

/** 自分のバーストの使用（burstUse・{ count: burstUse }）で発火するトリガーか */
function isBurstUseTrigger(t: ResolvedTrigger): boolean {
  return t === 'burstUse' || (typeof t === 'object' && 'count' in t && t.count === 'burstUse');
}

export function durationSecondsOf(
  effect: { durationRef?: number; durationSeconds?: number },
  skill: SkillRaw,
  level: number,
): number {
  const seconds =
    effect.durationRef === undefined ? (effect.durationSeconds ?? 0) : skillValue(skill, effect.durationRef, level);
  if (seconds < 0) throw new RangeError(`skill ${skill.id}: duration must be >= 0, got ${seconds}`);
  return seconds;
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

/**
 * 使用武器の変更で、CDN に無い変更後の武器のパラメータをどう置くか（plan/design-stage11-modernia.md 3.4 節）。
 * 変更後の武器は基礎の武器を写し、1 発のダメージを damageRef の値 × ヒット数に、レートを changeWeapon.rateOfFire（スピンアップなし）に
 * 差し替える。リロードは基礎の武器のまま。コア倍率・装弾数・ゲージの量（gaugePerShot）は、定義に書かなければ基礎の武器のまま。
 * **録画 0044 で確定**: 殲滅モードのコア 6,753 = (120,694 − 100) × 2.24% × (1 + コア 1.0 + FB 0.5)（コア倍率は基礎と同じ）、
 * 1 発目から毎フレーム 1 発（スピンアップなし・4200 rpm は 1 フレーム 1 発で止まる）。1 発に 2 ヒット（hitsPerShot）
 */
export const WEAPON_CHANGE_CORE = 'base' as const;

/**
 * 説明文に書かれた変更後の武器のパラメータ（plan/design-true-damage-element.md 9 節）。
 * 省略した欄は基礎の武器のまま
 */
export type ChangedWeaponOverrides = {
  /** チャージ時間（秒） */
  chargeTime?: number;
  /** フルチャージダメージ（倍率。3 = 300%） */
  fullChargeDamage?: number;
  /** フルチャージの発のゲージの倍率（操作キャラだけ。V-1020） */
  fullChargeBurstEnergy?: number;
  maxAmmo?: number;
  /** コアの倍率（2 = ×2.0。plan/design-eh.md 8.1 節） */
  coreDamageRate?: number;
  /** 1 発の弾の数（ペレット数。plan/design-zwei.md 2.2 節） */
  shotCount?: number;
  /** 即着弾でチャージしない武器にする（instantFire。plan/design-skill-stage11.md 2.1 節） */
  instantFire?: boolean;
  /**
   * チャージしない基礎の武器から、押下チャージ型のチャージ武器（入力 DOWN_Charge。chargeTime と
   * 組む。plan/design-nayuta.md 2.6 節）にする。発と発の間はチャージ時間だけで、
   * 持ち替えの後の最初の発だけ解放の分を足す（記憶燃焼の 106f おきの発と、持ち替えから 129f の
   * 最初の発。V-0666）。敵のジャンプの始まりには、入力が UP のチャージ武器と同じく部分チャージで撃つ（jumpPartialCharge。V-0840）。
   * チャージ時間が固定の武器（chargeTimeFixed。ナユタ・ドレイク：グレイトヴィラン）は撃たない（C-1814）。
   * フルチャージのゲージの倍率（fullChargeBurstEnergy を書かない変更）・精度・弾は基礎の武器のまま
   */
  chargeInput?: boolean;
  /** チャージ時間の固定（WeaponChangeEffect.chargeTimeFixed） */
  chargeTimeFixed?: boolean;
};

/** 変更後の武器の ShotParams（WEAPON_CHANGE_CORE と、スピンアップなし = rateOfFire と endRateOfFire を同じにする） */
export function changedWeaponShot(
  base: ShotParams,
  damageRatio: number,
  rateOfFire: number,
  hitsPerShot = 1,
  overrides: ChangedWeaponOverrides = {},
): ShotParams {
  return {
    ...base,
    damage: Math.round(damageRatio * 10000) * hitsPerShot,
    rateOfFire,
    endRateOfFire: rateOfFire,
    rateOfFireChangePerShot: 0,
    ...(overrides.chargeTime !== undefined ? { chargeTime: overrides.chargeTime } : {}),
    ...(overrides.fullChargeDamage !== undefined ? { fullChargeDamage: overrides.fullChargeDamage } : {}),
    ...(overrides.fullChargeBurstEnergy !== undefined
      ? { fullChargeBurstEnergy: overrides.fullChargeBurstEnergy }
      : {}),
    ...(overrides.maxAmmo !== undefined ? { maxAmmo: overrides.maxAmmo } : {}),
    ...(overrides.coreDamageRate !== undefined ? { coreDamageRate: overrides.coreDamageRate } : {}),
    ...(overrides.shotCount !== undefined ? { shotCount: overrides.shotCount } : {}),
    ...(overrides.chargeInput === true
      ? { inputType: 'DOWN_Charge', ...(overrides.chargeTimeFixed ? {} : { jumpPartialCharge: true }) }
      : {}),
    // 即着弾でチャージしない（チャージ時間 0・押下型・Instant。飛ぶ弾の欄は外す）
    ...(overrides.instantFire === true
      ? { chargeTime: 0, fullChargeDamage: 1, inputType: 'DOWN', fireType: 'Instant', projectile: undefined }
      : {}),
  };
}

/**
 * 枠がフルチャージの発を撃ちうるか（基礎の武器か、使用武器の変更の武器がチャージ武器。plan/design-nayuta.md 2.6 節）。
 * 1 パス目の発の記録（ShotLog.fullCharge）が見る。どの発がフルチャージかは、発の武器で決まる（sim/frame/firstPass.ts）
 */
export function firesChargeShots(def: SkillDefinition | null, character: CharacterData): boolean {
  if (isChargeWeapon(character.shot)) return true;
  // チャージしない基礎の武器は、チャージ時間を書いた使用武器の変更だけがチャージ武器になる（resolveWeaponChange の toChargeWeapon）
  return (
    def !== null &&
    SKILL_SLOTS.some((slot) => def.skills[slot].effects.some((e) => e.kind === 'weaponChange' && setsChargeTime(e)))
  );
}

/** 使用武器の変更が変更後の武器のチャージ時間を書くか（即値か説明文の値） */
function setsChargeTime(effect: { chargeTimeSeconds?: number; chargeTimeRef?: number }): boolean {
  return effect.chargeTimeSeconds !== undefined || effect.chargeTimeRef !== undefined;
}

/** 使用武器の変更を、自分に付く stat 'weapon' の持続効果に解決する */
function resolveWeaponChange(
  effect: Extract<SkillDefinition['skills'][SkillSlot]['effects'][number], { kind: 'weaponChange' }>,
  character: CharacterData,
  slot: SkillSlot,
  level: number,
  effectIndex: number,
): ResolvedTimedEffect {
  const skill = character.skills[slot];
  // CDN に変更後のレートが無い変更は、定義の即値（rateOfFire。録画で読む。plan/design-skill-stage11.md 2.1 節）
  const cdn = slot === 'burst' ? character.burstSkill.changeWeapon : undefined;
  if (cdn != null && effect.rateOfFire !== undefined) {
    throw new RangeError(`skill ${skill.id}: rateOfFire is given by CDN (burstSkill.changeWeapon); do not write it`);
  }
  // チャージ武器にする変更は、発の間をチャージ時間で決める（レートを使わない）ので、レートは
  // 基礎の武器のまま（書かない。plan/design-nayuta.md 2.6 節）
  const toChargeWeapon = !isChargeWeapon(character.shot) && setsChargeTime(effect);
  const rateOfFire = cdn?.rateOfFire ?? effect.rateOfFire ?? (toChargeWeapon ? character.shot.rateOfFire : undefined);
  if (rateOfFire === undefined) {
    throw new RangeError(
      `character ${character.resourceId}: weaponChange needs burstSkill.changeWeapon (CDN data) or rateOfFire`,
    );
  }
  const damage = skillValue(skill, effect.damageRef, level) / 100;
  const hits = effect.hitsPerShot ?? 1;
  const overrides: ChangedWeaponOverrides = {};
  if (setsChargeTime(effect) || effect.fullChargeDamage !== undefined || effect.chargeReleaseSeconds !== undefined) {
    // チャージしない基礎の武器（SMG の記憶燃焼）は、チャージ時間を書けば変更後の武器を
    // チャージ武器（入力 UP）にする（plan/design-nayuta.md 2.6 節。論点 4）
    if (!isChargeWeapon(character.shot) && !toChargeWeapon) {
      throw new RangeError(
        `skill ${skill.id}: fullChargeDamage/chargeReleaseSeconds need a charge weapon (or a charge time to make the changed weapon one)`,
      );
    }
    if (toChargeWeapon) overrides.chargeInput = true;
    if (effect.chargeTimeFixed) overrides.chargeTimeFixed = true;
    // 説明文の値（chargeTimeRef）は Lv の値（plan/design-maxwell-om.md 2.1 節）
    if (effect.chargeTimeSeconds !== undefined) overrides.chargeTime = effect.chargeTimeSeconds;
    else if (effect.chargeTimeRef !== undefined) {
      const seconds = skillValue(skill, effect.chargeTimeRef, level);
      if (!(seconds > 0)) throw new RangeError(`skill ${skill.id}: charge time must be positive, got ${seconds}`);
      overrides.chargeTime = seconds;
    }
    if (effect.fullChargeDamage !== undefined) overrides.fullChargeDamage = effect.fullChargeDamage / 100;
  }
  if (effect.maxAmmoRef !== undefined) {
    const n = skillValue(skill, effect.maxAmmoRef, level);
    if (!Number.isInteger(n) || n < 1) {
      throw new RangeError(`skill ${skill.id}: max ammo must be a positive integer, got ${n}`);
    }
    overrides.maxAmmo = n;
  }
  if (effect.maxAmmo !== undefined) overrides.maxAmmo = effect.maxAmmo;
  if (effect.fullChargeBurstEnergy !== undefined) overrides.fullChargeBurstEnergy = effect.fullChargeBurstEnergy;
  if (effect.coreDamageRate !== undefined) overrides.coreDamageRate = effect.coreDamageRate;
  if (effect.instantFire === true) overrides.instantFire = true;
  if (effect.shotCount !== undefined) overrides.shotCount = effect.shotCount;
  const untilEmpty = effect.maxAmmoRef !== undefined || effect.maxAmmo !== undefined;
  const r: ResolvedTimedEffect = {
    source: { resourceId: character.resourceId, skill: slot, name: skill.name },
    target: 'self',
    stat: 'weapon',
    scaling: 'ratio',
    value: damage,
    weapon: {
      id: `${character.resourceId}.${slot}.${effectIndex}`,
      hits,
      shot: changedWeaponShot(character.shot, damage, rateOfFire, hits, overrides),
      ...(effect.trueDamage ? { trueDamage: true as const } : {}),
      ...(effect.projectileExplosion ? { projectileExplosion: true as const } : {}),
      ...(effect.pierce ? { pierce: true as const } : {}),
      ...(effect.firstShotDelayFrames !== undefined ? { firstShotDelayFrames: effect.firstShotDelayFrames } : {}),
      ...(effect.gaugePerShot !== undefined ? { gaugePerShot: effect.gaugePerShot } : {}),
      ...(effect.firstShotAfterSwapFrames !== undefined
        ? { firstShotAfterSwapFrames: effect.firstShotAfterSwapFrames }
        : {}),
      ...(effect.aimedSwapNoAimOut ? { aimedSwapNoAimOut: true as const } : {}),
      ...(effect.swapAtActivation ? { swapAtActivation: true as const } : {}),
      ...(effect.returnFirstShotFrames !== undefined ? { returnFirstShotFrames: effect.returnFirstShotFrames } : {}),
      ...(effect.returnKeepsAmmo ? { returnKeepsAmmo: true as const } : {}),
      ...(effect.returnCooldownFrames !== undefined ? { returnCooldownFrames: effect.returnCooldownFrames } : {}),
      ...(effect.infiniteAmmo ? { infiniteAmmo: true as const } : {}),
      ...(effect.chargeTimeFixed ? { fixedChargeTime: true as const } : {}),
      ...(untilEmpty ? { untilEmpty: true as const } : {}),
      ...(effect.maxAmmoBuffed ? { maxAmmoBuffed: true as const } : {}),
      // 解放の秒はフレームの端数のまま渡す（射手が発ごとに持ち越す。plan/design-red-hood.md 7.1 節の論点 10）
      ...(effect.chargeReleaseSeconds !== undefined
        ? { chargeReleaseFrames: effect.chargeReleaseSeconds / GAME_SECONDS_PER_FRAME }
        : {}),
      // 的の表の変更後の武器の行（コア命中率・弾丸命中率）の鍵。行の無い変更は基礎の武器の行のまま（sim/frame/landing.ts の weaponChangeParts）
      targetRowKey: `${character.resourceId}:${slot}`,
    },
    trigger: resolveTrigger(effect.trigger, skill, level),
    durationFrames: untilEmpty ? 0 : gameSecondsToFrames(durationSecondsOf(effect, skill, level)),
    effectIndex,
    buffType: 'none',
  };
  if (effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
  // 撃ち切りで終わる変更は、窓の終わりを 1 パス目の最後の弾丸の発で決める（論点 8）
  if (untilEmpty) r.durationUntil = 'ammoSpent';
  // 使った段階の条件（件を見ないので段 1 のまま。plan/design-red-hood.md 2.1 節）と、自分の状態のスタック数の条件（段 1.5。
  // plan/design-maxwell-om.md 2.2 節）
  if (effect.condition) r.condition = resolveCondition(effect.condition, skill, level);
  if (effect.assumes) r.assumes = effect.assumes;
  return r;
}

/**
 * 即時効果の対象の絞り込みの欄: 武器種・コード・クラス、N（targetCount。target が topAttack のときと、heal の lowestHpRatio）、
 * heal だけが持つ欄（TARGET_KEYS.heal）
 */
type InstantTargetKey =
  (typeof TARGET_KEYS.filter)[number] | 'targetCount' | 'targetHpAtMost' | (typeof TARGET_KEYS.heal)[number];

/**
 * 即時効果（CT 短縮・弾丸チャージ）。value は CT 短縮なら秒、弾丸チャージなら比率（0.3988）。
 * 回復（heal）の value は最大 HP に対する比率（0.0523。表示用で計算には使わない）
 */
export type ResolvedInstantEffect = Pick<TargetFields, InstantTargetKey> & {
  source: { resourceId: number; skill: SkillSlot; name: LocalizedText };
  kind: InstantKind;
  trigger: ResolvedTrigger;
  target: BuffTarget;
  /** V-0024: heal の維持時間（フレーム）。あれば、同じ効果の窓が付いている対象への付き直しでは回復の記録を作らない */
  durationFrames?: number;
  /** heal の delayFrames（sim/effects/heals.ts の healFrameOf。plan/design-shot-count-trigger-frame.md 6 節） */
  delayFrames?: number;
  /**
   * 弾丸チャージの発数（ammoRefill の scaling 'flat'）。value は発数のまま。heal の 'casterFinalMaxHp' は、value（割合）× 発動者の
   * 最終最大HP を対象の現在の HP に足す（plan/design-hp-heal-restore.md 2.2 節）
   */
  scaling?: 'flat' | 'casterFinalMaxHp';
  /**
   * cooldownReduction の発火の条件（selfState。stacksRef は解いてある。plan/design-skill-stage12.md 2.6 節）。
   * fullBurstExtend も。cooldownReduction の使った段階（burstStep）も
   */
  condition?: EffectCondition;
  /** cooldownReduction の戦闘中の発火の回数の上限（plan/design-red-hood.md 2.3 節） */
  maxFires?: number;
  /** cooldownReduction の CT▲（走っている CT の残りに足す。plan/design-mint-prika.md 2.6 節） */
  increase?: true;
  value: number;
  /** 同じスロットの何番目の効果か（識別用） */
  effectIndex: number;
  /** 名前の付いたバースト段階の変更のどちらの側の効果か（画面の出どころの表示） */
  burstStepMode?: BurstStepMode;
  assumes?: LocalizedText;
};

/** 定義の各即時効果を Lv の数値に解決する。support が 'unsupported' のスキルは空 */
export function resolveInstant(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedInstantEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedInstantEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    const skill = character.skills[slot];
    entry.effects.forEach((effect, effectIndex) => {
      if (
        effect.kind !== 'cooldownReduction' &&
        effect.kind !== 'ammoRefill' &&
        effect.kind !== 'heal' &&
        effect.kind !== 'burstGauge' &&
        effect.kind !== 'ammoDecrease' &&
        effect.kind !== 'fullBurstExtend' &&
        effect.kind !== 'currentHpDown'
      )
        return;
      // cooldownReduction の直書きの秒数（seconds）は Lv に依らない
      const raw = effect.ref === undefined ? effect.seconds : skillValue(skill, effect.ref, levels[slot]);
      if (raw < 0) throw new RangeError(`skill ${skill.id}: ${effect.kind} must be >= 0, got ${raw}`);
      // 現在の HP▼ は 100% 未満（HP の割合に 1 − X を掛けるので、0 以下にしない）
      if (effect.kind === 'currentHpDown' && raw >= 100)
        throw new RangeError(`skill ${skill.id}: currentHpDown must be < 100, got ${raw}`);
      const r: ResolvedInstantEffect = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        kind: effect.kind,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        // CT 短縮・フルバーストタイムの延長は秒、発数の弾丸チャージは発のまま。ほかは % を割合に
        value:
          effect.kind === 'cooldownReduction' ||
          effect.kind === 'fullBurstExtend' ||
          (effect.kind === 'ammoRefill' && effect.scaling === 'flat')
            ? raw
            : raw / 100,
        effectIndex,
      };
      if (effect.kind === 'ammoRefill' && effect.scaling === 'flat') r.scaling = 'flat';
      if (effect.kind === 'heal' && effect.scaling === 'casterFinalMaxHp') r.scaling = 'casterFinalMaxHp';
      copyTargetFields(r, effect, TARGET_KEYS.filter);
      const count = resolveTargetCount(effect, skill, levels[slot]);
      if (count !== undefined) r.targetCount = count;
      if (effect.kind === 'heal') copyTargetFields(r, effect, TARGET_KEYS.heal);
      // 対象の HP の割合の閾値は % を割合に（plan/design-heal-target-rank.md 2.4 節）
      if (effect.kind === 'heal' && effect.targetHpAtMostRef !== undefined)
        r.targetHpAtMost = skillValue(skill, effect.targetHpAtMostRef, levels[slot]) / 100;
      if (effect.kind === 'heal' && (effect.durationRef !== undefined || effect.durationSeconds !== undefined)) {
        r.durationFrames = gameSecondsToFrames(durationSecondsOf(effect, skill, levels[slot]));
      }
      if (effect.kind === 'heal' && effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      if (
        (effect.kind === 'cooldownReduction' || effect.kind === 'fullBurstExtend' || effect.kind === 'heal') &&
        effect.condition !== undefined
      )
        r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      if (effect.kind === 'cooldownReduction' && effect.maxFires !== undefined) r.maxFires = effect.maxFires;
      if (effect.kind === 'cooldownReduction' && effect.increase === true) r.increase = true;
      if (effect.burstStepMode) r.burstStepMode = effect.burstStepMode;
      if (effect.assumes) r.assumes = effect.assumes;
      resolved.push(r);
    });
  }
  return resolved;
}

/** 解決した遮蔽物 HP 回復（回復量は計算に効かないので持たない） */
export type ResolvedCoverHeal = {
  source: { resourceId: number; skill: SkillSlot; name: LocalizedText };
  trigger: ResolvedTrigger;
  target: CoverHealEffect['target'];
  /** 対象 lowestCoverHp の機数 */
  targetCount?: number;
  /** 時間の周期の発動から出来事までのフレーム */
  delayFrames?: number;
  effectIndex: number;
};

/**
 * 定義の遮蔽物 HP 回復（coverHeal）を解決する（plan/design-skill-stage17.md 2.1 節）。1 パス目が、対象の枠ごとに
 * 遮蔽物 HP 回復を受けた出来事（FrameEvents.coverHealed）を起こす。support が 'unsupported' のスキルは空
 */
export function resolveCoverHeals(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedCoverHeal[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedCoverHeal[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'coverHeal') return;
      const r: ResolvedCoverHeal = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        effectIndex,
      };
      const count = resolveTargetCount(effect, skill, levels[slot]);
      if (count !== undefined) r.targetCount = count;
      if (effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      resolved.push(r);
    });
  }
  return resolved;
}

const PLACEHOLDER = /\{description_value_(\d+)\}/g;
const TAG = /<\/?(?:color|word_group)(?:=[^>]*)?>/g;

/** 説明文の {description_value_NN} を、その置き場の Lv ごとの値（values[NN-1]）から value で作った文字列に置き換え、<color> / <word_group> タグを除く */
export function fillSkillDescription(
  skill: SkillRaw,
  locale: Locale,
  value: (levels: readonly string[] | null | undefined, digits: string) => string,
): string {
  return skill.description[locale]
    .replace(PLACEHOLDER, (_m, digits: string) => value(skill.values[Number(digits) - 1], digits))
    .replace(TAG, '');
}

/**
 * 説明文（日本語）の ■ の行のうち description_value_<ref> が載っている行の、対象の句（行の頭から最初の「 まで）。Lv の値を入れ、
 * タグ・空白・改行を除く。載っている行が無ければ undefined（plan/design-jackal.md 2.2 節）
 */
export function targetPhraseOf(skill: SkillRaw, ref: number, level: number): string | undefined {
  const line = skill.description.ja
    .split('■')
    .find((l) => [...l.matchAll(PLACEHOLDER)].some((m) => Number(m[1]) === ref));
  if (line === undefined) return undefined;
  const head = line.split('「')[0]!;
  return renderSkillDescription({ ...skill, description: { ja: head, en: '' } }, level, 'ja').replace(/\s+/g, '');
}

/** 説明文の {description_value_NN} を Lv の値に置き換え、<color> / <word_group> タグを除いた文字列（UI の確認用）。値が無い箇所は "?" */
export function renderSkillDescription(skill: SkillRaw, level: number, locale: Locale): string {
  validateSkillLevel(level);
  return fillSkillDescription(skill, locale, (levels) => levels?.[level - 1] ?? '?');
}
