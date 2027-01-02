// スキル定義の型（DSL の語彙）のうち、効果の全体（SkillEffect）と、効果の種類をまたぐ判定、notes の形（SkillNote）と対応状況の導出（deriveSkillSupport）、定義の全体（SkillDefinition）。読み込みの検査は ../parse/definition.ts・../parse/effect.ts
import type { LocalizedText, SkillSlot } from '../../types.ts';
import type { NamedStateId } from '../states.ts';
import type { AutoAttackEffect, ShotPauseEffect, SummonEffect } from './attack.ts';
import type { BasicBurstStep } from './condition.ts';
import type { CycleEffect, CycleEveryEffect } from './cycle.ts';
import type { BurstDamageEffect, DamageEffect } from './damage.ts';
import type { DotEffect } from './dot.ts';
import type { AllyGaugeAddEffect, BurstGaugeHitEffect, BurstReentryEffect, BurstStepChangeEffect } from './gauge.ts';
import {
  type CoverHealEffect,
  INSTANT_KINDS,
  type InstantEffect,
  type SkillCooldownReductionEffect,
} from './instant.ts';
import type {
  ClaimRefs,
  IndirectPath,
  IndirectReads,
  NoteEffectStat,
  NoteEffectTarget,
  NoteEffectTrigger,
  SkillNoteKind,
  SkillSupport,
  Unknown,
} from './notes.ts';
import {
  type CancelStateEffect,
  type CounterChangeEffect,
  isStaticStateGrant,
  type RemoveDebuffEffect,
  type RemoveStateEffect,
  type StackChangeEffect,
  type StateExtendEffect,
  type StateGrantEffect,
} from './state.ts';
import { type BuffTarget, isAttackRanked, isHealOnlyTarget } from './target.ts';
import type { PassiveEffect, TimedEffect } from './timed.ts';
import {
  isChargeFullTrigger,
  isChargeHeldTrigger,
  type ChargeHeldTrigger,
  isChargeTickTrigger,
  isReloadEndTrigger,
  isShotCountTrigger,
  type ShotCountKind,
} from './trigger.ts';
import type { WeaponChangeEffect } from './weapon.ts';

export type { SkillSlot };
export const SKILL_SLOTS = ['skill1', 'skill2', 'burst'] as const satisfies readonly SkillSlot[];

/** N 機を選ぶ対象（targetCount / targetCountRef を持つ）。coverHeal の lowestCoverHp も */
export function isCountedTarget(
  target: BuffTarget | CoverHealEffect['target'] | RemoveDebuffEffect['target'],
): boolean {
  return (
    isAttackRanked(target) ||
    target === 'longestChargeTime' ||
    isHealOnlyTarget(target) ||
    target === 'lowestCoverHp' ||
    target === 'debuffedRandom'
  );
}

/**
 * 定義の静的な状態（宝物版・編成の条件を当てた後の定義を渡す）。重複なし・最初の付与の順。
 * 状態ごとに決める（plan/design-skill-stage1.md 1.4 節）。定義のその状態の付与がどれも静的な付与の形
 * （isStaticStateGrant）で、定義にその状態を外す効果（removeState）が無いときだけ静的。静的でない状態の付与は、静的な形でも
 * 時間で変わる付与として件にする
 */
export function staticStatesOf(definition: SkillDefinition | null | undefined): NamedStateId[] {
  if (!definition) return [];
  const allStatic = new Map<NamedStateId, boolean>();
  const removed = new Set<NamedStateId>();
  for (const slot of SKILL_SLOTS) {
    for (const e of definition.skills[slot].effects) {
      if (isStateGrant(e)) allStatic.set(e.state, (allStatic.get(e.state) ?? true) && isStaticStateGrant(e));
      else if (e.kind === 'removeState') removed.add(e.state);
    }
  }
  return [...allStatic].flatMap(([state, all]) => (all && !removed.has(state) ? [state] : []));
}

/**
 * 定義の効果が使う溜めのきっかけ（{ chargeTick } の間隔の秒の一覧
 * （重複なし）と、{ chargeFull } があるか。plan/design-skill-stage14.md 2.1・2.6 節）。1 パス目は、
 * これのある枠の溜めだけを追って射撃の記録に書く（sim/frame/firstPass.ts）
 */
export function chargeTriggersOf(definition: SkillDefinition): { tickSeconds: number[]; full: boolean } {
  const tickSeconds = new Set<number>();
  let full = false;
  for (const slot of SKILL_SLOTS) {
    for (const e of definition.skills[slot].effects) {
      if (!('trigger' in e)) continue;
      if (isChargeTickTrigger(e.trigger)) tickSeconds.add(e.trigger.chargeTick.everySeconds);
      if (isChargeFullTrigger(e.trigger)) full = true;
    }
  }
  return { tickSeconds: [...tickSeconds], full };
}

