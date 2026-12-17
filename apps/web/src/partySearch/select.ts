// 計算した編成の全部から、ニケの重ならない k 個で、値の合計がいちばん大きい組を選ぶ（全部の編成を組む探索の「選び直し」。
// plan/design-optimal-party-build-stage2.md 2.5 節）。値の大きい順に並んだ編成を、分枝限定でたどる。上限は、並びの残りの先頭を足した値。
// 探索が持っている組の合計（floor）より大きい組だけを答えにする。たどる数が上限（nodeLimit）に届いたら、そこまでのいちばん良い組を返す。
// 組に必ず入れるニケ（required）があれば、そのニケを入れられない枝をたどらず、上限にも数える（plan/design-optimal-party-build-stage2b.md 2.4 節）。
// 上位の組を集める走り（selectTop。別解の一覧。plan/design-optimal-party-build-stage3.md 2.2 節）は、足切りを「count 番目の合計」にした
// 同じたどり方。顔ぶれごとに 1 つ（byCrew）のときは、顔ぶれごとの合計のいちばん大きい組を持ち、足切りを count 番目の顔ぶれの合計にする。
// React も Worker も知らない（Worker の入口は selectWorker.ts）

/**
 * 選び直しの入力。ids: 編成のニケ（size 人ずつ、編成の順に並べたもの）。totals: 編成の値（大きい順）。
 * floor: 探索が持っている組の合計（これより大きい組だけを答えにする）。required: 選ぶ組のどれかの編成に、必ずいるニケ
 */
export type SelectRequest = {
  ids: Int32Array;
  totals: Float64Array;
  size: number;
  k: number;
  floor: number;
  nodeLimit: number;
  required?: Int32Array;
};

/** chosen: 選んだ編成の番号（floor より大きい組が無ければ null）。complete: たどる数の上限に届かずに終わったか */
export type SelectAnswer = { chosen: number[] | null; nodes: number; complete: boolean };

export function selectBest(request: SelectRequest): SelectAnswer {
  let best: number[] | null = null;
  const { nodes, complete } = branch(request, request.floor, (sum, chosen) => {
    best = [...chosen];
    return sum;
  });
  return { chosen: best, nodes, complete };
}

/** 上位の組を集める走りの入力。count: 集める組の数。byCrew: 組に入るニケの全員が同じ組は、合計のいちばん大きい 1 つだけにする */
export type SelectTopRequest = SelectRequest & { top: { count: number; byCrew: boolean } };

/** found: 見つけた組（編成の番号。合計の大きい順。count 個まで）。complete: たどる数の上限に届かずに終わったか */
export type SelectTopAnswer = { found: number[][]; nodes: number; complete: boolean };

/** 合計の大きい順に、上位の組を集める（floor は見ない） */
export function selectTop(request: SelectTopRequest): SelectTopAnswer {
  const { ids, size } = request;
  const { count, byCrew } = request.top;
  /** 鍵（顔ぶれ。byCrew でなければ、見つけた順の番号）→ 組 */
  const found = new Map<string, { sum: number; chosen: number[] }>();
  let serial = 0;
  const crewOf = (chosen: readonly number[]) =>
    chosen
      .flatMap((i) => [...ids.subarray(i * size, (i + 1) * size)])
      .sort((a, b) => a - b)
      .join(',');
  let threshold = -Infinity;
  const { nodes, complete } = branch(request, threshold, (sum, chosen) => {
    const key = byCrew ? crewOf(chosen) : String(serial++);
    const seen = found.get(key);
    if (seen !== undefined && seen.sum >= sum) return threshold;
    found.set(key, { sum, chosen: [...chosen] });
    if (found.size < count) return threshold;
    // count 個を超えたら、いちばん小さい組を外す。足切りは、残った組のいちばん小さい合計
    let last: string | null = null;
    let low = Infinity;
    let next = Infinity;
    for (const [k, entry] of found) {
      if (entry.sum < low) {
        next = low;
        low = entry.sum;
        last = k;
      } else if (entry.sum < next) next = entry.sum;
    }
    if (found.size > count) {
      found.delete(last!);
      low = next;
    }
    threshold = low;
    return threshold;
  });
  return { found: [...found.values()].sort((a, b) => b.sum - a.sum).map((entry) => entry.chosen), nodes, complete };
}

/**
 * 分枝限定でたどる。合計が足切り（初めは threshold）より大きい組ごとに accept を呼び、返した値を新しい足切りにする
 * （chosen は、呼んだ後に書き換わる）
 */
