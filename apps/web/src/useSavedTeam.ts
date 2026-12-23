// キャラ一覧の読み込みと、保存した編成の組（選んでいる編成と、ほかの編成。モードごと）の復元・保存・モードの切り替え。
// 起動時に全部のモードの組を読み、開いていないモードの組もここの状態に持つ（plan/design-union-raid.md 11.4 節の 7）。
// 読めなかった保存の退避と知らせ（savedTeams.ts。plan/design-unreadable-team-save.md）もここで回す
import { loadCharacterIndex, type CharacterIndexEntry } from '@nikke/core';
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  RAID_MODES,
  RAID_MODE_STORAGE_KEY,
  enterRaidMode,
  parseRaidMode,
  serializeParties,
  type PartiesChange,
  type PartiesEdit,
  type PartiesState,
  type RaidMode,
} from './parties.ts';
import { SAVE_SLOTS } from './savedTeams.ts';
import { readStorage, writeStorage } from './storage.ts';
import { serializeTeamState, type TeamAction, type TeamState } from './team.ts';
import { useUnreadableSaves } from './useUnreadableSaves.ts';

/** 開いていないモードの組。saving は、そのモードの読めなかった保存を退避できて、保存してよいか */
type HeldSet = PartiesChange & { saving: boolean };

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
  // shortcut: ほかのタブが保存した組は読み直さない（後から書いたほうが残る）。タブどうしを同期するなら storage イベントで読み直す
  const [held, setHeld] = useState<Partial<Record<RaidMode, HeldSet>>>({});

  /** 組を画面に入れる（編成と一覧を同じ更新で入れ替える） */
  const show = useCallback(
    (set: HeldSet) => {
      dispatch({ type: 'replace', state: set.team });
      setParties(set.parties);
      setRestored(set.saving);
    },
    [dispatch, setParties],
  );

  useEffect(() => {
    // StrictMode で 2 回走るので、片付けた後の結果は捨てる（読めなかった保存の退避も 1 回だけ）
    let cancelled = false;
    loadCharacterIndex({ baseUrl })
      .then((i) => {
        if (cancelled) return;
        setIndex(i.characters);
        // 全部のモードの組を読む。読めなかった保存は、ここで同期して退避する（下の保存の effect が上書きする前に）。
        // 退避できなかったものがあれば、そのモードは保存しない
        const saved = restore(i.characters);
        const sets = Object.fromEntries(
          RAID_MODES.map((mode) => [
            mode,
            { ...enterRaidMode(mode, saved[mode], null), saving: saved[mode].unsaved.length === 0 },
          ]),
        ) as Record<RaidMode, HeldSet>;
        // 前に選んでいたモードの組を画面に入れる
        const { [parseRaidMode(readStorage(RAID_MODE_STORAGE_KEY))]: active, ...others } = sets;
        // 開いていないモードも、読んだ組で保存し直す（読めない文字列を残すと、退避を消しても、次の起動でまた退避する）
        for (const { team, parties, saving } of Object.values<HeldSet>(others)) {
          if (!saving) continue;
          writeStorage(SAVE_SLOTS[parties.mode].team.key, serializeTeamState(team));
          writeStorage(SAVE_SLOTS[parties.mode].parties.key, serializeParties(parties));
        }
        setHeld(others);
        show(active);
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [restore, show, baseUrl]);

  // モードごとに別のキーに保存する（savedTeams.ts の SAVE_SLOTS）
  const slots = SAVE_SLOTS[parties.mode];
  useEffect(() => {
    if (restored) writeStorage(slots.team.key, serializeTeamState(team));
  }, [team, restored, slots]);
  // ほかの編成は切り替えたときだけ変わる（選んでいる編成は上のキー）
  useEffect(() => {
    if (restored) writeStorage(slots.parties.key, serializeParties(parties));
  }, [parties, restored, slots]);

  /** モードを切り替える。いまの組と切り替え先の組を入れ替える（いまの組は上の effect が保存してある）。共通育成は、いまの値を持っていく */
  const selectRaidMode = (mode: RaidMode) => {
    const { [mode]: target, ...rest } = held;
    if (target === undefined) return;
    setHeld({ ...rest, [parties.mode]: { team, parties, saving: restored } });
    show({ ...enterRaidMode(mode, target, team), saving: target.saving });
    writeStorage(RAID_MODE_STORAGE_KEY, mode);
  };

  // 開いていないモードの組。育成状況の変更（アカウントの値で、モードで変わらない）を、そちらにも入れ、変わった所を保存する
  const otherModeTeams = (): PartiesChange[] => Object.values(held).map(({ team, parties }) => ({ team, parties }));
  const editOtherModes = (edit: PartiesEdit) => {
    const next: Partial<Record<RaidMode, HeldSet>> = {};
    for (const set of Object.values(held)) {
      const { team: t, parties: p } = edit(set.team, set.parties);
      const slots = SAVE_SLOTS[p.mode];
      if (set.saving && t !== set.team) writeStorage(slots.team.key, serializeTeamState(t));
      if (set.saving && p !== set.parties) writeStorage(slots.parties.key, serializeParties(p));
      next[p.mode] = { team: t, parties: p, saving: set.saving };
    }
    setHeld(next);
  };

  return { index, loadError, unreadableControls, selectRaidMode, otherModeTeams, editOtherModes };
}
