// クラシックの操作バー（表の下。plan/design-classic-layout.md 4.2 節）: 選んでいるマスのニケへの操作と、選んでいる編成のバースト順、編成を空にするボタン
import type { CharacterIndexEntry } from '@nikke/core';
import type { Dispatch, ReactNode, Ref } from 'react';
import { partyNumber } from '../../parties.ts';
import type { SlotState, TeamAction } from '../../team.ts';
import { InertButton } from '../InertButton.tsx';
import { inertControlProps } from '../inertControl.ts';
import { NikkeName } from './NikkeName.tsx';

type Props = {
  ref: Ref<HTMLElement>;
  party: number;
  slotIndex: number;
  slot: SlotState;
  character: CharacterIndexEntry | undefined;
  controlled: boolean;
  /** 入れ替える相手のマスを待っている */
  swapping: boolean;
  onSwap: () => void;
  onClear: () => void;
  /** 直前の「置く・外す・入れ替え・空にする」を戻す（戻せないときは null） */
  onUndo: (() => void) | null;
  /** バースト順のボタン */
  burstOrder: ReactNode;
  /** 編成を空にするボタン */
  clearParties: ReactNode;
  dispatch: Dispatch<TeamAction>;
};

export function SlotActionBar({
  ref,
  party,
  slotIndex,
  slot,
  character,
  controlled,
  swapping,
  onSwap,
  onClear,
  onUndo,
  burstOrder,
  clearParties,
  dispatch,
}: Props) {
  // 空きのマスでも操作は消さず、押せない形で残す（「外す」を押した後に、フォーカスを失わない）
  const empty = slot.resourceId === null;
  const controlFixed = empty || controlled;
  return (
    <section ref={ref} className="classic-bar" aria-label="選んでいるマス">
      <span className="classic-bar-place">
        編成 {partyNumber(party)} / S{slotIndex + 1}
      </span>
      <h2>{character ? <NikkeName name={character.name.ja} /> : '空き'}</h2>
      <span role="status">{swapping && '相手のマスを押してください'}</span>
      <div className="classic-bar-actions">
        <label className="classic-check">
          <input
            type="checkbox"
            checked={!empty && controlled}
            {...inertControlProps(controlFixed)}
            onChange={() => !controlFixed && dispatch({ type: 'setControlledSlot', index: slotIndex })}
          />
          操作キャラ
        </label>
        <label className="classic-check">
          <input
            type="checkbox"
            checked={!empty && slot.noBurst}
            {...inertControlProps(empty)}
            onChange={() => !empty && dispatch({ type: 'setNoBurst', index: slotIndex, noBurst: !slot.noBurst })}
          />
          バーストしない
        </label>
        <InertButton enabled={!empty || swapping} onPress={onSwap}>
          {swapping ? 'やめる' : '入れ替え'}
        </InertButton>
        <InertButton enabled={!empty} onPress={onClear}>
          外す
        </InertButton>
        {burstOrder}
        {clearParties}
        <InertButton enabled={onUndo !== null} onPress={() => onUndo?.()}>
          元に戻す
        </InertButton>
      </div>
    </section>
  );
}
