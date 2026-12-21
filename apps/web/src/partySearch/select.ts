// 計算した編成の全部から、ニケの重ならない k 個で、値の合計がいちばん大きい組を選ぶ（全部の編成を組む探索の「選び直し」。
// plan/design-optimal-party-build-stage2.md 2.5 節）。値の大きい順に並んだ編成を、分枝限定でたどる。上限は、並びの残りの先頭を足した値。
// 探索が持っている組の合計（floor）より大きい組だけを答えにする。たどる数が上限（nodeLimit）に届いたら、そこまでのいちばん良い組を返す。
// 敵の組（groups。plan/design-optimal-party-build-stage4.md 2.4 節）: 編成の値が、置く編成の敵で違うとき。材料を敵の組ごとに並べ、
// 組ごとに決まった数を選ぶ。上限は、敵の組ごとの「残りの先頭の値」の和。
// React も Worker も知らない（Worker の入口は selectWorker.ts）

/**
 * 選び直しの入力。ids: 編成のニケ（size 人ずつ、編成の順に並べたもの）。totals: 編成の値（大きい順）。
 * floor: 探索が持っている組の合計（これより大きい組だけを答えにする）。
 * groups: 敵の組ごとの、材料の数（sizes）と選ぶ数（counts。和は k）。編成は、敵の組の順に並べ、組の中は値の大きい順。
 * 無ければ、敵の組は 1 つ（全部の編成から k 個）
 */
export type SelectRequest = {
  ids: Int32Array;
  totals: Float64Array;
  size: number;
  k: number;
  floor: number;
  nodeLimit: number;
  groups?: { sizes: Int32Array; counts: Int32Array };
};

/** chosen: 選んだ編成の番号（floor より大きい組が無ければ null）。complete: たどる数の上限に届かずに終わったか */
export type SelectAnswer = { chosen: number[] | null; nodes: number; complete: boolean };

/** 分枝限定でたどる。合計がそれまでの答え（初めは floor）より大きい組を、新しい答えにする */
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
  // 敵の組（選ぶ数が 0 の組は、たどらない）
  const sizes = request.groups?.sizes ?? [n];
  const counts = request.groups?.counts ?? [k];
  const parts: { start: number; end: number; count: number }[] = [];
  let feasible = true;
  let total = 0;
  for (let g = 0; g < counts.length; total += sizes[g]!, g++) {
    if (counts[g]! > sizes[g]!) feasible = false;
    if (counts[g]! > 0) parts.push({ start: total, end: total + sizes[g]!, count: counts[g]! });
  }
  if (total !== n || parts.reduce((sum, part) => sum + part.count, 0) !== k) feasible = false;
  /**
   * 選んだ編成の数 → 次に選ぶ編成の敵の組の、材料の初めと終わり・その組でまだ選ぶ数・後の組の上限（組ごとの、先頭の「選ぶ数」個の値の和）
   */
  const stageOf: { start: number; end: number; left: number; tail: number }[] = [];
  if (feasible) {
    let tail = 0;
    for (const part of [...parts].reverse()) {
      for (let left = 1; left <= part.count; left++) stageOf.unshift({ start: part.start, end: part.end, left, tail });
      tail += prefix[part.start + part.count]! - prefix[part.start]!;
    }
  }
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

  /**
   * from から後ろの編成で、残りを選ぶ（from は、次に選ぶ編成の敵の組の中。後の敵の組は、初めから選ぶ）。sum: ここまでに選んだ編成の
   * 値の合計
   */
  const visit = (from: number, sum: number): void => {
    nodes++;
    if (nodes > nodeLimit) {
      complete = false;
      return;
    }
    if (chosen.length === k) {
      if (sum > bestTotal) {
        bestTotal = sum;
        best = [...chosen];
      }
      return;
    }
    const stage = stageOf[chosen.length]!;
    for (let i = from; i + stage.left <= stage.end; i++) {
      if (!complete) return;
      // i を選んだときの上限: i と、その後ろの先頭の残り（その敵の組の分）と、後の敵の組の先頭（重なりを見ない）。
      // 値は大きい順なので、ここで届かなければ後ろも届かない
      const bound = sum + prefix[i + stage.left]! - prefix[i]! + stage.tail;
      if (bound <= bestTotal) return;
      if (!free(i)) continue;
      mark(i, 1);
      chosen.push(i);
      visit(stage.left > 1 ? i + 1 : (stageOf[chosen.length]?.start ?? n), sum + totals[i]!);
      chosen.pop();
      mark(i, 0);
    }
  };
  if (k > 0 && size > 0 && feasible) visit(stageOf[0]!.start, 0);
  return { chosen: best, nodes, complete };
}
