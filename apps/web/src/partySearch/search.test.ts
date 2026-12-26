// 1 つの編成を良くなる所まで進める部品（search.ts）: 表から値を返す偽の評価器で、空きの埋め方（filledMembers）・座標降下・席の並び・
// フルバーストでの絞りと絞らない場合・同じ値では替えないこと・計算できない編成・止めたとき・評価器の誤り・足切りと、その持ち越し・並び順を試す入れ替え・
// 値を求める口（Measurer）の上限と終わり方を見る
import { describe, expect, it } from 'vitest';
import { canFullBurst, fakeEvaluator, stepOf, sumOf } from '../__tests__/partySearch.ts';
import {
  filledMembers,
  improveTeam,
  Measurer,
  membersKey,
  membersOfKey,
  seatings,
  UNCOMPUTABLE,
  type Evaluate,
  type ImproveSetup,
  type Members,
} from './search.ts';

/**
 * start の値を求めてから、そこから improveTeam で進める（上限なし）。asked: 評価器に渡った並び（渡った順。start を含む）。
 * wrap: 評価器を差し替える（止める・誤りを返す）
 */
async function improveFrom(
  start: Members,
  pool: readonly number[],
  value: (members: Members) => number,
  extra: Partial<ImproveSetup> = {},
  wrap: (evaluate: Evaluate) => Evaluate = (evaluate) => evaluate,
) {
  const fake = fakeEvaluator(value);
  const measurer = new Measurer(wrap(fake.evaluate), Infinity, () => {});
  const [from] = await measurer.measure([start], 0);
  const result = await improveTeam(from!, { measurer, group: 0, pool, canFullBurst, ...extra });
  return { result, measurer, asked: fake.asked };
}

describe('membersKey', () => {
  it('goes back to the members', () => {
    const members = [101, null, 301, null, 202];
    expect(membersKey(members)).toBe('101,,301,,202');
    expect(membersOfKey(membersKey(members))).toEqual(members);
  });
});

describe('seatings', () => {
  it('lists every seating of five members once', () => {
    const all = seatings([1, 2, 3, 4, 5]);
    expect(all).toHaveLength(120);
    expect(new Set(all.map(membersKey)).size).toBe(120);
  });

  it('treats the empty seats as one kind (the same seating is listed once)', () => {
    // 5 席に 3 人: 5 × 4 × 3
    expect(seatings([1, null, 2, null, 3])).toHaveLength(60);
    expect(seatings([null, null, null, null, null])).toEqual([[null, null, null, null, null]]);
  });
});

describe('filledMembers', () => {
  const solo = (id: number) => id % 100;

  it('fills the missing steps first, then burst III by value, then any step', () => {
    const pool = [101, 105, 201, 301, 305, 309, 950];
    // I と II が無い: I の 105、II の 201 を先に入れ、残りは III の大きい順
    expect(filledMembers([null, null, 301, null, null], pool, stepOf, solo)).toEqual([105, 201, 301, 309, 305]);
    // III が尽きたら段を問わず大きい順（全段階のニケは使わない）
    expect(filledMembers([null, null, null, null, null], [101, 105, 201, 301, 950], stepOf, solo)).toEqual([
      105,
      201,
      301,
      101,
      null,
    ]);
  });

  it('keeps the members of the team where they are', () => {
    expect(filledMembers([301, null, 201, 101, null], [101, 201, 301, 302, 303], stepOf, solo)).toEqual([
      301, 303, 201, 101, 302,
    ]);
  });
});

