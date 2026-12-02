// 1 パス目の最適化の段 2（plan/design-first-pass-perf.md 3.2・4 節）: 件の境目まで値を使い回す判定。境目のちょうど・件の作り直し・
// 前のフレームへの戻り・基礎の値の違いで計算し直すこと
import { describe, expect, it } from 'vitest';
import type { HeldItem } from '../holders.ts';
import { createSpanMemo } from '../spanMemo.ts';

/** 件の列（差し替えられる）と、計算した回数を数える使い回し */
function setup(lists: HeldItem[][]) {
  const calls: number[] = [];
  const memo = createSpanMemo(
    lists.length,
    (i) => lists[i]!,
    (frame, base: string) => {
      calls.push(frame);
      return `${base}:${lists.flat().filter((it) => it.start <= frame && frame < it.end).length}`;
    },
  );
  return { memo, calls };
}

describe('createSpanMemo', () => {
  it('件の境目を跨ぐまでは前の値を返し、境目のちょうどで計算し直す', () => {
    const { memo, calls } = setup([[{ start: 10, end: 20 }], [{ start: 15, end: 30 }]]);
    expect(memo(0, 'b')).toBe('b:0');
    expect(memo(9, 'b')).toBe('b:0');
    expect(memo(10, 'b')).toBe('b:1');
    expect(memo(14, 'b')).toBe('b:1');
    expect(memo(15, 'b')).toBe('b:2');
    expect(memo(19, 'b')).toBe('b:2');
    expect(memo(20, 'b')).toBe('b:1');
    expect(memo(30, 'b')).toBe('b:0');
    expect(memo(100, 'b')).toBe('b:0');
    expect(calls).toEqual([0, 10, 15, 20, 30]);
  });

  it('前のフレームへ戻っても、区間の外なら計算し直す', () => {
    const { memo, calls } = setup([[{ start: 10, end: 20 }]]);
    expect(memo(10, 'b')).toBe('b:1');
    expect(memo(11, 'b')).toBe('b:1');
    expect(memo(9, 'b')).toBe('b:0');
    expect(memo(10, 'b')).toBe('b:1');
    expect(calls).toEqual([10, 9, 10]);
  });

  it('件の列が作り直された（別の配列になった）ら、区間の中でも計算し直す', () => {
    const lists: HeldItem[][] = [[{ start: 10, end: 20 }]];
    const { memo, calls } = setup(lists);
    expect(memo(12, 'b')).toBe('b:1');
    lists[0] = [
      { start: 10, end: 20 },
      { start: 12, end: 40 },
    ];
    expect(memo(13, 'b')).toBe('b:2');
    expect(memo(19, 'b')).toBe('b:2');
    expect(calls).toEqual([12, 13]);
  });

  it('基礎の値が違えば計算し直す', () => {
    const { memo, calls } = setup([[{ start: 10, end: 20 }]]);
    expect(memo(12, 'a')).toBe('a:1');
    expect(memo(13, 'b')).toBe('b:1');
    expect(calls).toEqual([12, 13]);
  });

  it('件の列が 0 本なら、基礎の値が同じ間は 1 回だけ計算する', () => {
    const { memo, calls } = setup([]);
    expect(memo(0, 'b')).toBe('b:0');
    expect(memo(5000, 'b')).toBe('b:0');
    expect(calls).toEqual([0]);
  });
});

