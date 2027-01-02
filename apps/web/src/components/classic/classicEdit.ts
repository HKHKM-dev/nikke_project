// クラシックの表で編成を組む操作（plan/design-classic-layout.md 4.2 節）。編成の組と、選んでいるマスを受けて、次のものを返す純関数。
// 「置いてから、別の編成の空きへ進む」のように 2 つの変更を続けるものも、1 回の変更にまとめて返す（続けて dispatch すると、後の変更が前の変更を古い値で上書きする）
import type { BuildSnapshot } from '@nikke/core';
import {
  RAID_MODE_DEFS,
  allPartyTeams,
  exchangePartySlots,
  partyOf,
  sharedSettingsOf,
  switchParty,
  type PartiesChange,
  type PartySlotRef,
} from '../../parties.ts';
import { withRosterFields } from '../../roster.ts';
import { teamReducer } from '../../team.ts';
import type { DropIntent, SlotRef } from '../modern/dropIntent.ts';

/** 編成の組と、選んでいるマス（選んでいる編成の selected 番目のスロット） */
export type ClassicState = PartiesChange & { selected: number };

/** ニケ → いるスロット（全部の編成） */
export function locateNikkes({ parties, team }: PartiesChange): Map<number, PartySlotRef> {
  const located = new Map<number, PartySlotRef>();
  allPartyTeams(parties, team).forEach(({ slots }, party) =>
    slots.forEach((s, index) => s.resourceId !== null && located.set(s.resourceId, { party, index })),
  );
  return located;
}

/** スロットを選ぶ（別の編成なら、その編成に切り替える） */
export function selectSlot({ parties, team }: PartiesChange, { party, index }: PartySlotRef): ClassicState {
  return { ...switchParty(parties, team, party), selected: index };
}

/** 選んでいる編成から番号の順に見て（05 の次は 01）、最初の空き */
function nextEmpty({ parties, team }: PartiesChange): PartySlotRef | null {
  const teams = allPartyTeams(parties, team);
  for (let k = 0; k < teams.length; k++) {
    const party = (parties.active + k) % teams.length;
    const index = teams[party]!.slots.findIndex((s) => s.resourceId === null);
    if (index !== -1) return { party, index };
  }
  return null;
}

/** 選んでいるマスにニケを置く。空きに置いたら次の空きを選び、埋まっていれば差し替えて選択は変えない。どこかの編成にいるニケは置かない（null。
 * 同じニケを入れられるモードでは、そのマスに同じニケがいるときだけ） */
export function placeNikke(state: ClassicState, resourceId: number, roster: BuildSnapshot | null): ClassicState | null {
  const { parties, selected } = state;
  const allowSame = RAID_MODE_DEFS[parties.mode].sameNikke;
  if (allowSame ? state.team.slots[selected]!.resourceId === resourceId : locateNikkes(state).has(resourceId))
    return null;
  const wasEmpty = state.team.slots[selected]!.resourceId === null;
  const team = teamReducer(
    state.team,
    withRosterFields({ type: 'selectCharacter', index: selected, resourceId, allowSame }, roster),
  );
  const next = wasEmpty ? nextEmpty({ parties, team }) : null;
  return next === null ? { parties, team, selected } : selectSlot({ parties, team }, next);
}

/** 選んでいるマスを空にする */
export function clearSelected(state: ClassicState): ClassicState {
  return { ...state, team: teamReducer(state.team, { type: 'clearSlot', index: state.selected }) };
}

/** 選んでいるマスと to の中身を入れ替えて、to を選ぶ（選んでいたニケに付いていく） */
export function swapSelected({ parties, team, selected }: ClassicState, to: PartySlotRef): ClassicState {
  return selectSlot(exchangePartySlots(parties, team, { party: parties.active, index: selected }, to), to);
}

/**
 * ドラッグを離した結果。落とした先（外すときは、持ち上げたマス）を選んでから、押したときと同じ操作をする（選ぶマスの決まりもそろう）。
 * 変えるものが無ければ null。クラシックのマスは、どの編成のものも編成の番号を持つので、ほかの種類の結果は来ない
 */
export function applyDrop(state: ClassicState, intent: DropIntent, roster: BuildSnapshot | null): ClassicState | null {
  const at = ({ party, index }: SlotRef): PartySlotRef => ({ party: party ?? state.parties.active, index });
  switch (intent.kind) {
    case 'place-party':
      return placeNikke(selectSlot(state, at(intent)), intent.character.resourceId, roster);
    case 'exchange':
      return swapSelected(selectSlot(state, at(intent.from)), at(intent.to));
    case 'unplace-party':
      return clearSelected(selectSlot(state, at(intent)));
    default:
      return null;
  }
}

/**
 * 編成の組の中身の鍵。どの編成を選んでいるかでは変わらず、編成・育成・敵・共通の設定のどれかが変わると変わる
 * （「元に戻す」は、直前の操作の後から中身が変わっていない間だけ押せる）
 */
export function contentKey({ parties, team }: PartiesChange): string {
  const { mode } = parties;
  // 編成を切り替えると、共通の設定の鍵の並びが変わる
  const shared = Object.entries(sharedSettingsOf(team, mode)).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([mode, shared, allPartyTeams(parties, team).map((t) => partyOf(t, mode))]);
}
