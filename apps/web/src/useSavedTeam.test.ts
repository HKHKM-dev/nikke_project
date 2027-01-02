// @vitest-environment happy-dom
// 編成の組の復元・保存とモードの切り替え（useSavedTeam.ts。plan/design-union-raid.md 11.3 節）。ブラウザの保存（localStorage）に
// 2 つのモードの組を置き、切り替えても互いの保存が変わらないことを通す
import type { CharacterIndex } from '@nikke/core';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useReducer, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCharacters, withCustomEnemy } from './__tests__/team.ts';
import { INITIAL_PARTIES, RAID_MODE_STORAGE_KEY, initialParties, serializeParties, switchParty } from './parties.ts';
import { SAVE_SLOTS, UNREADABLE_KEY_PREFIX } from './savedTeams.ts';
import { BROWSER_STORE } from './storage.ts';
import { INITIAL_TEAM_STATE, serializeTeamState, teamReducer } from './team.ts';
import { useSavedTeam } from './useSavedTeam.ts';

vi.mock('@nikke/core', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadCharacterIndex: () =>
    Promise.resolve({ characters: [{ resourceId: 10 }, { resourceId: 11 }] } as unknown as CharacterIndex),
}));

const SOLO = { ...withCharacters([10]), synchroLevel: 300 };
const UNION = withCustomEnemy(withCharacters([11]), { defence: 11607, element: 'Fire', hasCore: false });
/** ユニオンレイドの組: 編成 02 を選んでいて、編成 01 に 11、編成 02 に 10 */
const UNION_SET = switchParty(initialParties('union'), UNION, 1);
const UNION_TEAM = teamReducer(UNION_SET.team, { type: 'selectCharacter', index: 0, resourceId: 10 });

/** App.tsx と同じ持ち方（編成は reducer、一覧は state） */
function useHarness() {
  const [team, dispatch] = useReducer(teamReducer, INITIAL_TEAM_STATE);
  const [parties, setParties] = useState(INITIAL_PARTIES);
  return { team, parties, dispatch, ...useSavedTeam({ baseUrl: '/', team, dispatch, parties, setParties }) };
}

async function start() {
  const hook = renderHook(useHarness);
  await waitFor(() => expect(hook.result.current.index).not.toBeNull());
  return hook.result;
}

