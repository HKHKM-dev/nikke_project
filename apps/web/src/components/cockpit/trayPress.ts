// 一覧のニケを押したときの行き先（plan/design-cockpit-ui.md 4.2 節）

type Slots = readonly { resourceId: number | null }[];

export type TrayPress =
  /** 編成にいるニケ: そのスロットを選ぶ（party は 0 始まりの編成） */
  | { kind: 'select'; party: number; slotIndex: number }
  /** 選んでいる編成に置く */
  | { kind: 'place'; slotIndex: number }
  /** 空きが無いので、置き先を待つ */
  | { kind: 'wait' };

/** 編成にいるニケはそのスロットへ（選んでいる編成を先に見る）。いないニケは、選んでいるスロットが空ならそこ、埋まっていれば最も左の空き。
 * sameNikke（parties.ts の RAID_MODE_DEFS）なら、編成にいるニケも、いないニケと同じに置く */
export function trayPress(
  partySlots: readonly Slots[],
  active: number,
  selected: number,
  resourceId: number,
  sameNikke = false,
): TrayPress {
  const slotOf = (party: number) => partySlots[party]!.findIndex((s) => s.resourceId === resourceId);
  const party = slotOf(active) !== -1 ? active : partySlots.findIndex((_, p) => slotOf(p) !== -1);
  if (party !== -1 && !sameNikke) return { kind: 'select', party, slotIndex: slotOf(party) };
  const slots = partySlots[active]!;
  const empty = slots[selected]!.resourceId === null ? selected : slots.findIndex((s) => s.resourceId === null);
  return empty === -1 ? { kind: 'wait' } : { kind: 'place', slotIndex: empty };
}
