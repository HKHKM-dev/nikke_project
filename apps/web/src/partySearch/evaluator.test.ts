// 探索の評価器（evaluator.ts）: 偽の Worker で、手の空いた Worker への割り振り・覚え・止まった Worker の件のやり直し・計算できない編成・
// 送れなかったとき（作り直し待ち・構造化複製できない入力）・全部の Worker があきらめたとき・止めたとき・組を取られたとき・
// 内訳のある計算（inspect）を見る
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
    expect(await evaluator.evaluate([team(1)], () => {})).toEqual([100]);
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
    const result = evaluator.evaluate([team(1), team(2), team(3)], settled);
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
    const result = evaluator.evaluate([team(1), team(2)], settled);
    expect(postedTotals()).toEqual([[2]]);
    expect(settled).toHaveBeenCalledTimes(1);
    FakeWorker.instances[0]!.reply();
    expect(await result).toEqual([100, 2]);
    expect(memo.get(team(2))).toBe(2);
    // 全部が覚えにあれば、Worker に送らない
    expect(await evaluator.evaluate([team(2), team(1)], settled)).toEqual([2, 100]);
    expect(postedTotals()).toEqual([[2]]);
  });

  it('does the team of a stopped worker again once, and gives it up when the worker stops again', async () => {
    const { evaluator, memo } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {});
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
    const result = evaluator.evaluate([team(1), team(2), team(3)], () => {});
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
    const result = evaluator.evaluate([team(1), team(2), team(3), team(4), team(5)], () => {});
    // 2 と 3 は送らない
    expect(postedTotals()).toEqual([[1]]);
    const worker = FakeWorker.instances[0]!;
    // 4 は構造化複製できない
    const post = worker.postMessage.bind(worker);
    vi.spyOn(worker, 'postMessage').mockImplementation((message) => {
      if (requestTotal('cancel' in message ? undefined : message) === 4) throw new Error('DataCloneError');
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
    const result = evaluator.evaluate([team(1), team(2)], () => {});
    const failure = expect(result).rejects.toBeInstanceOf(PartySearchFailure);
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    await failure;
    // 失敗の後は、何も計算しない
    expect(await evaluator.evaluate([team(3)], () => {})).toBeNull();
  });

  it('makes the workers that gave up again when it starts', () => {
    const pool = new BatchWorkers(1);
    const first = evaluatorOf(1, { pool });
    void first.evaluator.evaluate([team(1)], () => {}).catch(() => {});
    FakeWorker.failCreates = Infinity;
    FakeWorker.instances[0]!.crash();
    for (let i = 1; i <= WORKER_MAX_RESTARTS + 1; i++) vi.advanceTimersByTime(WORKER_RESTART_DELAY_MS * i);
    FakeWorker.failCreates = 0;
    const second = evaluatorOf(1, { pool });
    void second.evaluator.evaluate([team(2)], () => {});
    expect(liveWorkers().map((w) => w.lastTotal)).toEqual([2]);
  });

  it('ends the waiting evaluate with null when stopped, returns the workers, and computes nothing after that', async () => {
    const { evaluator, pool } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1), team(2)], () => {});
    evaluator.stop();
    expect(await result).toBeNull();
    expect(FakeWorker.instances[0]!.cancels).toBe(1);
    expect(await evaluator.evaluate([team(3)], () => {})).toBeNull();
    // 返した組は、次の使い手がそのまま使える（止めた評価器の答えは来ない）
    const next = createPartyEvaluator(pool, new PartyMemo(), [{ scope: '', inputOf }]);
    const again = next.evaluate([team(4)], () => {});
    FakeWorker.instances[0]!.reply();
    expect(await again).toEqual([4]);
  });

  it('inspects the teams with the full result, without using or filling the memo', async () => {
    const memo = new PartyMemo();
    memo.set(team(1), 100);
    const { evaluator } = evaluatorOf(1, { memo, input: (members) => (members[0] === 2 ? null : inputOf(members)) });
    const result = evaluator.inspect([team(1), team(2), team(3)]);
    // 覚えのある編成も計算する（内訳は覚えていない）。総ダメージだけの計算にはしない
    expect(postedTotals()).toEqual([[1]]);
    expect(FakeWorker.instances[0]!.last?.totalOnly).toBe(false);
    FakeWorker.instances[0]!.reply();
    FakeWorker.instances[0]!.reply({ ok: false, error: '計算できない' });
    // 入力を作れない編成と、計算が失敗した編成は null
    expect(await result).toEqual([{ totalDamage: 1, slots: [], enemyNotes: [] }, null, null]);
    expect(memo.get(team(1))).toBe(100);
    expect(memo.get(team(3))).toBeUndefined();
    evaluator.stop();
    expect(await evaluator.inspect([team(4)])).toBeNull();
  });

  it('ends the waiting evaluate with null when another client borrows the workers, or the workers are disposed', async () => {
    const { evaluator, pool } = evaluatorOf(1);
    const result = evaluator.evaluate([team(1)], () => {});
    pool.borrow({ answer: () => {}, stopped: () => {} });
    expect(await result).toBeNull();
    expect(await evaluator.evaluate([team(2)], () => {})).toBeNull();

    const other = evaluatorOf(1);
    const waiting = other.evaluator.evaluate([team(3)], () => {});
    other.pool.dispose();
    await flush();
    expect(await waiting).toBeNull();
  });
});
