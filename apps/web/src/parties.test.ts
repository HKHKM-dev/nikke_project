import { describe, expect, it } from 'vitest';
import { loadEnemyMaster, rosterOf, withBoss, withCharacters, withCustomEnemy as withEnemy } from './__tests__/team.ts';
import type { CharacterIndexEntry } from '@nikke/core';
import {
  INITIAL_PARTIES,
  allPartyTeams,
  clearParties,
  customNikkeFieldsKey,
  bossGroupOf,
  enemyMasterForMode,
  enterRaidMode,
  exchangePartySlots,
  initialParties,
  nikkeFieldsOf,
  partyEnemies,
  referenceTeam,
  sharedSettingsOf,
  otherPartyResourceIds,
  partyOf,
  placesOtherPartyNikke,
  readParties,
  type PartiesChange,
  type PartiesState,
  serializeParties,
  switchParty,
  swapParties,
  updateOtherParty,
  withBuiltParties,
  withoutCrossPartyDuplicates,
} from './parties.ts';
import {
  DEFAULT_CONTROLLED_SLOT,
  DEFAULT_SLOT_CONDITION,
  DEFAULT_SLOT_GROWTH,
  INITIAL_TEAM_STATE,
  TEAM_FORMAT_VERSION,
  TEAM_SHAPE_ERROR,
  enemyPartOf,
  teamReducer,
  type Downtime,
  type TeamState,
} from './team.ts';

/** readParties の読めた中身だけ（無い・全体が読めないは null） */
function parseParties(json: string | null, index: readonly CharacterIndexEntry[]): PartiesState | null {
  if (json === null) return null;
  const read = readParties(json, index, 'solo');
  return read.ok ? read.value : null;
}

const index = [{ resourceId: 10 }, { resourceId: 11 }] as unknown as CharacterIndexEntry[];

const soloParty = (team: TeamState) => partyOf(team, 'solo');

function withCharacter(team: TeamState, slot: number, resourceId: number): TeamState {
  return teamReducer(team, { type: 'selectCharacter', index: slot, resourceId });
}