function branch(
  request: SelectRequest,
  threshold: number,
  accept: (sum: number, chosen: readonly number[]) => number,
): { nodes: number; complete: boolean } {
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

  let bestTotal = threshold;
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

  // 必ず入れるニケ（0 からの番号。重なりは 1 つ）と、そのニケを含む編成の番号（小さい順 = 値の大きい順）
  const requiredIds = [...new Set(request.required ?? [])].map((id) => numberOf.get(id));
  // どの編成にもいないニケがいれば、選べる組は無い
  if (requiredIds.includes(undefined)) return { nodes, complete };
  const required = requiredIds as number[];
  const holderAt = new Map(required.map((r, at) => [r, at]));
  const holders: number[][] = required.map(() => []);
  /** 1 つの編成にいる、必ず入れるニケの数の最大 */
  let maxPerTeam = 1;
  for (let i = 0; i < n; i++) {
    let count = 0;
    for (let m = i * size; m < (i + 1) * size; m++) {
      const at = holderAt.get(members[m]!);
      if (at === undefined) continue;
      holders[at]!.push(i);
      count++;
    }
    if (count > maxPerTeam) maxPerTeam = count;
  }
  /**
   * まだ組にいない必ず入れるニケごとの、from から後ろでそのニケを含む先頭の編成の値（小さい順に並べて使う）。選んだ編成の数ごとに持つ
   * （枝の先が、自分の分を書き換える）
   */
  const capsOf = Array.from({ length: k + 1 }, () => new Float64Array(required.length));

  /**
   * from から後ろの編成で、残りを選ぶ。sum: ここまでに選んだ編成の値の合計。
   * 必ず入れるニケのうち、まだ組にいないもの（u 人）は、後ろの編成で入れる。そのニケを含む編成が後ろに無い・残りの編成に入りきらない
   * （u > 残りの数 × maxPerTeam）ときは、たどらない。上限にも使う: そのニケを含む編成は、少なくとも q = ceil(u / maxPerTeam) 個で、
   * 値は、含むニケごとの「後ろでそのニケを含む先頭の編成の値」を超えない
   */
  const visit = (from: number, sum: number): void => {
    nodes++;
    if (nodes > nodeLimit) {
      complete = false;
      return;
    }
    const left = k - chosen.length;
    const caps = capsOf[chosen.length]!;
    let unmet = 0;
    /** まだ組にいない必ず入れるニケの全員を、後ろで入れられる、最後の編成 */
    let last = n - 1;
    for (let at = 0; at < required.length; at++) {
      if (used[required[at]!]) continue;
      // from から後ろで、そのニケを含む先頭の編成（二分探索）
      const list = holders[at]!;
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid]! < from) lo = mid + 1;
        else hi = mid;
      }
      if (lo === list.length) return;
      caps[unmet++] = totals[list[lo]!]!;
      last = Math.min(last, list[list.length - 1]!);
    }
    if (unmet > left * maxPerTeam) return;
    if (left === 0) {
      if (sum > bestTotal) bestTotal = accept(sum, chosen);
      return;
    }
    /** まだ組にいないニケを含む編成の数の下限 */
    const pinned = Math.ceil(unmet / maxPerTeam);
    if (unmet > 1) caps.subarray(0, unmet).sort();
    for (let i = from; i + left <= n && i <= last; i++) {
      if (!complete) return;
      // i を選んだときの上限: i と、その後ろの先頭の left - 1 個（重なりを見ない）。そのうち pinned 個は、まだ組にいないニケを含む編成で、
      // 値は caps の小さい順の 0・maxPerTeam・2 × maxPerTeam … 番目を超えない（値の小さい編成から当てると、いちばん緩い）。
      // 値は大きい順なので、ここで届かなければ後ろも届かない
      let bound = sum + prefix[i + left]! - prefix[i]!;
      for (let t = 0; t < pinned; t++) {
        const over = totals[i + left - 1 - t]! - caps[t * maxPerTeam]!;
        if (over > 0) bound -= over;
      }
      if (bound <= bestTotal) return;
      if (!free(i)) continue;
      mark(i, 1);
      chosen.push(i);
      visit(i + 1, sum + totals[i]!);
      chosen.pop();
      mark(i, 0);
    }
  };
  if (k > 0 && size > 0 && n >= k) visit(0, 0);
  return { nodes, complete };
}