// 件の列の入力の版（plan/design-normal-candidates-speed.md 3.1・4 節）: 版が同じ間は、版によらず作り直されうる件の列（volatile）だけを見る
describe('createSpanMemo（件の列の入力の版）', () => {
  /** volatile の件の列（既定は件の列 1）のほかは版で見る。読んだ件の列の番号を数える */
  function setupVersioned(lists: HeldItem[][], volatile: readonly number[] = [1]) {
    let version = 0;
    const reads: number[] = [];
    const calls: number[] = [];
    const memo = createSpanMemo(
      lists.length,
      (i) => {
        reads.push(i);
        return lists[i]!;
      },
      (frame, base: string) => {
        calls.push(frame);
        return `${base}:${lists.flat().filter((it) => it.start <= frame && frame < it.end).length}`;
      },
      () => version,
      volatile,
    );
    return { memo, reads, calls, bump: () => version++ };
  }

  it('版が同じ間は、区間の中で volatile の件の列だけを読む', () => {
    const { memo, reads, calls } = setupVersioned([[{ start: 10, end: 20 }], [{ start: 15, end: 30 }]]);
    expect(memo(10, 'b')).toBe('b:1');
    reads.length = 0;
    expect(memo(12, 'b')).toBe('b:1');
    expect(reads).toEqual([1]);
    expect(calls).toEqual([10]);
  });

  it('版が進んだら全部の件の列を読み直し、作り直されていれば計算し直す', () => {
    const lists: HeldItem[][] = [[{ start: 10, end: 20 }], []];
    const { memo, reads, calls, bump } = setupVersioned(lists);
    expect(memo(12, 'b')).toBe('b:1');
    lists[0] = [
      { start: 10, end: 20 },
      { start: 12, end: 40 },
    ];
    bump();
    reads.length = 0;
    expect(memo(13, 'b')).toBe('b:2');
    expect(reads).toEqual([0, 1]);
    // 読み直して同じだった後は、また volatile だけを読む
    reads.length = 0;
    expect(memo(14, 'b')).toBe('b:2');
    expect(reads).toEqual([1]);
    expect(calls).toEqual([12, 13]);
  });

  it('volatile の件の列は、版が同じでも作り直されたら計算し直す', () => {
    const lists: HeldItem[][] = [[{ start: 10, end: 20 }], []];
    const { memo, calls } = setupVersioned(lists);
    expect(memo(12, 'b')).toBe('b:1');
    lists[1] = [{ start: 11, end: 40 }];
    expect(memo(13, 'b')).toBe('b:2');
    expect(calls).toEqual([12, 13]);
  });

  it('区間の外と、基礎の値の違いでは、版によらず計算し直す（版が同じなら、前に読んだ件から区間を引き直す）', () => {
    const { memo, reads, calls } = setupVersioned([[{ start: 10, end: 20 }], []]);
    expect(memo(12, 'a')).toBe('a:1');
    reads.length = 0;
    expect(memo(20, 'a')).toBe('a:0');
    expect(memo(21, 'b')).toBe('b:0');
    // 引き直した区間 [20, ∞) の中なら使い回す
    expect(memo(30, 'b')).toBe('b:0');
    expect(reads).toEqual([1, 1, 1]);
    expect(calls).toEqual([12, 20, 21]);
  });

  it('版が進んでも、どの件の列も同じ配列なら計算し直さず、その後はまた volatile だけを読む', () => {
    const { memo, reads, calls, bump } = setupVersioned([[{ start: 10, end: 20 }], [{ start: 15, end: 30 }]]);
    expect(memo(12, 'b')).toBe('b:1');
    bump();
    reads.length = 0;
    expect(memo(13, 'b')).toBe('b:1');
    expect(reads).toEqual([0, 1]);
    reads.length = 0;
    expect(memo(14, 'b')).toBe('b:1');
    expect(reads).toEqual([1]);
    expect(calls).toEqual([12]);
  });

  it('volatile が空なら、版が同じ間はどの件の列も読まない', () => {
    const { memo, reads, calls, bump } = setupVersioned([[{ start: 10, end: 20 }]], []);
    expect(memo(12, 'b')).toBe('b:1');
    reads.length = 0;
    expect(memo(13, 'b')).toBe('b:1');
    expect(reads).toEqual([]);
    bump();
    expect(memo(14, 'b')).toBe('b:1');
    expect(reads).toEqual([0]);
    expect(calls).toEqual([12]);
  });
});