describe('parties', () => {
  it('switching keeps the shared settings and swaps slots', () => {
    let team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    team = teamReducer(team, { type: 'setDuration', durationSeconds: 60 });

    const to1 = switchParty(INITIAL_PARTIES, team, 1);
    expect(to1.parties.active).toBe(1);
    expect(to1.team.slots.every((s) => s.resourceId === null)).toBe(true);
    expect(to1.team.durationSeconds).toBe(60);

    const team1 = withCharacter(to1.team, 2, 11);
    const back = switchParty(to1.parties, team1, 0);
    expect(back.team.slots[0]!.resourceId).toBe(10);
    expect(back.parties.parties[1]).toEqual(soloParty(team1));
    // 選んでいる編成の中身は画面の編成が持つ
    expect(back.parties.parties[0]).toBeNull();
  });

  it('switching to the active party does nothing', () => {
    const r = switchParty(INITIAL_PARTIES, INITIAL_TEAM_STATE, 0);
    expect(r.parties).toBe(INITIAL_PARTIES);
    expect(r.team).toBe(INITIAL_TEAM_STATE);
  });

  it('round-trips the inactive parties through the saved JSON', () => {
    const team0 = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    const { parties } = switchParty(INITIAL_PARTIES, team0, 3);
    const read = parseParties(serializeParties(parties), index);
    expect(read).toEqual(parties);
    expect(read?.parties[0]).toEqual(soloParty(team0));
  });

  it('empties only a party that does not parse, and rejects a broken list', () => {
    const { parties } = switchParty(INITIAL_PARTIES, withCharacter(INITIAL_TEAM_STATE, 0, 10), 1);
    const raw = JSON.parse(serializeParties(parties));
    raw.parties[2] = { slots: 'x' };
    const read = parseParties(JSON.stringify(raw), index);
    expect(read?.parties[0]?.slots[0]?.resourceId).toBe(10);
    expect(read?.parties[2]).toBeNull();
    expect(parseParties(JSON.stringify({ ...raw, active: 5 }), index)).toBeNull();
    expect(parseParties(JSON.stringify({ ...raw, parties: [] }), index)).toBeNull();
    expect(parseParties('{', index)).toBeNull();
    expect(parseParties(null, index)).toBeNull();
  });

  it('readParties gives the reason for a broken list and the parties it emptied', () => {
    const { parties } = switchParty(INITIAL_PARTIES, withCharacter(INITIAL_TEAM_STATE, 0, 10), 1);
    const raw = JSON.parse(serializeParties(parties));
    expect(readParties('{', index, 'solo')).toEqual({ ok: false, error: 'JSON として読めません' });
    expect(readParties('[]', index, 'solo')).toEqual({ ok: false, error: '編成の一覧の JSON ではありません' });
    expect(readParties(JSON.stringify({ ...raw, formatVersion: undefined }), index, 'solo')).toEqual({
      ok: false,
      error: 'この版の編成の一覧は読めません（formatVersion undefined）',
    });
    expect(readParties(JSON.stringify({ ...raw, active: 5 }), index, 'solo').ok).toBe(false);
    expect(readParties(JSON.stringify({ ...raw, parties: [] }), index, 'solo').ok).toBe(false);

    // 未使用の編成（null）と選んでいる編成の欄は数えない。オブジェクトでない値と形が合わないものは空にして数える
    expect(readParties(serializeParties(parties), index, 'solo')).toEqual({ ok: true, value: parties, dropped: null });
    raw.parties[1] = { slots: 'ignored' };
    raw.parties[2] = { slots: 'x' };
    raw.parties[4] = 5;
    const read = readParties(JSON.stringify(raw), index, 'solo');
    expect(read.ok && read.dropped).toEqual({ indices: [2, 4], error: TEAM_SHAPE_ERROR });
    expect(read.ok && read.value.parties[0]?.slots[0]?.resourceId).toBe(10);
  });

  it('keeps the controlled slot per party', () => {
    const moved = { ...withCharacter(INITIAL_TEAM_STATE, 0, 10), controlledSlot: 0 };
    const { parties, team } = switchParty(INITIAL_PARTIES, moved, 1);
    expect(team.controlledSlot).toBe(INITIAL_TEAM_STATE.controlledSlot);
    expect(parseParties(serializeParties(parties), index)?.parties[0]?.controlledSlot).toBe(0);
    expect(switchParty(parties, team, 0).team.controlledSlot).toBe(0);
  });

  it('reads the versions the team reads, and rejects an unknown (newer) formatVersion', () => {
    const { parties } = switchParty(INITIAL_PARTIES, withCharacter(INITIAL_TEAM_STATE, 0, 10), 1);
    const raw = JSON.parse(serializeParties(parties));
    expect(raw.formatVersion).toBe(TEAM_FORMAT_VERSION);
    // 古い版も読む（版 2 までの操作キャラ controlledSlot は読み捨てる）。版のない旧形式は読まない
    const v2 = {
      ...raw,
      formatVersion: 2,
      parties: raw.parties.map((p: object | null) => p && { ...p, controlledSlot: 0 }),
    };
    expect(parseParties(JSON.stringify(v2), index)).toEqual(parties);
    expect(parseParties(JSON.stringify({ ...raw, formatVersion: 1 }), index)).toEqual(parties);
    const { formatVersion: _v, ...unversioned } = raw;
    expect(parseParties(JSON.stringify(unversioned), index)).toBeNull();
    for (const formatVersion of [TEAM_FORMAT_VERSION + 1, 0, 1.5, '2']) {
      expect(parseParties(JSON.stringify({ ...raw, formatVersion }), index)).toBeNull();
    }
  });

  it('writes back what it restored without changing it (the screen saves right after restoring)', () => {
    const team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    let { parties } = switchParty(INITIAL_PARTIES, team, 1);
    ({ parties } = switchParty(parties, withCharacter(INITIAL_TEAM_STATE, 3, 11), 2));
    const saved = serializeParties(parties);
    const restored = parseParties(saved, index)!;
    expect(serializeParties(restored)).toBe(saved);

    // 古い版は、いまの版で書き戻す（中身は同じ）
    const fromOld = parseParties(JSON.stringify({ ...JSON.parse(saved), formatVersion: 2 }), index)!;
    expect(serializeParties(fromOld)).toBe(saved);

    // 読めなかった編成（index に無いニケ）は、空にして書き戻す
    const broken = JSON.parse(saved);
    broken.parties[0].slots[0].resourceId = 999;
    const written = JSON.parse(serializeParties(parseParties(JSON.stringify(broken), index)!));
    expect(written.parties[0]).toBeNull();
    expect(written.parties[1]).toEqual(JSON.parse(saved).parties[1]);
  });

  it('lists the characters chosen in the other parties, leaving out the active one', () => {
    let { parties } = switchParty(INITIAL_PARTIES, withCharacter(INITIAL_TEAM_STATE, 0, 10), 1);
    expect([...otherPartyResourceIds(parties)]).toEqual([[10, [1]]]);
    ({ parties } = switchParty(parties, withCharacter(INITIAL_TEAM_STATE, 2, 11), 0));
    // 選んでいる編成（0）のニケ 10 は数えない
    expect([...otherPartyResourceIds(parties)]).toEqual([[11, [2]]]);
    expect(otherPartyResourceIds(INITIAL_PARTIES).size).toBe(0);
  });

  it('tells the actions that would place a character of another party in the active one', () => {
    const others = new Map([[10, [1]]]);
    expect(placesOtherPartyNikke({ type: 'selectCharacter', index: 0, resourceId: 10 }, others)).toBe(true);
    expect(placesOtherPartyNikke({ type: 'selectCharacter', index: 0, resourceId: 11 }, others)).toBe(false);
    expect(placesOtherPartyNikke({ type: 'setMembers', members: [11, null, 10, null, null] }, others)).toBe(true);
    expect(placesOtherPartyNikke({ type: 'setMembers', members: [11, null, 12, null, null] }, others)).toBe(false);
    expect(placesOtherPartyNikke({ type: 'clearSlot', index: 0 }, others)).toBe(false);
  });

  it('keeps a character only in the lowest-numbered party', () => {
    // 編成 01: 10、編成 02（選んでいる）: 10 と 11、編成 03: 11
    const p0 = soloParty(withCharacter(INITIAL_TEAM_STATE, 0, 10));
    const p2 = soloParty(withCharacter(INITIAL_TEAM_STATE, 4, 11));
    const state: PartiesState = { mode: 'solo', active: 1, parties: [p0, null, p2, null, null] };
    const team = withCharacter(withCharacter(INITIAL_TEAM_STATE, 1, 10), 3, 11);
    const next = withoutCrossPartyDuplicates(state, team);
    expect(next.team.slots.map((s) => s.resourceId)).toEqual([null, null, null, 11, null]);
    expect(next.parties.parties[0]).toBe(p0);
    expect(next.parties.parties[2]!.slots.map((s) => s.resourceId)).toEqual([null, null, null, null, null]);
    expect(next.parties.active).toBe(1);
  });

  it('returns the same objects when no character is in two parties', () => {
    const state: PartiesState = {
      mode: 'solo',
      active: 0,
      parties: [null, soloParty(withCharacter(INITIAL_TEAM_STATE, 0, 11)), null, null, null],
    };
    const team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    const next = withoutCrossPartyDuplicates(state, team);
    expect(next.parties).toBe(state);
    expect(next.team).toBe(team);
  });
});

