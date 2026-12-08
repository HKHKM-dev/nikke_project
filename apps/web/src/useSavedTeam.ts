// キャラ一覧の読み込みと、保存した編成の組（選んでいる編成と、ほかの編成。モードごと）の復元・保存・モードの切り替え。
// 読めなかった保存の退避と知らせ（savedTeams.ts。plan/design-unreadable-team-save.md）もここで回す
import { loadCharacterIndex, type CharacterIndexEntry } from '@nikke/core';
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  RAID_MODE_STORAGE_KEY,
  enterRaidMode,
  parseRaidMode,
  serializeParties,
  type PartiesChange,
  type PartiesEdit,
  type PartiesState,
  type RaidMode,
} from './parties.ts';
import { SAVE_SLOTS, editOtherModeSaves, otherModeSaves } from './savedTeams.ts';
import { BROWSER_STORE, readStorage, writeStorage } from './storage.ts';
import { serializeTeamState, type TeamAction, type TeamState } from './team.ts';
import { useUnreadableSaves } from './useUnreadableSaves.ts';

type Params = {
  baseUrl: string;
  team: TeamState;
  dispatch: Dispatch<TeamAction>;
  parties: PartiesState;
  /** useState の setter（参照が変わらないものを渡す。読み込みの effect の deps に入る） */
  setParties: Dispatch<SetStateAction<PartiesState>>;
};

export function useSavedTeam({ baseUrl, team, dispatch, parties, setParties }: Params) {
  const [index, setIndex] = useState<CharacterIndexEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // 保存済みの編成を復元し終えるまでは保存しない（初期値で上書きしないため）。いまのモードの、読めなかった保存を退避できなかった
  // ときも保存しない
  const [restored, setRestored] = useState(false);
  const { controls: unreadableControls, restore } = useUnreadableSaves();

  /**
   * モード mode の組を保存から読んで、画面に入れる（編成と一覧を同じ更新で入れ替える）。読めなかった保存は、ここで同期して退避する
   * （下の保存の effect が上書きする前に）。退避できなかったものがあれば、そのモードの間は保存しない
   */
  const enter = useCallback(
    (characters: readonly CharacterIndexEntry[], mode: RaidMode, growthFrom: TeamState | null) => {
      const saved = restore(characters, mode);
      const next = enterRaidMode(mode, saved, growthFrom);
      dispatch({ type: 'replace', state: next.team });
      setParties(next.parties);
      setRestored(saved.unsaved.length === 0);
    },
    [restore, dispatch, setParties],
  );

  useEffect(() => {
    // StrictMode で 2 回走るので、片付けた後の結果は捨てる（読めなかった保存の退避も 1 回だけ）
    let cancelled = false;
    loadCharacterIndex({ baseUrl })
      .then((i) => {
        if (cancelled) return;
        setIndex(i.characters);
        // 前に選んでいたモードの組を読む
        enter(i.characters, parseRaidMode(readStorage(RAID_MODE_STORAGE_KEY)), null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [enter, baseUrl]);

  // モードごとに別のキーに保存する（savedTeams.ts の SAVE_SLOTS）
  const slots = SAVE_SLOTS[parties.mode];
  useEffect(() => {
    if (restored) writeStorage(slots.team.key, serializeTeamState(team));
  }, [team, restored, slots]);
  // ほかの編成は切り替えたときだけ変わる（選んでいる編成は上のキー）
  useEffect(() => {
    if (restored) writeStorage(slots.parties.key, serializeParties(parties));
  }, [parties, restored, slots]);

  /**
   * モードを切り替える。いまの組は上の effect が保存してあるので、切り替え先の組を保存から読んで画面に入れる。
   * 共通育成は、いまの値を持っていく
   */
  const selectRaidMode = (mode: RaidMode) => {
    if (index === null || mode === parties.mode) return;
    enter(index, mode, team);
    writeStorage(RAID_MODE_STORAGE_KEY, mode);
  };

  // 開いていないモードの保存してある組（savedTeams.ts）。育成状況の変更（アカウントの値で、モードで変わらない）を、そちらにも入れる
  const mode = parties.mode;
  const otherModeTeams = useCallback(
    (): PartiesChange[] => (index === null ? [] : otherModeSaves(BROWSER_STORE, index, mode).map((s) => s.saved)),
    [index, mode],
  );
  const editOtherModes = useCallback(
    (edit: PartiesEdit) => {
      if (index !== null) editOtherModeSaves(BROWSER_STORE, index, mode, edit);
    },
    [index, mode],
  );

  return { index, loadError, unreadableControls, selectRaidMode, otherModeTeams, editOtherModes };
}
