// バーストの撃つ順の自動の探索（選んでいる編成 1 つ。plan/design-burst-order-search.md 3 節）。値は evaluate で求め、ここは順の作り方だけを持つ。
//   1. くり返し: 段が 2 つ以上なら、まず 2 個までの並びを段どうしで組み合わせる。次に段ごとに、短い並びのくり返しを全部試す（ほかの段は、
//      そこまでのいちばん良い順のまま。段が 2 つ以上なら、もう 1 回りする）
//   2. 直し: 良かったくり返し（撃った並びの離れたもの STARTS 個）から、実際に撃った並びを 1 か所ずつ変え（替える・隣と入れ替える・差し込む・抜く）、上がらなくなるまで続ける
//   3. 短く: 値の下がらない短い書き方があれば、それに替える
// 省くのは、1 人だけで回すと、CT が明けずにチェーンの時間切れがオートより増えるニケの連続だけ（CT の短いニケの連続は試す）
import { BURST_STEP_KEYS, type BurstOrder, type BurstStepKey } from '@nikke/core';
import { MAX_BURST_ORDER } from './team.ts';

/** 1 つの順の結果。fired: 段ごとの、実際に撃った枠の並び */
export type OrderOutcome = {
  total: number;
  fullBursts: number;
  chainTimeouts: number;
  fired: Readonly<Record<BurstStepKey, readonly number[]>>;
};
/** 探す段と、その段で撃てる枠 */
export type SearchStep = { step: BurstStepKey; slots: readonly number[] };
export type FoundOrder = { order: BurstOrder; outcome: OrderOutcome };
export type OrderSearchResult = {
  auto: OrderOutcome;
  /** 始めた時の指定（無ければ null） */
  current: FoundOrder | null;
  best: FoundOrder;
  /** どの段もオートか SHORT_CYCLE 個までのくり返しの順のうち、いちばん高いもの */
  short: FoundOrder;
};
/** 順の一覧の結果。計算できない順は null。途中でやめたら、全体が null */
export type EvaluateOrders = (orders: readonly BurstOrder[]) => Promise<readonly (OrderOutcome | null)[] | null>;

/** 1 で試すくり返しの長さの上限と、1 つの段で試す数の上限（超える長さは、まるごと試さない） */
export const SHORT_CYCLE = 4;
const MAX_CYCLES = 40;
/** 2 を始めるくり返しの数と、1 つの始まりで直す回数の上限 */
const STARTS = 3;
const MAX_ROUNDS = 8;
/** 始まりどうしの、撃った並びの違う所の数の下限（近い所から始めると、同じ順に行き着く） */
const START_DISTANCE = 4;

type Seq = readonly number[];

/** くり返しを、長さ n まで伸ばす */
const repeat = (seq: Seq, n: number): number[] => Array.from({ length: n }, (_, i) => seq[i % seq.length]!);

/** 並びを、くり返しの 1 回分に縮める */
export function shortestCycle(seq: Seq): Seq {
  for (let p = 1; p < seq.length; p++) if (seq.every((s, i) => s === seq[i % p])) return seq.slice(0, p);
  return seq;
}

/** どの段も、オートか SHORT_CYCLE 個までのくり返しか */
const isShort = (order: BurstOrder): boolean =>
  BURST_STEP_KEYS.every((step) => (order[step]?.length ?? 0) <= SHORT_CYCLE);

/** 順の鍵。30 個までのくり返しどうしは、60 個目までが同じなら、その先も同じ */
const orderKey = (order: BurstOrder): string =>
  BURST_STEP_KEYS.map((step) => (order[step]?.length ? repeat(order[step], 2 * MAX_BURST_ORDER).join() : '')).join('/');

