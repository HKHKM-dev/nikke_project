import { describe, expect, it } from 'vitest';
import { rosterOf, withCharacters } from './__tests__/team.ts';
import {
  FORMATION_KEYS,
  applyFormation,
  defaultName,
  formationOf,
  formationParties,
  readFormations,
  withSaved,
} from './savedFormations.ts';
import { INITIAL_PARTIES, initialParties, type PartiesState } from './parties.ts';
import { INITIAL_TEAM_STATE, TEAM_FORMAT_VERSION, teamReducer, type TeamState } from './team.ts';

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

  it('操作キャラとバーストの撃つ順を、選んでいる部隊にも、ほかの部隊にも戻す', () => {
    const ordered = formationOf('A', INITIAL_PARTIES, { ...team, burstOrder: { Step2: [2, 1] }, holdCharge: 143 });
    const formation = formationParties(readFormations(JSON.stringify([ordered]))![0]!, index, 'solo')!;
    expect(applyFormation(INITIAL_PARTIES, INITIAL_TEAM_STATE, formation, null).team).toMatchObject({
      controlledSlot: 1,
      burstOrder: { Step2: [2, 1] },
      holdCharge: 143,
    });
    const other = applyFormation({ ...INITIAL_PARTIES, active: 2 }, INITIAL_TEAM_STATE, formation, null);
    expect(other.parties.parties[0]!.burstOrder).toEqual({ Step2: [2, 1] });
    expect(other.team.burstOrder).toEqual({});
    expect(other.parties.parties[0]!.holdCharge).toBe(143);
    expect(other.team.holdCharge).toBeNull();
  });

  it('育成は、部隊にいるニケはいまの値、いないニケは育成状況の値を入れる', () => {
    const now = teamReducer(place(INITIAL_TEAM_STATE, [1]), {
      type: 'setSkillLevels',
      index: 0,
      skillLevels: { skill1: 7, skill2: 7, burst: 7 },
    });
    const roster = rosterOf({ 1: [3, 3, 3], 2: [4, 5, 6] });
    const next = applyFormation(INITIAL_PARTIES, now, formationParties(restored[0]!, index, 'solo')!, roster);
    expect(next.team.slots.slice(0, 2).map((s) => s.skillLevels)).toEqual([
      { skill1: 7, skill2: 7, burst: 7 },
      { skill1: 4, skill2: 5, burst: 6 },
    ]);
  });

  it('協同作戦では同じニケを 2 体持て、読み込んでも、それぞれの育成を保つ。ほかのモードでは読まない', () => {
    const coop = initialParties('coop');
    const twice = teamReducer(withCharacters([1, 2, 1]), {
      type: 'setSkillLevels',
      index: 2,
      skillLevels: { skill1: 7, skill2: 7, burst: 7 },
    });
    const item = formationOf('A', coop, twice);
    const next = applyFormation(coop, twice, formationParties(item, index, 'coop')!, null).team;
    expect(next.slots.slice(0, 3).map((s) => [s.resourceId, s.skillLevels])).toEqual(
      twice.slots.slice(0, 3).map((s) => [s.resourceId, s.skillLevels]),
    );
    const padded = { ...item, parties: [...item.parties, ...saved.parties.slice(1)] };
    expect(formationParties(padded, index, 'solo')).toBeNull();
  });

  it('新しい版は読まない', () => {
    expect(formationParties({ ...restored[0]!, formatVersion: TEAM_FORMAT_VERSION }, index, 'solo')).not.toBeNull();
    expect(formationParties({ ...restored[0]!, formatVersion: TEAM_FORMAT_VERSION + 1 }, index, 'solo')).toBeNull();
  });

  // キーを変えると、利用者の保存が一覧から消える
  it('保存のキーは、モードごとに別で、変えない', () => {
    expect(FORMATION_KEYS).toEqual({
      solo: 'nikke-calc.formations.v1',
      union: 'nikke-calc.union.formations.v1',
      coop: 'nikke-calc.coop.formations.v1',
    });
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
