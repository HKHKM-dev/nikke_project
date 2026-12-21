// 読めなかった編成の保存の退避（savedTeams.ts。plan/design-unreadable-team-save.md 5 節）を、画面の上の知らせに出す状態
import type { CharacterIndexEntry } from '@nikke/core';
import { useCallback, useState } from 'react';
import { downloadText } from './download.ts';
import {
  listUnreadable,
  restoreSaves,
  unreadableFileName,
  type RestoredSaves,
  type UnreadableSave,
} from './savedTeams.ts';
import { RAID_MODES, type RaidMode } from './parties.ts';
import { BROWSER_STORE, type SaveStore } from './storage.ts';

export type UnreadableControls = {
  /** 退避した保存（古い順）と、退避を書けなかったもの */
  saves: UnreadableSave[];
  exportSave: (save: UnreadableSave) => void;
  /** 退避を消す（確かめは知らせの欄がする） */
  remove: (key: string) => void;
};

export function useUnreadableSaves(store: SaveStore = BROWSER_STORE): {
  controls: UnreadableControls;
  /** 全部のモードの保存の復元（restoreSaves。起動時）。退避を読み直し、書けなかったものを覚える */
  restore: (index: readonly CharacterIndexEntry[]) => Record<RaidMode, RestoredSaves>;
} {
  const [stored, setStored] = useState(() => listUnreadable(store));
  const [unsaved, setUnsaved] = useState<UnreadableSave[]>([]);

  const restore = useCallback(
    (index: readonly CharacterIndexEntry[]) => {
      const now = Date.now();
      const result = Object.fromEntries(
        RAID_MODES.map((mode) => [mode, restoreSaves(store, index, now, mode)]),
      ) as Record<RaidMode, RestoredSaves>;
      setStored(listUnreadable(store));
      setUnsaved(RAID_MODES.flatMap((mode) => result[mode].unsaved));
      return result;
    },
    [store],
  );

  return {
    controls: {
      saves: [...stored, ...unsaved],
      exportSave: (save) => downloadText(unreadableFileName(save), save.raw),
      remove: (key) => {
        store.remove(key);
        // 消せなかったとき（removeStorage は失敗を飲み込む）に知らせから消えて見えないよう、読み直す
        setStored(listUnreadable(store));
      },
    },
    restore,
  };
}
