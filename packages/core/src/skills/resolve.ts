// スキル定義の ref を Lv の数値に解決する入口（中身は skills/resolve/。分け方は skills/types/・skills/parse/ と同じ語彙）。
// 単位変換（% → 比率）は、ここで一律に行う。resolve/ の中からはこの入口を読まない。
// 常時の効果（passive）は resolve/effect.ts、timed と状態の付与に共通の欄は resolve/item.ts。
// resolve/ の中だけで使う export があるファイルは名前を並べ、無いファイルは export * にする。
export {
  BATTLE_END_FRAMES,
  SKILL_LEVEL_MIN,
  SKILL_LEVEL_MAX,
  type SkillLevels,
  MAX_SKILL_LEVELS,
  validateSkillLevel,
  skillValue,
  durationSecondsOf,
} from './resolve/common.ts';
export {
  type ResolvedTrigger,
  type ResolvedStacksTrigger,
  isResolvedStacks,
  isResolvedCounterUp,
  isResolvedSelfHpAtMost,
  isResolvedAdjacentHp,
  isResolvedWeaponChangeEnd,
  isResolvedReloadEnd,
  isResolvedCoverHealed,
  isResolvedSkillFired,
  isResolvedFullStack,
  isResolvedBuffApplied,
  isRecordTriggered,
  isResolvedApplied,
  type ResolvedShotCountTrigger,
  isResolvedChance,
  isResolvedShotCount,
  isResolvedEventCount,
  isResolvedTimer,
  resolveTrigger,
} from './resolve/trigger.ts';
export * from './resolve/condition.ts';
export { resolveTargetCount } from './resolve/target.ts';
export {
  type EffectStat,
  type ResolvedEffect,
  type AppliedEffect,
  resolvePassives,
  resolveWhileEffects,
  resolveCounterWhileEffects,
  resolveHpWhileEffects,
} from './resolve/effect.ts';
export {
  type ResolvedTimedEffect,
  type ResolvedDurationUntil,
  type ResolvedStateContent,
  type ResolvedWhileEffect,
  type ResolvedCounterWhileEffect,
  isCounterWhileEffect,
  type ResolvedHpWhileEffect,
  isHpWhileEffect,
  isTimedItem,
  type ItemEffect,
  isStateContent,
  type AppliedTimedEffect,
} from './resolve/item.ts';
export {
  WEAPON_CHANGE_CORE,
  type ChangedWeaponOverrides,
  changedWeaponShot,
  firesChargeShots,
} from './resolve/weapon.ts';
export * from './resolve/timed.ts';
export * from './resolve/state.ts';
export * from './resolve/dot.ts';
export * from './resolve/instant.ts';
export * from './resolve/description.ts';
export * from './resolve/damage.ts';
export * from './resolve/gauge.ts';