describe('clearParties（編成を空にする）', () => {
  const ids = ({ parties, team }: PartiesChange) =>
    allPartyTeams(parties, team).map((t) => t.slots.map((s) => s.resourceId));
  const EMPTY = [null, null, null, null, null];
  const withDefence = (team: TeamState, defence: number) => withEnemy(team, { ...team.enemy, defence });
  const team = withDefence(withCharacters([11, null, 12, null, null]), 777);
  const first = partyOf(withDefence(withCharacters([1, 2, 3, 4, 5]), 555), 'union');
  const state: PartiesState = { mode: 'union', active: 1, parties: [first, null, null] };

  it('選んでいる編成だけ、ほかの編成だけ、全部を空にする。選んでいる編成と敵は変えない', () => {
    expect(ids(clearParties(state, team, [1]))).toEqual([[1, 2, 3, 4, 5], EMPTY, EMPTY]);
    expect(ids(clearParties(state, team, [0]))).toEqual([EMPTY, [11, null, 12, null, null], EMPTY]);
    const all = clearParties(state, team, [0, 1, 2]);
    expect(ids(all)).toEqual([EMPTY, EMPTY, EMPTY]);
    expect(all.parties.active).toBe(1);
    expect(partyEnemies(all.parties, all.team)).toEqual(partyEnemies(state, team));
  });
});

describe('swapParties（編成の番号のドラッグ）', () => {
  it('選んでいる編成の番号は変えず、中身（スロットと操作キャラ）を入れ替える', () => {
    let team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    team = teamReducer(team, { type: 'setControlledSlot', index: 0 });
    team = teamReducer(team, { type: 'setDuration', durationSeconds: 60 });
    const state = updateOtherParty(INITIAL_PARTIES, team, 2, { type: 'selectCharacter', index: 1, resourceId: 11 });
    const swapped = swapParties(state, team, 0, 2);
    expect(swapped.parties.active).toBe(0);
    expect(swapped.parties.parties[0]).toBeNull();
    expect(swapped.team.slots.map((s) => s.resourceId)).toEqual([null, 11, null, null, null]);
    expect(swapped.team.durationSeconds).toBe(60);
    expect(swapped.parties.parties[2]!.slots[0]!.resourceId).toBe(10);
    expect(swapped.parties.parties[2]!.controlledSlot).toBe(0);
    // 選んでいない編成どうし（空の編成とも）
    const others = swapParties(state, team, 2, 4);
    expect(others.team).toBe(team);
    expect(others.parties.parties[2]).toBeNull();
    expect(others.parties.parties[4]!.slots[1]!.resourceId).toBe(11);
    expect(swapParties(state, team, 1, 1).parties).toBe(state);
    expect(swapParties(state, team, 1, 5).parties).toBe(state);
  });
});