/** 短い順のくり返し。同じ並びが続くもの（AB と ABAB。2 * SHORT_CYCLE 個目までが同じなら、その先も同じ）は 1 つにする。noRepeat の枠は続けない（くり返しのつなぎ目も） */
export function cyclesOf(slots: Seq, noRepeat: ReadonlySet<number>): Seq[] {
  const seen = new Set<string>();
  const cycles: Seq[] = [];
  let seqs: Seq[] = [[]];
  for (let length = 1; length <= SHORT_CYCLE; length++) {
    seqs = seqs.flatMap((q) => slots.filter((s) => !(q.at(-1) === s && noRepeat.has(s))).map((s) => [...q, s]));
    const added = seqs.filter((q) => {
      if (length > 1 && q[0] === q.at(-1) && noRepeat.has(q[0]!)) return false;
      const key = repeat(q, 2 * SHORT_CYCLE).join();
      return !seen.has(key) && seen.add(key);
    });
    if (cycles.length + added.length > MAX_CYCLES) break;
    cycles.push(...added);
  }
  return cycles;
}

/** 並びを 1 か所だけ変えたもの（長さは同じ）。noRepeat の枠が続くものは除く */
export function neighborsOf(seq: Seq, slots: Seq, noRepeat: ReadonlySet<number>): Seq[] {
  const out: Seq[] = [];
  seq.forEach((at, i) => {
    const before = seq.slice(0, i);
    const after = seq.slice(i + 1);
    for (const s of slots) {
      if (s !== at) out.push([...before, s, ...after], [...before, s, at, ...after].slice(0, seq.length));
      out.push([...before, ...after, s]);
    }
    if (i > 0 && at !== seq[i - 1]) out.push([...seq.slice(0, i - 1), at, seq[i - 1]!, ...after]);
  });
  return out.filter((q) => !q.some((s, i) => s === q[i - 1] && noRepeat.has(s)));
}

/**
 * steps（1 つ以上）の順を探す。current: いまの指定（無ければ {}）。current も比べるので、結果はそれより低くならない。
 * onProgress: 良い順が見つかるたびに、そこまでの結果を知らせる。evaluateNew には、同じ順を 2 度渡さない。途中で null を返したら、そこまでの結果を返す
 * （オートの値も無ければ null）
 */
