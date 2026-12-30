import type { Modifier } from '@dnd-kit/core';

/** 持ち上げた絵は元の枠（縦長の舞台のスロット・一覧の行など）と大きさが違うので、枠の中央をカーソル（指）に合わせる */
export const centerOnPointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  if (!activatorEvent || !draggingNodeRect) return transform;
  const { clientX, clientY } =
    'touches' in activatorEvent ? (activatorEvent as TouchEvent).touches[0]! : (activatorEvent as MouseEvent);
  return {
    ...transform,
    x: transform.x + clientX - draggingNodeRect.left - draggingNodeRect.width / 2,
    y: transform.y + clientY - draggingNodeRect.top - draggingNodeRect.height / 2,
  };
};