/** 定義の { chargeHeld } のきっかけ（無ければ undefined。1 つの定義に 1 つ。parse/crossChecks.ts） */
export function chargeHeldOf(definition: SkillDefinition): ChargeHeldTrigger['chargeHeld'] | undefined {
  for (const slot of SKILL_SLOTS)
    for (const e of definition.skills[slot].effects)
      if ('trigger' in e && isChargeHeldTrigger(e.trigger)) return e.trigger.chargeHeld;
  return undefined;
}

/** コアの命中の回数をきっかけにする count（1 パス目のコアの命中の期待値を読む） */
const CORE_HIT_COUNTS: ReadonlySet<ShotCountKind> = new Set<ShotCountKind>(['coreHit', 'nonCoreHit']);

/**
 * 定義に、コアの命中の回数をきっかけにする効果（{ count: coreHit・nonCoreHit }）があるか（宝物版・編成の条件を当てた後の定義を渡す）。
 * 録画で読んだコア命中率（TeamSlotInput.observedCoreHitRates）は 1 パス目に効かないので、これのある枠には書けない
 */
export function hasCoreHitTrigger(definition: SkillDefinition): boolean {
  return SKILL_SLOTS.some((slot) =>
    definition.skills[slot].effects.some(
      (e) => 'trigger' in e && isShotCountTrigger(e.trigger) && CORE_HIT_COUNTS.has(e.trigger.count),
    ),
  );
}

/**
 * 定義に、リロードの込め終わりで終わる効果（durationUntil: reloadEnd。timed の自分だけ。plan/design-cinderella-s1-charge.md 1.1 節）か、
 * 込め終わりのきっかけ（{ reloadEnd }。解除・timed・状態の付与）の効果があるか（宝物版・編成の条件を当てた後の定義を渡す）。
 * 1 パス目が、その枠の込め終わりのフレームを書くかを決める
 */
export function hasReloadEndEffect(definition: SkillDefinition): boolean {
  return SKILL_SLOTS.some((slot) =>
    definition.skills[slot].effects.some(
      (e) =>
        (e.kind === 'timed' && e.durationUntil === 'reloadEnd') || ('trigger' in e && isReloadEndTrigger(e.trigger)),
    ),
  );
}

/**
 * 効果が、名前の付いたバースト段階の変更（burstStepChange の name）のどちらの側か（plan/design-skill-stage12.md 2.5 節）。
 * parseSkillDefinition が、編成の条件 burstStepMix が変更と同じ効果に changed true、逆の効果に false を書く（JSON には書かない）。
 * 計算は読まず、画面の出どころの表示（「（戦闘補助）」「（戦闘補助でない時）」）だけが読む
 */
export type BurstStepMode = { name: LocalizedText; changed: boolean };
export type BurstStepModeField = { burstStepMode?: BurstStepMode };

export type SkillEffect = (
  | PassiveEffect
  | BurstDamageEffect
  | TimedEffect
  | DamageEffect
  | InstantEffect
  | WeaponChangeEffect
  | CycleEffect
  | CycleEveryEffect
  | DotEffect
  | AutoAttackEffect
  | BurstGaugeHitEffect
  | ShotPauseEffect
  | BurstReentryEffect
  | CoverHealEffect
  | BurstStepChangeEffect
  | AllyGaugeAddEffect
  | StateGrantEffect
  | RemoveStateEffect
  | RemoveDebuffEffect
  | CancelStateEffect
  | StateExtendEffect
  | SkillCooldownReductionEffect
  | StackChangeEffect
  | CounterChangeEffect
  | SummonEffect
) &
  ClaimRefs &
  IndirectReads &
  BurstStepModeField;

/** 名前のある状態の付与か（timed のうち、state の欄があるもの。値は中身 contents が持つ） */
export function isStateGrant(e: SkillEffect): e is StateGrantEffect {
  return e.kind === 'timed' && e.state !== undefined;
}

/** 名前の無い timed か（値は stat の欄が持つ） */
export function isUnnamedTimed(e: SkillEffect): e is TimedEffect {
  return e.kind === 'timed' && e.state === undefined;
}

/** 定義の、段を持つ静的な効果（burstReentry・burstStepChange。どちらも 1 つの定義に 1 つまで）の段。無ければ null */
function stepEffectOf(
  definition: SkillDefinition | null | undefined,
  kind: 'burstReentry' | 'burstStepChange',
): BasicBurstStep | null {
  if (!definition) return null;
  for (const slot of SKILL_SLOTS) {
    for (const e of definition.skills[slot].effects) if (e.kind === kind) return e.step;
  }
  return null;
}

/** 定義のバースト再突入の段階（編成の条件で外した後の定義を渡す）。無ければ null */
export function burstReentryStepOf(definition: SkillDefinition | null | undefined): BasicBurstStep | null {
  return stepEffectOf(definition, 'burstReentry');
}

