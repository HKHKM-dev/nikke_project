// コックピットの右の欄: 選んでいるスロットの「育成」と、選んでいる編成の「分析」（貢献度）。
// 育成の欄は描き直すたびに攻撃力を計算するので、memo にしてドラッグの始めと終わりに描き直さない（渡すのは、変わらない値だけにする）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry } from '@nikke/core';
import { memo, useContext, type Dispatch } from 'react';
import { favoriteMarksOf, FavoritesContext, type FavoriteMark } from '../../favorites.ts';
import { formatDamage } from '../../format.ts';
import type { InputSlot, SlotResultView } from '../../inputView.ts';
import { partyLabel } from '../../parties.ts';
import { rosterGrowthOf } from '../../roster.ts';
import {
  growthFieldsActions,
  type ManualConditionFields,
  type SlotGrowthFields,
  type SlotState,
  type TeamAction,
} from '../../team.ts';
import { InertButton } from '../InertButton.tsx';
import { RosterRevertButton } from '../RosterRevertButton.tsx';
import { SlotBuildFields } from '../SlotBuildFields.tsx';
import { CharacterVisual } from '../modern/CharacterVisual.tsx';
import { FavoriteButtons } from '../modern/FavoriteBadge.tsx';
import { contributions } from './contribution.ts';
import { DamageBar } from './PartyRow.tsx';

type GrowthProps = {
  partyIndex: number;
  slotIndex: number;
  slot: SlotState;
  /** 一覧の項目（空のスロットは undefined） */
  character: CharacterIndexEntry | undefined;
  /** ニケのデータを読めなかった訳 */
  error: string | undefined;
  shown: InputSlot;
  controlled: boolean;
  fixedSpec: boolean;
  masters: BuildMasters | null;
  mastersError: string | null;
  manualCondition: ManualConditionFields;
  roster: BuildSnapshot | null;
  onToggleFavorite: (resourceId: number, mark: FavoriteMark) => void;
  dispatch: Dispatch<TeamAction>;
};

export const GrowthPane = memo(function GrowthPane({
  partyIndex,
  slotIndex,
  slot,
  character,
  error,
  shown,
  controlled,
  fixedSpec,
  masters,
  mastersError,
  manualCondition,
  roster,
  onToggleFavorite,
  dispatch,
}: GrowthProps) {
  const favorites = useContext(FavoritesContext);
  const place = `${partyLabel(partyIndex)}・スロット ${slotIndex + 1}`;
  const controlButton = (
    <InertButton
      enabled={!controlled}
      pressed={controlled}
      onPress={() => dispatch({ type: 'setControlledSlot', index: slotIndex })}
    >
      {controlled ? '操作中' : '操作キャラにする'}
    </InertButton>
  );
  if (!character) {
    return (
      <div className="cockpit-growth-empty">
        <h2>スロットが空です</h2>
        <p>{place}</p>
        <p>一覧からニケを選ぶと、ここで育成を変えられます。</p>
        {controlButton}
      </div>
    );
  }
  const { resourceId } = character;
  const revert = (growth: SlotGrowthFields) => growthFieldsActions(slotIndex, growth).forEach(dispatch);
  return (
    <>
      <div className="cockpit-growth-header">
        <CharacterVisual character={character} size="compact" badges={false} />
        <div>
          <h2>{character.name.ja}</h2>
          <p>{place}</p>
          <span className="slot-build-favorites" role="group" aria-label="お気に入り">
            <FavoriteButtons
              marks={favoriteMarksOf(favorites, resourceId)}
              onToggle={(mark) => onToggleFavorite(resourceId, mark)}
              buttonClassName="slot-build-favorite-button"
            />
          </span>
        </div>
      </div>
      <div className="button-row">
        <button
          type="button"
          className="advanced-settings-button"
          onClick={() => dispatch({ type: 'clearSlot', index: slotIndex })}
        >
          外す
        </button>
        {controlButton}
        <RosterRevertButton
          fields={slot}
          rosterGrowth={rosterGrowthOf(roster, resourceId)}
          fixedSpec={fixedSpec}
          onRevert={revert}
        />
      </div>
      {shown.character ? (
        <SlotBuildFields
          // ニケが替わったら、入力の途中の値を持ち越さない
          key={`${partyIndex}-${slotIndex}-${resourceId}`}
          slotIndex={slotIndex}
          slot={slot}
          character={shown.character}
          fixedSpec={fixedSpec}
          shown={shown}
          masters={masters}
          mastersError={mastersError}
          usesHpRatio={shown.usesHpRatio}
          manualCondition={manualCondition}
          dispatch={dispatch}
        />
      ) : (
        <p className={error === undefined ? 'hint' : 'error'}>{error ?? '読み込み中…'}</p>
      )}
    </>
  );
});

export function ContributionPane({
  partyIndex,
  members,
  results,
  selected,
  onSelectSlot,
}: {
  partyIndex: number;
  members: readonly (CharacterIndexEntry | undefined)[];
  results: readonly (SlotResultView | null)[];
  selected: number;
  onSelectSlot: (index: number) => void;
}) {
  const rows = contributions(
    members.flatMap((m, slotIndex) =>
      m ? [{ slotIndex, damage: results[slotIndex]?.result.totalDamage ?? null }] : [],
    ),
  );
  const top = rows[0]?.damage ?? 0;
  return (
    <>
      <h2>{partyLabel(partyIndex)}の貢献度</h2>
      {rows.length === 0 && <p>編成にニケがいません。</p>}
      <ol className="cockpit-contributions">
        {rows.map(({ slotIndex, damage, share }, rank) => {
          const character = members[slotIndex]!;
          return (
            <li key={slotIndex}>
              <button type="button" aria-pressed={slotIndex === selected} onClick={() => onSelectSlot(slotIndex)}>
                <span className="cockpit-number">{rank + 1}</span>
                <CharacterVisual character={character} size="compact" badges={false} />
                <span className="cockpit-contribution-text">
                  <span>{character.name.ja}</span>
                  <DamageBar ratio={top > 0 ? (damage ?? 0) / top : 0} />
                  <span data-computing={results[slotIndex]?.stale ?? false}>{formatDamage(damage)}</span>
                </span>
                <span className="cockpit-number">{share === null ? '—' : `${(share * 100).toFixed(1)}%`}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}