describe('ほかの編成へ置く・移す（モダン UI のドラッグ）', () => {
  it('一覧のニケを、選んでいる編成を変えずに、ほかの編成のスロットに置く', () => {
    const team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    const next = updateOtherParty(INITIAL_PARTIES, team, 2, { type: 'selectCharacter', index: 1, resourceId: 11 });
    expect(next.active).toBe(0);
    expect(next.parties[2]!.slots[1]!.resourceId).toBe(11);
    // 選んでいる編成・範囲の外には置かない
    expect(updateOtherParty(INITIAL_PARTIES, team, 0, { type: 'selectCharacter', index: 1, resourceId: 11 })).toBe(
      INITIAL_PARTIES,
    );
    expect(updateOtherParty(INITIAL_PARTIES, team, 5, { type: 'selectCharacter', index: 1, resourceId: 11 })).toBe(
      INITIAL_PARTIES,
    );
  });

  it('選んでいる編成のニケを、ほかの編成のスロットへ移す（いたニケと、スロットの設定ごと入れ替える）', () => {
    let team = withCharacter(INITIAL_TEAM_STATE, 0, 10);
    team = { ...team, slots: team.slots.map((s, i) => (i === 0 ? { ...s, hpRatio: 0.5 } : s)) };
    const placed = updateOtherParty(INITIAL_PARTIES, team, 1, { type: 'selectCharacter', index: 3, resourceId: 11 });
    const moved = exchangePartySlots(placed, team, { party: 0, index: 0 }, { party: 1, index: 3 });
    expect(moved.parties.active).toBe(0);
    expect(moved.parties.parties[1]!.slots[3]!.resourceId).toBe(10);
    expect(moved.parties.parties[1]!.slots[3]!.hpRatio).toBe(0.5);
    expect(moved.team.slots[0]!.resourceId).toBe(11);
    // 空の編成へ移すと、元のスロットは空になる
    const toEmpty = exchangePartySlots(INITIAL_PARTIES, team, { party: 0, index: 0 }, { party: 4, index: 0 });
    expect(toEmpty.parties.parties[4]!.slots[0]!.resourceId).toBe(10);
    expect(toEmpty.team.slots[0]!.resourceId).toBeNull();
  });

  it('選んでいない編成どうし・同じ編成の中でも入れ替える。同じスロット・範囲の外は何もしない', () => {
    const team = INITIAL_TEAM_STATE;
    let state = updateOtherParty(INITIAL_PARTIES, team, 1, { type: 'selectCharacter', index: 0, resourceId: 10 });
    state = updateOtherParty(state, team, 2, { type: 'selectCharacter', index: 4, resourceId: 11 });
    const across = exchangePartySlots(state, team, { party: 1, index: 0 }, { party: 2, index: 4 });
    expect(across.parties.parties[1]!.slots[0]!.resourceId).toBe(11);
    expect(across.parties.parties[2]!.slots[4]!.resourceId).toBe(10);
    expect(across.team).toBe(team);
    const within = exchangePartySlots(state, team, { party: 1, index: 0 }, { party: 1, index: 2 });
    expect(within.parties.parties[1]!.slots.map((s) => s.resourceId)).toEqual([null, null, 10, null, null]);
    expect(exchangePartySlots(state, team, { party: 1, index: 0 }, { party: 1, index: 0 }).parties).toBe(state);
    expect(exchangePartySlots(state, team, { party: 1, index: 0 }, { party: 5, index: 0 }).parties).toBe(state);
  });
});

