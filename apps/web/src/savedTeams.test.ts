// 起動時の編成の保存の復元と、読めなかった保存の退避（savedTeams.ts。plan/design-unreadable-team-save.md 5 節）
import type { CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { INITIAL_PARTIES, initialParties, serializeParties, switchParty, type PartiesEdit } from './parties.ts';
import {
  MAX_UNREADABLE_PER_KIND,
  SAVE_SLOTS,
  UNREADABLE_KEY_PREFIX,
  backupUnreadable,
  editOtherModeSaves,
  listUnreadable,
  otherModeSaves,
  restoreSaves,
  unreadableFileName,
  unreadableMessage,
} from './savedTeams.ts';
import type { SaveStore } from './storage.ts';
import { TEAM_SHAPE_ERROR, initialTeamState, serializeTeamState, teamReducer } from './team.ts';

/** ソロレイドの保存のキー（編成と、ほかの編成の一覧） */
const STORAGE_KEY = SAVE_SLOTS.solo.team.key;
const PARTIES_STORAGE_KEY = SAVE_SLOTS.solo.parties.key;

const index = [{ resourceId: 10 }, { resourceId: 11 }] as unknown as CharacterIndexEntry[];
/** 2026-11-09 12:34（日本時間） */
const NOW = Date.parse('2026-11-09T03:34:00Z');

function memoryStore(initial: Record<string, string> = {}, writable = true): SaveStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    read: (key) => data.get(key) ?? null,
    write: (key, value) => {
      if (!writable) return false;
      data.set(key, value);
      return true;
    },
    remove: (key) => void data.delete(key),
    keys: (prefix) => [...data.keys()].filter((k) => k.startsWith(prefix)),
  };
}

const TEAM = teamReducer(initialTeamState(), { type: 'selectCharacter', index: 0, resourceId: 10 });
/** 版の無い旧形式（Stage 3〜13） */
const LEGACY = JSON.stringify({ slots: [], enemy: { defence: 100 } });

describe('restoreSaves', () => {
  it('reads what it can and backs nothing up when the saves are readable or absent', () => {
    expect(restoreSaves(memoryStore(), index, NOW, 'solo')).toEqual({ team: null, parties: null, unsaved: [] });
    const { parties } = switchParty(INITIAL_PARTIES, TEAM, 1);
    const store = memoryStore({
      [STORAGE_KEY]: serializeTeamState(TEAM),
      [PARTIES_STORAGE_KEY]: serializeParties(parties),
    });
    expect(restoreSaves(store, index, NOW, 'solo')).toEqual({ team: TEAM, parties, unsaved: [] });
    expect(listUnreadable(store)).toEqual([]);
  });

  it('backs up an unreadable team before the screen overwrites it, with the reason', () => {
    for (const [raw, error] of [
      [LEGACY, 'この版の編成は読めません（formatVersion undefined）'],
      ['{', 'JSON として読めません'],
      [JSON.stringify({ formatVersion: 99 }), 'この版の編成は読めません（formatVersion 99）'],
      [serializeTeamState(teamReducer(TEAM, { type: 'selectCharacter', index: 1, resourceId: 999 })), TEAM_SHAPE_ERROR],
    ] as const) {
      const store = memoryStore({ [STORAGE_KEY]: raw });
      const result = restoreSaves(store, index, NOW, 'solo');
      expect(result).toEqual({ team: null, parties: null, unsaved: [] });
      // 画面は復元の直後に初期値で保存する。退避は残る
      store.write(STORAGE_KEY, serializeTeamState(initialTeamState()));
      expect(listUnreadable(store)).toEqual([
        { kind: 'team', raw, error, key: `${UNREADABLE_KEY_PREFIX}team.${NOW}`, savedAt: NOW },
      ]);
    }
  });

  it('backs up the whole list, or the list with the parties it emptied', () => {
    const broken = memoryStore({ [PARTIES_STORAGE_KEY]: 'x' });
    expect(restoreSaves(broken, index, NOW, 'solo').parties).toBeNull();
    expect(listUnreadable(broken)).toMatchObject([{ kind: 'parties', raw: 'x', error: 'JSON として読めません' }]);

    const { parties } = switchParty(INITIAL_PARTIES, TEAM, 1);
    const raw = JSON.parse(serializeParties(parties));
    raw.parties[3] = { slots: 'x' };
    const partial = memoryStore({ [PARTIES_STORAGE_KEY]: JSON.stringify(raw) });
    const result = restoreSaves(partial, index, NOW, 'solo');
    expect(result.parties?.parties[0]?.slots[0]?.resourceId).toBe(10);
    expect(result.parties?.parties[3]).toBeNull();
    expect(listUnreadable(partial)).toMatchObject([
      { kind: 'parties', raw: JSON.stringify(raw), error: TEAM_SHAPE_ERROR, dropped: [3] },
    ]);
  });

  it('reports what it could not back up, so the screen does not save', () => {
    const store = memoryStore({ [STORAGE_KEY]: LEGACY, [PARTIES_STORAGE_KEY]: 'x' }, false);
    const result = restoreSaves(store, index, NOW, 'solo');
    expect(result.unsaved).toMatchObject([
      { kind: 'team', raw: LEGACY, key: null, savedAt: NOW },
      { kind: 'parties', raw: 'x', key: null, savedAt: NOW },
    ]);
  });
});

