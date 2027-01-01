// 敵に付く状態（持続ダメージと付与）の打ち切りと、スタック量▲の解決。自分と味方の側は state.ts。
import type { CharacterData } from '../../types.ts';
import { type SkillDefinition, SKILL_SLOTS, type EffectCondition } from '../types.ts';
import type { NamedStateId } from '../states.ts';
import { type ResolvedTrigger, resolveTrigger } from './trigger.ts';
import { type SkillLevels, amountOf } from './common.ts';
import { resolveCondition } from './condition.ts';
import type { ResolvedEffect } from './effect.ts';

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