const stored = (key: string) => localStorage.getItem(key);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(SAVE_SLOTS.solo.team.key, serializeTeamState(SOLO));
  localStorage.setItem(SAVE_SLOTS.union.team.key, serializeTeamState(UNION_TEAM));
  localStorage.setItem(SAVE_SLOTS.union.parties.key, serializeParties(UNION_SET.parties));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useSavedTeam', () => {
  it('モードの保存が無ければソロレイドの組を復元する', async () => {
    const result = await start();
    expect(result.current.parties).toEqual(INITIAL_PARTIES);
    expect(result.current.team).toEqual(SOLO);
  });

  it('モードを切り替えると、切り替え先の組を読み、前の組の保存は変えない。共通育成は持っていく', async () => {
    const result = await start();
    const soloSaved = stored(SAVE_SLOTS.solo.team.key);
    act(() => result.current.selectRaidMode('union'));
    expect(result.current.parties).toEqual(UNION_SET.parties);
    expect(result.current.team).toEqual({ ...UNION_TEAM, synchroLevel: 300 });
    expect(stored(RAID_MODE_STORAGE_KEY)).toBe('union');
    expect(stored(SAVE_SLOTS.solo.team.key)).toBe(soloSaved);
    expect(stored(SAVE_SLOTS.solo.parties.key)).toBe(serializeParties(INITIAL_PARTIES));
    // ユニオンレイドの間の変更は、ユニオンレイドのキーにだけ書く
    act(() => result.current.dispatch({ type: 'setDuration', durationSeconds: 60 }));
    expect(JSON.parse(stored(SAVE_SLOTS.union.team.key)!).durationSeconds).toBe(60);
    expect(stored(SAVE_SLOTS.solo.team.key)).toBe(soloSaved);

    act(() => result.current.selectRaidMode('solo'));
    expect(result.current.parties).toEqual(INITIAL_PARTIES);
    expect(result.current.team).toEqual(SOLO);
    expect(JSON.parse(stored(SAVE_SLOTS.union.team.key)!).durationSeconds).toBe(60);
  });

  it('協同作戦は部隊 1 つ・120 秒で始まり、切り替えてもシンクロ LV とほかのモードの戦闘時間は変わらない', async () => {
    const result = await start();
    act(() => result.current.selectRaidMode('coop'));
    expect(result.current.parties).toEqual(initialParties('coop'));
    expect(result.current.parties.parties).toHaveLength(1);
    expect(result.current.team).toMatchObject({ durationSeconds: 120, enemyKind: 'custom', synchroLevel: 300 });
    act(() => result.current.dispatch({ type: 'selectCharacter', index: 0, resourceId: 11 }));
    act(() => result.current.selectRaidMode('solo'));
    expect(result.current.team).toEqual(SOLO);
    const saved = JSON.parse(stored(SAVE_SLOTS.coop.team.key)!);
    expect(saved.slots[0].resourceId).toBe(11);
    expect(saved.durationSeconds).toBe(120);
  });

  it('前に選んでいたモードの組から始める', async () => {
    localStorage.setItem(RAID_MODE_STORAGE_KEY, 'union');
    const result = await start();
    expect(result.current.parties).toEqual(UNION_SET.parties);
    expect(result.current.team).toEqual(UNION_TEAM);
  });

  it('育成状況の変更は、開いていないモードの組にも入る', async () => {
    const result = await start();
    expect(result.current.otherModeTeams()).toEqual([
      { team: UNION_TEAM, parties: UNION_SET.parties },
      expect.objectContaining({ parties: initialParties('coop') }),
    ]);
    act(() => result.current.editOtherModes((team, parties) => ({ team: { ...team, synchroLevel: 321 }, parties })));
    expect(JSON.parse(stored(SAVE_SLOTS.union.team.key)!).synchroLevel).toBe(321);
    expect(stored(SAVE_SLOTS.union.parties.key)).toBe(serializeParties(UNION_SET.parties));
    expect(result.current.otherModeTeams()[0]!.team.synchroLevel).toBe(321);
    // 切り替えでも保存を読み直さない（持っている組を出す）
    localStorage.setItem(SAVE_SLOTS.union.team.key, 'x');
    act(() => result.current.selectRaidMode('union'));
    expect(result.current.team).toEqual({ ...UNION_TEAM, synchroLevel: 300 });
  });

  it('開いていないモードの読めない保存も、起動時に退避して知らせる', async () => {
    localStorage.setItem(SAVE_SLOTS.union.parties.key, 'x');
    const result = await start();
    const backups = Object.keys(localStorage).filter((k) => k.startsWith(`${UNREADABLE_KEY_PREFIX}unionParties.`));
    expect(backups).toHaveLength(1);
    expect(result.current.unreadableControls.saves.map((s) => s.kind)).toEqual(['unionParties']);
    // 起動時に読めた組で保存し直すので、退避を消すと、次の起動では知らせない
    expect(stored(SAVE_SLOTS.union.parties.key)).toBe(serializeParties(initialParties('union')));
    act(() => result.current.unreadableControls.remove(backups[0]!));
    cleanup();
    expect((await start()).current.unreadableControls.saves).toEqual([]);
  });

  it('開いていないモードの読めない保存を退避した後は、育成状況の変更を入れて保存する', async () => {
    localStorage.setItem(SAVE_SLOTS.union.team.key, 'x');
    const result = await start();
    expect(stored(SAVE_SLOTS.union.team.key)).toBe(serializeTeamState(INITIAL_TEAM_STATE));
    act(() =>
      result.current.editOtherModes((team, parties) => ({
        team: { ...team, synchroLevel: 321 },
        parties: { ...parties, active: 2 },
      })),
    );
    expect(JSON.parse(stored(SAVE_SLOTS.union.team.key)!).synchroLevel).toBe(321);
    expect(JSON.parse(stored(SAVE_SLOTS.union.parties.key)!).active).toBe(2);
  });

  it('開いていないモードの退避を書けなかったら、そのモードは保存しない', async () => {
    localStorage.setItem(SAVE_SLOTS.union.team.key, 'x');
    // 退避だけを書けなくする（localStorage を spy すると、隔離しないほかのテストファイルに漏れる）
    vi.spyOn(BROWSER_STORE, 'write').mockReturnValue(false);
    const result = await start();
    act(() => result.current.editOtherModes((team, parties) => ({ team: { ...team, synchroLevel: 321 }, parties })));
    expect(stored(SAVE_SLOTS.union.team.key)).toBe('x');
    // 開いても、閉じてから開き直しても、保存しないまま
    for (const mode of ['union', 'solo', 'union'] as const) act(() => result.current.selectRaidMode(mode));
    expect(result.current.parties.mode).toBe('union');
    expect(stored(SAVE_SLOTS.union.team.key)).toBe('x');
  });
});