describe('ユニオンレイドの編成の組（編成ごとに敵を持つ）', () => {
  const UNION = initialParties('union');
  const CUSTOM = { defence: 11607, element: 'Fire', hasCore: false } as const;
  const withCustomEnemy = (team: TeamState): TeamState => withEnemy(team, CUSTOM);

  it('編成は 3 つで、ソロレイドは 5 つ', () => {
    expect(UNION.parties).toHaveLength(3);
    expect(INITIAL_PARTIES.parties).toHaveLength(5);
    // 範囲の外の編成には切り替えない
    expect(switchParty(UNION, INITIAL_TEAM_STATE, 3).parties).toBe(UNION);
  });

  it('編成を切り替えると、敵は編成のものに変わり、共通の設定は残る', () => {
    let team = withCustomEnemy(withCharacter(INITIAL_TEAM_STATE, 0, 10));
    team = teamReducer(team, { type: 'setDuration', durationSeconds: 60 });
    const to1 = switchParty(UNION, team, 1);
    // 未使用の編成の敵は、初めの敵
    expect(to1.team.enemyKind).toBe(INITIAL_TEAM_STATE.enemyKind);
    expect(to1.team.enemy).toEqual(INITIAL_TEAM_STATE.enemy);
    expect(to1.team.durationSeconds).toBe(60);
    expect(to1.parties.parties[0]).toMatchObject({ enemyKind: 'custom', enemy: CUSTOM });
    const back = switchParty(to1.parties, to1.team, 0);
    expect(back.team.enemyKind).toBe('custom');
    expect(back.team.enemy).toEqual(CUSTOM);
  });

  it('撃てない時間は、ユニオンレイドでは編成ごと、ソロレイドでは全編成で共通', () => {
    const downtimes: Downtime[] = [{ start: 60, seconds: 10, kind: 'untargetable' }];
    const team = teamReducer(withCustomEnemy(INITIAL_TEAM_STATE), { type: 'setDowntimes', downtimes });
    const union = switchParty(UNION, team, 1);
    expect(union.team.downtimes).toEqual([]);
    expect(switchParty(union.parties, union.team, 0).team.downtimes).toEqual(downtimes);
    expect(switchParty(INITIAL_PARTIES, team, 1).team.downtimes).toEqual(downtimes);
  });

  it('ソロレイドでは、編成を切り替えても敵は変わらない（編成は敵を持たない）', () => {
    const team = withCustomEnemy(INITIAL_TEAM_STATE);
    const to1 = switchParty(INITIAL_PARTIES, team, 1);
    expect(to1.team.enemy).toEqual(CUSTOM);
    expect(Object.keys(to1.parties.parties[0]!).sort()).toEqual(['burstOrder', 'controlledSlot', 'slots']);
  });

  it('編成の中身を入れ替えると、敵も編成と一緒に動く。ほかの編成のスロットを変えても、その編成の敵は残る', () => {
    const team = withCustomEnemy(withCharacter(INITIAL_TEAM_STATE, 0, 10));
    const swapped = swapParties(UNION, team, 0, 2);
    expect(swapped.team.enemyKind).toBe(INITIAL_TEAM_STATE.enemyKind);
    expect(swapped.parties.parties[2]).toMatchObject({ enemyKind: 'custom', enemy: CUSTOM });
    const placed = updateOtherParty(swapped.parties, swapped.team, 2, {
      type: 'selectCharacter',
      index: 1,
      resourceId: 11,
    });
    expect(placed.parties[2]).toMatchObject({ enemyKind: 'custom', enemy: CUSTOM });
    // スロットの中身だけを入れ替える操作では、敵は動かない
    const moved = exchangePartySlots(placed, swapped.team, { party: 2, index: 0 }, { party: 0, index: 0 });
    expect(moved.team.slots[0]!.resourceId).toBe(10);
    expect(moved.team.enemyKind).toBe(INITIAL_TEAM_STATE.enemyKind);
    expect(moved.parties.parties[2]).toMatchObject({ enemyKind: 'custom', enemy: CUSTOM });
  });

  it('編成ごとの敵を並べる（選んでいる編成は画面の編成の敵。ソロレイドは null）', () => {
    const team = withCustomEnemy(INITIAL_TEAM_STATE);
    const { parties, team: team1 } = switchParty(UNION, team, 1);
    const range = enemyPartOf(INITIAL_TEAM_STATE);
    expect(partyEnemies(parties, team1)).toEqual([enemyPartOf(team), range, range]);
    expect(partyEnemies(INITIAL_PARTIES, team)).toBeNull();
  });

  it('共通の設定に、ユニオンレイドでは敵を入れない', () => {
    expect(sharedSettingsOf(INITIAL_TEAM_STATE, 'solo')).toHaveProperty('enemy');
    const shared = sharedSettingsOf(INITIAL_TEAM_STATE, 'union');
    for (const key of Object.keys(enemyPartOf(INITIAL_TEAM_STATE))) expect(shared).not.toHaveProperty(key);
    expect(shared).toHaveProperty('durationSeconds');
  });

  it('保存を往復する。敵の無い編成は空にし、編成の数の違う一覧（ほかのモードの保存）は読まない', () => {
    const { parties } = switchParty(UNION, withCustomEnemy(withCharacter(INITIAL_TEAM_STATE, 0, 10)), 2);
    const saved = serializeParties(parties);
    expect(readParties(saved, index, 'union')).toEqual({ ok: true, value: parties, dropped: null });
    expect(readParties(saved, index, 'solo').ok).toBe(false);
    expect(readParties(serializeParties(INITIAL_PARTIES), index, 'union').ok).toBe(false);
    const raw = JSON.parse(saved);
    delete raw.parties[0].enemyKind;
    const read = readParties(JSON.stringify(raw), index, 'union');
    expect(read.ok && read.dropped).toEqual({ indices: [0], error: TEAM_SHAPE_ERROR });
  });
});

