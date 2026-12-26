// 探索の評価器（evaluator.ts）: 偽の Worker で、手の空いた Worker への割り振り・覚え・止まった Worker の件のやり直し・計算できない編成・
// 送れなかったとき（作り直し待ち・構造化複製できない入力）・全部の Worker があきらめたとき・止めたとき・組を取られたとき・
// 覚えに入れる順・先回りの列・見込みの列を見る（探索と合わせた動きは buildAhead.test.ts・buildHint.test.ts）
import type { TeamInput } from '@nikke/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers, requestTotal } from '../__tests__/fakeWorker.ts';
import { BatchWorkers } from '../batchWorkers.ts';
import { WORKER_MAX_RESTARTS, WORKER_RESTART_DELAY_MS } from '../compute.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure } from './evaluator.ts';
import { UNCOMPUTABLE, type Members } from './search.ts';

/** 並びのニケの ID の合計を total にした入力（偽の Worker は、入力の total を総ダメージにして答える） */
const inputOf = (members: Members) =>
  ({ total: members.reduce<number>((sum, id) => sum + (id ?? 0), 0) }) as unknown as TeamInput;

const team = (...ids: number[]): Members => [...ids, null, null, null, null].slice(0, 5);

/** 送られた件（入力の total）を Worker ごとに */
const postedTotals = () => FakeWorker.instances.map((w) => w.posted.map(requestTotal));

/** 待っている promise の続き（then）を済ませる */
const flush = () => vi.advanceTimersByTimeAsync(0);