export async function searchBurstOrder(
  steps: readonly SearchStep[],
  current: BurstOrder,
  evaluateNew: EvaluateOrders,
  onProgress: (result: OrderSearchResult) => void,
): Promise<OrderSearchResult | null> {
  const known = new Map<string, OrderOutcome | null>();
  const evaluate: EvaluateOrders = async (orders) => {
    const keys = orders.map(orderKey);
    const asked = new Map(orders.flatMap((order, i) => (known.has(keys[i]!) ? [] : [[keys[i]!, order]])));
    if (asked.size > 0) {
      const outcomes = await evaluateNew([...asked.values()]);
      if (outcomes === null) return null;
      [...asked.keys()].forEach((key, i) => known.set(key, outcomes[i] ?? null));
    }
    return keys.map((key) => known.get(key)!);
  };

  const hasCurrent = steps.some(({ step }) => current[step] !== undefined);
  const first = await evaluate(hasCurrent ? [{}, current] : [{}]);
  if (first === null) return null;
  const auto = first[0] ?? null;
  if (auto === null) throw new Error('この編成を計算できませんでした');
  const start: FoundOrder = { order: {}, outcome: auto };
  const now = first[1] ?? null;
  let result: OrderSearchResult = {
    auto,
    current: now === null ? null : { order: current, outcome: now },
    best: start,
    short: start,
  };
  // best が短い順なら、short も同じ順にする。同じ値なら、短い順を best にする
  const keep = (next: Partial<OrderSearchResult>) => {
    result = { ...result, ...next };
    if (isShort(result.best.order)) result.short = result.best;
    else if (result.short.outcome.total >= result.best.outcome.total) result.best = result.short;
    onProgress(result);
  };
  if (now !== null && now.total > auto.total) keep({ best: result.current! });

  /** 順の結果を、計算できたものだけ高い順に返す。やめたら null */
  const ranked = async (orders: readonly BurstOrder[]): Promise<FoundOrder[] | null> => {
    const outcomes = await evaluate(orders);
    if (outcomes === null) return null;
    const found = orders
      .flatMap((order, i) => (outcomes[i] ? [{ order, outcome: outcomes[i] }] : []))
      .sort((a, b) => b.outcome.total - a.outcome.total);
    const top = found[0];
    if (top !== undefined && top.outcome.total > result.best.outcome.total) keep({ best: top });
    const short = found.find(({ order }) => isShort(order));
    if (short !== undefined && short.outcome.total > result.short.outcome.total) keep({ short });
    return found;
  };

  // 1. くり返し
  const cycles: { step: BurstStepKey; slots: Seq; noRepeat: ReadonlySet<number>; orders: Seq[] }[] = [];
  for (const { step, slots } of steps) {
    const alone = await evaluate(slots.map((s) => ({ [step]: [s] })));
    if (alone === null) return result;
    const noRepeat = new Set(slots.filter((_, i) => (alone[i]?.chainTimeouts ?? 0) > auto.chainTimeouts));
    cycles.push({ step, slots, noRepeat, orders: cyclesOf(slots, noRepeat) });
  }
  const seeds: FoundOrder[] = [start];
  if (steps.length > 1) {
    const pairs = cycles.reduce<BurstOrder[]>(
      (combined, { step, orders }) =>
        combined.flatMap((o) => [o, ...orders.filter((q) => q.length <= 2).map((q) => ({ ...o, [step]: q }))]),
      [{}],
    );
    const found = await ranked(pairs);
    if (found === null) return result;
    seeds.push(...found);
  }
  for (let pass = 0; pass < Math.min(steps.length, 2); pass++) {
    const before = result.short;
    for (const { step, orders } of cycles) {
      const base = result.short.order;
      const { [step]: _, ...others } = base;
      const found = await ranked([others, ...orders.map((q) => ({ ...others, [step]: q }))]);
      if (found === null) return result;
      seeds.push(...found);
    }
    if (result.short === before) break;
  }

  // 2. 直し
  const byTotal = (a: FoundOrder, b: FoundOrder) => b.outcome.total - a.outcome.total;
  /** 撃った並びの違う所の数 */
  const distance = (a: FoundOrder, b: FoundOrder) =>
    steps.reduce(
      (sum, { step }) => sum + a.outcome.fired[step].filter((s, i) => s !== b.outcome.fired[step][i]).length,
      0,
    );
  if (result.current !== null) seeds.push(result.current);
  const starts: FoundOrder[] = [];
  for (const seed of seeds.sort(byTotal))
    if (starts.length < STARTS && starts.every((s) => distance(s, seed) >= START_DISTANCE)) starts.push(seed);
  for (const seed of starts) {
    let at = seed;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const next = await ranked(
        cycles.flatMap(({ step, slots, noRepeat }) =>
          neighborsOf(at.outcome.fired[step].slice(0, MAX_BURST_ORDER), slots, noRepeat).map((q) => ({
            ...at.order,
            [step]: q,
          })),
        ),
      );
      if (next === null) return result;
      if (next[0] === undefined || next[0].outcome.total <= at.outcome.total) break;
      at = next[0];
    }
  }

  // 3. 値を下げずに短く書ければ、そちらにする（オートと同じになった段はオートに、くり返しはその 1 回分に）
  for (const { step } of steps) {
    const { order, outcome } = result.best;
    if (order[step] === undefined) continue;
    const { [step]: _, ...others } = order;
    const shorter = [others, { ...others, [step]: shortestCycle(outcome.fired[step].slice(0, MAX_BURST_ORDER)) }];
    const outcomes = await evaluate(shorter);
    if (outcomes === null) return result;
    const i = outcomes.findIndex((o) => o !== null && o.total >= outcome.total);
    if (i >= 0) keep({ best: { order: shorter[i]!, outcome: outcomes[i]! } });
  }
  return result;
}