describe('backupUnreadable', () => {
  it('does not add the same save twice (StrictMode runs the restore twice)', () => {
    const store = memoryStore({ [STORAGE_KEY]: LEGACY });
    restoreSaves(store, index, NOW, 'solo');
    restoreSaves(store, index, NOW + 1, 'solo');
    expect(listUnreadable(store)).toHaveLength(1);
  });

  it(`keeps the newest ${MAX_UNREADABLE_PER_KIND} of each kind`, () => {
    const store = memoryStore();
    for (let i = 0; i < MAX_UNREADABLE_PER_KIND + 2; i++) {
      expect(backupUnreadable(store, { kind: 'team', raw: `t${i}`, error: 'e' }, NOW + i)).toBe(true);
    }
    backupUnreadable(store, { kind: 'parties', raw: 'p', error: 'e' }, NOW);
    const saves = listUnreadable(store);
    expect(saves.filter((s) => s.kind === 'team').map((s) => s.raw)).toEqual(['t2', 't3', 't4', 't5', 't6']);
    expect(saves.filter((s) => s.kind === 'parties')).toHaveLength(1);
  });

  it('lists a backup it cannot read as broken, and skips keys of unknown kinds', () => {
    const store = memoryStore({
      [`${UNREADABLE_KEY_PREFIX}team.${NOW}`]: 'not json',
      [`${UNREADABLE_KEY_PREFIX}other.${NOW}`]: '{}',
    });
    expect(listUnreadable(store)).toEqual([
      {
        kind: 'team',
        raw: 'not json',
        error: '退避の中身を読めません',
        key: `${UNREADABLE_KEY_PREFIX}team.${NOW}`,
        savedAt: NOW,
        broken: true,
      },
    ]);
    // 読めない退避があっても、新しい退避は別のキーに足す（消さない）
    expect(backupUnreadable(store, { kind: 'team', raw: 'not json', error: 'e' }, NOW + 1)).toBe(true);
    expect(listUnreadable(store)).toHaveLength(2);
  });
});

