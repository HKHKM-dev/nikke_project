// クラシックのニケ一覧（左の欄。plan/design-classic-layout.md 4.1・4.2 節）: 名前の検索・絞り込み・並べ替えと、文字だけの一覧。
// 編成にいるニケには、編成の番号のバッジを付ける。マスのニケを一覧に落とすと、外す
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { CharacterIndexEntry } from '@nikke/core';
import { useMemo, useState, type KeyboardEvent } from 'react';
import {
  LIST_DIRECTION_LABEL,
  LIST_DIRECTION_MARK,
  LIST_ORDERS,
  LIST_ORDER_LABEL,
  listOrderLabel,
} from '../../listOrder.ts';
import { partyNumber, type PartySlotRef } from '../../parties.ts';
import { applyTrayFilter, EMPTY_TRAY_FILTER } from '../../trayFilter.ts';
import type { ListOrderControls } from '../../useListOrder.ts';
import { ClassicBurstFilter, ClassicFilter } from '../ClassicFilter.tsx';
import { ListOrderSettings } from '../ListOrderSettings.tsx';
import { activeDragData, type ActiveDragData, type OverDragData } from '../modern/dropIntent.ts';
import { Popover } from '../Popover.tsx';
import { useCharacterFilter } from '../useCharacterFilter.ts';
import { NikkeName } from './NikkeName.tsx';
import { STEP_TEXT } from './PartyBoard.tsx';

type Props = {
  /** 並べたキャラの一覧（App が名前順か戦闘力順などに並べる。listOrder.ts） */
  index: readonly CharacterIndexEntry[];
  /** 編成にいるニケのスロット */
  located: ReadonlyMap<number, PartySlotRef>;
  /** すべてのスキルに未実装が無いキャラ。ほかのキャラの名前に「（未）」を付ける。読み込み前は null（付けない） */
  fullySupported: ReadonlySet<number> | null;
  listOrder: ListOrderControls;
  /** 編成にいるニケも置ける（parties.ts の RAID_MODE_DEFS の sameNikke） */
  sameNikke: boolean;
  onPress: (resourceId: number) => void;
};

export function NikkeList({ index, located, fullySupported, listOrder, sameNikke, onPress }: Props) {
  const { filtering: _filtering, filtered, ...filter } = useCharacterFilter(index);
  const { isOver, active, setNodeRef } = useDroppable({
    id: 'tray-drop',
    data: { type: 'tray' } satisfies OverDragData,
  });
  const returning = isOver && activeDragData(active?.data.current)?.type === 'party-character';
  const [name, setName] = useState('');
  const [unplacedOnly, setUnplacedOnly] = useState(false);
  const shown = useMemo(
    () =>
      applyTrayFilter(filtered, { ...EMPTY_TRAY_FILTER, name }, null).filter(
        (c) => !unplacedOnly || !located.has(c.resourceId),
      ),
    [filtered, name, unplacedOnly, located],
  );
  // 名前を打って Enter: 先頭の、置けるニケを置く
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 日本語の変換を確定する Enter（Safari は isComposing が偽で、keyCode が 229）と、押し続けたときの繰り返しでは置かない
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat || name.trim() === '') return;
    const first = shown.find((c) => sameNikke || !located.has(c.resourceId));
    if (first === undefined) return;
    onPress(first.resourceId);
    e.currentTarget.select();
  };
  return (
    <>
      <div className="classic-list-tools">
        <input
          type="search"
          className="classic-list-search"
          aria-label="ニケの名前で探す"
          placeholder="名前で探す"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={onSearchKeyDown}
        />
        <ClassicBurstFilter {...filter} />
        <label className="classic-check">
          <input type="checkbox" checked={unplacedOnly} onChange={(e) => setUnplacedOnly(e.target.checked)} />
          未配置のみ
        </label>
        <ClassicFilter {...filter} />
        {/* 並べ替えのボタンと昇順・降順の三角のボタンは、くっつけて 1 つの枠にする（styles.css の .char-tray-sort-group）。三角は押すたびに昇順・降順を入れ替える */}
        <div className="char-tray-sort-group">
          <Popover
            button={
              // 全部の並びの名前を同じ所に重ね、いまの並びだけを見せる（ボタンの幅を一番長い名前に合わせ、切り替えても変えない）
              <span className="char-tray-sort-label">
                {LIST_ORDERS.map((o) => (
                  <span key={o} className={o === listOrder.order ? 'char-tray-sort-current' : undefined}>
                    {LIST_ORDER_LABEL[o]}
                  </span>
                ))}
              </span>
            }
            buttonClassName="classic-list-order-button"
            label={listOrderLabel(listOrder.order, listOrder.direction)}
            align="left"
          >
            <ListOrderSettings {...listOrder} />
          </Popover>
          <button
            type="button"
            className="classic-list-order-button char-tray-sort-direction"
            aria-label={`${LIST_DIRECTION_LABEL[listOrder.direction]}（押すと入れ替える）`}
            onClick={listOrder.toggleDirection}
          >
            {LIST_DIRECTION_MARK[listOrder.direction]}
          </button>
        </div>
      </div>
      <div
        ref={setNodeRef}
        className={`classic-list ${returning ? 'classic-list-over' : ''}`}
        role="group"
        aria-label="ニケ"
      >
        {shown.length === 0 && <p className="hint">該当するニケが見つかりませんでした。</p>}
        {shown.map((c) => {
          const at = located.get(c.resourceId);
          return (
            <NikkeRow
              key={c.resourceId}
              character={c}
              party={at?.party ?? null}
              placeable={sameNikke || at === undefined}
              unsupported={fullySupported !== null && !fullySupported.has(c.resourceId)}
              onPress={() => onPress(c.resourceId)}
            />
          );
        })}
      </div>
    </>
  );
}

/** 一覧の 1 行。押すと選んでいるマスに置く。置けるニケは、持ち上げてマスに落とせる */
function NikkeRow({
  character,
  party,
  placeable,
  unsupported,
  onPress,
}: {
  character: CharacterIndexEntry;
  /** いる編成（いなければ null） */
  party: number | null;
  placeable: boolean;
  unsupported: boolean;
  onPress: () => void;
}) {
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `tray-${character.resourceId}`,
    data: { type: 'tray-character', character } satisfies ActiveDragData,
    disabled: !placeable,
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`classic-nikke ${party !== null ? 'classic-nikke-placed' : ''} ${isDragging ? 'classic-dragging' : ''}`}
      onClick={onPress}
      {...listeners}
    >
      <span className="classic-nikke-step">{STEP_TEXT[character.burstStep]}</span>
      <span>
        <NikkeName name={character.name.ja} />
        {unsupported && '（未）'}
      </span>
      {party !== null && (
        <span className="classic-nikke-party">
          <span className="visually-hidden">部隊</span>
          {partyNumber(party)}
        </span>
      )}
    </button>
  );
}
