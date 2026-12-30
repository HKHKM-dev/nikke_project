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
    const cycles = cyclesOf([0, 1], new Set([0]), 12).map((q) => q.join(''));
    expect(cycles).toEqual(['0', '1', '01', '10', '011', '101', '110', '0111', '1011', '1101', '1110']);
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
