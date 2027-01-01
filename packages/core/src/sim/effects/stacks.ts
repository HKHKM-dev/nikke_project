// 効果のあるスタック（「{N}スタック」「{Y}秒間維持」）の件（plan/design-stage11-modernia.md 2.2・3.2 節）。
// スタックの段ごとの件にほどく: 段 k の件 = スタック数が k 以上の区間。区間では段ごとの件を 1 つずつ足すので、
// k スタックのときの合計は k × 1 スタックの値になり、区間分割（sim/effects/timeline.ts）と射手の実効値（sim/frame/firstPass.ts）はそのまま使える。
// 1 パス目のループ（持ち主ごとの一覧。sim/effects/holders.ts）が使う。発火のフレームより後の件は、それより前の発火だけで決まる
// （後の発火は、それが始まるフレームより前の件を変えない）ので、ループの途中の発火で作り直しても件は食い違わない。

/**
 * スタックの維持時間の数え方（仮。録画 0044 の 2 で確かめる）。
 * 'all' = 発火のたびに 1 スタック足し（上限で止める）、全スタックの維持時間を発火の時点から数え直す。切れたら全スタックが一度に消える。
 * 'each' = スタックごとに独立の維持時間（段 k = 直近の維持時間の中に k 回以上発火している区間。上限で止める）
 */
export const STACK_REFRESH: 'all' | 'each' = 'all';

/** 段 stack（1 始まり）の件 [start, end) */
export type StackItem = { stack: number; start: number; end: number };

/**
 * スタック量の減少（plan/design-skill-stage3.md 1.5 節）。フレーム frame に効いている段の上から amount 段を、
 * 次のフレーム（frame + 1）で切る。最後の 1 段は残す（付いている段より多く減らしても 1 段になる。V-0437 の録画 0463・0471）。
 * closesAtZero なら最後の 1 段も切る（0 になったら件を閉じる。使用回数を使い切った時。plan/design-skill-stage14.md 2.7 節）。
 * 後の始まりは段 1 から数え直す
 */
export type StackDecrease = { frame: number; amount: number; closesAtZero?: true };

/**
 * スタックの上限。数か、始まりのフレームごとの上限（最大スタック数▲の中身の状態が付いている間だけ
 * 上がる。sim/effects/holders.ts）。上限は始まり（発火）ごとに、そのフレームの値で見る。上限が下がっても付いている段は切らない
 */
export type MaxStacksAt = number | ((frame: number) => number);

/**
 * 発火（件が始まるフレーム）の列から、段ごとの件を作る。durationFrames ≤ 0 なら空。frames が上限。
 * 並びは段 1 から順に始まった順（'all' はチェーンの中で段が上がる順、'each' は区間の順）。
 * decreases（スタック量の減少）は 'all' だけ。同じフレームの始まりは減少の前に数える
 */
export function stackItems(
  starts: readonly number[],
  durationFrames: number,
  frames: number,
  maxStacks: MaxStacksAt,
  mode: 'all' | 'each' = STACK_REFRESH,
  decreases: readonly StackDecrease[] = [],
): StackItem[] {
  if (durationFrames <= 0 || (typeof maxStacks === 'number' && maxStacks < 1)) return [];
  if (mode === 'all' && typeof maxStacks === 'number' && decreases.length === 0) {
    const resumed = resumedAll(starts, durationFrames, frames, maxStacks);
    if (resumed !== null) return resumed;
  }
  const sorted = starts.filter((s) => s < frames).sort((a, b) => a - b);
  if (mode === 'each' && decreases.length > 0) throw new RangeError('a stack decrease needs STACK_REFRESH "all"');
  if (mode === 'all')
    return refreshAll(sorted, (start) => Math.min(start + durationFrames, frames), frames, maxStacks, decreases);
  if (typeof maxStacks !== 'number')
    throw new RangeError('a max stacks that changes by frame needs STACK_REFRESH "all"');
  return eachOwn(sorted, durationFrames, frames, maxStacks);
}

/**
 * 'all' の件（発火のたびに 1 段足し、全段を最後の発火の終わりにそろえる）。endOf は始まり s の件の終わり（秒の維持なら s + 維持）。
 * strict なら、前の終わりちょうどの発火は続きとみなさず段 1 から数え直す（発数の維持で、持ち主の
 * N 発目で切れたスタックを持ち越さない。秒の維持は、ちょうど切れたフレームの発火も続き。plan/design-zwei.md 2.3 節）
 */
export function refreshAll(
  sorted: readonly number[],
  endOf: (start: number) => number,
  frames: number,
  maxStacks: MaxStacksAt,
  decreases: readonly StackDecrease[] = [],
  strict = false,
): StackItem[] {
  const capAt = typeof maxStacks === 'number' ? () => maxStacks : maxStacks;
  const fold: AllFold = { out: [], chain: [], chainEnd: -1 };
  const cuts = decreases.filter((d) => d.frame < frames).sort((a, b) => a.frame - b.frame);
  let next = 0;
  /**
   * フレーム limit より前の減少を当てる: 効いている段の上から切り（最後の 1 段は残す。closesAtZero なら最後の 1 段も切って
   * チェーンを閉じる）、後の始まりは減った段から数える
   */
  const cutBefore = (limit: number): void => {
    while (next < cuts.length && cuts[next]!.frame < limit) {
      const { frame, amount, closesAtZero } = cuts[next++]!;
      const { chain } = fold;
      if (chain.length === 0 || frame >= fold.chainEnd) continue;
      for (const w of chain.splice(Math.max(closesAtZero === true ? 0 : 1, chain.length - amount))) w.end = frame + 1;
      if (chain.length === 0) fold.chainEnd = -1;
    }
  };
  for (const s of sorted) {
    cutBefore(s);
    foldAllStart(fold, s, endOf(s), capAt, strict);
  }
  cutBefore(Infinity);
  return fold.out;
}

