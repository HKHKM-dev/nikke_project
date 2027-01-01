// 持続ダメージ（dot）と、敵に付く状態（持続ダメージと付与）の打ち切りと、スタック量▲の解決。自分と味方の側は state.ts。
import type { CharacterData } from '../../types.ts';
import { type SkillDefinition, SKILL_SLOTS, type EffectCondition, isTimerTrigger } from '../types.ts';
import type { NamedStateId } from '../states.ts';
import { type ResolvedTrigger, resolveTrigger } from './trigger.ts';
import { type SkillLevels, amountOf, skillValue } from './common.ts';
import { resolveCondition } from './condition.ts';
import type { ResolvedEffect } from './effect.ts';
import type { ResolvedDamageEffect } from './damage.ts';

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

/**
 * 定義の各 dot 効果を Lv の数値に解決する（1 tick の倍率・間隔・維持秒）。support が 'unsupported' のスキルは空。
 * 間隔が維持時間より長いと 1 tick も出ないので拒否する（durationRef は Lv で決まるのでここで見る）
 */
export function resolveDotEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDamageEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedDamageEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    const skill = character.skills[slot];
    entry.effects.forEach((effect, effectIndex) => {
      // 周期の自動攻撃も、刻みと 1 ヒットの式は dot と同じ（plan/design-anis-star-s2-burst.md 2.2 節）
      if (effect.kind !== 'dot' && effect.kind !== 'autoAttack') return;
      const auto = effect.kind === 'autoAttack';
      const gaugeOnTick = auto ? effect.gaugePerHit === true : effect.gaugeOnTick === true;
      // 「持続」（durationUntil: battleEnd）は終わりが無い。「〈状態〉解除まで」は、状態の件の終わりまで
      const until = auto ? undefined : effect.durationUntil;
      const durationSeconds =
        until !== undefined
          ? Number.POSITIVE_INFINITY
          : (effect.durationSeconds ?? skillValue(skill, effect.durationRef!, levels[slot]));
      if (durationSeconds < effect.intervalSeconds) {
        throw new RangeError(
          `skill ${skill.id}: dot interval ${effect.intervalSeconds} s exceeds the duration ${durationSeconds} s`,
        );
      }
      const maxStacksRef = auto ? undefined : effect.maxStacksRef;
      const maxStacks = maxStacksRef === undefined ? 1 : skillValue(skill, maxStacksRef, levels[slot]);
      if (!Number.isInteger(maxStacks) || maxStacks < 1) {
        throw new RangeError(`skill ${skill.id}: dot max stacks must be a positive integer, got ${maxStacks}`);
      }
      // tick のゲージは 1 パス目で発火のたびに後の tick を予約するので、
      // 付け直しで延びた tick が付け直しより後に出る形（afterInterval で、維持が間隔の整数倍）だけを許す（plan/design-raven-s1.md 8 節の 2）。
      // 周期のきっかけは発火のフレームで刻みを決めるので見ない（plan/design-rosanna-co.md 7 節）
      if (gaugeOnTick && !isTimerTrigger(effect.trigger)) {
        const ratio = durationSeconds / effect.intervalSeconds;
        if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
          throw new RangeError(
            `skill ${skill.id}: gaugeOnTick needs a duration (${durationSeconds} s) that is a multiple of the interval`,
          );
        }
      }
      const r: ResolvedDamageEffect = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        damageType: 'skill',
        multiplier: skillValue(skill, effect.ref, levels[slot]) / 100,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        effectIndex,
        dot: {
          intervalSeconds: effect.intervalSeconds,
          durationSeconds,
          firstTick: effect.firstTick ?? (auto ? 'afterInterval' : 'atApplication'),
          ...(!auto && effect.state !== undefined ? { state: effect.state } : {}),
          maxStacks,
          ...(!auto && effect.gaugeOnApply === true ? { gaugeOnApply: true as const } : {}),
          ...(!auto && effect.gaugeOnApplyDelayFrames !== undefined
            ? { gaugeOnApplyDelayFrames: effect.gaugeOnApplyDelayFrames }
            : {}),
          ...(!auto && effect.tickDelayFrames !== undefined ? { tickDelayFrames: effect.tickDelayFrames } : {}),
          ...(gaugeOnTick ? { gaugeOnTick: true as const } : {}),
          ...(auto ? { autoAttack: true as const } : {}),
          ...(!auto && effect.tickIntervalFrames !== undefined
            ? { tickIntervalFrames: effect.tickIntervalFrames }
            : {}),
          ...(!auto && effect.hitOnApply === true ? { hitOnApply: true as const } : {}),
          ...(!auto && effect.restartOnReapply === true ? { restartOnReapply: true as const } : {}),
          ...(!auto && effect.delayFrames !== undefined ? { applyDelayFrames: effect.delayFrames } : {}),
          ...(!auto && effect.stacksFrom !== undefined ? { stacksFrom: effect.stacksFrom } : {}),
          ...(!auto && effect.copyEachTick === true ? { copyEachTick: true as const } : {}),
          ...(typeof until === 'object' ? { untilStateEnd: until.stateEnd } : {}),
        },
      };
      if (!auto && effect.perCount !== undefined) {
        r.perCount = effect.perCount;
        r.perCountIntervalFrames = effect.perCountIntervalFrames!;
      }
      if (auto && effect.projectileExplosion === true) r.projectileExplosion = true;
      // バーストのヒットごとに付ける（sim/skillHits.ts の dot の付くフレーム。plan/design-sakura-bis.md 2.2 節）
      if (!auto && effect.perBurstHit === true) r.perBurstHit = true;
      // 付くフレームの条件（sim/skillHits.ts の dotApplicationFrames が絞る）
      if (!auto && effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      // 持続ダメージ▲は「持続ダメージ」にだけ掛ける。自動攻撃は持続ダメージではない（plan/design-sustained-damage-up.md 3.2 節）。
      // sustained: false の dot（暴風）も持続ダメージではない（plan/design-mast.md 2.3 節）
      if (!auto && effect.sustained !== false) r.sustained = true;
      if (auto && effect.core === true) r.core = true;
      if (effect.assumes) r.assumes = effect.assumes;
      resolved.push(r);
    });
  }
  return resolved;
}
