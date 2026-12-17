// 探索を走らせる所の土台（「この編成を組み直す」の store.ts と、「全部の編成を組む」の buildStore.ts が、1 つずつ持つ）。
// 状態と購読・条件の見張り・覚え（evaluator.ts の PartyMemo）・評価器の貸し借りを持つ。
// Worker の組は、1 スロットの計算・裏の計算と同じ 1 つを借りる（batchWorkers.ts の optimalPartyWorkers）。借り手は 1 つだけなので、
// 走っている探索の印（running.ts）を付けてから借り、組を返してから印を外す。
// 条件（watch）: 値の鍵が変わったら覚えを捨て、探索の鍵（値の鍵と extra）が変わったら、探索を止めて結果を消す
import type { TeamInput } from '@nikke/core';
import { useSyncExternalStore } from 'react';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import { errorMessage } from '../compute.ts';
import { sameValues } from '../sameValues.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure, type PartyEvaluator } from './evaluator.ts';
import { beginSearch, endSearch, type SearchKind } from './running.ts';
import type { Members } from './search.ts';

/** 探索の条件。value: 編成の値を変えるもの（値の鍵）。extra: 探索の鍵に足すもの。どちらも、中身を === で比べる */
export type SearchConditions = { value: readonly unknown[]; extra: readonly unknown[] };

/** 進み具合を、値を求めた数だけが変わったときに知らせる間隔（ms。1 件ごとに描き直さない） */
const PROGRESS_INTERVAL_MS = 100;

/** 走っている 1 回の探索 */
export type SearchRun<State> = {
  /** いまの評価器（reborrow で替わる） */
  readonly evaluator: PartyEvaluator;
  readonly memo: PartyMemo;
  /** まだ走っているか（条件が変わって捨てられた・終わった後は false） */
  alive(): boolean;
  /** 止めるよう言われたか（評価器は、もう組を返している。reborrow で戻る） */
  stopped(): boolean;
  /** 途中の状態を出す。changed でなければ、間隔を空けて出す（next は、出すときだけ呼ぶ） */
  progress(changed: boolean, next: () => State): void;
  /** 評価器を借り直す（止めた探索の後に、もう 1 つ計算するとき。捨てられた探索・借りられないときは投げる） */
  reborrow(): void;
  /** 組を返してから、結果を出す。捨てられた探索なら何もしない */
  finish(next: State): void;
  /** 失敗で終える（finish と同じ扱い） */
  fail(error: unknown): void;
};

export type SearchSessionOptions<State> = {
  kind: SearchKind;
  idle: State;
  failed: (message: string) => State;
  /** 覚えの件数の上限（無ければ PartyMemo の既定） */
  memoLimit?: number;
  /** 探索を止める・捨てるときに、評価器のほかに止めるもの */
  onStop?: () => void;
};

export function createSearchSession<State extends { kind: string }>(options: SearchSessionOptions<State>) {
  const { kind, idle, failed } = options;
  type Live = { evaluator: PartyEvaluator; stopped: boolean };
  let state = idle;
  let running: Live | null = null;
  let memo: PartyMemo | null = null;
  /** 覚えの値を求めたときの、スキル定義を読めていない編成のニケ（定義を読めたかで、そのニケのいる並びの値が変わる） */
  let memoUnready = '';
  let conditions: SearchConditions | null = null;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };
  const setState = (next: State) => {
    state = next;
    notify();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const get = () => state;

  /** 探索を止めて、結果を消す */
  const discard = () => {
    const live = running;
    running = null;
    options.onStop?.();
    live?.evaluator.stop();
    endSearch(kind);
    if (state !== idle) setState(idle);
  };

  /** いまの条件を知らせる */
  const watch = (next: SearchConditions) => {
    const previous = conditions;
    conditions = next;
    if (previous === null) return;
    const sameValue = sameValues(previous.value, next.value);
    if (!sameValue) memo = null;
    if (!sameValue || !sameValues(previous.extra, next.extra)) discard();
  };

  /** 探索を止め、結果・覚え・条件を捨てる（テストの間に残さない） */
  const reset = () => {
    discard();
    memo = null;
    conditions = null;
  };

  /** 探索を止める（そこまでのいちばん良い結果が出る） */
  const stop = () => {
    if (running === null) return;
    running.stopped = true;
    options.onStop?.();
    running.evaluator.stop();
  };

  /** 結果を消す（走っている間は何もしない） */
  const clear = () => {
    if (running === null && state !== idle) setState(idle);
  };

  /**
   * 探索を始める。どちらかの探索が走っている間・評価器を借りられなかったときは null（後のほうは、失敗の状態にする）。
   * initial: 始めの状態。unready: スキル定義を読めていない編成のニケ（前と違えば、覚えを作り直す）。
   * inputOf: 並びから計算の入力を作る（計算しない並びは null）
   */
  const begin = (
    initial: State,
    unready: string,
    inputOf: (members: Members) => TeamInput | null,
  ): SearchRun<State> | null => {
    if (!beginSearch(kind)) return null;
    if (memo === null || unready !== memoUnready) memo = new PartyMemo(options.memoLimit);
    memoUnready = unready;
    const known = memo;
    const borrow = () => createPartyEvaluator(optimalPartyWorkers(), known, inputOf);
    setState(initial);
    let live: Live;
    try {
      live = { evaluator: borrow(), stopped: false };
    } catch (error) {
      endSearch(kind);
      setState(failed(`探索を始められませんでした: ${errorMessage(error)}`));
      return null;
    }
    running = live;
    let progressAt = performance.now();
    const alive = () => running === live;
    const finish = (next: State) => {
      if (!alive()) return;
      live.evaluator.stop();
      running = null;
      endSearch(kind);
      setState(next);
    };
    return {
      get evaluator() {
        return live.evaluator;
      },
      memo: known,
      alive,
      stopped: () => live.stopped,
      progress: (changed, next) => {
        if (!alive()) return;
        const now = performance.now();
        if (!changed && now - progressAt < PROGRESS_INTERVAL_MS) return;
        progressAt = now;
        setState(next());
      },
      reborrow: () => {
        if (!alive()) throw new Error('探索は、もう終わっています');
        live.evaluator.stop();
        live.evaluator = borrow();
        live.stopped = false;
      },
      finish,
      fail: (error) =>
        finish(
          failed(error instanceof PartySearchFailure ? error.message : `探索が止まりました: ${errorMessage(error)}`),
        ),
    };
  };

  return {
    get,
    use: (): State => useSyncExternalStore(subscribe, get),
    subscribe,
    notify,
    discard,
    watch,
    reset,
    stop,
    clear,
    begin,
  };
}
