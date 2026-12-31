// コックピットの舞台のスロット 1 枚（斜めの枠。cockpit.css）。押すと選び、一覧・ほかのスロットとの間でドラッグできる
import type { CharacterIndexEntry } from '@nikke/core';
import { formatDamage } from '../../format.ts';
import type { SlotResultView } from '../../inputView.ts';
import type { Badge } from '../modern/badges.ts';
import { CharacterVisual } from '../modern/CharacterVisual.tsx';
import { GrowthMarksView, type GrowthMarks } from '../modern/GrowthMarks.tsx';
import { DraggableControllerIcon } from '../modern/ModernSlotCard.tsx';
import { useDropAndDrag } from '../modern/useDropAndDrag.ts';

type Props = {
  slotIndex: number;
  character: CharacterIndexEntry | undefined;
  result: SlotResultView | null;
  /** 限界突破・コア強化と、コレクション（宝物）のバッジ（モダンのスロットと同じ。slotBadges.ts） */
  growthMarks: GrowthMarks | null;
  collectionBadge: Badge | null;
  selected: boolean;
  controlled: boolean;
  /** 一覧で押したニケの置き先を待っている */
  awaiting: boolean;
  /** 狭い画面（長い値の小数を落とす） */
  narrow: boolean;
  onPress: () => void;
};

export function StageSlot(props: Props) {
  const {
    slotIndex,
    character,
    result,
    growthMarks,
    collectionBadge,
    selected,
    controlled,
    awaiting,
    narrow,
    onPress,
  } = props;
  const { setNodeRef, isOver, isDragging, listeners } = useDropAndDrag(
    { id: `slot-drop-${slotIndex}`, data: { type: 'slot', slotIndex } },
    { id: `slot-drag-${slotIndex}`, data: { type: 'slot-character', slotIndex, character }, disabled: !character },
    (type) => type !== 'party-label',
  );
  const damage = formatDamage(result?.result.totalDamage ?? null);
  const classes = [
    'cockpit-slot',
    selected && 'cockpit-slot-selected',
    // 置き先待ちの間に押せるのは、この class の付いたものだけ（useAwaitingPlacement）
    awaiting && 'modern-slot-awaiting',
    isOver && 'cockpit-slot-over',
    isDragging && 'cockpit-slot-dragging',
  ];
  return (
    <div ref={setNodeRef} className={classes.filter(Boolean).join(' ')} {...listeners}>
      <button type="button" className="cockpit-slot-button" aria-pressed={selected} onClick={onPress}>
        <span className="visually-hidden">スロット {slotIndex + 1}</span>
        {character ? (
          <>
            <CharacterVisual character={character} size="tall" extraBadge={collectionBadge} />
            <span className="cockpit-slot-label">
              {growthMarks && <GrowthMarksView {...growthMarks} className="cockpit-slot-growth" />}
              <span className="cockpit-slot-name">{character.name.ja}</span>
              <span className="cockpit-slot-damage" data-computing={result?.stale ?? false}>
                {narrow && damage.length > 5 ? damage.replace(/\.\d+/, '') : damage}
              </span>
            </span>
          </>
        ) : (
          <span className="cockpit-slot-vacant">{selected ? '一覧から選ぶ' : '空き'}</span>
        )}
      </button>
      {controlled && (
        // アイコンの上を押しても、スロットを押したことにする
        <span className="cockpit-slot-controller" onClick={onPress}>
          <DraggableControllerIcon slotIndex={slotIndex} />
        </span>
      )}
    </div>
  );
}