describe('enterRaidMode（モードに入るときの編成の組）', () => {
  it('保存が無ければ初めの組。切り替える前の共通育成を持っていく', () => {
    const from = { ...INITIAL_TEAM_STATE, synchroLevel: 321, fixedSpec: !INITIAL_TEAM_STATE.fixedSpec };
    const entered = enterRaidMode('union', { team: null, parties: null }, from);
    expect(entered.parties).toEqual(initialParties('union'));
    expect(entered.team).toEqual({ ...INITIAL_TEAM_STATE, synchroLevel: 321, fixedSpec: from.fixedSpec });
    // 起動時（切り替える前の画面が無い）は、保存のまま
    expect(enterRaidMode('solo', { team: from, parties: null }, null).team).toBe(from);
  });

  it('保存した組の編成と敵・戦闘時間はそのままで、共通育成だけを切り替える前の値にする', () => {
    const saved = teamReducer(withCharacter(INITIAL_TEAM_STATE, 0, 10), { type: 'setDuration', durationSeconds: 60 });
    const from = { ...withCharacter(INITIAL_TEAM_STATE, 1, 11), synchroLevel: 321 };
    const entered = enterRaidMode('union', { team: saved, parties: null }, from);
    expect(entered.team.slots.map((s) => s.resourceId)).toEqual([10, null, null, null, null]);
    expect(entered.team.durationSeconds).toBe(60);
    expect(entered.team.synchroLevel).toBe(321);
  });

  it('同じニケが 2 つの編成にいたら、番号の小さい編成にだけ残す', () => {
    const parties: PartiesState = {
      mode: 'union',
      active: 1,
      parties: [partyOf(withCharacter(INITIAL_TEAM_STATE, 0, 10), 'union'), null, null],
    };
    const entered = enterRaidMode('union', { team: withCharacter(INITIAL_TEAM_STATE, 2, 10), parties }, null);
    expect(entered.team.slots.every((s) => s.resourceId === null)).toBe(true);
  });
});

describe('ボスのプリセット（plan/design-union-raid-presets.md 4 節）', () => {
  const master = loadEnemyMaster();
  const UNION = initialParties('union');
  const boss = (id: string) => withBoss(withCharacter(INITIAL_TEAM_STATE, 0, 10), master, id);

  it('編成の切り替え・入れ替え・保存で、編成ごとのボスが保たれ、ほかの編成に混ざらない', () => {
    const team = boss('union-hard-sinister');
    const to1 = switchParty(UNION, team, 1);
    expect(to1.team).toMatchObject(enemyPartOf(INITIAL_TEAM_STATE));
    const team1 = withBoss(to1.team, master, 'union-hard-modernia');
    expect(partyEnemies(to1.parties, team1)?.map((e) => e.enemyBoss?.id ?? null)).toEqual([
      'union-hard-sinister',
      'union-hard-modernia',
      null,
    ]);
    const swapped = swapParties(to1.parties, team1, 0, 1);
    expect(swapped.team.enemyBoss?.id).toBe('union-hard-sinister');
    expect(swapped.parties.parties[0]).toMatchObject({ enemyKind: 'boss', enemyBoss: team1.enemyBoss });
    const saved = serializeParties(to1.parties);
    expect(readParties(saved, index, 'union')).toEqual({ ok: true, value: to1.parties, dropped: null });
    // ボスなのに選んだボスの無い編成は、空にする
    const raw = JSON.parse(saved);
    delete raw.parties[0].enemyBoss;
    const read = readParties(JSON.stringify(raw), index, 'union');
    expect(read.ok && read.dropped).toEqual({ indices: [0], error: TEAM_SHAPE_ERROR });
  });

  it('モードで使う敵のデータは、射撃場の敵とそのモードのボスだけ', () => {
    expect(enemyMasterForMode(null, 'union')).toBeNull();
    const contents = (mode: 'solo' | 'union') => [
      ...new Set(enemyMasterForMode(master, mode)!.enemies.map((p) => p.content)),
    ];
    expect(contents('solo')).toEqual(['range']);
    expect(contents('union')).toEqual(['range', 'unionRaid']);
    expect(enemyMasterForMode(master, 'union')!.eventSets).toBe(master.eventSets);
  });

  it('敵の選択欄のボスのグループは、ボスを出すモードにだけある', () => {
    expect(bossGroupOf(master, 'solo')).toBeNull();
    const group = bossGroupOf(enemyMasterForMode(master, 'union'), 'union');
    expect(group?.label).toBe('ユニオンレイド（ハード）');
    expect(group?.bosses.map((p) => p.name.ja)).toEqual([
      'シニスター',
      'リビルドスプーキー',
      'モダニア',
      'マザーホエール',
      'ヘビーメタル',
    ]);
    // 敵のデータの読み込み前は、見出しだけ
    expect(bossGroupOf(null, 'union')).toEqual({ label: 'ユニオンレイド（ハード）', bosses: [] });
  });
});

