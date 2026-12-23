// @vitest-environment happy-dom
// 複数の編成の計算（useBatchComputation.ts）の割り振り: 手の空いた Worker に 1 件ずつ渡し、止まった Worker の件は取り戻してやり直す。
// 同じ件で止まり続けたらその件を失敗にし、動く Worker が無くなったら残りを失敗にして終える。dead の Worker は次の計算で作り直す。
// 受け取れなかった答え（messageerror）は、その件の失敗にする。
// Worker の組（batchWorkers.ts）を借りる使い手どうしの受け渡し: 後から借りた方が使い手になり、前の使い手の件の答えは捨てる。
// 借り手のいない間の Worker の状態・使わない組を捨てる時間。Worker の数（batchWorkerCount）
import type { TeamInput } from '@nikke/core';
import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers, requestTotal } from './__tests__/fakeWorker.ts';
import { BatchWorkers, batchWorkerCount } from './batchWorkers.ts';
import { ComputeCache, WORKER_HANG_MS, WORKER_RESTART_DELAY_MS, type Computed } from './compute.ts';
import { BATCH_MAX_RETRIES } from './batchDispatch.ts';
import { useBatchComputation } from './useBatchComputation.ts';

const inputsOf = (...totals: number[]) =>
  totals.map((total) => ({ total, slots: [], enemy: {} }) as unknown as TeamInput);

/** 計算する（入力は rerender で替える）。workers: 借りる組か、Worker の数（返したら捨てる組を作る。全編成の合計と同じ） */
function renderBatch(
  inputs: readonly TeamInput[],
  workers: number | BatchWorkers,
  { wrapper }: { wrapper?: typeof StrictMode } = {},
) {
  const cache = new ComputeCache(64);
  const pool = typeof workers === 'number' ? new BatchWorkers(workers, 0) : workers;
  return renderHook(({ inputs }) => useBatchComputation(inputs, cache, pool), {
    initialProps: { inputs },
    wrapper,
  });
}

/** 送られた件（入力の total）を Worker ごとに */
const postedTotals = () => FakeWorker.instances.map((w) => w.posted.map(requestTotal));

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

  it('fails an input whose answer cannot be read, and goes on with the next one on the same worker', () => {
    const { result } = renderBatch(inputsOf(1, 2), 1);
    act(() => FakeWorker.instances[0]!.dispatchEvent(new Event('messageerror')));
    expect(postedTotals()).toEqual([[1, 2]]);
    act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.results!.map(totalOf)).toEqual(['計算の結果を受け取れませんでした', 2]);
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

  it('sends only the inputs it does not remember, and drops the answers of the old inputs', () => {
    const { result, rerender } = renderBatch(inputsOf(1, 2), 1);
    for (let i = 0; i < 2; i++) act(() => FakeWorker.instances[0]!.reply());
    rerender({ inputs: inputsOf(1, 5, 2, 6) });
    // 1 と 2 は覚えている。5 を送る
    expect(result.current.pending).toEqual([false, true, false, true]);
    rerender({ inputs: inputsOf(7, 8) });
    // 前の入力の 5 の答えは捨てる
    act(() => FakeWorker.instances[0]!.reply());
    expect(postedTotals()).toEqual([[1, 2, 5, 7]]);
    for (let i = 0; i < 2; i++) act(() => FakeWorker.instances[0]!.reply());
    expect(result.current.computing).toBe(false);
    expect(result.current.results!.map(totalOf)).toEqual([7, 8]);
  });
});

