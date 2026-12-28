// 編成に足りないバーストの段階（plan/design-cockpit-ui.md 4.2 節）
import {
  applyCompositionToTeam,
  applyTreasureToTeam,
  BURST_STEP_KEYS,
  burstUnitOf,
  type BurstStepKey,
  type TeamInput,
} from '@nikke/core';
import { slotSkillsStatus, type SkillDefinitionCache } from './useSkillDefinitions.ts';

/**
 * 撃って次の段階へ進めるニケが 1 人もいない段階。宝物・編成の条件・「バーストしない」を当てる順は、計算（core の simulate と 1 パス目）と同じ。
 * 同じ段階へ再突入するニケは、その段階を埋めない。全段階（AllStep）のニケは、同じチェーンで撃ち直せるので、どの段階も埋める。
 * CT・撃つ順・戦闘時間は見ない（足りない段階が無くても、フルバーストが起きるとは限らない）
 */
export function missingBurstSteps(input: TeamInput): BurstStepKey[] {
  const { slots, noBurstSlots } = applyCompositionToTeam(applyTreasureToTeam(input));
  const units = slots.flatMap((s, i) =>
    s === null || noBurstSlots?.includes(i) ? [] : [burstUnitOf(s.character, s.skills?.definition ?? null)],
  );
  return BURST_STEP_KEYS.filter(
    (step) => !units.some((u) => (u.burstStep === step || u.burstStep === 'AllStep') && u.nextStep !== step),
  );
}

/** 画面に出す足りない段階。ニケのいない編成と、ニケかスキル定義をまだ読めていない（読み込みに失敗した）編成は、分からないので null */
export function knownMissingSteps(
  input: TeamInput | null,
  slots: readonly { resourceId: number | null }[],
  characters: ReadonlyMap<number, unknown>,
  skills: SkillDefinitionCache,
): BurstStepKey[] | null {
  const ids = slots.flatMap((s) => (s.resourceId === null ? [] : [s.resourceId]));
  const unread = (id: number) =>
    !characters.has(id) || ['loading', 'error'].includes(slotSkillsStatus(skills, id).kind);
  return input === null || ids.length === 0 || ids.some(unread) ? null : missingBurstSteps(input);
}