function evaluatorOf(
  size: number,
  options: { memo?: PartyMemo; input?: (members: Members) => TeamInput | null; pool?: BatchWorkers } = {},
) {
  const pool = options.pool ?? new BatchWorkers(size);
  const memo = options.memo ?? new PartyMemo();
  return {
    pool,
    memo,
    evaluator: createPartyEvaluator(pool, memo, [{ scope: '', inputOf: options.input ?? inputOf }]),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  installFakeWorker();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('PartyMemo', () => {
  it('remembers the totals by the members, and drops the oldest over the limit', () => {
    const memo = new PartyMemo(2);
    memo.set(team(1), 10);
    memo.set(team(2), 20);
    // 入れ直すと新しい扱いになる
    memo.set(team(1), 11);
    memo.set(team(3), 30);
    expect(memo.size).toBe(2);
    expect(memo.get(team(2))).toBeUndefined();
    expect(memo.entries()).toEqual([
      { members: team(1), total: 11 },
      { members: team(3), total: 30 },
    ]);
  });
});

describe('PartyMemo の区分', () => {
  it('keeps the totals of each scope apart, and counts the limit over all the scopes', () => {
    const memo = new PartyMemo(3);
    memo.set(team(1), 10, 'a');
    memo.set(team(1), 20, 'b');
    expect(memo.get(team(1), 'a')).toBe(10);
    expect(memo.get(team(1), 'b')).toBe(20);
    expect(memo.get(team(1))).toBeUndefined();
    memo.set(team(2), 21, 'b');
    expect(memo.size).toBe(3);
    // 上限を超えたら、いちばん長く値を入れていない区分の、いちばん古いものを消す
    memo.set(team(3), 22, 'b');
    expect(memo.size).toBe(3);
    expect(memo.entries('a')).toEqual([]);
    expect(memo.entries('b').map((t) => t.total)).toEqual([20, 21, 22]);
    memo.set(team(4), 11, 'a');
    expect(memo.entries('b').map((t) => t.total)).toEqual([21, 22]);
    expect(memo.entries('a').map((t) => t.total)).toEqual([11]);
    // 読んだ区分（touch）は、新しい扱いになる
    memo.touch('b');
    memo.set(team(5), 30, 'c');
    expect(memo.entries('b').map((t) => t.total)).toEqual([21, 22]);
    expect(memo.entries('a')).toEqual([]);
    expect(memo.entries('c').map((t) => t.total)).toEqual([30]);
  });

  it('reads and fills the scope of the target in the evaluator', async () => {
    const memo = new PartyMemo();
    memo.set(team(1), 100, 'a');
    const targets = [
      { scope: 'a', inputOf },
      { scope: 'b', inputOf },
    ];
    const evaluator = createPartyEvaluator(new BatchWorkers(1), memo, targets);
    // 相手 a は、覚えから答える。相手 b は、計算して、b の区分に覚える
    expect(await evaluator.evaluate([team(1)], () => {}, 0)).toEqual([100]);
    const result = evaluator.evaluate([team(1)], () => {}, 1);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([1]);
    expect(memo.get(team(1), 'a')).toBe(100);
    expect(memo.get(team(1), 'b')).toBe(1);
    await expect(evaluator.evaluate([team(1)], () => {}, 2)).rejects.toThrow(RangeError);
  });
});

describe('createPartyEvaluator', () => {
  it('hands one team at a time to a free worker, for the total only, and returns the totals in the order asked', async () => {
    const { evaluator } = evaluatorOf(2);
    const settled = vi.fn();
    const result = evaluator.evaluate([team(1), team(2), team(3)], settled, 0);
    expect(postedTotals()).toEqual([[1], [2]]);
    expect(FakeWorker.instances[0]!.last?.totalOnly).toBe(true);
    FakeWorker.instances[1]!.reply();
    expect(postedTotals()).toEqual([[1], [2, 3]]);
    FakeWorker.instances[1]!.reply();
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([1, 2, 3]);
    expect(settled).toHaveBeenCalledTimes(3);
  });

  it('answers from the memo without computing, and remembers what it computed', async () => {
    const memo = new PartyMemo();
    memo.set(team(1), 100);
    const { evaluator } = evaluatorOf(1, { memo });
    const settled = vi.fn();
    const result = evaluator.evaluate([team(1), team(2)], settled, 0);
    expect(postedTotals()).toEqual([[2]]);
    expect(settled).toHaveBeenCalledTimes(1);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([100, 2]);
    expect(memo.get(team(2))).toBe(2);
    // 全部が覚えにあれば、Worker に送らない
    expect(await evaluator.evaluate([team(2), team(1)], settled, 0)).toEqual([2, 100]);
    expect(postedTotals()).toEqual([[2]]);
  });

  it('does the team of a stopped worker again once, and gives it up when the worker stops again', async () => {
    const { evaluator, memo } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {}, 0);
    FakeWorker.instances[0]!.crash();
    // 作り直しを待っている間は送らない
    expect(postedTotals()).toEqual([[1]]);
    vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(postedTotals()).toEqual([[1], [1]]);
    liveWorkers()[0]!.crash();
    vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * 2);
    // 2 回止まった件はあきらめて、次の件へ進む
    expect(liveWorkers()[0]!.lastTotal).toBe(2);
    liveWorkers()[0]!.reply();
    expect(await result).toEqual([UNCOMPUTABLE, 2]);
    expect(memo.get(team(1))).toBeUndefined();
  });

  it('goes on with the other workers while a stopped worker is made again, then does its team again', async () => {
    const { evaluator } = evaluatorOf(2);
    const result = evaluator.evaluate([team(1), team(2), team(3)], () => {}, 0);
    FakeWorker.instances[0]!.crash();
    FakeWorker.instances[1]!.reply();
    expect(FakeWorker.instances[1]!.lastTotal).toBe(3);
    FakeWorker.instances[1]!.reply();
    // 止まった Worker の件は、作り直した知らせで戻ってくる
    vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS);
    expect(liveWorkers()[1]!.lastTotal).toBe(1);
    liveWorkers()[1]!.reply();
    expect(await result).toEqual([1, 2, 3]);
  });

  it('treats a team whose computation fails, or whose input cannot be made or sent, as not computable', async () => {
    const input = (members: Members) => {
      if (members[0] === 2) return null;
      if (members[0] === 3) throw new Error('入力を作れない');
      return inputOf(members);
    };
    const { evaluator, memo } = evaluatorOf(1, { input });
    const result = evaluator.evaluate([team(1), team(2), team(3), team(4), team(5)], () => {}, 0);
    // 2 と 3 は送らない
    expect(postedTotals()).toEqual([[1]]);
    const worker = FakeWorker.instances[0]!;
    // 4 は構造化複製できない
    const post = worker.postMessage.bind(worker);
    vi.spyOn(worker, 'postMessage').mockImplementation((message) => {
      if (requestTotal(message) === 4) throw new Error('DataCloneError');
      post(message);
    });
    worker.reply({ ok: false, error: '計算できない' });
    expect(worker.lastTotal).toBe(5);
    worker.reply();
    expect(await result).toEqual([UNCOMPUTABLE, UNCOMPUTABLE, UNCOMPUTABLE, UNCOMPUTABLE, 5]);
    expect(memo.size).toBe(1);
  });

  it('fails when every worker has given up', async () => {
    const { evaluator } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {}, 0);
    const failure = expect(result).rejects.toBeInstanceOf(PartySearchFailure);
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    await failure;
    // 失敗の後は、何も計算しない
    expect(await evaluator.evaluate([team(3)], () => {}, 0)).toBeNull();
  });

  it('makes the workers that gave up again when it starts', () => {
    const pool = new BatchWorkers(1);
    const first = evaluatorOf(1, { pool });
    void first.evaluator.evaluate([team(1)], () => {}, 0).catch(() => {});
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    FakeWorker.failCreates = 0;
    const second = evaluatorOf(1, { pool });
    void second.evaluator.evaluate([team(2)], () => {}, 0);
    expect(liveWorkers().map((w) => w.lastTotal)).toEqual([2]);
  });

  it('ends the waiting evaluate with null when stopped, returns the workers, and computes nothing after that', async () => {
    const { evaluator, pool } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {}, 0);
    evaluator.stop();
    expect(await result).toBeNull();
    expect(await evaluator.evaluate([team(3)], () => {}, 0)).toBeNull();
    // 返した組は、次の使い手がそのまま使える（止めた評価器の答えは来ない）
    const next = createPartyEvaluator(pool, new PartyMemo(), [{ scope: '', inputOf }]);
    const again = next.evaluate([team(4)], () => {}, 0);
    FakeWorker.instances[0]!.reply();
    expect(await again).toEqual([4]);
  });

  it('ends the waiting evaluate with null when another client borrows the workers, or the workers are disposed', async () => {
    const { evaluator, pool } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1)], () => {}, 0);
    pool.borrow({ answer: () => {}, stopped: () => {} });
    expect(await result).toBeNull();
    expect(await evaluator.evaluate([team(2)], () => {}, 0)).toBeNull();

    const other = evaluatorOf(1);
    const waiting = other.evaluator.evaluate([team(3)], () => {}, 0);
    other.pool.dispose();
    await flush();
    expect(await waiting).toBeNull();
  });
});

