// バーストの撃つ順の探索を走らせる所（burstOrderStore.ts）: 偽の Worker で、途中でやめる・編成が変わる・組を取られる・落ちるときを見る
import type { BurstOrder, TeamInput } from '@nikke/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers } from './__tests__/fakeWorker.ts';
import { optimalPartyWorkers, resetOptimalPartyWorkers } from './batchWorkers.ts';
import { clearOrderSearch, getOrderSearch, searchKey, startOrderSearch, stopOrderSearch } from './burstOrderStore.ts';
import type { ComputeRequest } from './compute.ts';

const inputOf = (over: Partial<TeamInput> = {}) =>
  ({ slots: [], enemy: {}, durationSeconds: 180, burst: true, ...over }) as unknown as TeamInput;
const STEPS = [{ step: 'Step2' as const, slots: [0, 1] }];

/** 枠 1 を撃つ回が多いほど高い */
function answer(worker: FakeWorker, request: ComputeRequest) {
  const seq = (request.input.burstOrder as BurstOrder | undefined)?.Step2 ?? [0, 1];
  const fired = Array.from({ length: 6 }, (_, i) => seq[i % seq.length]!);
  const burst = {
    fullBursts: 6,
    chainTimeouts: 0,
    orderWaitSeconds: 0,
    fired: { Step1: [], Step2: fired, Step3: [] },
  };
  const totalDamage = 100 + fired.filter((s) => s === 1).length;
  worker.reply({ ok: true, result: { totalDamage, slots: [], enemyNotes: [], burst } }, request);
}

const answered = new Set<ComputeRequest>();
/** 届いている要求に 1 巡だけ答え、続きを送らせる。答えた数を返す */
async function answerAll(): Promise<number> {
  await Promise.resolve();
  let count = 0;
  for (const worker of FakeWorker.instances)
    for (const request of worker.posted.filter((r) => !answered.has(r))) {
      answered.add(request);
      answer(worker, request);
      count++;
    }
  for (let i = 0; i < 10; i++) await Promise.resolve();
  return count;
}

beforeEach(() => {
  installFakeWorker();
  answered.clear();
});
afterEach(() => {
  clearOrderSearch();
  resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

it('いちばん高い順を見つけ、鍵は撃つ順の指定で変わらない', async () => {
  const input = inputOf({ burstOrder: { Step2: [0] } });
  void startOrderSearch(input, STEPS);
  while ((await answerAll()) > 0);
  const done = getOrderSearch();
  if (done.kind !== 'done') throw new Error(done.kind);
  expect(done.result.best.order).toEqual({ Step2: [1] });
  expect(done.result.auto.total).toBe(103);
  expect(done.result.current!.outcome.total).toBe(100);
  expect(done.stopped).toBe(false);
  expect(done.key).toBe(searchKey(inputOf()));
  expect(done.key).not.toBe(searchKey(inputOf({ durationSeconds: 90 })));
  // 組を返しているので、次の探索も始められる
  void startOrderSearch(input, STEPS);
  expect(getOrderSearch().kind).toBe('running');
});

it('やめると、そこまでの結果が出て、後の答えは使わない', async () => {
  void startOrderSearch(inputOf(), STEPS);
  await answerAll();
  await answerAll();
  stopOrderSearch();
  await answerAll();
  const done = getOrderSearch();
  expect(done).toMatchObject({ kind: 'done', stopped: true });
  const posted = FakeWorker.instances.flatMap((w) => w.posted).length;
  await answerAll();
  expect(FakeWorker.instances.flatMap((w) => w.posted).length).toBe(posted);
  expect(getOrderSearch()).toBe(done);
});

it('オートの値が出る前にやめると、何も出さない', async () => {
  void startOrderSearch(inputOf(), STEPS);
  stopOrderSearch();
  await answerAll();
  expect(getOrderSearch()).toEqual({ kind: 'idle' });
});

it('消した直後に別の編成で始めると、前の探索の結果は出ない', async () => {
  void startOrderSearch(inputOf(), STEPS);
  await answerAll();
  clearOrderSearch();
  const next = inputOf({ durationSeconds: 90 });
  void startOrderSearch(next, STEPS);
  await answerAll();
  expect(getOrderSearch()).toMatchObject({ kind: 'running', key: searchKey(next) });
  while ((await answerAll()) > 0);
  expect(getOrderSearch()).toMatchObject({ kind: 'done', key: searchKey(next), stopped: false });
});

it('最適編成計算が Worker の組を借りたら、そこまでの結果で終える', async () => {
  void startOrderSearch(inputOf(), STEPS);
  await answerAll();
  optimalPartyWorkers().borrow({ answer: () => {}, stopped: () => {} });
  await answerAll();
  expect(getOrderSearch()).toMatchObject({ kind: 'done', stopped: true });
});

it('Worker が全部あきらめたら、失敗を出す', async () => {
  vi.useFakeTimers();
  try {
    void startOrderSearch(inputOf(), STEPS);
    FakeWorker.failCreates = Infinity;
    for (const worker of liveWorkers()) worker.crash();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getOrderSearch().kind).toBe('failed');
  } finally {
    vi.useRealTimers();
  }
});

it('あきらめた Worker は、次の探索の前に作り直す', async () => {
  vi.useFakeTimers();
  try {
    void startOrderSearch(inputOf(), STEPS);
    FakeWorker.failCreates = Infinity;
    for (const worker of liveWorkers()) worker.crash();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getOrderSearch().kind).toBe('failed');
    FakeWorker.failCreates = 0;
    void startOrderSearch(inputOf(), STEPS);
    while ((await answerAll()) > 0);
    expect(getOrderSearch().kind).toBe('done');
  } finally {
    vi.useRealTimers();
  }
});
