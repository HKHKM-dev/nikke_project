// バーストの撃つ順の探索（burstOrderSearch.ts）を走らせる所。ページに 1 つで、表示を切り替えても続く（plan/design-burst-order-search.md 4 節）。
// Worker の組は、最適編成計算と同じものを借りる（batchWorkers.ts の optimalPartyWorkers）。最適編成計算が走っている間は、ボタンを押せなくする
// （BurstOrderSearch.tsx）。走っている間に最適編成計算が組を借りたら、そこまでの結果で終える。
// 結果は、撃つ順の指定を除いた計算の入力の鍵（searchKey）と組で持つ。画面は、鍵がいまの編成と同じときだけ結果を出す
import type { BurstOrder, TeamInput } from '@nikke/core';
import { BatchDispatcher } from './batchDispatch.ts';
import { optimalPartyWorkers } from './batchWorkers.ts';
import { searchBurstOrder, type EvaluateOrders, type OrderSearchResult, type SearchStep } from './burstOrderSearch.ts';
import { errorMessage, inputKey, type Computed } from './compute.ts';
import { createValueStore } from './valueStore.ts';

export type OrderSearchState =
  | { kind: 'idle' }
  /** result: そこまでの結果（オートの値が出るまでは null）。evaluated: 計算した順の数 */
  | { kind: 'running'; key: string; result: OrderSearchResult | null; evaluated: number }
  /** stopped: 途中でやめた */
  | { kind: 'done'; key: string; result: OrderSearchResult; evaluated: number; stopped: boolean }
  | { kind: 'failed'; key: string; message: string };

const state = createValueStore<OrderSearchState>({ kind: 'idle' });
export const useOrderSearch = state.use;
export const getOrderSearch = state.get;

/** 進み具合を知らせる間隔（ms。1 件ごとに描き直さない） */
const PROGRESS_INTERVAL_MS = 100;

/** 走っている探索（無ければ null）。stop: Worker を返し、待っている計算を null で終える */
let live: { stop: () => void } | null = null;

/** 撃つ順の指定を除いた入力 */
function withoutOrder(input: TeamInput): TeamInput {
  const { burstOrder: _, ...rest } = input;
  return rest;
}

/** 探索の鍵。編成・育成・敵・設定のどれかが変われば変わり、撃つ順の指定では変わらない */
export const searchKey = (input: TeamInput): string => inputKey(withoutOrder(input));

/** やめる（そこまでの結果が出る） */
export const stopOrderSearch = (): void => live?.stop();

/** やめて、結果も消す（編成や設定が変わったとき） */
export function clearOrderSearch(): void {
  const run = live;
  live = null;
  run?.stop();
  if (state.get().kind !== 'idle') state.set({ kind: 'idle' });
}

function outcomeOf(computed: Computed) {
  if (!computed.ok || computed.result.burst === undefined) return null;
  const { totalDamage: total, burst } = computed.result;
  return { total, fullBursts: burst.fullBursts, chainTimeouts: burst.chainTimeouts, fired: burst.fired };
}

/** 探し始める（走っている間は何もしない）。input: いまの編成の計算の入力（撃つ順の指定を含む） */
export async function startOrderSearch(input: TeamInput, steps: readonly SearchStep[]): Promise<void> {
  if (live !== null) return;
  const key = searchKey(input);
  const base = withoutOrder(input);
  let result: OrderSearchResult | null = null;
  let evaluated = 0;
  let stopped = false;
  /** 待っている計算を null で終える */
  let abandon: (() => void) | null = null;
  let dispatcher: BatchDispatcher<number> | null = null;
  const run = {
    stop: () => {
      stopped = true;
      dispatcher?.lease.release();
      abandon?.();
    },
  };
  live = run;
  state.set({ kind: 'running', key, result, evaluated });
  let shownAt = 0;
  const show = () => {
    if (live !== run) return;
    shownAt = performance.now();
    state.set({ kind: 'running', key, result, evaluated });
  };
  try {
    const running = new BatchDispatcher<number>(optimalPartyWorkers(), run.stop);
    dispatcher = running;
    running.lease.remakeDead();
    const evaluate: EvaluateOrders = (orders) =>
      new Promise((resolve, reject) => {
        if (stopped) return resolve(null);
        abandon = () => resolve(null);
        const outcomes = orders.map((): ReturnType<typeof outcomeOf> => null);
        let next = 0;
        running.start({
          next: () => (next < orders.length ? next++ : undefined),
          request: (i) => ({ input: withOrder(base, orders[i]!) }),
          answer: (i, computed) => {
            outcomes[i] = outcomeOf(computed);
            evaluated++;
            if (performance.now() - shownAt >= PROGRESS_INTERVAL_MS) show();
          },
          fail: () => {},
          done: () => resolve(outcomes),
          allDead: (reason) => reject(new Error(reason)),
        });
      });
    const found = await searchBurstOrder(steps, input.burstOrder ?? {}, evaluate, (r) => {
      result = r;
      show();
    });
    if (live === run)
      state.set(found === null ? { kind: 'idle' } : { kind: 'done', key, result: found, evaluated, stopped });
  } catch (e) {
    if (live === run) state.set({ kind: 'failed', key, message: errorMessage(e) });
  } finally {
    dispatcher?.lease.release();
    if (live === run) live = null;
  }
}

function withOrder(base: TeamInput, order: BurstOrder): TeamInput {
  return Object.keys(order).length === 0 ? base : { ...base, burstOrder: order };
}

import.meta.hot?.dispose(() => clearOrderSearch());