/** 'all' の件を前から畳む途中の状態。out は作った件、chain はいまのチェーンの段の件（段 1 から）、chainEnd はその終わり */
type AllFold = { out: StackItem[]; chain: StackItem[]; chainEnd: number };

/** 'all' の件に、始まり s（終わり end）の発火を 1 つ畳み込む（refreshAll・resumedAll の共通の手順） */
function foldAllStart(fold: AllFold, s: number, end: number, capAt: (frame: number) => number, strict: boolean): void {
  const { chain } = fold;
  // 和集合（unionItems）と同じく、ちょうど切れたフレームの発火も続きとみなす（strict でなければ）
  if (chain.length > 0 && (strict ? s < fold.chainEnd : s <= fold.chainEnd)) {
    if (chain.length < capAt(s)) {
      const w = { stack: chain.length + 1, start: s, end };
      chain.push(w);
      fold.out.push(w);
    }
    fold.chainEnd = Math.max(fold.chainEnd, end);
    for (const w of chain) w.end = fold.chainEnd;
    return;
  }
  const w = { stack: 1, start: s, end };
  fold.chain = [w];
  fold.chainEnd = end;
  fold.out.push(w);
}

function eachOwn(sorted: readonly number[], durationFrames: number, frames: number, maxStacks: number): StackItem[] {
  const own = sorted.map((s) => [s, Math.min(s + durationFrames, frames)] as const);
  const bounds = [...new Set(own.flatMap(([s, e]) => [s, e]))].sort((a, b) => a - b);
  const out: StackItem[] = [];
  /** 段ごとに開いている件 */
  const open: (StackItem | null)[] = Array.from({ length: maxStacks }, () => null);
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i]!;
    const b = bounds[i + 1]!;
    const covered = Math.min(maxStacks, own.filter(([s, e]) => s <= a && a < e).length);
    for (let k = 0; k < maxStacks; k++) {
      const w = open[k] ?? null;
      if (k < covered) {
        if (w !== null && w.end === a) w.end = b;
        else {
          const next = { stack: k + 1, start: a, end: b };
          open[k] = next;
          out.push(next);
        }
      } else open[k] = null;
    }
  }
  return out.sort((x, y) => x.start - y.start || x.stack - y.stack);
}

/** resumedAll の途中の状態。starts は読んだ始まりの写し */
type AllRun = AllFold & { durationFrames: number; frames: number; maxStacks: number; starts: number[] };

/**
 * 件の列の始まりの列ごとの、'all' の途中の状態（plan/design-slow-candidates-speed.md 3.3 節）。1 パス目のループは発火のたびに始まりを足して件を作り直すので（sim/effects/holders/read.ts）、
 * 前に読んだ始まりが先頭にそのまま残り、足した始まりがどれもその後なら、続きから作る（作る件は refreshAll と同じ）。
 * 件の列の確かめ（verifyItems）は同じ始まりの列で作り直すのでこの覚えに当たり、refreshAll との食い違いは捕まえない（stacksResume.test.ts で見る）
 */
const allRuns = new WeakMap<readonly number[], AllRun>();

function resumedAll(
  starts: readonly number[],
  durationFrames: number,
  frames: number,
  maxStacks: number,
): StackItem[] | null {
  let run = allRuns.get(starts);
  if (
    run === undefined ||
    run.durationFrames !== durationFrames ||
    run.frames !== frames ||
    run.maxStacks !== maxStacks ||
    !continues(run.starts, starts)
  ) {
    // 昇順でない列は、下の stackItems の残りの道（並べ直して refreshAll）で作る
    if (!continues([], starts)) return null;
    run = { durationFrames, frames, maxStacks, starts: [], out: [], chain: [], chainEnd: -1 };
    allRuns.set(starts, run);
  }
  const capAt = (): number => maxStacks;
  for (let k = run.starts.length; k < starts.length; k++) {
    const s = starts[k]!;
    run.starts.push(s);
    if (s < frames) foldAllStart(run, s, Math.min(s + durationFrames, frames), capAt, false);
  }
  // 覚えた件は後の発火で終わりが延びるので、写しを返す
  return run.out.map((w) => ({ stack: w.stack, start: w.start, end: w.end }));
}

/** 前に読んだ始まりの列 seen が、いまの列 starts の先頭にそのまま残り、足した始まりがどれもその後（昇順のまま）か */
function continues(seen: readonly number[], starts: readonly number[]): boolean {
  if (starts.length < seen.length) return false;
  for (let k = 0; k < seen.length; k++) if (seen[k] !== starts[k]) return false;
  let last = seen.length === 0 ? -Infinity : seen[seen.length - 1]!;
  for (let k = seen.length; k < starts.length; k++) {
    // NaN も昇順でないとみなす（並べ直す道に任せる）
    if (!(starts[k]! >= last)) return false;
    last = starts[k]!;
  }
  return true;
}
