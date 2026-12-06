// @vitest-environment happy-dom
// 複数の編成の計算（useBatchComputation.ts）の割り振り: 手の空いた Worker に 1 件ずつ渡し、止まった Worker の件は取り戻してやり直す。
// 同じ件で止まり続けたらその件を失敗にし、動く Worker が無くなったら残りを失敗にして終える。dead の Worker は次の計算で作り直す。
// 渡す順（schedule.order）に渡し、1 件の時間をその入力と組で知らせる。働く割合（schedule.duty）が 1 未満なら、1 件ごとに時間に比例して Worker の中で待たせる。まだ結果の無い件の数（remaining）は 1 件終わるたびに減らす。
// Worker の組（batchWorkers.ts）を借りる使い手どうしの受け渡し: 後から借りた方が使い手になり、前の使い手の件は取り消して答えを捨てる。
// 借り手のいない間の Worker の状態・1 件目の時間・使わない組を捨てる時間。Worker の数（batchWorkerCount）
import type { TeamInput } from '@nikke/core';
import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers, requestTotal } from './__tests__/fakeWorker.ts';
import { BatchWorkers, batchWorkerCount } from './batchWorkers.ts';
import { ComputeCache, WORKER_HANG_MS, WORKER_RESTART_DELAY_MS, type Computed } from './compute.ts';
import { BATCH_MAX_RETRIES, useBatchComputation, type BatchSchedule } from './useBatchComputation.ts';

const inputsOf = (...totals: number[]) =>
  totals.map((total) => ({ total, slots: [], enemy: {} }) as unknown as TeamInput);

const totalOfInput = (input: TeamInput) => (input as unknown as { total: number }).total;

function renderBatch(inputs: readonly TeamInput[], workers: number, totalOnly?: boolean) {
  const cache = new ComputeCache(64);
  return renderHook(({ inputs }) => useBatchComputation(inputs, cache, workers, totalOnly), {
    initialProps: { inputs },
  });
}

/** 送られた件（入力の total）を Worker ごとに */
const postedTotals = () => FakeWorker.instances.map((w) => w.posted.map(requestTotal));

const postedDelays = () => FakeWorker.instances.map((w) => w.posted.map((r) => r.delayMs ?? 0));

const totalOf = (c: Computed | null) => (c?.ok ? c.result.totalDamage : c === null ? null : c.error);

/** 止まった Worker の作り直しを、あきらめるまで待つ */
const waitRestarts = () => act(() => vi.runAllTimers());

