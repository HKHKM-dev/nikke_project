// 全部の編成を組む探索（buildSearch.ts）と評価器（evaluator.ts）を、偽の Worker でつないで回す: 「1 編成ずつ」の段の先回り
// （plan/design-optimal-party-build-idle.md 6.1 節）が、答えの戻る順・Worker の本数に依らず、結果・件数・進み具合・覚えを変えないこと、
// 手の空いた Worker を使うこと、止めたとき・上限・Worker の失敗のときに配り続けないことを見る
import type { TeamInput } from '@nikke/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers, sentCount } from '../__tests__/fakeWorker.ts';
import { canFullBurst, stepOf, sumOf } from '../__tests__/partySearch.ts';
import { BatchWorkers } from '../batchWorkers.ts';
import { WORKER_RESTART_DELAY_MS } from '../compute.ts';
import { buildParties, type BuildProgress, type BuildResult } from './buildSearch.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure, type PartyEvaluator } from './evaluator.ts';
import { isEmptyTeam, type Members } from './search.ts';
import { selectBest } from './select.ts';

const EMPTY: Members = [null, null, null, null, null];
/** I が 2 人、II が 2 人、III が 7 人（2 編成に置くと、控えが 1 人残る） */
const POOL = [101, 102, 201, 202, 301, 302, 303, 304, 305, 306, 307];
/** 値の同じ並びが多い（覚えに入れる順が違うと、選び直しの答えが変わる）。先頭の席と敵の組でも変わる */
const value = (members: Members, group: number) =>
  sumOf()(members) + (members[0] === 306 ? 5 : 0) + (group === 1 && members.includes(301) ? 20 : 0);

/** 0 以上 1 未満の、決まった乱数 */
function randomOf(seed: number): () => number {
  let x = seed + 1;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}

type Options = {
  size: number;
  /** 答える順の乱数の種。無ければ、待っている Worker の全部が、1 回りごとに一斉に答える */
  seed?: number;
  ahead?: boolean;
  groups?: readonly number[];
  current?: readonly Members[];
  limit?: number;
  memo?: PartyMemo;
  /** 1 件答えるごとに呼ぶ（answered: 答えた件の数） */
  step?: (answered: number, evaluator: PartyEvaluator, pool: BatchWorkers) => void;
};

/** 探索を終わりまで回す。steps: 段が変わるたびの、段・件数・いちばん良い組。rounds: 答えた回数 */
async function run(options: Options) {
  const { size, seed, ahead = true, groups = [0, 0], limit, memo = new PartyMemo() } = options;
  FakeWorker.instances = [];
  const pool = new BatchWorkers(size);
  const inputOf = (group: number) => (members: Members) =>
    isEmptyTeam(members) ? null : ({ total: value(members, group) } as unknown as TeamInput);
  const targets = [...new Set(groups)].map((g) => ({ scope: String(g), inputOf: inputOf(g) }));
  const evaluator = createPartyEvaluator(pool, memo, targets);
  const steps: BuildProgress[] = [];
  let outcome: { result: BuildResult } | { error: unknown } | null = null;
  buildParties({
    current: options.current ?? groups.map(() => EMPTY),
    pool: POOL,
    sure: new Set(POOL),
    groups,
    controlledSlot: 2,
    stepOf,
    canFullBurst,
    evaluate: evaluator.evaluate,
    ahead: ahead ? evaluator.ahead : null,
    known: (group) => memo.entries(String(group)),
    select: (request) => Promise.resolve(selectBest(request)),
    ...(limit !== undefined && { limit }),
    onProgress: (p) => {
      if (p.phase !== steps.at(-1)?.phase) steps.push(p);
    },
  }).then(
    (result) => (outcome = { result }),
    (error: unknown) => (outcome = { error }),
  );
  const random = randomOf(seed ?? 0);
  const answered = new Map<FakeWorker, number>();
  let count = 0;
  let rounds = 0;
  const flush = () => vi.advanceTimersByTimeAsync(0);
  await flush();
  while (outcome === null) {
    const waiting = liveWorkers().filter((w) => w.posted.length > (answered.get(w) ?? 0));
    // 動ける Worker が無ければ、作り直しを待つ
    if (waiting.length === 0) await vi.advanceTimersByTimeAsync(WORKER_RESTART_DELAY_MS);
    for (const w of seed === undefined ? waiting : waiting.slice(Math.floor(random() * waiting.length)).slice(0, 1)) {
      answered.set(w, w.posted.length);
      w.reply();
      count++;
      options.step?.(count, evaluator, pool);
    }
    rounds++;
    await flush();
  }
  const sentAtEnd = sentCount();
  // 終わった後に答えが来ても、もう配らない
  for (const w of liveWorkers()) if (w.posted.length > (answered.get(w) ?? 0)) w.reply();
  await flush();
  expect(sentCount()).toBe(sentAtEnd);
  evaluator.stop();
  const entries = [...new Set(groups)].map((g) => memo.entries(String(g)));
  return { outcome: outcome as { result?: BuildResult; error?: unknown }, steps, entries, memo, rounds, count };
}