describe('backup keys', () => {
  it('does not overwrite a backup that has the same time, and makes room before writing', () => {
    const store = memoryStore();
    backupUnreadable(store, { kind: 'team', raw: 'a', error: 'e' }, NOW);
    backupUnreadable(store, { kind: 'team', raw: 'b', error: 'e' }, NOW);
    expect(listUnreadable(store).map((s) => [s.raw, s.savedAt])).toEqual([
      ['a', NOW],
      ['b', NOW + 1],
    ]);

    // 満杯（上限の件数の退避がある）でも、古いものを消してから書く
    let room = MAX_UNREADABLE_PER_KIND;
    const full = memoryStore();
    for (let i = 0; i < MAX_UNREADABLE_PER_KIND; i++)
      backupUnreadable(full, { kind: 'team', raw: `t${i}`, error: 'e' }, i);
    const quota: SaveStore = {
      ...full,
      write: (key, value) => full.keys(UNREADABLE_KEY_PREFIX).length < room && full.write(key, value),
    };
    expect(backupUnreadable(quota, { kind: 'team', raw: 'new', error: 'e' }, NOW)).toBe(true);
    expect(listUnreadable(full).map((s) => s.raw)).toEqual(['t1', 't2', 't3', 't4', 'new']);
    room = 0;
    expect(backupUnreadable(quota, { kind: 'team', raw: 'newer', error: 'e' }, NOW + 1)).toBe(false);
  });

  it('reads a time that a Date cannot hold as unknown', () => {
    const store = memoryStore({
      [`${UNREADABLE_KEY_PREFIX}team.9000000000000000`]: JSON.stringify({ raw: 'x', error: 'e' }),
    });
    const [save] = listUnreadable(store);
    expect(save?.savedAt).toBeNull();
    expect(unreadableMessage(save!)).toContain('以前に');
  });
});

describe('ユニオンレイドの保存（モードごとに別のキー）', () => {
  it('そのモードのキーだけを読み、読めない保存はそのモードの種類で退避する', () => {
    const union = initialParties('union');
    const store = memoryStore({
      [STORAGE_KEY]: 'x',
      [PARTIES_STORAGE_KEY]: 'x',
      [SAVE_SLOTS.union.team.key]: serializeTeamState(TEAM),
      [SAVE_SLOTS.union.parties.key]: serializeParties(union),
    });
    // ソロレイドの読めない保存は、ユニオンレイドを読むときには触らない
    expect(restoreSaves(store, index, NOW, 'union')).toEqual({ team: TEAM, parties: union, unsaved: [] });
    expect(listUnreadable(store)).toEqual([]);

    const broken = memoryStore({ [SAVE_SLOTS.union.team.key]: LEGACY, [SAVE_SLOTS.union.parties.key]: 'x' });
    expect(restoreSaves(broken, index, NOW, 'union')).toEqual({ team: null, parties: null, unsaved: [] });
    expect(listUnreadable(broken).map((s) => s.kind)).toEqual(['unionTeam', 'unionParties']);
    expect(restoreSaves(broken, index, NOW, 'solo')).toEqual({ team: null, parties: null, unsaved: [] });
  });

  it('ソロレイドの保存のキーと退避の種類は、モードを足す前のまま', () => {
    expect(SAVE_SLOTS.solo).toEqual({
      team: { key: 'nikke-calc.team.v1', kind: 'team' },
      parties: { key: 'nikke-calc.parties.v1', kind: 'parties' },
    });
  });

  it('知らせの文とファイルの名前に、モードが分かるものを入れる', () => {
    const save = { kind: 'unionTeam', raw: LEGACY, error: 'e', key: 'k', savedAt: NOW } as const;
    expect(unreadableMessage(save)).toBe(
      '2026-11-09 12:34 に、ブラウザに保存したユニオンレイドの編成を読めなかったので、選んでいた編成と共通の設定（敵・コンソールなど）を初期値に戻しました。',
    );
    expect(unreadableMessage({ ...save, kind: 'unionParties', dropped: [1] })).toBe(
      '2026-11-09 12:34 に、ブラウザに保存したユニオンレイドの編成02 を読めなかったので、空にしました。',
    );
    expect(unreadableFileName(save)).toBe('nikke-calc-unreadable-unionTeam-20261109-1234.json');
  });
});

