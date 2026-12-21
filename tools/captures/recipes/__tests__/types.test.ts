import { describe, expect, it } from 'vitest';
import { intOption, numOption } from '../types.ts';

const ctx = (options: Record<string, string>) => ({ options });

describe('numOption', () => {
  it('無ければ既定、あれば数、数でなければ誤り', () => {
    expect(numOption(ctx({}), 'tol', 2)).toBe(2);
    expect(numOption(ctx({ tol: '1.5' }), 'tol', 2)).toBe(1.5);
    expect(() => numOption(ctx({ tol: 'x' }), 'tol', 2)).toThrow('--opt tol は数: x');
  });
});

describe('intOption', () => {
  it('0 以上の整数だけを受ける', () => {
    expect(intOption(ctx({}), 'step', undefined)).toBeUndefined();
    expect(intOption(ctx({ step: '30' }), 'step', 1)).toBe(30);
    expect(() => intOption(ctx({ step: '-1' }), 'step', 1)).toThrow('--opt step は 0 以上の整数: -1');
    expect(() => intOption(ctx({ step: '1.5' }), 'step', 1)).toThrow();
  });
});
