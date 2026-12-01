// 画面の左下に出す版の表記（buildLabel.ts）: コミットの日時を日本時間で出し、短い番号の後に、main と違う版の印を付ける
import { describe, expect, it } from 'vitest';
import { buildLabel, formatJst } from './buildLabel.ts';

describe('formatJst', () => {
  it('shows the commit time in Japan time, past midnight too', () => {
    expect(formatJst('2026-12-01T05:52:42Z')).toBe('2026-12-01 14:52');
    expect(formatJst('2026-12-31T15:05:00+00:00')).toBe('2027-01-01 00:05');
  });
});

describe('buildLabel', () => {
  const commit = { hash: 'ce4f530a3c1e9b2d7f60a1b2c3d4e5f607182930', date: '2026-12-01T05:52:42Z' };
  it('joins the time and the short hash', () => {
    expect(buildLabel(commit, false)).toBe('2026-12-01 14:52 · ce4f530a');
  });
  it('marks a build that differs from main', () => {
    expect(buildLabel(commit, true)).toBe('2026-12-01 14:52 · ce4f530a+');
  });
});