beforeEach(() => {
  vi.useFakeTimers();
  installFakeWorker();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useBatchComputation', () => {
  it('hands one input at a time to a free worker', () => {
    const { result } = renderBatch(inputsOf(1, 2, 3), 2);
    expect(postedTotals()).toEqual([[1], [2]]);
    expect(result.current.computing).toBe(true);
    act(() => FakeWorker.instances[1]!.reply());
    expect(postedTotals()).toEqual([[1], [2, 3]]);
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([1, 2, 3]);
  });

  it('asks for the total damage only when totalOnly is set (the optimal party search), and the whole result otherwise', () => {
    renderBatch(inputsOf(1), 1, true);
    renderBatch(inputsOf(2), 1);
    expect(FakeWorker.instances.map((w) => w.last?.totalOnly)).toEqual([true, false]);
  });

  it('takes back the input of a stopped worker and does it again', () => {
    const { result } = renderBatch(inputsOf(1, 2), 1);
    act(() => FakeWorker.instances[0]!.crash());
    act(() => vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS));
    expect(postedTotals()).toEqual([[1], [1]]);
    act(() => liveWorkers()[0]!.reply());
    act(() => liveWorkers()[0]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([1, 2]);
  });

  it('fails an input that keeps stopping the workers, and computes the others', () => {
    const { result } = renderBatch(inputsOf(1, 2, 3, 4), 2);
    // 1 を受けた Worker は落ち、ほかの件には答える（答えると Worker の失敗の数は 0 に戻る）
    for (let step = 0; step < 20 && result.current.computing; step++) {
      act(() => {
        for (const w of liveWorkers()) if (w.lastTotal === 1) w.crash('1 で落ちた');
      });
      act(() => {
        for (const w of liveWorkers()) if (w.lastTotal !== undefined && w.lastTotal !== 1) w.reply();
      });
      act(() => vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS));
    }
    expect(result.current.computing).toBe(false);
    const [first, ...rest] = result.current.results!;
    expect(first).toEqual({ ok: false, error: expect.stringContaining('1 で落ちた') });
    expect(rest.map(totalOf)).toEqual([2, 3, 4]);
    expect(
      postedTotals()
        .flat()
        .filter((t) => t === 1),
    ).toHaveLength(BATCH_MAX_RETRIES + 1);
  });

  it('fails the rest when no worker is left', () => {
    FakeWorker.failCreates = Infinity;
    const { result } = renderBatch(inputsOf(1, 2), 2);
    expect(result.current.computing).toBe(true);
    waitRestarts();
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([
      expect.stringContaining('Worker を作れません'),
      expect.stringContaining('Worker を作れません'),
    ]);
  });

  it('makes the dead workers again for the next inputs', () => {
    FakeWorker.failCreates = Infinity;
    const { result, rerender } = renderBatch(inputsOf(1), 1);
    waitRestarts();
    expect(result.current.computing).toBe(false);
    FakeWorker.failCreates = 0;
    rerender({ inputs: inputsOf(2) });
    expect(liveWorkers()).toHaveLength(1);
    act(() => liveWorkers()[0]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([2]);
  });

  it('does not stay computing when the remade worker cannot be made', () => {
    const { result } = renderBatch(inputsOf(1), 1);
    FakeWorker.failCreates = Infinity;
    act(() => FakeWorker.instances[0]!.crash());
    waitRestarts();
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([expect.stringContaining('Worker を作れません')]);
  });

  it('waits out an answer of the old inputs and computes the new inputs from the start', () => {
    const { result, rerender } = renderBatch(inputsOf(1, 2), 1);
    expect(postedTotals()).toEqual([[1]]);
    rerender({ inputs: inputsOf(3) });
    // Worker は前の入力の 1 を計算中なので、新しい入力はまだ送らない（Worker に待ちの列を積まない）
    expect(postedTotals()).toEqual([[1]]);
    expect(result.current.computing).toBe(true);
    // 前の入力の答えが後から届いても、新しい入力の結果にはしない。2 は送らず、3 を送る
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[1, 3]]);
    expect(result.current.computing).toBe(true);
    expect(result.current.results).toBeNull();
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([3]);
  });

  it('does not do again the input of the old inputs when its worker stops after the inputs change', () => {
    const { result, rerender } = renderBatch(inputsOf(1), 1);
    rerender({ inputs: inputsOf(2) });
    act(() => FakeWorker.instances[0]!.crash());
    act(() => vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS));
    // 作り直した Worker には、前の入力の 1 ではなく新しい入力の 2 を送る
    expect(postedTotals()).toEqual([[1], [2]]);
    act(() => liveWorkers()[0]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([2]);
  });

  it('throws the workers away on unmount', () => {
    const { unmount } = renderBatch(inputsOf(1, 2), 2);
    expect(liveWorkers()).toHaveLength(2);
    unmount();
    expect(liveWorkers()).toHaveLength(0);
  });

  it('hands the inputs in the given order, keeps the results in input order, and reports the time of each input but the first of a worker', () => {
    const inputs = inputsOf(1, 2, 3);
    const timed: number[] = [];
    const cache = new ComputeCache(64);
    const { result } = renderHook(() =>
      useBatchComputation(inputs, cache, 1, false, {
        order: [2, 0, 1],
        onTimed: (input, ms) => {
          expect(ms).toBeGreaterThanOrEqual(0);
          timed.push((input as unknown as { total: number }).total);
        },
      }),
    );
    for (let i = 0; i < 3; i++) act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[3, 1, 2]]);
    // 1 件目（3）は Worker の立ち上げを含むので知らせない
    expect(timed).toEqual([1, 2]);
    expect(result.current.results!.map(totalOf)).toEqual([1, 2, 3]);
  });

  it('hands the inputs in input order when the order does not have as many entries as the inputs', () => {
    const inputs = inputsOf(1, 2, 3);
    const cache = new ComputeCache(64);
    renderHook(() => useBatchComputation(inputs, cache, 1, false, { order: [1, 0] }));
    for (let i = 0; i < 3; i++) act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[1, 2, 3]]);
  });

  it('counts down the inputs left at each answer, while the results wait for the last one', () => {
    const { result } = renderBatch(inputsOf(1, 2, 3), 1);
    expect(result.current.remaining).toBe(3);
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.remaining).toBe(2);
    expect(result.current.results).toBeNull();
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.remaining).toBe(1);
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.remaining).toBe(0);
    expect(result.current.results!.map(totalOf)).toEqual([1, 2, 3]);
  });

  it('does not count the remembered inputs from the first render, nor the answers of the old inputs', () => {
    const { result, rerender } = renderBatch(inputsOf(1, 2), 1);
    for (let i = 0; i < 2; i++) act(() => FakeWorker.instances[0]!.reply());
    rerender({ inputs: inputsOf(1, 5, 2, 6) });
    // 1 と 2 は覚えている。5 を送る
    expect(result.current.remaining).toBe(2);
    rerender({ inputs: inputsOf(7, 8) });
    expect(result.current.remaining).toBe(2);
    // 前の入力の 5 の答えは数えない
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[1, 2, 5, 7]]);
    expect(result.current.remaining).toBe(2);
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.remaining).toBe(1);
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.remaining).toBe(0);
    expect(result.current.results!.map(totalOf)).toEqual([7, 8]);
  });
  it('rests each worker in the worker, in proportion to the time of its input, when the duty is below 1', () => {
    const inputs = inputsOf(1, 2, 3, 4);
    const cache = new ComputeCache(64);
    renderHook(() => useBatchComputation(inputs, cache, 2, false, { duty: 0.25 }));
    // 2 本目は少し遅れて始める
    expect(postedTotals()).toEqual([[1], [2]]);
    expect(postedDelays()).toEqual([[0], [40]]);
    // 1 件目は Worker の立ち上げを含むので、その後は休ませない
    act(() => vi.advanceTimersByTime(100));
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedDelays()).toEqual([[0, 0], [40]]);
    // 2 件目からは、100 ms かかったら 300 ms（100 × (1 / 0.25 − 1)）待たせて、すぐ渡す（画面のタイマーで待たない）
    act(() => vi.advanceTimersByTime(100));
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[1, 3, 4], [2]]);
    expect(postedDelays()).toEqual([[0, 0, 300], [40]]);
  });

  it('measures the time of an input after its wait, and keeps the duty above 0', () => {
    const inputs = inputsOf(1, 2, 3);
    const cache = new ComputeCache(64);
    const timed: number[] = [];
    renderHook(() => useBatchComputation(inputs, cache, 1, false, { duty: 0, onTimed: (_, ms) => timed.push(ms) }));
    act(() => FakeWorker.instances[0]!.reply());
    act(() => vi.advanceTimersByTime(10));
    act(() => FakeWorker.instances[0]!.reply());
    // duty 0 は下限 0.05 にする: 10 × (1 / 0.05 − 1) = 190
    expect(postedDelays()).toEqual([[0, 0, 190]]);
    act(() => vi.advanceTimersByTime(190 + 20));
    act(() => FakeWorker.instances[0]!.reply());
    expect(timed).toEqual([10, 20]);
  });
});

