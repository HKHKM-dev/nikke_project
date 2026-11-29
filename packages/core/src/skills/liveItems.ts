// 長い件の列の、フレームを決めた読み（効いている件・件の境目）で、そのフレームより前に終わった頭の件を飛ばす。
// 確率の状態の件の列（skills/chance.ts の小片）は発ごとに伸びて数千件になり、1 パス目は発ごとに作り直した列を前から全部見ていた
// （手間が戦闘の長さの 2 乗で増える。plan/design-modern-ui.md の経過 2026-11-29）。
// 件の列は作った後に書き換えないので（作る関数の中でだけ伸ばす）、列ごとに 1 回だけ「前からの終わりの最大」を作って覚える。

/** 件の始まり・終わり（holders/types.ts の HeldItem のうち、ここで読む欄） */
type Span = { readonly start: number; readonly end: number };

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
 * 頭の何件が、フレーム frame より前に終わっているか（items[0..返り値) はどれも始まりも終わりも frame 以前で、frame に
 * 効いていない）。短い列は 0（全部見る）
 */
export function endedHeadLength(items: readonly Span[], frame: number): number {
  if (items.length < LIVE_INDEX_MIN_LENGTH) return 0;
  const ends = maxEnds(items);
  // 最大が frame を超える最初の位置（maxEnds は昇順）
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ends[mid]! <= frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 飛ばした頭の件の境目のうち、いちばん遅いもの（どれも frame 以前。飛ばしていなければ 0） */
export function endedHeadLastEdge(items: readonly Span[], head: number): number {
  return head === 0 ? 0 : maxEnds(items)[head - 1]!;
}

/** フレーム frame に効いている件（start <= frame < end。並びは列のまま） */
export function activeItemsAt<T extends Span>(items: readonly T[], frame: number): T[] {
  const out: T[] = [];
  for (let i = endedHeadLength(items, frame); i < items.length; i++) {
    const it = items[i]!;
    if (it.start <= frame && frame < it.end) out.push(it);
  }
  return out;
}