/** 定義のバースト段階の変更の段（編成の条件で外した後の定義を渡す）。無ければ null */
export function burstStepChangeOf(definition: SkillDefinition | null | undefined): BasicBurstStep | null {
  return stepEffectOf(definition, 'burstStepChange');
}

/** 効果の種類（SkillEffect の kind の全部） */
export const SKILL_EFFECT_KINDS = [
  'passive',
  'burstDamage',
  'timed',
  'damage',
  ...INSTANT_KINDS,
  'weaponChange',
  'cycle',
  'cycleEvery',
  'dot',
  'autoAttack',
  'burstGaugeHit',
  'shotPause',
  'burstReentry',
  'coverHeal',
  'burstStepChange',
  'allyGaugeAdd',
  'removeState',
  'removeDebuff',
  'cancelState',
  'stateExtend',
  'skillCooldownReduction',
  'stackChange',
  'counterChange',
  'summon',
] as const satisfies readonly SkillEffect['kind'][];
type MissingEffectKind = Exclude<SkillEffect['kind'], (typeof SKILL_EFFECT_KINDS)[number]>;
const _allEffectKinds: [MissingEffectKind] extends [never] ? true : never = true;
void _allEffectKinds;

/**
 * 未対応・前提の外の notes（と、指す効果の無い補足）が、効いたとしたら
 * どんな効果かを定義の効果と同じ語彙で書いたもの（plan/design-minimal-relevance.md 3.3 節）。計算（sim）は読まない。対応状況（support）の決め方も変えない。
 * stat・target は passive と timed で、trigger は timed で必須（ほかの種類では書いても書かなくてもよい）
 */
export type NoteEffect = {
  kind: SkillEffect['kind'] | Unknown;
  stat?: NoteEffectStat | Unknown;
  target?: NoteEffectTarget | Unknown;
  trigger?: NoteEffectTrigger | Unknown;
};

/**
 * 扱わなかった効果や扱い方の説明。claims は「ダメージに関係しない」などの判断の根拠。
 * effect は効く先（unimplemented・outOfScope・indirect と、refers の無い modeling に書ける）。refers は modeling が指す
 * 同じスロットの効果（"effects[0]" の形）で、検査ではその効果と同じ要素として扱う。
 * 分類の設計書の論点 7（plan/design-indirect-notes.md 1.1・1.2 節）: path は indirect の経路（必須）。reads は読む側の印
 * （unimplemented・outOfScope と、refers の無い modeling に書ける）
 */
export type SkillNote = LocalizedText &
  ClaimRefs &
  IndirectReads & { kind: SkillNoteKind; effect?: NoteEffect; refers?: string; path?: IndirectPath };

/** 効果と notes からスロットの対応状況を決める（plan/design-skill-note-kinds.md 2.2 節） */
export function deriveSkillSupport(
  effects: readonly SkillEffect[],
  notes: readonly SkillNote[] | undefined,
): SkillSupport {
  const unimplemented = (notes ?? []).some((n) => n.kind === 'unimplemented');
  if (effects.length > 0) return unimplemented ? 'partial' : 'supported';
  return unimplemented ? 'unsupported' : 'noEffect';
}

export type SkillEntry = {
  /** 効果と notes から読み込みで決める（deriveSkillSupport）。定義の JSON には書かない */
  support: SkillSupport;
  effects: SkillEffect[];
  /** 扱わなかった効果や扱い方の説明。種類は kind */
  notes?: SkillNote[];
  /**
   * 「下位効果のスタック適用」（plan/design-burst-landing.md 3 節）。同じ発動で発火する効果を書いた順に当て、
   * 後の damage は、同じ発動で前に書いた timed の値を足したバフで計算する（C-0163）。
   * スキルのスロットにも書ける（plan/design-ludmilla-wo.md 2.4 節。射撃の回数トリガーの窓は発火の次のフレームから）。
   * burst スロットでは先頭は burstDamage（発動の直前のバフのまま。plan/design-burst-landing.md 11 節）。別スロットの効果は見ない
   */
  sequential?: true;
};

export type SkillDefinition = {
  formatVersion: 1;
  resourceId: number;
  /** 説明文を確認した日（YYYY-MM-DD）。データ更新で説明文が変わったときの目印 */
  checkedAt: string;
  skills: Record<SkillSlot, SkillEntry>;
  /**
   * 宝物版の定義。ref は CharacterData.treasure.skills を指す（基礎版とは番号がずれるので別に書く）。
   * 宝物の段階で宝物版になるスロットにここが無ければ、そのスロットは unsupported として扱う（skills/treasure.ts）
   */
  treasureSkills?: Partial<Record<SkillSlot, SkillEntry>>;
};

/** スキル定義の対応状況の索引（data/skills/support.json。生成物。skills/support.ts） */
export type SkillSupportIndex = {
  formatVersion: 1;
  /** 定義のあるキャラ（昇順） */
  defined: number[];
  /** すべてのスロットに未実装が無いキャラ（昇順） */
  fullySupported: number[];
};