describe('開いていないモードの保存してある組（育成状況の変更を入れる）', () => {
  const union = initialParties('union');
  const unionSaves = {
    [SAVE_SLOTS.union.team.key]: serializeTeamState(TEAM),
    [SAVE_SLOTS.union.parties.key]: serializeParties(union),
  };
  const withLevel: PartiesEdit = (team, parties) => ({ team: { ...team, synchroLevel: 321 }, parties });

  it('ほかのモードの組だけを読む。保存の無いモードは入れない', () => {
    const store = memoryStore({ [STORAGE_KEY]: serializeTeamState(TEAM), ...unionSaves });
    expect(otherModeSaves(store, index, 'solo')).toEqual([{ team: TEAM, parties: union }]);
    // 一覧の保存が無ければ、初めの一覧として読む
    expect(otherModeSaves(store, index, 'union')).toEqual([{ team: TEAM, parties: INITIAL_PARTIES }]);
    expect(otherModeSaves(memoryStore(), index, 'solo')).toEqual([]);
  });

  it('変わったものだけを書き戻し、いまのモードの保存には触らない', () => {
    const store = memoryStore({ [STORAGE_KEY]: 'solo', ...unionSaves });
    editOtherModeSaves(store, index, 'solo', withLevel);
    expect(JSON.parse(store.data.get(SAVE_SLOTS.union.team.key)!).synchroLevel).toBe(321);
    expect(store.data.get(SAVE_SLOTS.union.parties.key)).toBe(unionSaves[SAVE_SLOTS.union.parties.key]);
    expect(store.data.get(STORAGE_KEY)).toBe('solo');
  });

  it('敵のデータを持たずに書き直しても、開いていないモードのボスはそのまま残る', () => {
    const boss = { id: 'union-hard-sinister', values: { defence: 11607, element: 'Water' as const, hasCore: true } };
    const team = teamReducer(TEAM, { type: 'selectBoss', boss });
    const { parties } = switchParty(union, team, 1);
    const store = memoryStore({
      [SAVE_SLOTS.union.team.key]: serializeTeamState(team),
      [SAVE_SLOTS.union.parties.key]: serializeParties(parties),
    });
    editOtherModeSaves(store, index, 'solo', withLevel);
    const saved = JSON.parse(store.data.get(SAVE_SLOTS.union.team.key)!);
    expect(saved).toMatchObject({ synchroLevel: 321, enemyKind: 'boss', enemyBoss: boss });
    expect(JSON.parse(store.data.get(SAVE_SLOTS.union.parties.key)!).parties[0]).toMatchObject({
      enemyKind: 'boss',
      enemyBoss: boss,
    });
  });

  it('読めない所のある保存には触らない（そのモードを開いたときに退避する）', () => {
    const raw = JSON.parse(serializeParties(switchParty(union, TEAM, 1).parties));
    raw.parties[0] = { slots: 'x' };
    for (const broken of [
      { ...unionSaves, [SAVE_SLOTS.union.team.key]: LEGACY },
      { ...unionSaves, [SAVE_SLOTS.union.parties.key]: 'x' },
      { ...unionSaves, [SAVE_SLOTS.union.parties.key]: JSON.stringify(raw) },
    ]) {
      const store = memoryStore(broken);
      expect(otherModeSaves(store, index, 'solo')).toEqual([]);
      editOtherModeSaves(store, index, 'solo', withLevel);
      expect(Object.fromEntries(store.data)).toEqual(broken);
    }
  });
});

describe('the notice', () => {
  const save = { kind: 'team', raw: LEGACY, error: 'e', key: 'k', savedAt: NOW } as const;

  it('says what was reset, in JST', () => {
    expect(unreadableMessage(save)).toBe(
      '2026-11-09 12:34 に、ブラウザに保存した編成を読めなかったので、選んでいた編成と共通の設定（敵・コンソールなど）を初期値に戻しました。',
    );
    expect(unreadableMessage({ ...save, kind: 'parties' })).toBe(
      '2026-11-09 12:34 に、ブラウザに保存した編成の一覧を読めなかったので、選んでいる編成のほかを空にしました。',
    );
    expect(unreadableMessage({ ...save, kind: 'parties', dropped: [2, 4] })).toBe(
      '2026-11-09 12:34 に、ブラウザに保存した編成03・編成05 を読めなかったので、空にしました。',
    );
    expect(unreadableMessage({ ...save, savedAt: null, broken: true })).toBe(
      '以前に退避した、読めなかった編成の保存の中身を読めません（壊れています）。',
    );
  });

  it('names the exported file by kind and JST time', () => {
    expect(unreadableFileName(save)).toBe('nikke-calc-unreadable-team-20261109-1234.json');
    expect(unreadableFileName({ ...save, kind: 'parties', savedAt: null })).toBe(
      'nikke-calc-unreadable-parties-unknown.json',
    );
  });
});
