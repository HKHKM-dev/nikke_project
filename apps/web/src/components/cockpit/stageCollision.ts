// 舞台の斜めのスロットに落とすときの当たり判定（plan/design-cockpit-ui.md 4.2 節）
import { pointerWithin, type CollisionDetection } from '@dnd-kit/core';
import type { OverDragData } from '../modern/dropIntent.ts';

/** スロットの傾き（cockpit.css の --cockpit-skew と同じ 6 度）。高さ 1 に対する横のずれ */
const SLANT = Math.tan((6 * Math.PI) / 180);

/**
 * 点が、外枠の四角 rect（傾けたスロットを囲む）の中の平行四辺形の内側か。上へ行くほど右へずれる。
 * 隣どうしの外枠は重なるので、四角のままでは隣のスロットに入る
 */
export function insideSlanted(
  rect: { left: number; right: number; top: number; bottom: number },
  { x, y }: { x: number; y: number },
): boolean {
  if (y < rect.top || y > rect.bottom) return false;
  const left = rect.left + (rect.bottom - y) * SLANT;
  const width = rect.right - rect.left - (rect.bottom - rect.top) * SLANT;
  return x >= left && x <= left + width;
}

/** 舞台のスロットは平行四辺形の内側、ほかの受け口はカーソル（指）の下かで決める */
export const cockpitCollision: CollisionDetection = (args) => {
  const { pointerCoordinates, droppableRects, droppableContainers } = args;
  return pointerWithin(args).filter(({ id }) => {
    const data = droppableContainers.find((c) => c.id === id)?.data.current as OverDragData | undefined;
    const rect = droppableRects.get(id);
    return data?.type !== 'slot' || !rect || !pointerCoordinates || insideSlanted(rect, pointerCoordinates);
  });
};
