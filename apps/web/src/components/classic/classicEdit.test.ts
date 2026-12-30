// クラシックの表の操作（classicEdit.ts）: 置く・外す・入れ替え・次の空き・元に戻せるか
import type { CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { rosterOf, withCharacters, withCustomEnemy } from '../../__tests__/team.ts';
import { allPartyTeams, initialParties, partyOf, switchParty, type RaidMode } from '../../parties.ts';
import { teamReducer, type TeamState } from '../../team.ts';
import { dropIntentOf, type ActiveDragData, type OverDragData } from '../modern/dropIntent.ts';
import {
  applyDrop,
  clearSelected,
  contentKey,
  placeNikke,
  selectSlot,
  swapSelected,
  type ClassicState,
} from './classicEdit.ts';

type Ids = readonly (number | null)[];
const FULL = (from: number): Ids => [0, 1, 2, 3, 4].map((i) => from + i);

/** 先頭の編成を選んだ組（書かない編成は未使用） */
function stateOf(teams: readonly (Ids | TeamState)[], selected: number, mode: RaidMode = 'solo'): ClassicState {
  const [team, ...others] = teams.map((t) => ('slots' in t ? t : withCharacters(t)));
  const parties = initialParties(mode);
  return {
    team: team!,
    parties: {
      ...parties,
      parties: parties.parties.map((_, i) => (i > 0 && others[i - 1] ? partyOf(others[i - 1]!, mode) : null)),
    },
    selected,
  };
}
const idsOf = ({ parties, team }: ClassicState) =>
  allPartyTeams(parties, team).map((t) => t.slots.map((s) => s.resourceId));
const at = (s: ClassicState) => [s.parties.active, s.selected];

describe('placeNikke', () => {
  it('空きに置き、同じ編成の次の空きを選ぶ', () => {
    const next = placeNikke(stateOf([[1, null, 3, null, 5]], 3), 9, null)!;
    expect(idsOf(next)[0]).toEqual([1, null, 3, 9, 5]);
    expect(at(next)).toEqual([0, 1]);
  });

  it('編成が埋まったら次の編成の空きへ進み、置いたニケも残る', () => {
    const next = placeNikke(stateOf([[1, 2, 3, 4, null], FULL(11), [21, null, 23, 24, 25]], 4), 5, null)!;
    expect(at(next)).toEqual([2, 1]);
    expect(idsOf(next).slice(0, 3)).toEqual([[1, 2, 3, 4, 5], FULL(11), [21, null, 23, 24, 25]]);
  });

  it('最後の編成の次は、最初の編成の空きへ進む', () => {
    const first = stateOf([[1, null, 3, 4, 5], FULL(11), [21, 22, 23, 24, null]], 0, 'union');
    const next = placeNikke(selectSlot(first, { party: 2, index: 4 }), 25, null)!;
    expect(at(next)).toEqual([0, 1]);
    expect(idsOf(next)[2]).toEqual([21, 22, 23, 24, 25]);
  });

  it('どこにも空きが無くなれば、選択は動かない', () => {
    const next = placeNikke(stateOf([[1, 2, null, 4, 5], FULL(11), FULL(21)], 2, 'union'), 3, null)!;
    expect(at(next)).toEqual([0, 2]);
  });

  it('埋まっていれば差し替え、選択は動かない', () => {
    const next = placeNikke(stateOf([[1, 2, null, null, null]], 1), 9, null)!;
    expect(idsOf(next)[0]).toEqual([1, 9, null, null, null]);
    expect(at(next)).toEqual([0, 1]);
  });

  it('どこかの編成にいるニケは置かない', () => {
    const state = stateOf([[1, null], [11]], 1);
    expect(placeNikke(state, 1, null)).toBeNull();
    expect(placeNikke(state, 11, null)).toBeNull();
  });

  it('育成状況の育成を写す', () => {
    const next = placeNikke(stateOf([[]], 0), 9, rosterOf({ 9: [4, 5, 6] }))!;
    expect(next.team.slots[0]!.skillLevels).toEqual({ skill1: 4, skill2: 5, burst: 6 });
  });
});

describe('clearSelected・swapSelected', () => {
  it('外しても、そのマスを選んだまま', () => {
    const next = clearSelected(stateOf([[1, 2, 3]], 1));
    expect(idsOf(next)[0]).toEqual([1, null, 3, null, null]);
    expect(at(next)).toEqual([0, 1]);
  });

  it('同じ編成と、別の編成のマスと入れ替え、移した先を選ぶ', () => {
    const state = stateOf([[1, 2, 3], [11]], 0);
    const same = swapSelected(state, { party: 0, index: 2 });
    expect([idsOf(same)[0], at(same)]).toEqual([
      [3, 2, 1, null, null],
      [0, 2],
    ]);
    const other = swapSelected(state, { party: 1, index: 0 });
    expect([idsOf(other).slice(0, 2), at(other)]).toEqual([
      [
        [11, 2, 3, null, null],
        [1, null, null, null, null],
      ],
      [1, 0],
    ]);
  });

  it('ユニオンレイドでは、入れ替えても編成の敵は動かない', () => {
    const custom = withCustomEnemy(withCharacters([1]), { defence: 11607, element: 'Fire', hasCore: false });
    const state = stateOf([custom, [11]], 0, 'union');
    const enemies = (s: ClassicState) => allPartyTeams(s.parties, s.team).map((t) => [t.enemyKind, t.enemy]);
    const next = swapSelected(state, { party: 1, index: 0 });
    expect(idsOf(next)[1]![0]).toBe(1);
    expect(enemies(state)[0]).not.toEqual(enemies(state)[1]);
    expect(enemies(next)).toEqual(enemies(state));
  });
});

describe('applyDrop', () => {
  const nikke = (resourceId: number) => ({ resourceId }) as CharacterIndexEntry;
  const from = (partyIndex: number, slotIndex: number, id: number): ActiveDragData => ({
    type: 'party-character',
    partyIndex,
    slotIndex,
    character: nikke(id),
  });
  const cell = (partyIndex: number, slotIndex: number): OverDragData => ({ type: 'party-slot', partyIndex, slotIndex });
  const drop = (state: ClassicState, active: ActiveDragData, over: OverDragData | undefined) =>
    applyDrop(state, dropIntentOf(active, over), null);
  const state = stateOf([[1, 2], [11, 12, 13, 14, null], [21]], 0);

  it('一覧から、選んでいない編成のマスに置く。空きなら次の空きを選び、埋まっていれば差し替えてそのマスを選ぶ', () => {
    const tray: ActiveDragData = { type: 'tray-character', character: nikke(9) };
    const placed = drop(state, tray, cell(1, 4))!;
    expect(idsOf(placed)[1]).toEqual([11, 12, 13, 14, 9]);
    expect(at(placed)).toEqual([2, 1]);
    const replaced = drop(state, tray, cell(1, 0))!;
    expect([idsOf(replaced)[1], at(replaced)]).toEqual([
      [9, 12, 13, 14, null],
      [1, 0],
    ]);
  });

  it('選んでいない編成どうしのマスを入れ替え、落とした先を選ぶ', () => {
    const next = drop(state, from(1, 0, 11), cell(2, 0))!;
    expect(idsOf(next).slice(0, 3)).toEqual([
      [1, 2, null, null, null],
      [21, 12, 13, 14, null],
      [11, null, null, null, null],
    ]);
    expect(at(next)).toEqual([2, 0]);
  });

  it('一覧に落とすと外し、空いたマスを選ぶ', () => {
    const next = drop(state, from(1, 2, 13), { type: 'tray' })!;
    expect([idsOf(next)[1], at(next)]).toEqual([
      [11, 12, null, 14, null],
      [1, 2],
    ]);
  });

  it('マスの外と、同じマスに落としたら何もしない', () => {
    expect(drop(state, from(0, 0, 1), undefined)).toBeNull();
    expect(drop(state, from(0, 0, 1), cell(0, 0))).toBeNull();
  });
});

describe('contentKey', () => {
  it('編成を切り替えても変わらず、育成と共通の設定を変えると変わる', () => {
    for (const mode of ['solo', 'union'] as const) {
      const state = stateOf([[1, 2], [11]], 0, mode);
      const key = contentKey(state);
      const moved = switchParty(state.parties, state.team, 1);
      expect(contentKey(moved)).toBe(key);
      expect(contentKey(switchParty(moved.parties, moved.team, 0))).toBe(key);
      const changed = (team: TeamState) => contentKey({ ...state, team });
      expect(changed(teamReducer(state.team, { type: 'setSynchroLevel', synchroLevel: 77 }))).not.toBe(key);
      expect(changed(teamReducer(state.team, { type: 'setNoBurst', index: 0, noBurst: true }))).not.toBe(key);
    }
  });
});
