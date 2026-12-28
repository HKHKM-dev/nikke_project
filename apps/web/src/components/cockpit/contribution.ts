// 選んでいる編成のニケの貢献度（コックピットの「分析」。plan/design-cockpit-ui.md 4.2 節）

/** damage は、計算できていなければ null */
export type SlotDamage = { slotIndex: number; damage: number | null };

/**
 * ダメージの大きい順（同じ値はスロットの順、計算できていないスロットは最後）。share は編成の合計に占める割合で、1 つでも計算できて
 * いなければ、残りだけで割ると大きく出るので、どれも null
 */
export function contributions(slots: readonly SlotDamage[]): (SlotDamage & { share: number | null })[] {
  const total = slots.some((s) => s.damage === null) ? 0 : slots.reduce((sum, s) => sum + s.damage!, 0);
  return slots
    .map((s) => ({ ...s, share: total > 0 ? s.damage! / total : null }))
    .sort((a, b) => (b.damage ?? -1) - (a.damage ?? -1) || a.slotIndex - b.slotIndex);
}
