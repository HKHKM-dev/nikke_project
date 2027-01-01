// 解決した効果の共通の形と、常時の効果（passive。条件の成り立つ間だけ効くものも）の解決。静的な付与の中身は resolvePassives が常時パッシブとして集める。
import type { LocalizedText, CharacterData } from '../../types.ts';
import type { ChangedWeapon } from '../changedWeapon.ts';
import {
  type BuffStat,
  type SkillSlot,
  type BuffTarget,
  type BuffScaling,
  type BurstStepMode,
  type SkillDefinition,
  staticStatesOf,
  SKILL_SLOTS,
  isStateGrant,
  type PassiveEffect,
  type BurstStepModeField,
  type StateGrantEffect,
  statContentsOf,
  isFlagStat,
  selfHpThreshold,
} from '../types.ts';
import type { TargetFields } from '../targets.ts';
import { type SkillLevels, scaledValue, skillValue } from './common.ts';
import { copyTargetFields, TARGET_KEYS } from './target.ts';
import type { ResolvedWhileEffect, ResolvedCounterWhileEffect, ResolvedHpWhileEffect } from './item.ts';

/**
 * 解決後の stat。'weapon' は使用武器の変更（weaponChange）を持続効果として解決したもの
 * （BuffTotals.weapon を差し替える。DSL の timed には書けない）
 */
export type EffectStat = BuffStat | 'weapon';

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
export function contentValue(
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