describe('覚えに入れる順と、先回りの列（plan/design-optimal-party-build-idle.md 3.1・6.1 節）', () => {
  const totalsIn = (memo: PartyMemo) => memo.entries().map((t) => t.total);

  it('remembers the totals when the batch ends, in the order asked, whatever order the answers come in', async () => {
    const { evaluator, memo } = evaluatorOf(3);
    const result = evaluator.evaluate([team(1), team(2), team(3)], () => {}, 0);
    for (const at of [2, 0]) FakeWorker.instances[at]!.reply();
    expect(memo.size).toBe(0);
    FakeWorker.instances[1]!.reply();
    await result;
    expect(totalsIn(memo)).toEqual([1, 2, 3]);
  });

  it('hands a team asked ahead to a worker only when no team of the batch is left, and computes a team once', async () => {
    const { evaluator, memo } = evaluatorOf(2);
    const ahead = evaluator.ahead.evaluate([team(1), team(2), team(3), team(4)], () => {}, 0);
    expect(postedTotals()).toEqual([[1], [2]]);
    const settled = vi.fn();
    // 2 は計算中（相乗りする）。4 は待っている（本来の列に移る）。5 は新しい
    const result = evaluator.evaluate([team(5), team(4), team(2)], settled, 0);
    FakeWorker.instances[0]!.reply();
    expect(settled).not.toHaveBeenCalled();
    FakeWorker.instances[0]!.reply();
    FakeWorker.instances[0]!.reply();
    expect(postedTotals()).toEqual([[1, 5, 4, 3], [2]]);
    FakeWorker.instances[1]!.reply();
    expect(await result).toEqual([5, 4, 2]);
    expect(settled).toHaveBeenCalledTimes(3);
    FakeWorker.instances[0]!.reply();
    expect(await ahead).toEqual([1, 2, 3, 4]);
    // 先に求めた値は、頼まれるまで覚えに入れない
    expect(totalsIn(memo)).toEqual([5, 4, 2]);
    expect(await evaluator.evaluate([team(3), team(1)], settled, 0)).toEqual([3, 1]);
    expect(totalsIn(memo)).toEqual([5, 4, 2, 3, 1]);
    expect(postedTotals().flat()).toHaveLength(5);
  });

  it('does not compute again a team that could not be computed ahead', async () => {
    const { evaluator } = evaluatorOf(1);
    const ahead = evaluator.ahead.evaluate([team(1)], () => {}, 0);
    FakeWorker.instances[0]!.reply({ ok: false, error: '計算できない' });
    expect(await ahead).toEqual([UNCOMPUTABLE]);
    expect(await evaluator.evaluate([team(1)], () => {}, 0)).toEqual([UNCOMPUTABLE]);
    expect(postedTotals()).toEqual([[1]]);
  });

  it('keeps the settled totals when stopped: those of the batch, then those computed ahead', async () => {
    const { evaluator, memo } = evaluatorOf(5);
    const ahead = evaluator.ahead.evaluate([team(1), team(2), team(6)], () => {}, 0);
    const result = evaluator.evaluate([team(3), team(4), team(5)], () => {}, 0);
    expect(postedTotals()).toEqual([[1], [2], [6], [3], [4]]);
    for (const at of [1, 0, 4, 3]) FakeWorker.instances[at]!.reply();
    // 5 と 6 が、まだ決まっていない
    evaluator.stop();
    expect([await result, await ahead]).toEqual([null, null]);
    expect(await evaluator.ahead.evaluate([team(7)], () => {}, 0)).toBeNull();
    expect(totalsIn(memo)).toEqual([3, 4, 1, 2]);
    expect(postedTotals().flat()).toHaveLength(6);
  });

  it('hands out no more and forgets what was not asked once dropped, and still answers the batches', async () => {
    const { evaluator, memo } = evaluatorOf(1);
    const ahead = evaluator.ahead.evaluate([team(1), team(2), team(3)], () => {}, 0);
    FakeWorker.instances[0]!.reply();
    evaluator.ahead.drop();
    expect(await ahead).toBeNull();
    expect(await evaluator.ahead.evaluate([team(4)], () => {}, 0)).toBeNull();
    // 2 は配った後。配っていなかった 3 も、頼まれれば計算する
    FakeWorker.instances[0]!.reply();
    expect(postedTotals()).toEqual([[1, 2]]);
    const result = evaluator.evaluate([team(3)], () => {}, 0);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([3]);
    evaluator.stop();
    expect(totalsIn(memo)).toEqual([3]);
  });

  it('tells the next evaluate that every worker gave up while only teams asked ahead were computed', async () => {
    const { evaluator } = evaluatorOf(1);
    const ahead = evaluator.ahead.evaluate([team(1)], () => {}, 0);
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    expect(await ahead).toBeNull();
    await expect(evaluator.evaluate([team(2)], () => {}, 0)).rejects.toBeInstanceOf(PartySearchFailure);
  });

  it('ends both with null when another client borrows the workers', async () => {
    const { evaluator, pool } = evaluatorOf(1);
    const waiting = [evaluator.evaluate([team(1)], () => {}, 0), evaluator.ahead.evaluate([team(2)], () => {}, 0)];
    pool.borrow({ answer: () => {}, stopped: () => {} });
    expect(await Promise.all(waiting)).toEqual([null, null]);
    expect(postedTotals()).toEqual([[1]]);
  });
});

