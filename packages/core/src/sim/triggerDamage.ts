// 枠の 1 トリガーの値。1 パス目（sim/frame/plan.ts）・倍率ダメージの発動（sim/skillHits.ts）・2 パス目（sim/engine.ts）が同じ関数で出す。
import { type EnemyInput, type TriggerDamage, computeTriggerDamage } from './damage.ts';
import {
  type ResolvedSkillDamage,
  resolvePerShotDamage,
  resolveFixedShare,
  MAX_SKILL_LEVELS,
} from '../skills/resolve.ts';
import { type BuffTotals, type AttackRounding, hitRateNOf, rangeUpOf } from './effects/buffs.ts';
import { type BurstHitResult, slotBurstHit } from './effects/burstDamage.ts';
import type { TeamSlotInput } from '../team.ts';
import {
  type LandingPlan,
  weaponChangeParts,
  landingPartsWith,
  landingTriggerDamage,
  observedCoreParts,
  aiFullBurstCoreParts,
} from './frame/landing.ts';

/**
 * 枠 index の 1 発の値（区間の 1 トリガー値）。2 パス目の区間（sim/engine.ts）と、1 パス目の蓄積爆破の発の値（plan/design-accumulate-
 * explosion.md 2.4 節）が同じ関数で出す。segmentLanding は区間の頭の着地点（sim/frame/landing.ts の landingPartsWith）
 */
export function slotTriggerDamage(
  slot: TeamSlotInput,
  index: number,
  enemy: EnemyInput,
  landing: LandingPlan | null,
  segmentLanding: string | null | undefined,
  buffs: BuffTotals,
  fullBurst: boolean,
  shotSkills: ShotSkillDamage,
  attackRounding: AttackRounding | undefined,
): TriggerDamage {
  // C-0170: 持続の命中率▲が効いている区間は、その区間の N でコア命中率を出し直す。即着弾に替えた使用武器の
  // 変更の区間は、的の表の変更後の武器の行のコア命中率。適正最小射程距離▲ の区間は距離ボーナスも出し直す
  const parts = weaponChangeParts(
    enemy,
    landingPartsWith(landing, slot, index, segmentLanding, hitRateNOf(buffs), rangeUpOf(buffs)),
    buffs.weapon?.targetRowKey,
    index === landing?.controlledSlot,
  );
  return landingTriggerDamage(
    {
      character: slot.character,
      growth: slot.growth,
      enemy,
      attackOverride: slot.attackOverride,
      attackRounding,
      buffs,
      perShot: shotSkills.perShot,
      fixedShare: shotSkills.fixedShare,
    },
    // AI の枠のフルバーストの窓の中の下がり（C-1781）は、測っていない使用武器の変更の区間には当てない。
    // 録画で読んだコア命中率を比べの入力で渡した枠は、距離帯とフルバーストの有無が合う部分をその値にする（plan/design-observed-core-rates.md）
    observedCoreParts(
      fullBurst && index !== landing?.controlledSlot && buffs.weapon === null
        ? aiFullBurstCoreParts(enemy, parts, slot.character)
        : parts,
      slot.observedCoreHitRates,
      fullBurst,
    ),
    fullBurst,
  );
}

/** 枠の手入力の条件と、バフ buffs での 1 トリガー値（フルバースト補正なし） */
export function slotHitTriggerDamage(
  slot: TeamSlotInput,
  enemy: EnemyInput,
  buffs: BuffTotals,
  attackRounding: AttackRounding | undefined,
): TriggerDamage {
  return computeTriggerDamage({
    character: slot.character,
    growth: slot.growth,
    enemy,
    attackOverride: slot.attackOverride,
    attackRounding,
    buffs,
    condition: { ...slot.condition, fullBurst: false },
  });
}

/** 枠のバーストのヒットの値（buffs はヒットが見るバフ）。倍率ダメージが無ければ null */
export function slotBurstHitOf(
  slot: TeamSlotInput,
  enemy: EnemyInput,
  buffs: BuffTotals,
  attackRounding: AttackRounding | undefined,
): BurstHitResult | null {
  return slotBurstHit(
    slot.skills?.definition,
    slot.skills?.levels ?? MAX_SKILL_LEVELS,
    slot.character,
    enemy,
    slotHitTriggerDamage(slot, enemy, buffs, attackRounding),
    buffs,
    slot,
  );
}

/** その枠の射撃ごとの倍率ダメージ（1 トリガーの値に畳み込む）。定義が無ければ空 */
export function perShotDamageOf(slot: TeamSlotInput): ResolvedSkillDamage[] {
  const definition = slot.skills?.definition;
  if (!definition) return [];
  return resolvePerShotDamage(definition, slot.character, slot.skills?.levels ?? MAX_SKILL_LEVELS);
}

/** 1 トリガーの値に畳み込むスキルのダメージ: 射撃ごとの倍率ダメージと、与えたダメージ量の X% の固定ダメージの X/100 の和 */
export type ShotSkillDamage = { perShot: ResolvedSkillDamage[]; fixedShare: number };

export function shotSkillDamageOf(slot: TeamSlotInput): ShotSkillDamage {
  const definition = slot.skills?.definition;
  if (!definition) return { perShot: [], fixedShare: 0 };
  const levels = slot.skills?.levels ?? MAX_SKILL_LEVELS;
  return {
    perShot: resolvePerShotDamage(definition, slot.character, levels),
    fixedShare: resolveFixedShare(definition, slot.character, levels),
  };
}