describe('useBatchComputation with a borrowed set of workers (batchWorkers.ts)', () => {
  /** 組を借りて計算する（入力は描き直しても同じものを渡す） */
  function borrow(pool: BatchWorkers, inputs: readonly TeamInput[], schedule: BatchSchedule = {}) {
    const cache = new ComputeCache(64);
    return renderHook(() => useBatchComputation(inputs, cache, pool, false, schedule));
  }

  const cancels = () => FakeWorker.instances.map((w) => w.cancels);

  it('lends the same workers to another user after one gives them back', () => {
    const pool = new BatchWorkers(2);
    const a = borrow(pool, inputsOf(1, 2));
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(a.result.current.results!.map(totalOf)).toEqual([1, 2]);
    a.unmount();
    expect(liveWorkers()).toHaveLength(2);
    const b = borrow(pool, inputsOf(3, 4));
    expect(postedTotals()).toEqual([
      [1, 3],
      [2, 4],
    ]);
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(b.result.current.results!.map(totalOf)).toEqual([3, 4]);
    expect(FakeWorker.instances).toHaveLength(2);
    expect(cancels()).toEqual([0, 0]);
  });

  it('hands the workers to the later user, even when the earlier user gives them back after that (opening the popover)', () => {
    const pool = new BatchWorkers(2);
    const a = borrow(pool, inputsOf(1, 2, 3));
    expect(postedTotals()).toEqual([[1], [2]]);
    const b = borrow(pool, inputsOf(4, 5));
    // 前の使い手の件には取り消しを送り、後の使い手の件はすぐ送る
    expect(cancels()).toEqual([1, 1]);
    expect(postedTotals()).toEqual([
      [1, 4],
      [2, 5],
    ]);
    a.unmount();
    expect(cancels()).toEqual([1, 1]);
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(b.result.current.computing).toBe(false);
    expect(b.result.current.results!.map(totalOf)).toEqual([4, 5]);
    expect(liveWorkers()).toHaveLength(2);
  });

  it('takes "borrow, give back, borrow" under StrictMode', () => {
    const pool = new BatchWorkers(1);
    const inputs = inputsOf(1);
    const cache = new ComputeCache(64);
    const { result } = renderHook(() => useBatchComputation(inputs, cache, pool), { wrapper: StrictMode });
    const [worker] = FakeWorker.instances;
    expect(FakeWorker.instances).toHaveLength(1);
    expect(worker!.cancels).toBe(1);
    expect(postedTotals()).toEqual([[1, 1]]);
    // 返した札の件の答えは捨てる
    act(() => worker!.reply(undefined, worker!.posted[0]));
    expect(result.current.computing).toBe(true);
    act(() => worker!.reply());
    expect(result.current.results!.map(totalOf)).toEqual([1]);
  });

  it('drops the answers of the earlier user without telling it, and keeps the count and the end of the later user right', () => {
    const pool = new BatchWorkers(2);
    const timedA: number[] = [];
    const timedB: number[] = [];
    const a = borrow(pool, inputsOf(1, 2, 3), { onTimed: (input) => timedA.push(totalOfInput(input)) });
    const b = borrow(pool, inputsOf(4, 5, 6), { onTimed: (input) => timedB.push(totalOfInput(input)) });
    const [w0, w1] = FakeWorker.instances;
    // 前の使い手の 1 の答えが後から届いても、どちらにも数えず、前の使い手の 3 も送らない
    act(() => w0!.reply(undefined, w0!.posted[0]));
    expect(a.result.current.remaining).toBe(3);
    expect(b.result.current.remaining).toBe(3);
    act(() => w0!.reply());
    expect(b.result.current.remaining).toBe(2);
    expect(postedTotals()).toEqual([
      [1, 4, 6],
      [2, 5],
    ]);
    act(() => w1!.reply());
    act(() => w0!.reply());
    expect(b.result.current.computing).toBe(false);
    expect(b.result.current.results!.map(totalOf)).toEqual([4, 5, 6]);
    expect(a.result.current.computing).toBe(true);
    expect(a.result.current.results).toBeNull();
    expect(timedA).toEqual([]);
    // 4・5 は、前の使い手の件を計算していたかもしれない Worker に送ったので、時間を知らせない
    expect(timedB).toEqual([6]);
  });

  it('cancels the resting inputs when a user with a duty below 1 hands over to a user with duty 1, and does not carry the rest over', () => {
    const pool = new BatchWorkers(2);
    borrow(pool, inputsOf(1, 2, 3, 4), { duty: 0.25 });
    act(() => vi.advanceTimersByTime(100));
    act(() => FakeWorker.instances[0]!.reply());
    act(() => vi.advanceTimersByTime(100));
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedDelays()).toEqual([[0, 0, 300], [40]]);
    borrow(pool, inputsOf(5, 6));
    expect(cancels()).toEqual([1, 1]);
    expect(postedTotals()).toEqual([
      [1, 3, 4, 5],
      [2, 6],
    ]);
    expect(postedDelays()).toEqual([
      [0, 0, 300, 0],
      [40, 0],
    ]);
  });

  it('only keeps the workers right while nobody borrows them, and lends them to the next user', () => {
    const pool = new BatchWorkers(1);
    const onTimed = vi.fn();
    const a = borrow(pool, inputsOf(1, 2), { onTimed });
    a.unmount();
    const [worker] = FakeWorker.instances;
    expect(worker!.cancels).toBe(1);
    // 取り消した件の答えは誰にも知らせず、取り消した件は見張らない
    act(() => worker!.reply());
    act(() => vi.advanceTimersByTime(WORKER_HANG_MS * 2));
    expect(worker!.terminated).toBe(false);
    // 止まって、作り直してもだめでも、誰にも知らせない
    FakeWorker.failCreates = Infinity;
    act(() => worker!.crash());
    waitRestarts();
    expect(liveWorkers()).toHaveLength(0);
    expect(onTimed).not.toHaveBeenCalled();
    // 次の借り手は、あきらめた Worker を作り直して使う
    FakeWorker.failCreates = 0;
    const b = borrow(pool, inputsOf(3));
    expect(liveWorkers()).toHaveLength(1);
    act(() => liveWorkers()[0]!.reply());
    expect(b.result.current.results!.map(totalOf)).toEqual([3]);
  });

  it('reports the time of the first answer to the second user, but not the first answer of a remade worker', () => {
    const pool = new BatchWorkers(1);
    const timedA: number[] = [];
    const a = borrow(pool, inputsOf(1, 2), { onTimed: (input) => timedA.push(totalOfInput(input)) });
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[0]!.reply());
    expect(timedA).toEqual([2]);
    a.unmount();
    const timedB: number[] = [];
    borrow(pool, inputsOf(3, 4), { onTimed: (input) => timedB.push(totalOfInput(input)) });
    act(() => FakeWorker.instances[0]!.reply());
    expect(timedB).toEqual([3]);
    // 4 で落ちて作り直した Worker の 1 件目（4 のやり直し）は知らせない
    act(() => FakeWorker.instances[0]!.crash());
    act(() => vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS));
    act(() => liveWorkers()[0]!.reply());
    expect(requestTotal(liveWorkers()[0]!.last)).toBe(4);
    expect(timedB).toEqual([3]);
  });

  it('throws the workers away when nobody borrows them for idleMs, and makes them again for the next user', () => {
    const pool = new BatchWorkers(1, 1000);
    const a = borrow(pool, inputsOf(1));
    a.unmount();
    act(() => vi.advanceTimersByTime(999));
    expect(liveWorkers()).toHaveLength(1);
    // 借りると、捨てるのをやめる
    const b = borrow(pool, inputsOf(2));
    act(() => vi.advanceTimersByTime(1000));
    expect(liveWorkers()).toHaveLength(1);
    b.unmount();
    act(() => vi.advanceTimersByTime(1000));
    expect(liveWorkers()).toHaveLength(0);
    const c = borrow(pool, inputsOf(3));
    expect(FakeWorker.instances).toHaveLength(2);
    act(() => liveWorkers()[0]!.reply());
    expect(c.result.current.results!.map(totalOf)).toEqual([3]);
  });
});

describe('batchWorkerCount (batchWorkers.ts)', () => {
  it('leaves a core for the screen up to 8 workers, and uses half of the logical processors above that, up to 16', () => {
    const count = (cores: number) => {
      vi.stubGlobal('navigator', { hardwareConcurrency: cores });
      return batchWorkerCount();
    };
    expect([1, 2, 4, 8, 9, 12, 16, 17].map(count)).toEqual([1, 1, 3, 7, 8, 8, 8, 8]);
    expect([18, 20, 24, 28, 32, 64].map(count)).toEqual([9, 10, 12, 14, 16, 16]);
  });
});
