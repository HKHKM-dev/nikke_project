// 右上の設定の「最適編成計算」の欄（SettingsMenu.tsx）: 候補にするニケの決まり（plan/design-optimal-candidate-rating.md 6 節）。
// 設定は optimalSettings.ts が持つ
import type { CharacterIndexEntry } from '@nikke/core';
import { useMemo } from 'react';
import { FavoriteButtons } from './modern/FavoriteBadge.tsx';
import { NikkePickList } from './NikkePickList.tsx';
import {
  getOptimalSettings,
  setOptimalExcluded,
  setOptimalFlag,
  setOptimalSkillTotal,
  toggleOptimalFavoriteMark,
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
  const { minSkillTotal, excluded, ssrOnly, overloadedOnly, favoriteMarks } = useOptimalSettings();
  const excludedIds = useMemo(() => [...excluded], [excluded]);
  return (
    <fieldset className="popover-group">
      <legend>最適編成計算</legend>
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
      <p className="debug-tool-note">届かないニケも、組んでみて上位に入れば候補になります。</p>
      <label className="popover-option">
        <input type="checkbox" checked={ssrOnly} onChange={(e) => setOptimalFlag('ssrOnly', e.currentTarget.checked)} />
        <span>R・SR を外す</span>
      </label>
      <label className="popover-option">
        <input
          type="checkbox"
          checked={overloadedOnly}
          onChange={(e) => setOptimalFlag('overloadedOnly', e.currentTarget.checked)}
        />
        <span>オーバーロード装備の無いニケを外す</span>
      </label>
      <div className="popover-option" role="group" aria-label="お気に入りだけにする">
        <span>お気に入りだけ</span>
        <span className="slot-build-favorites">
          <FavoriteButtons
            marks={favoriteMarks}
            onToggle={toggleOptimalFavoriteMark}
            buttonClassName="slot-build-favorite-button"
          />
        </span>
      </div>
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