describe('基準の編成と、組み直した編成を置く操作（plan/design-optimal-party-build-stage2.md 2.1・2.6 節）', () => {
  // 編成 01: 10・11（10 は育成を変え、枠の射撃条件・バーストしない・操作キャラも変えてある）。編成 02: 20（スキルレベルを変えてある）
  const grown = { grade: 10, core: 7 };
  let first = withCharacters([10, 11]);
  first = teamReducer(first, { type: 'setGrowth', index: 0, growth: grown });
  first = teamReducer(first, { type: 'setHpRatio', index: 0, hpRatio: 0.5 });
  first = teamReducer(first, {
    type: 'setSlotCondition',
    index: 0,
    condition: { ...DEFAULT_SLOT_CONDITION, hitRate: 0.3 },
  });
  first = teamReducer(first, { type: 'setNoBurst', index: 1, noBurst: true });
  first = teamReducer(first, { type: 'setControlledSlot', index: 0 });
  first = teamReducer(first, { type: 'setDuration', durationSeconds: 60 });
  const levels = { skill1: 4, skill2: 5, burst: 6 };
  const second = teamReducer(withCharacters([null, 20]), { type: 'setSkillLevels', index: 1, skillLevels: levels });
  /** 編成 01 を選んでいる組 */
  const parties: PartiesState = {
    ...INITIAL_PARTIES,
    parties: INITIAL_PARTIES.parties.map((_, i) => (i === 1 ? soloParty(second) : null)),
  };
  /** 全部の編成を組み直した結果（書いていない編成は空） */
  const builtOf = (filled: Record<number, readonly (number | null)[]>) =>
    new Map(parties.parties.map((_, i) => [i, filled[i] ?? [null, null, null, null, null]]));
  const roster = rosterOf({ 30: [7, 8, 9], 20: [1, 1, 1] });

  it('lists the teams of every party, the active one from the team on the screen', () => {
    const teams = allPartyTeams(parties, first);
    expect(teams).toHaveLength(5);
    expect(teams[0]).toBe(first);
    expect(teams[1]!.slots).toBe(second.slots);
    // 共通の設定は、画面の編成のもの
    expect(teams[1]!.durationSeconds).toBe(60);
    expect(teams[2]!.slots.every((slot) => slot.resourceId === null)).toBe(true);
  });

  it('collects what belongs to each nikke from every party', () => {
    const fields = nikkeFieldsOf(parties, first);
    expect([...fields.keys()].sort()).toEqual([10, 11, 20]);
    expect(fields.get(10)).toMatchObject({ growth: grown, hpRatio: 0.5 });
    expect(fields.get(20)!.skillLevels).toEqual(levels);
  });

  it('places the members with their own values, the roster values or the defaults, and resets the seats', () => {
    const fields = nikkeFieldsOf(parties, first);
    // 20 はほかの編成から、10 は別の枠へ移る。30 は育成状況から、40 は既定
    const team = referenceTeam(first, [20, 30, 10, 40, null], fields, roster);
    expect(team.slots.map((slot) => slot.resourceId)).toEqual([20, 30, 10, 40, null]);
    expect(team.slots[0]!.skillLevels).toEqual(levels);
    expect(team.slots[1]!.skillLevels).toEqual({ skill1: 7, skill2: 8, burst: 9 });
    expect(team.slots[2]).toMatchObject({ growth: grown, hpRatio: 0.5 });
    expect(team.slots[3]!.growth).toEqual(DEFAULT_SLOT_GROWTH);
    // 枠に付く値と操作キャラは既定。共通の設定はそのまま
    expect(team.slots.every((slot) => !slot.noBurst)).toBe(true);
    expect(team.slots.map((slot) => slot.condition)).toEqual(team.slots.map(() => DEFAULT_SLOT_CONDITION));
    expect(team.controlledSlot).toBe(DEFAULT_CONTROLLED_SLOT);
    expect(team.durationSeconds).toBe(60);
    // 編成の値は、並びだけで決まる（どの編成を土台にしても同じ）
    const other = allPartyTeams(parties, first)[1]!;
    expect(referenceTeam(other, [20, 30, 10, 40, null], fields, roster)).toEqual(team);
  });

  it('puts the built parties in at once, whichever party is active', () => {
    const built = builtOf({ 0: [20, null, null, null, null], 2: [10, 11, 30, null, null] });
    const after = withBuiltParties(parties, first, built, roster);
    const teams = allPartyTeams(after.parties, after.team);
    expect(teams.map((t) => t.slots.map((slot) => slot.resourceId))).toEqual([
      [20, null, null, null, null],
      [null, null, null, null, null],
      [10, 11, 30, null, null],
      [null, null, null, null, null],
      [null, null, null, null, null],
    ]);
    // ニケに付く値は、置き換える前の編成から引く（20 は編成 02 から、10 は編成 01 から）
    expect(teams[0]!.slots[0]!.skillLevels).toEqual(levels);
    expect(teams[2]!.slots[0]).toMatchObject({ growth: grown, hpRatio: 0.5 });
    expect(teams[2]!.slots[2]!.skillLevels).toEqual({ skill1: 7, skill2: 8, burst: 9 });
    expect(teams[0]!.controlledSlot).toBe(DEFAULT_CONTROLLED_SLOT);
    // バーストの撃つ順はオートに戻る（探索はオートで値を付ける）
    const ordered = teamReducer(first, { type: 'setBurstOrder', step: 'Step1', order: [10, 11] });
    expect(withBuiltParties(parties, ordered, built, roster).team.burstOrder).toEqual({});
    // 編成ごとに持つ（切り替えて戻ると、元のまま）
    const away = switchParty(parties, ordered, 1);
    expect(away.team.burstOrder).toEqual({});
    expect(switchParty(away.parties, away.team, 0).team.burstOrder).toEqual({ Step1: [10, 11] });
    expect(after.parties.active).toBe(0);

    // 編成 03 を選んでいても、同じ結果になる
    const switched = switchParty(parties, first, 2);
    const fromThird = withBuiltParties(switched.parties, switched.team, built, roster);
    expect(fromThird.parties.active).toBe(2);
    const thirdTeams = allPartyTeams(fromThird.parties, fromThird.team);
    expect(thirdTeams.map((t) => [t.slots, t.controlledSlot])).toEqual(teams.map((t) => [t.slots, t.controlledSlot]));
    // 範囲の外の番号は無視する
    expect(withBuiltParties(parties, first, new Map([[9, [10]]]), roster).team).toBe(first);
  });

  it('keys the values by the members whose values differ from the roster or the defaults', () => {
    const keyOf = (state: PartiesState, team: TeamState) => customNikkeFieldsKey(allPartyTeams(state, team), roster);
    const key = keyOf(parties, first);
    // 10 は育成と想定の HP、20 はスキルレベルが、育成状況・既定と違う。11 は既定のまま
    expect((JSON.parse(key) as [number, string][]).map(([id]) => id)).toEqual([10, 20]);
    // 入れた後・枠を移した後も、同じ鍵（どの編成のどの枠にいるかは見ない）
    const built = withBuiltParties(parties, first, builtOf({ 2: [20, 10, 30, 40, null] }), roster);
    expect(keyOf(built.parties, built.team)).toBe(key);
    // 育成状況どおりのニケ・既定のニケが外れても、同じ鍵
    const without = teamReducer(first, { type: 'clearSlot', index: 1 });
    expect(keyOf(parties, without)).toBe(key);
    // 違う値を持つニケが外れる・値が変わると、鍵が変わる
    expect(keyOf(parties, teamReducer(first, { type: 'clearSlot', index: 0 }))).not.toBe(key);
    const regrown = teamReducer(first, { type: 'setGrowth', index: 0, growth: { grade: 9, core: 7 } });
    expect(keyOf(parties, regrown)).not.toBe(key);
  });
});
