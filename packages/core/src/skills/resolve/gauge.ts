// バーストゲージに足す効果（gaugeHits・burstGaugeHit・allyGaugeAdd）と、射撃を止める効果（shotPause。型は ../types/attack.ts）の解決。
import type { CharacterData } from '../../types.ts';
import type { NamedStateId } from '../states.ts';
import {
  type SkillDefinition,
  SKILL_SLOTS,
  type TimerTrigger,
  isTimerTrigger,
  isShotCountTrigger,
  type SkillSlot,
  isAppliedTrigger,
} from '../types.ts';
import { type ResolvedShotCountTrigger, resolveTrigger, isResolvedShotCount } from './trigger.ts';
import { type SkillLevels, skillValue } from './common.ts';

/** バーストゲージを溜める倍率ダメージ（damage の gaugeHits。V-0034）。射撃の回数トリガーだけ */
export type ResolvedDamageGauge = { trigger: ResolvedShotCountTrigger; gaugeHits: number[] };

/** damage の gaugeHits を Lv の数値に解決する（射撃ごとに畳み込む効果も含む）。unsupported なら空 */
export function resolveDamageGauges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDamageGauge[] {
  const out: ResolvedDamageGauge[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind !== 'damage' || effect.gaugeHits === undefined) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('gaugeHits needs a shot count trigger');
      out.push({ trigger, gaugeHits: effect.gaugeHits });
    }
  }
  return out;
}

/**
 * 周期でゲージだけを溜める効果（burstGaugeHit）の、周期の秒と発火からの遅れ（delayFrames。無ければ 0）の列（効果ごとに 1 つ）。
 * unsupported なら空。1 回の量は射手の targetBurstEnergyPerShot（sim/frame/firstPass.ts。plan/design-flower-s2-gauge.md 2 節）
 */
export function resolveTimerGauges(def: SkillDefinition): (TimerTrigger & { delayFrames: number })[] {
  const out: (TimerTrigger & { delayFrames: number })[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind === 'burstGaugeHit' && isTimerTrigger(effect.trigger)) {
        out.push({ ...effect.trigger, delayFrames: effect.delayFrames ?? 0 });
      }
    }
  }
  return out;
}

/**
 * 射撃の回数のトリガーでゲージだけを溜める効果（burstGaugeHit）の、Lv の数値に解決した
 * トリガーの列（効果ごとに 1 つ。plan/design-moran.md 3 節）。unsupported なら空。1 回の量は射手の targetBurstEnergyPerShot で、発火した射撃のフレームに足す
 * （sim/frame/firstPass.ts）。delayFrames があれば、発火した射撃の
 * フレームの delayFrames 後に足す（モラン S2 は 6。C-0480。plan/design-shot-count-trigger-frame.md 6 節）
 */
export function resolveShotGauges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): (ResolvedShotCountTrigger & { delayFrames?: number })[] {
  const out: (ResolvedShotCountTrigger & { delayFrames?: number })[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind !== 'burstGaugeHit' || !isShotCountTrigger(effect.trigger)) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('burstGaugeHit needs a timer or shot count trigger');
      out.push(effect.delayFrames === undefined ? trigger : { ...trigger, delayFrames: effect.delayFrames });
    }
  }
  return out;
}

/**
 * V-0534（ラピ：レッドフード S2 の粘着榴弾）: 射撃の止まり（shotPause）の、Lv の数値に解決したトリガーと止めるフレーム数（効果ごとに 1 つ）。
 * unsupported なら空。発火した射撃の次のフレームから止める（sim/frame/firstPass.ts）
 */
export function resolveShotPauses(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): (ResolvedShotCountTrigger & { frames: number; framesOnLastShot: number; skill: SkillSlot })[] {
  const out: (ResolvedShotCountTrigger & { frames: number; framesOnLastShot: number; skill: SkillSlot })[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind !== 'shotPause' || effect.trigger === 'burstUse' || isAppliedTrigger(effect.trigger)) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('shotPause needs a shot count trigger');
      out.push({
        ...trigger,
        frames: effect.frames,
        framesOnLastShot: effect.framesOnLastShot ?? effect.frames,
        skill: slot,
      });
    }
  }
  return out;
}

/**
 * 自分に状態が付いた時に射撃を止める（気絶）状態とフレーム数（{ applied } の shotPause。plan/design-maids.md 2.2 節）
 */
export function resolveAppliedPauses(def: SkillDefinition): { state: NamedStateId; frames: number }[] {
  const out: { state: NamedStateId; frames: number }[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind === 'shotPause' && isAppliedTrigger(effect.trigger))
        out.push({ state: effect.trigger.applied, frames: effect.frames });
    }
  }
  return out;
}

/**
 * 自分のバーストの発動で射撃を止めるフレーム数（burstUse の shotPause。
 * 無ければ 0。いくつもあれば長い方。plan/design-privaty-burst-pause.md 2 節）
 */
export function resolveBurstUsePause(def: SkillDefinition): number {
  let frames = 0;
  for (const effect of def.skills.burst.effects) {
    if (effect.kind === 'shotPause' && effect.trigger === 'burstUse') frames = Math.max(frames, effect.frames);
  }
  return frames;
}

/**
 * 定義の allyGaugeAdd の割合（説明文の % を 100 で割った値。plan/design-anis-star-ally-gauge.md 2 節）と、足す窓の状態
 * （while の selfState。無ければ null で常に足す。plan/design-grave-heat-gauge.md 2.1 節）。
 * 無ければ null（parseSkillDefinition が 1 つまでに限っている）
 */
export function resolveAllyGaugeAdd(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): { ratio: number; whileState: NamedStateId | null } | null {
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind !== 'allyGaugeAdd') continue;
      const raw = skillValue(character.skills[slot], effect.ref, levels[slot]);
      if (raw < 0) throw new RangeError(`skill ${character.skills[slot].id}: allyGaugeAdd must be >= 0, got ${raw}`);
      return { ratio: raw / 100, whileState: effect.while?.selfState.state ?? null };
    }
  }
  return null;
}
