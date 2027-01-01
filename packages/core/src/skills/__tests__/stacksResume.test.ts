// スタックの件（sim/effects/stacks.ts の stackItems の 'all'）を、前の呼び出しの続きから作っても、始まりの列の全部を一度に畳んだ件
// （refreshAll）と同じになること（plan/design-slow-candidates-speed.md 3.3 節）
import { describe, expect, it } from 'vitest';
import { refreshAll, stackItems, type StackItem } from '../../sim/effects/stacks.ts';

/** 始まりの列を並べ直して、refreshAll で一度に畳んだ件 */
function folded(starts: readonly number[], duration: number, frames: number, maxStacks: number): StackItem[] {
  const sorted = starts.filter((s) => s < frames).sort((a, b) => a - b);
  return refreshAll(sorted, (s) => Math.min(s + duration, frames), frames, maxStacks);
}

/** 決まった種から作る乱数 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('stackItems resumes the "all" items from the previous call', () => {
  it('matches a full fold while starts are appended one by one (same frame, exact expiry, cap, past the end)', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = rng(seed);
      const duration = 5 + Math.floor(r() * 30);
      const frames = 400;
      const maxStacks = 1 + Math.floor(r() * 5);
      const starts: number[] = [];
      let t = 0;
      while (t < frames + 20) {
        const gap = r();
        // 同じフレーム・ちょうど切れたフレーム・切れた後・すぐ次
        t += gap < 0.15 ? 0 : gap < 0.3 ? duration : gap < 0.4 ? duration + 1 : Math.floor(r() * duration);
        starts.push(t);
        expect(stackItems(starts, duration, frames, maxStacks)).toEqual(folded(starts, duration, frames, maxStacks));
      }
    }
  });

  it('folds again when a start is inserted in the middle, removed, or replaced', () => {
    const starts = [0, 3, 6, 9, 12];
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
    starts.splice(2, 0, 4);
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
    starts.pop();
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
    starts[1] = 2;
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
    starts.push(40, 41);
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
  });

  it('falls back to sorting when the starts are not ascending', () => {
    const starts = [10, 2, 5];
    expect(stackItems(starts, 4, 100, 3)).toEqual(folded(starts, 4, 100, 3));
    const appended = [1, 5, 9];
    expect(stackItems(appended, 4, 100, 3)).toEqual(folded(appended, 4, 100, 3));
    appended.push(3);
    expect(stackItems(appended, 4, 100, 3)).toEqual(folded(appended, 4, 100, 3));
    // NaN を挟んでも、後ろの小さい始まりを続きとして畳まない
    const withNaN = [10, Number.NaN, 5];
    expect(stackItems(withNaN, 5, 100, 3)).toEqual(folded(withNaN, 5, 100, 3));
  });

  it('starts over when the same starts are read with another duration, length or cap', () => {
    const starts = [0, 2, 4, 6, 8, 30];
    for (const [duration, frames, maxStacks] of [
      [5, 100, 3],
      [3, 100, 3],
      [3, 7, 3],
      [3, 7, 2],
      [5, 100, 3],
    ] as const) {
      expect(stackItems(starts, duration, frames, maxStacks)).toEqual(folded(starts, duration, frames, maxStacks));
    }
  });

  it('does not rewrite items returned earlier, and is not broken by the caller rewriting them', () => {
    const starts = [0, 2];
    const first = stackItems(starts, 5, 100, 3);
    const copy = first.map((w) => ({ ...w }));
    starts.push(4);
    stackItems(starts, 5, 100, 3);
    expect(first).toEqual(copy);
    for (const w of first) w.end = -1;
    starts.push(6);
    expect(stackItems(starts, 5, 100, 3)).toEqual(folded(starts, 5, 100, 3));
  });
});
