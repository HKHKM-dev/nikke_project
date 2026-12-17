// 計算した編成の全部から、ニケの重ならない k 個で、値の合計がいちばん大きい組を選ぶ（全部の編成を組む探索の「選び直し」。
// plan/design-optimal-party-build-stage2.md 2.5 節）。値の大きい順に並んだ編成を、分枝限定でたどる。上限は、並びの残りの先頭を足した値。
// 探索が持っている組の合計（floor）より大きい組だけを答えにする。たどる数が上限（nodeLimit）に届いたら、そこまでのいちばん良い組を返す。
// React も Worker も知らない（Worker の入口は selectWorker.ts）

/**
 * 選び直しの入力。ids: 編成のニケ（size 人ずつ、編成の順に並べたもの）。totals: 編成の値（大きい順）。
 * floor: 探索が持っている組の合計（これより大きい組だけを答えにする）
 */
export type SelectRequest = {
  select: true;
  ids: Int32Array;
  totals: Float64Array;
  size: number;
  k: number;
  floor: number;
  nodeLimit: number;
};

/** chosen: 選んだ編成の番号（floor より大きい組が無ければ null）。complete: たどる数の上限に届かずに終わったか */
export type SelectAnswer = { chosen: number[] | null; nodes: number; complete: boolean };

export function selectBest(request: SelectRequest): SelectAnswer {
  const { ids, totals, size, k, nodeLimit } = request;
  const n = totals.length;
  // ニケの ID を 0 からの番号に振り直す（使っているかを配列で持つ）
  const numberOf = new Map<number, number>();
  const members = new Int32Array(ids.length);
  ids.forEach((id, i) => {
    let at = numberOf.get(id);
    if (at === undefined) {
      at = numberOf.size;
      numberOf.set(id, at);
    }
    members[i] = at;
  });
  const used = new Uint8Array(numberOf.size);
  /** prefix[i]: 先頭から i 個の値の合計 */
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + totals[i]!;

  let bestTotal = request.floor;
  let best: number[] | null = null;
  let nodes = 0;
  let complete = true;
  const chosen: number[] = [];

  const free = (i: number): boolean => {
    for (let m = i * size; m < (i + 1) * size; m++) if (used[members[m]!]) return false;
    return true;
  };
  const mark = (i: number, value: number) => {
    for (let m = i * size; m < (i + 1) * size; m++) used[members[m]!] = value;
  };

  /** from から後ろの編成で、残りを選ぶ。sum: ここまでに選んだ編成の値の合計 */
  const visit = (from: number, sum: number): void => {
    nodes++;
    if (nodes > nodeLimit) {
      complete = false;
      return;
    }
    const left = k - chosen.length;
    if (left === 0) {
      if (sum > bestTotal) {
        bestTotal = sum;
        best = [...chosen];
      }
      return;
    }
    for (let i = from; i + left <= n; i++) {
      if (!complete) return;
      // i を選んだときの上限: i と、その後ろの先頭の left - 1 個（重なりを見ない）。値は大きい順なので、ここで届かなければ後ろも届かない
      if (sum + prefix[i + left]! - prefix[i]! <= bestTotal) return;
      if (!free(i)) continue;
      mark(i, 1);
      chosen.push(i);
      visit(i + 1, sum + totals[i]!);
      chosen.pop();
      mark(i, 0);
    }
  };
  if (k > 0 && size > 0 && n >= k) visit(0, 0);
  return { chosen: best, nodes, complete };
}