describe('useBatchComputation with a borrowed set of workers (batchWorkers.ts)', () => {
  it('lends the same workers to another user after one gives them back', () => {
    const pool = new BatchWorkers(2);
    const a = renderBatch(inputsOf(1, 2), pool);
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(a.result.current.results!.map(totalOf)).toEqual([1, 2]);
    a.unmount();
    expect(liveWorkers()).toHaveLength(2);
    const b = renderBatch(inputsOf(3, 4), pool);
    expect(postedTotals()).toEqual([
      [1, 3],
      [2, 4],
    ]);
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(b.result.current.results!.map(totalOf)).toEqual([3, 4]);
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it('hands the workers to the later user, even when the earlier user gives them back after that (opening the popover)', () => {
    const pool = new BatchWorkers(2);
    const a = renderBatch(inputsOf(1, 2, 3), pool);
    expect(postedTotals()).toEqual([[1], [2]]);
    const b = renderBatch(inputsOf(4, 5), pool);
    // 後の使い手の件は、前の使い手の件の答えを待たずに送る
    expect(postedTotals()).toEqual([
      [1, 4],
      [2, 5],
    ]);
    a.unmount();
    act(() => FakeWorker.instances[0]!.reply());
    act(() => FakeWorker.instances[1]!.reply());
    expect(b.result.current.computing).toBe(false);
    expect(b.result.current.results!.map(totalOf)).toEqual([4, 5]);
    expect(liveWorkers()).toHaveLength(2);
  });

  it('takes "borrow, give back, borrow" under StrictMode', () => {
    const pool = new BatchWorkers(1);
    const { result } = renderBatch(inputsOf(1), pool, { wrapper: StrictMode });
    const [worker] = FakeWorker.instances;
    expect(FakeWorker.instances).toHaveLength(1);
    expect(postedTotals()).toEqual([[1, 1]]);
    // 返した札の件の答えは捨てる
    act(() => worker!.reply(undefined, worker!.posted[0]));
    expect(result.current.computing).toBe(true);
    act(() => worker!.reply());
    expect(result.current.results!.map(totalOf)).toEqual([1]);
  });

  it('drops the answers of the earlier user without telling it, and keeps the end of the later user right', () => {
    const pool = new BatchWorkers(2);
    const a = renderBatch(inputsOf(1, 2, 3), pool);
    const b = renderBatch(inputsOf(4, 5, 6), pool);
    const [w0, w1] = FakeWorker.instances;
    // 前の使い手の 1 の答えが後から届いても、どちらの結果にもせず、前の使い手の 3 も送らない
    act(() => w0!.reply(undefined, w0!.posted[0]));
    expect(postedTotals()).toEqual([
      [1, 4],
      [2, 5],
    ]);
    act(() => w0!.reply());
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
  });

  it('only keeps the workers right while nobody borrows them, and lends them to the next user', () => {
    const pool = new BatchWorkers(1);
    const a = renderBatch(inputsOf(1, 2), pool);
    a.unmount();
    const [worker] = FakeWorker.instances;
    // 返した件は見張らない
    act(() => worker!.reply());
    act(() => vi.advanceTimersByTime(WORKER_HANG_MS * 2));
    expect(worker!.terminated).toBe(false);
    // 止まって、作り直してもだめでも、誰にも知らせない
    FakeWorker.failCreates = Infinity;
    act(() => worker!.crash());
    waitRestarts();
    expect(liveWorkers()).toHaveLength(0);
    // 次の借り手は、あきらめた Worker を作り直して使う
    FakeWorker.failCreates = 0;
    const b = renderBatch(inputsOf(3), pool);
    expect(liveWorkers()).toHaveLength(1);
    act(() => liveWorkers()[0]!.reply());
    expect(b.result.current.results!.map(totalOf)).toEqual([3]);
  });

  it('throws the workers away when nobody borrows them for idleMs, and makes them again for the next user', () => {
    const pool = new BatchWorkers(1, 1000);
    const a = renderBatch(inputsOf(1), pool);
    a.unmount();
    act(() => vi.advanceTimersByTime(999));
    expect(liveWorkers()).toHaveLength(1);
    // 借りると、捨てるのをやめる
    const b = renderBatch(inputsOf(2), pool);
    act(() => vi.advanceTimersByTime(1000));
    expect(liveWorkers()).toHaveLength(1);
    b.unmount();
    act(() => vi.advanceTimersByTime(1000));
    expect(liveWorkers()).toHaveLength(0);
    const c = renderBatch(inputsOf(3), pool);
    expect(FakeWorker.instances).toHaveLength(2);
    act(() => liveWorkers()[0]!.reply());
    expect(c.result.current.results!.map(totalOf)).toEqual([3]);
  });

  it('tells the earlier user when another user borrows the workers or the workers are disposed, but not when it gives them back itself', () => {
    const pool = new BatchWorkers(1);
    const client = () => ({ answer: vi.fn(), stopped: vi.fn(), revoked: vi.fn() });
    const [a, b, c] = [client(), client(), client()];
    const first = pool.borrow(a);
    first.post(0, { input: inputsOf(1)[0]! }, null);
    pool.borrow(b);
    expect(a.revoked).toHaveBeenCalledTimes(1);
    expect(b.revoked).not.toHaveBeenCalled();
    // 取られた後は、答えも知らせも来ない
    FakeWorker.instances[0]!.reply();
    expect(a.answer).not.toHaveBeenCalled();
    expect(first.active).toBe(false);
    pool.dispose();
    expect(b.revoked).toHaveBeenCalledTimes(1);
    expect(a.revoked).toHaveBeenCalledTimes(1);
    const mine = pool.borrow(c);
    mine.release();
    pool.dispose();
    expect(c.revoked).not.toHaveBeenCalled();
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
