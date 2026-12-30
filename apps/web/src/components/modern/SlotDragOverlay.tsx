// モダン UI の持ち上げた絵（DragOverlay）。操作の印・スロットから持ち上げた立ち絵・一覧から持ち上げた絵のどれか
import { DragOverlay, useDndMonitor } from '@dnd-kit/core';
import { useEffect, useState, type ComponentProps, type CSSProperties } from 'react';
import { partyNumber } from '../../parties.ts';
import type { TrayShape } from '../../trayShape.ts';
import { TrayItemFace } from './CharacterTrayItem.tsx';
import { CharacterVisual } from './CharacterVisual.tsx';
import { DROP_ANIMATION } from './dropAnimation.ts';
import { ControllerIcon, EmptySlotFace, SlotCharName } from './ModernSlotCard.tsx';
import type { DragOverlayState } from './useSlotDrag.ts';

/**
 * ドラッグ中だけ敷く、画面いっぱいの透明な膜。どこの上でも人差し指のカーソルにする（styles.css の .drag-cursor-shield）。
 * 持ち上げている間に動く状態（over など）では描き直さないよう、始まりと終わりの知らせだけで出し入れする（知らせが届かないときの外し方は下）。
 * タッチで持ち上げたときは敷かない（カーソルが無い。膜に触れたほかの指の下で膜が消えると、その指の離した知らせが届かないことがある）
 */
export function DragCursorShield() {
  const [dragging, setDragging] = useState(false);
  useDndMonitor({
    onDragStart: ({ activatorEvent }) => setDragging(!activatorEvent?.type.startsWith('touch')),
    onDragEnd: () => setDragging(false),
    onDragCancel: () => setDragging(false),
  });
  // 終わりの知らせが届かないときも、膜が残って画面全体を押せなくならないよう、指（マウス）を離した・ウィンドウを離れたときに外す
  useEffect(() => {
    if (!dragging) return;
    const release = () => setDragging(false);
    const events = ['pointerup', 'pointercancel', 'blur'] as const;
    for (const name of events) window.addEventListener(name, release);
    return () => {
      for (const name of events) window.removeEventListener(name, release);
    };
  }, [dragging]);
  return dragging ? <div className="drag-cursor-shield" aria-hidden="true" /> : null;
}

export function SlotDragOverlay({
  overlay: {
    draggingController,
    draggedCharacter,
    draggedEmptyIndex,
    draggedPartyLabel,
    draggedPortrait,
    draggedMarks,
    draggedCollection,
  },
  trayShape,
  dropAnimation = DROP_ANIMATION,
  modifiers,
}: {
  overlay: DragOverlayState;
  /** 一覧の立ち絵の形（一覧から持ち上げた絵の大きさを一覧とそろえる） */
  trayShape: TrayShape;
} & Pick<ComponentProps<typeof DragOverlay>, 'dropAnimation' | 'modifiers'>) {
  return (
    <>
      <DragCursorShield />
      <DragOverlay dropAnimation={dropAnimation} modifiers={modifiers} className="drag-overlay-root">
        {draggingController ? (
          <span className="controller-drag-overlay">
            <ControllerIcon />
          </span>
        ) : draggedPartyLabel ? (
          // 編成の番号（行の左のボタン）と同じ見た目
          <div className="party-tab-cell modern-party-row-label party-label-drag-overlay" aria-hidden="true">
            {/* 見た目を番号のボタンとそろえるため button で描く（持ち上げた絵なので、押せず、フォーカスも受けない） */}
            <button
              type="button"
              tabIndex={-1}
              className="toggle-button party-tab"
              aria-pressed={draggedPartyLabel.active}
            >
              {partyNumber(draggedPartyLabel.index)}
            </button>
          </div>
        ) : (draggedCharacter || draggedEmptyIndex !== null) && draggedPortrait ? (
          // 離したときのアニメーションは、この外側の箱をドラッグ元（カード）の位置へ戻す。外側をカードと同じ大きさにし、
          // 立ち絵をカードの中と同じ位置に置くと、立ち絵が元あった場所へ戻る
          <div
            className={`slot-drag-overlay ${draggedPortrait.square ? 'slot-drag-overlay-square' : ''}`}
            style={
              {
                width: draggedPortrait.cardWidth,
                height: draggedPortrait.cardHeight,
                ...draggedPortrait.sizeVars,
              } as CSSProperties
            }
          >
            <div
              className="slot-drag-overlay-portrait"
              style={{
                width: draggedPortrait.width,
                height: draggedPortrait.height,
                left: draggedPortrait.left,
                top: draggedPortrait.top,
              }}
            >
              {draggedCharacter ? (
                // スロットと同じく、名前と限界突破・コア強化も一緒に持ち上げる
                <div className="modern-slot-char-area">
                  <CharacterVisual
                    character={draggedCharacter}
                    size={draggedPortrait.square ? 'portrait' : 'portrait-tall'}
                    extraBadge={draggedCollection}
                  />
                  <SlotCharName name={draggedCharacter.name.ja} marks={draggedMarks} />
                </div>
              ) : (
                <EmptySlotFace tall={!draggedPortrait.square} slotIndex={draggedEmptyIndex!} />
              )}
            </div>
          </div>
        ) : draggedCharacter ? (
          <div className="char-drag-overlay">
            {/* 一覧の項目と同じ入れ物で包み、絵の大きさを一覧とそろえる */}
            <TrayItemFace
              character={draggedCharacter}
              growthMarks={draggedMarks}
              collectionBadge={draggedCollection}
              shape={trayShape}
            />
          </div>
        ) : null}
      </DragOverlay>
    </>
  );
}
