// 長い件の列の、フレームを決めた読み（効いている件・件の境目）で、そのフレームより前に終わった頭の件を飛ばす。
// 確率の状態の件の列（sim/effects/chance.ts の小片）は発ごとに作り直されて数千件になり、フレームごとに何度も読まれる
// （plan/design-modern-ui.md の経過 2026-11-29）。件の列は作った後に書き換えないので（作る関数の中でだけ伸ばす）、
// 列ごとに 1 回だけ「前からの境目の最大」を作って覚える。

/** 件の始まり・終わり（holders/types.ts の HeldItem のうち、ここと sim/effects/spanMemo.ts で読む欄） */
export type Span = { readonly start: number; readonly end: number };

/** これより短い列は前から全部見る（覚えを作る手間の方が大きい） */
export const LIVE_INDEX_MIN_LENGTH = 32;

/** 件の列ごとの、前からの境目の最大（maxEnds[i] は items[0..i] の start と end の最大。昇順） */
const maxEndsOf = new WeakMap<readonly Span[], Float64Array>();

function maxEnds(items: readonly Span[]): Float64Array {
  let out = maxEndsOf.get(items);
  if (out === undefined) {
    out = new Float64Array(items.length);
    let max = -Infinity;
    for (let i = 0; i < items.length; i++) {
      const { start, end } = items[i]!;
      if (end > max) max = end;
      if (start > max) max = start;
      out[i] = max;
    }
    maxEndsOf.set(items, out);
  }
  return out;
}

/**
 * フレーム frame より前に終わった頭の件。length 件（items[0..length)）はどれも始まりも終わりも frame 以前で、frame に効いていない。
 * lastEdge はその件の境目のうちいちばん遅いもの（length が 0 なら 0）。短い列は length 0（全部見る）
 */
export function endedHead(items: readonly Span[], frame: number): { length: number; lastEdge: number } {
  if (items.length < LIVE_INDEX_MIN_LENGTH) return { length: 0, lastEdge: 0 };
  const ends = maxEnds(items);
  // 最大が frame を超える最初の位置（maxEnds は昇順）
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ends[mid]! <= frame) lo = mid + 1;
    else hi = mid;
  }
  return { length: lo, lastEdge: lo === 0 ? 0 : ends[lo - 1]! };
}

/** フレーム frame に効いている件（start <= frame < end。並びは列のまま） */
export function liveItemsAt<T extends Span>(items: readonly T[], frame: number): T[] {
  const out: T[] = [];
  for (let i = endedHead(items, frame).length; i < items.length; i++) {
    const it = items[i]!;
    if (it.start <= frame && frame < it.end) out.push(it);
  }
  return out;
}

/**
 * 始まりの昇順の件の列で、フレーム frame の前に付いていて frame にまだ効いている件（start < frame < end。並びは列のまま）。
 * frame より前に終わった頭の件を飛ばし、始まりが frame 以上の件で止める（damage の条件 selfState の読み。sim/frame/plan.ts）
 */
export function heldBeforeAt<T extends Span>(items: readonly T[], frame: number): T[] {
  const out: T[] = [];
  for (let i = endedHead(items, frame).length; i < items.length; i++) {
    const it = items[i]!;
    if (it.start >= frame) break;
    if (frame < it.end) out.push(it);
  }
  return out;
}
