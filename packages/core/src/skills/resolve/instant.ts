// 即時効果の解決（回復・遮蔽物の回復・スキルのクールタイムの短縮など）。
import type { CharacterData, LocalizedText } from '../../types.ts';
import { gameSecondsToFrames } from '../../time.ts';
import {
  type SkillDefinition,
  SKILL_SLOTS,
  type SkillSlot,
  type InstantKind,
  type BuffTarget,
  type EffectCondition,
  type BurstStepMode,
  type CoverHealEffect,
} from '../types.ts';
import type { NamedStateId } from '../states.ts';
import type { TargetFields } from '../targets.ts';
import { type ResolvedShotCountTrigger, resolveTrigger, isResolvedShotCount, type ResolvedTrigger } from './trigger.ts';
import { type SkillLevels, skillValue, durationSecondsOf } from './common.ts';
import { TARGET_KEYS, copyTargetFields, resolveTargetCount } from './target.ts';
import { resolveCondition } from './condition.ts';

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
  /** 持続回復（維持のある量で追う heal）の維持の秒。1 秒ごとの刻みで HP を戻す（plan/design-hp-heal-over-time.md 2.1 節） */
  regenSeconds?: number;
  /** heal の ofState */
  ofState?: NamedStateId;
  /** heal の delayFrames（sim/effects/heals.ts の healFrameOf。plan/design-shot-count-trigger-frame.md 6 節） */
  delayFrames?: number;
  /**
   * 弾丸チャージの発数（ammoRefill の scaling 'flat'）。value は発数のまま。heal の 'casterFinalMaxHp' は、value（割合）× 発動者の
   * 最終最大HP を対象の現在の HP に足す（plan/design-hp-heal-restore.md 2.2 節）
   */
  scaling?: 'flat' | 'casterFinalMaxHp' | 'attackDamage';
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
      if (effect.kind === 'heal' && effect.scaling !== undefined) r.scaling = effect.scaling;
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
      if (effect.kind === 'heal' && effect.scaling === 'casterFinalMaxHp' && r.durationFrames !== undefined)
        r.regenSeconds = durationSecondsOf(effect, skill, levels[slot]);
      if (effect.kind === 'heal' && effect.durationUntil === 'battleEnd') r.regenSeconds = Number.POSITIVE_INFINITY;
      if (effect.kind === 'heal' && effect.ofState !== undefined) r.ofState = effect.ofState;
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