describe('improveTeam', () => {
  const start = [101, 201, 301, 302, 303];
  const pool = [101, 102, 103, 104, 105, 201, 202, 301, 302, 303, 304, 305, 306, 307, 308, 309];

  async function run(prune: number | undefined) {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, Infinity, () => {});
    const [from] = await measurer.measure([start], 0);
    const result = await improveTeam(from!, { measurer, group: 0, pool, canFullBurst, prune });
    return { result, asked: fake.asked };
  }

  it('swaps each slot for the best candidate until no swap makes the total larger', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    const { result, measurer } = await improveFrom([101, 201, 301, 302, 303], pool, sumOf());
    // I は 102、II は 202、III は 309・303・302 が残る
    expect([...result.members].sort()).toEqual([102, 202, 302, 303, 309]);
    expect(result.total).toBe(2 + 2 + 2 + 3 + 9);
    expect(measurer.outcome).toBe('settled');
  });

  it('does not swap for the same total, and asks for each arrangement once', async () => {
    const start = [101, 201, 301, 302, 303];
    const { result, measurer, asked } = await improveFrom(start, [101, 102, 201, 202, 301, 302, 303, 304], () => 7);
    expect(result.members).toBe(start);
    expect(result.total).toBe(7);
    expect(new Set(asked).size).toBe(asked.length);
    expect(measurer.evaluated).toBe(asked.length);
  });

  it('computes only the teams that make a full burst, and skips a slot where no candidate makes one', async () => {
    // 309 は値がいちばん大きいが、I・II の枠に入れるとフルバーストが起きない（その枠は、ほかに候補がいないので何も計算しない）
    const { result, asked } = await improveFrom([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 309], sumOf());
    expect(result.members).toEqual([101, 201, 309, 302, 303]);
    expect(asked.map(membersOfKey).every(canFullBurst)).toBe(true);
  });

  it('does not narrow by the full burst while neither the team nor any candidate makes one (a slot, and the seatings)', async () => {
    // II がいないので、どの入れ替えでも、どの並べ方でもフルバーストは起きない。値だけで比べる
    const bonus = (members: Members) => sumOf()(members) + (members[0] === 309 ? 100 : 0);
    const { result } = await improveFrom([101, 301, 302, 303, 304], [101, 102, 301, 302, 303, 304, 309], bonus, {
      canFullBurst: () => false,
    });
    expect(result.members[0]).toBe(309);
    expect([...result.members].sort()).toEqual([102, 302, 303, 304, 309]);
  });

  it('tries every seating of the settled team, and goes back to swapping when one is better', async () => {
    // 301 は枠 0 にいると大きい。枠 0 に 301 が着いた後は、枠 4 の 305 が大きい（並べ直した後の入れ替えでだけ見つかる）
    const value = (members: Members) =>
      sumOf({ 101: 1, 201: 1, 301: 1, 302: 1, 303: 1, 305: 0 })(members) +
      (members[0] === 301 ? 10 : 0) +
      (members[0] === 301 && members[4] === 305 ? 5 : 0);
    const { result } = await improveFrom([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 305], value);
    expect(result.members[0]).toBe(301);
    expect(result.members[4]).toBe(305);
    expect(result.total).toBe(4 + 10 + 5);
  });

  it('treats a team that cannot be computed as smaller than any other, and moves on from such a start', async () => {
    // 301 のいる編成は計算できない
    const value = (members: Members) => (members.includes(301) ? UNCOMPUTABLE : sumOf()(members));
    const { result } = await improveFrom([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 304], value);
    expect(result.members).toEqual([101, 201, 304, 302, 303]);
    expect(result.total).toBe(1 + 1 + 4 + 2 + 3);
  });

  it('returns the best team so far when stopped, dropping the batch that was being computed', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    let calls = 0;
    // 3 回目（出発点・枠 0 の入れ替えの次の、枠 1 の入れ替え）で止める
    const { result, measurer } = await improveFrom([101, 201, 301, 302, 303], pool, sumOf(), {}, (evaluate) => {
      return (batch, settled, group) => (++calls === 3 ? Promise.resolve(null) : evaluate(batch, settled, group));
    });
    expect(measurer.outcome).toBe('stopped');
    expect(result.members).toEqual([102, 201, 301, 302, 303]);
  });

  it('lets an error of the evaluator through', async () => {
    let calls = 0;
    const run = improveFrom([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 304], sumOf(), {}, (evaluate) => {
      return (batch, settled, group) =>
        ++calls === 1 ? evaluate(batch, settled, group) : Promise.reject(new Error('止まった'));
    });
    await expect(run).rejects.toThrow('止まった');
  });

  it('tries only the top candidates of each seat of the first round from the second round on', async () => {
    const all = await run(undefined);
    const pruned = await run(1);
    // 1 周目は全員を計算するので、着く編成は同じ。2 周目からは、1 周目の枠ごとの 1 位（どれも編成にいる）だけなので、計算しない
    expect(pruned.result).toEqual(all.result);
    expect([...all.result.members].sort()).toEqual([105, 202, 307, 308, 309]);
    expect(pruned.asked.length).toBeLessThan(all.asked.length);
    const second = all.asked.filter((key) => !pruned.asked.includes(key));
    expect(second.length).toBeGreaterThan(0);
  });

  it('hands over the kept candidates after the first round, and tries only the given ones from the first round on', async () => {
    let handed: ReadonlySet<number> | null = null;
    await improveFrom(start, pool, sumOf(), { prune: 1, onKept: (kept) => (handed = kept) });
    expect(handed).not.toBeNull();
    // 持ち越した候補だけを試し、onKept は呼ばない（編成にいるニケと 105・309 のほかは、並びに入らない）
    let again = false;
    const kept = new Set([105, 309]);
    const { asked } = await improveFrom(start, pool, sumOf(), { prune: 1, kept, onKept: () => (again = true) });
    const tried = new Set(asked.flatMap((key) => membersOfKey(key)));
    expect([...tried].filter((id) => id !== null && !start.includes(id) && !kept.has(id))).toEqual([]);
    expect(tried.has(105) && tried.has(309)).toBe(true);
    expect(again).toBe(false);
  });

  it('asks for the next slot after starting the current slot, drops the hint after the slot, and returns the same team', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    const plain = await improveFrom([101, 201, 301, 302, 303], pool, sumOf());
    const order: string[] = [];
    const hinted: string[][] = [];
    let drops = 0;
    const hintedRun = await improveFrom(
      [101, 201, 301, 302, 303],
      pool,
      sumOf(),
      {
        hint: (batch) => {
          order.push('hint');
          hinted.push(batch.map(membersKey));
        },
        dropHint: () => {
          drops++;
        },
      },
      (evaluate) => (batch, settled, group) => {
        order.push('measure');
        return evaluate(batch, settled, group);
      },
    );
    expect(hintedRun.result).toEqual(plain.result);
    expect(hintedRun.measurer.evaluated).toBe(plain.measurer.evaluated);
    expect(hinted.length).toBeGreaterThan(0);
    expect(drops).toBeGreaterThanOrEqual(hinted.length);
    const firstHint = order.indexOf('hint');
    expect(firstHint).toBeGreaterThan(0);
    expect(order[firstHint - 1]).toBe('measure');
  });

  it('stops where the measurer ends', async () => {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, 3, () => {});
    const [from] = await measurer.measure([start], 0);
    const result = await improveTeam(from!, { measurer, group: 0, pool, canFullBurst });
    expect(measurer.end).toBe('limit');
    expect(measurer.evaluated).toBe(3);
    // 枠 0 の候補のうち、上限までに計算した 102・103 の大きいほう
    expect(result.members).toEqual([103, 201, 301, 302, 303]);
  });
});

describe('Measurer', () => {
  const teams = [[101], [102], [103]];

  it('goes on past the limit after lift, and still ends as limit', async () => {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, 2, () => {});
    expect((await measurer.measure(teams, 0)).map((t) => t.total)).toEqual([1, 2]);
    expect([measurer.end, measurer.outcome]).toEqual(['limit', 'limit']);
    measurer.lift();
    expect(measurer.end).toBeNull();
    expect((await measurer.measure(teams, 0)).map((t) => t.total)).toEqual([1, 2, 3]);
    expect([measurer.end, measurer.outcome, measurer.evaluated]).toEqual([null, 'limit', 3]);
  });

  it('ends as settled when the limit was not reached, and as stopped when the evaluator stops', async () => {
    const settled = new Measurer(fakeEvaluator(sumOf()).evaluate, 3, () => {});
    await settled.measure(teams, 0);
    settled.lift();
    expect([settled.end, settled.outcome]).toEqual([null, 'settled']);

    const stopped = new Measurer(
      () => Promise.resolve(null),
      3,
      () => {},
    );
    expect(await stopped.measure(teams, 0)).toEqual([]);
    stopped.lift();
    expect([stopped.end, stopped.outcome]).toEqual(['stopped', 'stopped']);
  });
});
