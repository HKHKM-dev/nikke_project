// 1 スロットのニケの詳細設定と育成の入力（モダン UI の育成・設定の窓と、クラシックとコックピットの育成の欄の中身）
import type { BuildMasters, CharacterData } from '@nikke/core';
import type { Dispatch } from 'react';
import { growthFieldsActions, type SlotState, type TeamAction } from '../team.ts';
import { GrowthEditor, type ShownGrowth } from './GrowthEditor.tsx';
import { SlotOptions } from './SlotOptions.tsx';

export type SlotBuildFieldsProps = {
  slotIndex: number;
  slot: SlotState;
  character: CharacterData;
  fixedSpec: boolean;
  /** 計算に使う育成（スペック固定なら固定の値。inputView.ts） */
  shown: ShownGrowth;
  masters: BuildMasters | null;
  mastersError: string | null;
  usesHpRatio: boolean;
  /** 「バーストしない」を欄の外に置く表示（クラシックは下の操作の欄） */
  noBurstElsewhere?: boolean;
  dispatch: Dispatch<TeamAction>;
};

export function SlotBuildFields({
  slotIndex,
  slot,
  character,
  fixedSpec,
  shown,
  masters,
  mastersError,
  usesHpRatio,
  noBurstElsewhere = false,
  dispatch,
}: SlotBuildFieldsProps) {
  return (
    <>
      {(!noBurstElsewhere || usesHpRatio) && (
        <fieldset className="popover-group">
          <legend>スロット詳細設定</legend>
          <SlotOptions
            slotIndex={slotIndex}
            slot={slot}
            usesHpRatio={usesHpRatio}
            hideNoBurst={noBurstElsewhere}
            dispatch={dispatch}
          />
        </fieldset>
      )}

      <GrowthEditor
        character={character}
        fields={slot}
        shown={shown}
        masters={masters}
        mastersError={mastersError}
        disabled={fixedSpec}
        onChange={(fields) => growthFieldsActions(slotIndex, fields).forEach(dispatch)}
      />
    </>
  );
}
