// 編成の入力の枠を、効果の区間と 1 パス目が読む形（TimelineSlot）にする。
import { baseAttackOf, baseMaxHpOf, baseDefenceOf, hitRateOf } from './damage.ts';
import { MAX_SKILL_LEVELS } from '../skills/resolve.ts';
import type { TimelineSlot } from './effects/timeline.ts';
import type { TeamSlotInput } from '../team.ts';

/** TeamSlotInput を timeline.ts の入力に落とす */
export function toTimelineSlots(slots: readonly (TeamSlotInput | null)[]): TimelineSlot[] {
  return slots.map((slot) =>
    slot === null
      ? null
      : {
          character: slot.character,
          definition: slot.skills?.definition ?? null,
          levels: slot.skills?.levels ?? MAX_SKILL_LEVELS,
          // 循環参照を避けるため、発動者自身のバフは乗せない値（バフ前攻撃力）を使う
          casterBaseAttack: baseAttackOf(slot),
          // 発動者のバフ前の最大HP。最終最大HP は、これに最大HP▲ の件を足して、区間の頭・順位のフレームで出す
          // （plan/design-skill-stage6.md 2.4 節）
          casterMaxHp: baseMaxHpOf(slot),
          // 枠のバフ前の防御力。最終防御力は、これに防御力▲ の件を足して、発火のフレームで出す（plan/design-skill-stage7.md 1.2 節）
          baseDefence: baseDefenceOf(slot),
          // 枠の HP の割合の想定（HP の割合の窓のきっかけが、最大HP のみ▲ の件で下げて読む。plan/design-mast.md 8 節）
          hpRatio: slot.hpRatio,
          buildEffects: slot.buildEffects,
          hitRate: hitRateOf(slot.condition),
          coreHitRate: slot.condition.coreHitRate,
        },
  );
}
