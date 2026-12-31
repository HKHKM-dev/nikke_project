import { describe, expect, it } from 'vitest';
import {
  applyFormation,
  defaultName,
  formationOf,
  formationParties,
  readFormations,
  withSaved,
} from './savedFormations.ts';
import { INITIAL_PARTIES, type PartiesState } from './parties.ts';
import { INITIAL_TEAM_STATE, teamReducer, type TeamState } from './team.ts';

const index = [1, 2].map((resourceId) => ({ resourceId })) as never;
const place = (team: TeamState, ids: number[]) =>
  ids.reduce((t, resourceId, index) => teamReducer(t, { type: 'selectCharacter', index, resourceId }), team);

describe('savedFormations', () => {
  const team = { ...place(INITIAL_TEAM_STATE, [1, 2]), controlledSlot: 1 };
  const saved = formationOf('A', INITIAL_PARTIES, team);
  const restored = readFormations(JSON.stringify([saved]))!;

  it('保存した並びと操作キャラを、ほかの部隊を選んでいても戻す', () => {
    const state: PartiesState = { ...INITIAL_PARTIES, active: 2 };
    const formation = formationParties(restored[0]!, index, 'solo')!;
    const next = applyFormation(state, place(INITIAL_TEAM_STATE, [2]), formation, null);
    expect(next.parties.parties[0]!.slots.map((s) => s.resourceId).slice(0, 2)).toEqual([1, 2]);
    expect(next.parties.parties[0]!.controlledSlot).toBe(1);
    expect(next.team.slots.every((s) => s.resourceId === null)).toBe(true);
  });

  it('知らないニケ・部隊の数の違いは読まず、壊れた一覧は null', () => {
    expect(formationParties(restored[0]!, [], 'solo')).toBeNull();
    expect(formationParties(restored[0]!, index, 'union')).toBeNull();
    expect(readFormations('{')).toBeNull();
  });

  it('名前が無ければ、空いている番号を付ける', () => {
    expect(defaultName([])).toBe('編成1');
    expect(
      defaultName([
        { ...saved, name: '編成1' },
        { ...saved, name: '編成3' },
      ]),
    ).toBe('編成2');
  });

  it('同じ名前は置き換える', () => {
    expect(withSaved([saved], { ...saved, parties: [] })).toEqual([{ ...saved, parties: [] }]);
  });
});
