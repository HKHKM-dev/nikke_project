// バーストの撃つ順の探索（burstOrderSearch.ts）: 総当たりと同じ順を見つけること、省く順、いまの指定・途中でやめたとき・短い書き方
import type { BurstOrder } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { cyclesOf, neighborsOf, searchBurstOrder, shortestCycle, type OrderOutcome } from './burstOrderSearch.ts';

const CHAINS = 12;
const STEPS = [{ step: 'Step2' as const, slots: [0, 1] }];

/**
 * II を 12 回撃つ模型。枠 0 は 3 つためて撃つと強い（10 回目はさらに強い）。続けて撃つと 1 回分を失う。
 * オートは枠 0 と 1 の交互
 */
function outcomeOf(order: BurstOrder): OrderOutcome {
  const seq = order.Step2 ?? [0, 1];
  const fired = Array.from({ length: CHAINS }, (_, i) => seq[i % seq.length]!);
  let total = 100;
  let stack = 1;
  let lost = 0;
  fired.forEach((slot, i) => {
    if (slot === 0) {
      if (i > 0 && fired[i - 1] === 0) lost++;
      total += stack >= 3 ? 10 + (i === 9 ? 8 : 0) : stack;
      stack = 0;
    }
    stack++;
  });
  return {
    total: total - 5 * lost,
    fullBursts: CHAINS - lost,
    chainTimeouts: lost,
    fired: { Step1: [], Step2: fired, Step3: [] },
  };
}
const evaluate = async (orders: readonly BurstOrder[]) => orders.map(outcomeOf);
const nothing = () => {};