/** 有無と順で変わらないもの */
const seen = ({ outcome, steps, entries }: Awaited<ReturnType<typeof run>>) => ({ outcome, steps, entries });

beforeEach(() => {
  vi.useFakeTimers();
  installFakeWorker();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('building one by one ahead', () => {
  const CASES: [string, Partial<Options>][] = [
    ['one enemy', {}],
    ['an enemy for each team', { groups: [0, 1] }],
    ['the current teams', { current: [[101, 201, 301, 302, null], EMPTY] }],
    ['the limit in the exchange', { limit: 60 }],
    ['the limit while building one by one', { groups: [0, 1], limit: 700 }],
  ];

  it.each(CASES)('changes nothing but the time, for any order of the answers (%s)', async (_, options) => {
    const plain = await run({ size: 1, ahead: false, ...options });
    expect(plain.outcome.result!.end).toBe(options.limit === undefined ? 'settled' : 'limit');
    for (const [size, seed] of [
      [1, 1],
      [3, 2],
      [14, 3],
      [14, 4],
    ] as const) {
      expect(seen(await run({ size, seed, ...options }))).toEqual(seen(plain));
    }
  });

  it('uses the workers that would wait for the end of a batch', async () => {
    for (const groups of [
      [0, 0],
      [0, 1],
    ]) {
      const [plain, ahead] = [await run({ size: 14, ahead: false, groups }), await run({ size: 14, groups })];
      expect(ahead.rounds).toBeLessThan(plain.rounds);
      // 余分な計算は無い
      expect(ahead.count).toBe(plain.count);
    }
  });

  it('computes nothing the second time, and ends the same as without it', async () => {
    const second = async (ahead: boolean) => {
      const { memo } = await run({ size: 3, seed: 1, ahead });
      return run({ size: 3, seed: 1, ahead, memo });
    };
    const again = await second(true);
    expect(again.count).toBe(0);
    expect(seen(again)).toEqual(seen(await second(false)));
  });

  it('ends when stopped or when the workers are taken, and keeps every total settled by then', async () => {
    const total = (await run({ size: 5, seed: 1 })).count;
    for (const at of [3, 14, 40, Math.floor(total / 2), total - 1]) {
      for (const end of [
        (evaluator: PartyEvaluator) => evaluator.stop(),
        (_: PartyEvaluator, pool: BatchWorkers) => void pool.borrow({ answer: () => {}, stopped: () => {} }),
      ]) {
        const ended = await run({
          size: 5,
          seed: 1,
          step: (count, evaluator, pool) => {
            if (count === at) end(evaluator, pool);
          },
        });
        expect(ended.outcome.result!.end).toBe('stopped');
        expect(ended.count).toBe(at);
        expect(ended.memo.size).toBe(at);
      }
    }
  });

  it('ends the same when workers stop on the way, and fails when every worker gives up', async () => {
    const plain = await run({ size: 1, ahead: false });
    // 同じ件で 2 回落とすと計算できない編成になるので、間を空けて落とす
    for (const seed of [1, 2]) {
      const crashed = await run({
        size: 5,
        seed,
        step: (count) => {
          if ([5, 100, 200, 300].includes(count)) liveWorkers().at(-1)?.crash();
        },
      });
      expect(seen(crashed)).toEqual(seen(plain));
    }
    const failed = await run({
      size: 2,
      seed: 1,
      step: (count) => {
        if (count < 40) return;
        FakeWorker.failCreates = Infinity;
        for (const w of liveWorkers()) w.crash();
      },
    });
    expect(failed.outcome.error).toBeInstanceOf(PartySearchFailure);
  });
});
