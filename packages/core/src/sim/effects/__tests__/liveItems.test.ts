// 長い件の列で、前に終わった頭の件を飛ばす読み（sim/effects/liveItems.ts。plan/design-modern-ui.md の経過 2026-11-29）が、
// 前から全部見る読みと同じ答えを返すこと
import { describe, expect, it } from 'vitest';
import type { HeldItem } from '../holders.ts';
import { LIVE_INDEX_MIN_LENGTH, endedHead, heldBeforeAt, liveItemsAt } from '../liveItems.ts';
import { createSpanMemo } from '../spanMemo.ts';

/** 決まった種から作る乱数（テストの結果を毎回同じにする） */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** 確率の状態の小片に似た列（始まりがおおむね昇順で、長さはまちまち。たまに始まり > 終わりの壊れた件を混ぜる） */
function randomItems(seed: number, length: number): HeldItem[] {
  const r = rng(seed);
  const out: HeldItem[] = [];
  let t = 0;
  for (let i = 0; i < length; i++) {
    t += Math.floor(r() * 20);
    const start = t - Math.floor(r() * 10);
    const end = r() < 0.05 ? start - Math.floor(r() * 30) : start + Math.floor(r() * 200);
    out.push({ start, end });
  }
  return out;
}

const plainActive = (items: readonly HeldItem[], frame: number) =>
  items.filter((it) => it.start <= frame && frame < it.end);

/** spanMemo が使い回す区間 [from, until) を、前から全部見て求める（最適化の前の読み） */
function plainSpan(lists: readonly (readonly HeldItem[])[], frame: number) {
  let from = 0;
  let until = Infinity;
  for (const list of lists) {
    for (const it of list) {
      if (it.start <= frame) from = Math.max(from, it.start);
      else until = Math.min(until, it.start);
      if (it.end <= frame) from = Math.max(from, it.end);
      else until = Math.min(until, it.end);
    }
  }
  return { from, until };
}

describe('liveItemsAt', () => {
  it('短い列でも長い列でも、前から全部見る読みと同じ件を同じ並びで返す', () => {
    for (const length of [0, 1, LIVE_INDEX_MIN_LENGTH - 1, LIVE_INDEX_MIN_LENGTH, 500]) {
      for (let seed = 1; seed <= 5; seed++) {
        const items = randomItems(seed * 7919 + length, length);
        const last = items.reduce((m, it) => Math.max(m, it.start, it.end), 0);
        for (let frame = -5; frame <= last + 5; frame += 3) {
          const got = liveItemsAt(items, frame);
          const want = plainActive(items, frame);
          expect(got.length).toBe(want.length);
          got.forEach((it, i) => expect(it).toBe(want[i]));
        }
      }
    }
  });
});

describe('endedHead', () => {
  it('短い列は飛ばさない', () => {
    const items = randomItems(3, LIVE_INDEX_MIN_LENGTH - 1);
    expect(endedHead(items, 1e9)).toEqual({ length: 0, lastEdge: 0 });
  });

  it('飛ばす頭の件は始まりも終わりも frame 以前で、すぐ後の件はどちらかが frame を超える', () => {
    const items = randomItems(11, 400);
    const last = items.reduce((m, it) => Math.max(m, it.start, it.end), 0);
    for (let frame = -5; frame <= last + 5; frame += 2) {
      const { length: head, lastEdge } = endedHead(items, frame);
      const edges = items.slice(0, head).flatMap((it) => [it.start, it.end]);
      expect(edges.every((e) => e <= frame)).toBe(true);
      expect(lastEdge).toBe(head === 0 ? 0 : Math.max(...edges));
      if (head < items.length) {
        expect(Math.max(...edges, items[head]!.start, items[head]!.end)).toBeGreaterThan(frame);
      }
    }
  });
});

describe('createSpanMemo（長い列）', () => {
  it('長い列が混じっても、各フレームの値と計算し直すフレームが前から全部見る読みと同じ', () => {
    const lists = [randomItems(21, 300), randomItems(22, 5), randomItems(23, 120)];
    const calls: number[] = [];
    const memo = createSpanMemo(
      lists.length,
      (i) => lists[i]!,
      (frame, base: string) => {
        calls.push(frame);
        return `${base}:${lists.reduce((n, list) => n + plainActive(list, frame).length, 0)}`;
      },
    );
    const last = lists.flat().reduce((m, it) => Math.max(m, it.start, it.end), 0);
    const wantCalls: number[] = [];
    let span = { from: 0, until: -Infinity };
    for (let frame = 0; frame <= last + 5; frame++) {
      if (!(span.from <= frame && frame < span.until)) {
        wantCalls.push(frame);
        span = plainSpan(lists, frame);
      }
      expect(memo(frame, 'b')).toBe(`b:${lists.reduce((n, list) => n + plainActive(list, frame).length, 0)}`);
    }
    expect(calls).toEqual(wantCalls);
  });
});

describe('heldBeforeAt', () => {
  /** 始まりの昇順（同じ始まりは列の順のまま）。長さ 0 の件と、同じフレームに始まる長さ違いの件を混ぜる */
  function sortedItems(seed: number, length: number): HeldItem[] {
    const r = rng(seed);
    const out: HeldItem[] = [];
    let t = 0;
    for (let i = 0; i < length; i++) {
      if (r() < 0.7) t += Math.floor(r() * 15);
      const len = r() < 0.05 ? 0 : Math.floor(r() * 120);
      out.push({ start: t, end: t + len });
    }
    return out;
  }
  it('returns the items held before the frame and still live (start < frame < end), like a full scan', () => {
    for (const length of [5, LIVE_INDEX_MIN_LENGTH - 1, LIVE_INDEX_MIN_LENGTH, 400]) {
      for (let seed = 1; seed <= 4; seed++) {
        const items = sortedItems(seed * 31 + length, length);
        const frames = new Set<number>([-1, 0]);
        for (const it of items)
          for (const f of [it.start - 1, it.start, it.start + 1, it.end - 1, it.end, it.end + 1]) frames.add(f);
        // フレームは前後してよい（覚えは列ごとで、フレームに依らない）
        for (const frame of [...frames].reverse()) {
          expect(heldBeforeAt(items, frame)).toEqual(items.filter((it) => it.start < frame && frame < it.end));
        }
      }
    }
  });
});
