// 編成に足りないバーストの段階（plan/design-cockpit-ui.md 4.2 節）
import {
  applyCompositionToTeam,
  applyTreasureToTeam,
  BURST_STEP_KEYS,
  burstUnitOf,
  type BurstStepKey,
  type TeamInput,
} from '@nikke/core';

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
