// 右上の設定の「最適編成計算」の欄（SettingsMenu.tsx）: 高速モードと、候補にするニケの
// スキルレベルの合計（育成状況があるとき。plan/design-optimal-party-trained-candidates.md 6 節）と、候補から除くニケ
// （plan/design-optimal-party-build-stage2.md 2.2 節）。設定は optimalSettings.ts が持つ
import type { CharacterIndexEntry } from '@nikke/core';
import { useId, useMemo } from 'react';
import { NikkePickList } from './NikkePickList.tsx';
import {
  getOptimalSettings,
  setOptimalExcluded,
  setOptimalFastMode,
  setOptimalSkillTotal,
  useOptimalSettings,
} from '../optimalSettings.ts';
import { MIN_SKILL_TOTAL_RANGE } from '../optimalParty.ts';

/** 候補のスキルレベルの合計の選択肢（範囲の全部） */
const SKILL_TOTAL_CHOICES = Array.from(
  { length: MIN_SKILL_TOTAL_RANGE.max - MIN_SKILL_TOTAL_RANGE.min + 1 },
  (_, i) => MIN_SKILL_TOTAL_RANGE.min + i,
);

type Props = {
  /** ニケの一覧（候補から除くニケの名前と、足す選択欄。読み込みの前は null） */
  index: readonly CharacterIndexEntry[] | null;
};

const NO_ENTRIES: readonly CharacterIndexEntry[] = [];
const addExcluded = (id: number) => setOptimalExcluded([...getOptimalSettings().excluded, id]);
const removeExcluded = (id: number) =>
  setOptimalExcluded([...getOptimalSettings().excluded].filter((other) => other !== id));

export function OptimalPartySettings({ index }: Props) {
  const { minSkillTotal, excluded, fastMode } = useOptimalSettings();
  const fastHint = useId();
  const excludedIds = useMemo(() => [...excluded], [excluded]);
  return (
    <fieldset className="popover-group">
      <legend>最適編成計算</legend>
      <label className="popover-option">
        <input
          type="checkbox"
          aria-describedby={fastHint}
          checked={fastMode}
          onChange={(e) => setOptimalFastMode(e.currentTarget.checked)}
        />
        <span>高速モード</span>
      </label>
      <small id={fastHint}>
        仕上げの再探索を省きます。
        <br />
        合計ダメージが低くなることがあります。
      </small>
      <label className="popover-option">
        <span>候補のスキルレベルの合計</span>
        <select value={minSkillTotal} onChange={(e) => setOptimalSkillTotal(Number(e.currentTarget.value))}>
          {SKILL_TOTAL_CHOICES.map((v) => (
            <option key={v} value={v}>
              {v} 以上
            </option>
          ))}
        </select>
      </label>
      <NikkePickList
        label="候補から除くニケ"
        ids={excludedIds}
        choices={index ?? NO_ENTRIES}
        index={index ?? NO_ENTRIES}
        onAdd={addExcluded}
        onRemove={removeExcluded}
      />
    </fieldset>
  );
}