describe('searchBurstOrder', () => {
  it('finds the order that the exhaustive search finds, and never asks for the same order twice', async () => {
    const all = Array.from({ length: 2 ** CHAINS }, (_, m) => Array.from({ length: CHAINS }, (_, i) => (m >> i) & 1));
    const top = Math.max(...all.map((seq) => outcomeOf({ Step2: seq }).total));
    const asked: string[] = [];
    const result = await searchBurstOrder(
      STEPS,
      {},
      (orders) => {
        asked.push(...orders.map((o) => JSON.stringify(o)));
        return evaluate(orders);
      },
      nothing,
    );
    expect(result!.best.outcome.total).toBe(top);
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBeLessThan(200);
    // 短いくり返しは、いちばん高い順とは別に残る
    expect(result!.short.order.Step2!.length).toBeLessThanOrEqual(4);
    expect(result!.short.outcome.total).toBeLessThan(top);
    // 出した値は、その順を計算した値
    expect(outcomeOf(result!.best.order).total).toBe(top);
  });

  it('keeps trying repeated slots when auto itself times out (another step is the cause)', async () => {
    const slow = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => {
        const fired = Array.from({ length: CHAINS }, (_, i) => (o.Step2 ?? [0, 1])[i % (o.Step2 ?? [0, 1]).length]!);
        const total = 100 + (fired.join('').startsWith('110110110110') ? 10 : 0);
        return { total, fullBursts: 5, chainTimeouts: 5, fired: { Step1: [], Step2: fired, Step3: [] } };
      });
    expect((await searchBurstOrder(STEPS, {}, slow, nothing))!.best.order).toEqual({ Step2: [1, 1, 0] });
  });

  it('finds an order that is higher only when two steps change together', async () => {
    const both = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => {
        const of = (seq: readonly number[]) => Array.from({ length: CHAINS }, (_, i) => seq[i % seq.length]!);
        const fired = { Step1: of(o.Step1 ?? [0, 1]), Step2: [], Step3: of(o.Step3 ?? [2, 3]) };
        const [one, three] = [fired.Step1.every((s) => s === 1), fired.Step3.join('').startsWith('3232')];
        return { total: one && three ? 120 : one || three ? 90 : 100, fullBursts: 12, chainTimeouts: 0, fired };
      });
    const steps = [
      { step: 'Step1' as const, slots: [0, 1] },
      { step: 'Step3' as const, slots: [2, 3] },
    ];
    const result = await searchBurstOrder(steps, {}, both, nothing);
    expect(result!.best.order).toEqual({ Step1: [1], Step3: [3, 2] });
  });

  it('keeps auto when no order is higher', async () => {
    const flat = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => ({ ...outcomeOf(o), total: o.Step2 === undefined ? 100 : 99 }));
    const result = await searchBurstOrder(STEPS, {}, flat, nothing);
    expect(result!.best.order).toEqual({});
    expect(result!.short.order).toEqual({});
  });

  it('starts from the current order too, so the result is never lower than it', async () => {
    const current = { Step2: [1, 1, 0, 1, 1, 0, 1, 1, 0, 0, 0, 1] };
    const odd = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => ({ ...outcomeOf(o), total: o.Step2?.join() === current.Step2.join() ? 999 : 100 }));
    const result = await searchBurstOrder(STEPS, current, odd, nothing);
    expect(result!.current!.outcome.total).toBe(999);
    expect(result!.best.order).toEqual(current);
  });

  /** 撃った並びの値が表にあればその値、無ければ 100 の模型。撃つ回数は shots 回 */
  const tableOf = (shots: number, totals: Record<string, number>) => async (orders: readonly BurstOrder[]) =>
    orders.map((o) => {
      const seq = o.Step2 ?? [0, 1];
      const fired = Array.from({ length: shots }, (_, i) => seq[i % seq.length]!);
      return { ...outcomeOf(o), total: totals[fired.join('')] ?? 100, fired: { Step1: [], Step2: fired, Step3: [] } };
    });

  it('tries the cycles that differ only after the shots that auto fired', async () => {
    // オートは 2 発。001 は 3 発撃てて、いちばん高い
    const more = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => {
        const best = o.Step2?.join('') === '001';
        const fired = best ? [0, 0, 1] : (o.Step2 ?? [0, 1]).slice(0, 2);
        const steps = { Step1: [], Step2: fired, Step3: [] };
        return { total: best ? 200 : 100, fullBursts: fired.length, chainTimeouts: 0, fired: steps };
      });
    expect((await searchBurstOrder(STEPS, {}, more, nothing))!.best.order).toEqual({ Step2: [0, 0, 1] });
  });

  it('takes the short order when a longer one has the same total', async () => {
    const current = { Step2: [0, 1, 1, 0, 0, 1] };
    const result = await searchBurstOrder(STEPS, current, tableOf(6, { '011001': 200, '111111': 200 }), nothing);
    expect(result!.best.order).toEqual({ Step2: [1] });
    expect(result!.short).toBe(result!.best);
  });

  it('counts the order as short when the last step rewrites it as a short cycle', async () => {
    // 5 個のくり返し（いまの指定）が、4 発しか撃たないので 4 個に縮む。0 は続けられないので、1 では試さない
    const current = { Step2: [0, 0, 1, 1, 1] };
    const lost = async (orders: readonly BurstOrder[]) =>
      (await tableOf(4, { '0011': 200, '1111': 150 })(orders)).map((o) => ({
        ...o,
        chainTimeouts: o.fired.Step2.join('') === '0000' ? 1 : 0,
      }));
    const seen: number[] = [];
    const result = await searchBurstOrder(STEPS, current, lost, (r) => seen.push(r.short.outcome.total));
    expect(seen[0]).toBe(100);
    expect(result!.best.order).toEqual({ Step2: [0, 0, 1, 1] });
    expect(result!.short).toBe(result!.best);
  });

  it('counts a short order that is found only while it changes a longer one', async () => {
    // II は 3 人で 4 発（4 個のくり返しは数が多く、初めには試さない）、III は 6 発で、長い順がいちばん高い
    const totals = (two: string, three: string) =>
      100 + (two === '0112' ? 20 : two === '0110' ? 10 : 0) + (three === '344433' ? (two === '0112' ? -15 : 30) : 0);
    const both = async (orders: readonly BurstOrder[]) =>
      orders.map((o) => {
        const of = (seq: readonly number[], n: number) => Array.from({ length: n }, (_, i) => seq[i % seq.length]!);
        const fired = { Step1: [], Step2: of(o.Step2 ?? [0, 1, 2], 4), Step3: of(o.Step3 ?? [3, 4], 6) };
        const total = totals(fired.Step2.join(''), fired.Step3.join(''));
        return { total, fullBursts: 6, chainTimeouts: 0, fired };
      });
    const steps = [
      { step: 'Step2' as const, slots: [0, 1, 2] },
      { step: 'Step3' as const, slots: [3, 4] },
    ];
    const result = await searchBurstOrder(steps, { Step3: [3, 4, 4, 4, 3, 3] }, both, nothing);
    expect(result!.best.order.Step3).toEqual([3, 4, 4, 4, 3]);
    expect(result!.short.outcome.total).toBe(120);
  });

  it('returns what it has when it is stopped, and null when even auto is unknown', async () => {
    let calls = 0;
    const stopping = async (orders: readonly BurstOrder[]) => (++calls > 3 ? null : orders.map(outcomeOf));
    const result = await searchBurstOrder(STEPS, {}, stopping, nothing);
    expect(result!.best.outcome.total).toBeGreaterThan(result!.auto.total);
    expect(await searchBurstOrder(STEPS, {}, async () => null, nothing)).toBeNull();
  });

  it('skips the orders that cannot be computed, and fails when auto cannot', async () => {
    const some = async (orders: readonly BurstOrder[]) => orders.map((o) => (o.Step2?.[0] === 0 ? null : outcomeOf(o)));
    expect((await searchBurstOrder(STEPS, {}, some, nothing))!.best.order.Step2?.[0]).toBe(1);
    await expect(searchBurstOrder(STEPS, {}, async (o) => o.map(() => null), nothing)).rejects.toThrow();
  });
});

describe('順の作り方', () => {
  it('cyclesOf: 続けられないニケの連続だけを省く（つなぎ目も）', () => {
    const cycles = cyclesOf([0, 1], new Set([0])).map((q) => q.join(''));
    expect(cycles).toEqual(['0', '1', '01', '10', '011', '101', '110', '0111', '1011', '1101', '1110']);
  });

  it('cyclesOf: 初めの数発だけが同じくり返しは、別のものとして残す', () => {
    const cycles = cyclesOf([0, 1], new Set()).map((q) => q.join(''));
    expect(cycles).toEqual(expect.arrayContaining(['0', '001', '0001', '01', '011', '010']));
    expect(cycles).not.toContain('0101');
  });

  it('neighborsOf: 長さを変えずに 1 か所だけ変える', () => {
    const near = neighborsOf([0, 1, 1], [0, 1], new Set()).map((q) => q.join(''));
    expect(new Set(near)).toEqual(new Set(['111', '101', '110', '001', '010', '011']));
    expect(neighborsOf([0, 1, 1], [0, 1], new Set([0])).map((q) => q.join(''))).not.toContain('001');
  });

  it('shortestCycle', () => {
    expect(shortestCycle([1, 0, 1, 0, 1])).toEqual([1, 0]);
    expect(shortestCycle([1, 1, 0])).toEqual([1, 1, 0]);
  });
});