describe('見込みの列（plan/design-optimal-party-build-next-slot.md 6.1 節）', () => {
  const totalsIn = (memo: PartyMemo) => memo.entries().map((t) => t.total);

  it('hands a hinted team only after the batch and the teams asked ahead, and computes a team once', async () => {
    const { evaluator, memo } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {}, 0);
    const ahead = evaluator.ahead.evaluate([team(3), team(4)], () => {}, 0);
    evaluator.hint([team(2), team(4), team(5)], 0);
    expect(postedTotals()).toEqual([[1]]);
    FakeWorker.instances[0]!.reply();
    expect(postedTotals()).toEqual([[1, 2]]);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([1, 2]);
    FakeWorker.instances[0]!.reply();
    FakeWorker.instances[0]!.reply();
    expect(await ahead).toEqual([3, 4]);
    FakeWorker.instances[0]!.reply();
    expect(postedTotals()).toEqual([[1, 2, 3, 4, 5]]);
    expect(totalsIn(memo)).toEqual([1, 2]);
    expect(await evaluator.evaluate([team(5), team(4)], () => {}, 0)).toEqual([5, 4]);
    expect(totalsIn(memo)).toEqual([1, 2, 5, 4]);
    expect(postedTotals().flat()).toHaveLength(5);
  });

  it('does not remember a hinted total until it is asked, and forgets a hinted total that was not asked when stopped', async () => {
    const { evaluator, memo } = evaluatorOf(2);
    const result = evaluator.evaluate([team(1)], () => {}, 0);
    evaluator.hint([team(2), team(3)], 0);
    expect(postedTotals()).toEqual([[1], [2]]);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([1]);
    FakeWorker.instances[1]!.reply();
    expect(totalsIn(memo)).toEqual([1]);
    evaluator.stop();
    expect(totalsIn(memo)).toEqual([1]);
  });

  it('drops queued hinted teams, keeps one already sent, and still computes a dropped team when asked later', async () => {
    const { evaluator, memo } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1)], () => {}, 0);
    evaluator.hint([team(2), team(3)], 0);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([1]);
    expect(postedTotals()).toEqual([[1, 2]]);
    evaluator.dropHint();
    FakeWorker.instances[0]!.reply();
    expect(postedTotals()).toEqual([[1, 2]]);
    expect(totalsIn(memo)).toEqual([1]);
    expect(await evaluator.evaluate([team(2)], () => {}, 0)).toEqual([2]);
    const again = evaluator.evaluate([team(3)], () => {}, 0);
    FakeWorker.instances[0]!.reply();
    expect(await again).toEqual([3]);
    expect(totalsIn(memo)).toEqual([1, 2, 3]);
    expect(postedTotals()).toEqual([[1, 2, 3]]);
  });

  it('does not compute again a team that could not be computed as a hint', async () => {
    const { evaluator } = evaluatorOf(1);
    evaluator.hint([team(1)], 0);
    FakeWorker.instances[0]!.reply({ ok: false, error: '計算できない' });
    expect(await evaluator.evaluate([team(1)], () => {}, 0)).toEqual([UNCOMPUTABLE]);
    expect(postedTotals()).toEqual([[1]]);
  });

  it('tells the next evaluate that every worker gave up while only hinted teams were computed', async () => {
    const { evaluator } = evaluatorOf(1);
    evaluator.hint([team(1)], 0);
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    await expect(evaluator.evaluate([team(2)], () => {}, 0)).rejects.toBeInstanceOf(PartySearchFailure);
  });
});
