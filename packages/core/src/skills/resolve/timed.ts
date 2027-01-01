// 名前の無い timed と weaponChange（どれもトリガーを持つ）の解決。状態の付与は state.ts。
import type { CharacterData } from '../../types.ts';
import { burstWindowTrimOf } from '../../burstDelays.ts';
import { gameSecondsToFrames } from '../../time.ts';
import {
  type SkillDefinition,
  SKILL_SLOTS,
  isUnnamedTimed,
  type TimedEffect,
  type SkillSlot,
  isTimerTrigger,
} from '../types.ts';
import { type ResolvedTimedEffect, resolveItemFields } from './item.ts';
import { type SkillLevels, skillValue, BATTLE_END_FRAMES } from './common.ts';
import { resolveWeaponChange } from './weapon.ts';
import { contentValue } from './effect.ts';
import { isBurstUseTrigger, type ResolvedTrigger } from './trigger.ts';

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
