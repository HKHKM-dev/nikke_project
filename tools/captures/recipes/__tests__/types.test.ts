import { describe, expect, it } from 'vitest';
import { nearLanding } from '../near-landing.ts';
import { sgIntervals } from '../sg-pellets.ts';
import { smgCores } from '../smg-cores.ts';
import { intOption, numOption, type RecipeContext, requiredPositive } from '../types.ts';

const ctx = (options: Record<string, string>) => ({ options });

describe('numOption', () => {
  it('無ければ既定、あれば数、数でなければ誤り', () => {
    expect(numOption(ctx({}), 'tol', 2)).toBe(2);
    expect(numOption(ctx({ tol: '1.5' }), 'tol', 2)).toBe(1.5);
    expect(() => numOption(ctx({ tol: 'x' }), 'tol', 2)).toThrow('--opt tol は数: x');
    expect(() => numOption(ctx({ tol: '' }), 'tol', 2)).toThrow('--opt tol は数');
    expect(numOption(ctx({}), 'pellet', undefined)).toBeUndefined();
  });
});

describe('requiredPositive', () => {
  it('無い・数でない・正でないとき、どの引数かの分かる誤りにする', () => {
    expect(requiredPositive(ctx({ body: '7047.8991' }), 'body', '胴体')).toBe(7047.8991);
    expect(() => requiredPositive(ctx({}), 'body', '胴体')).toThrow('--opt body=<胴体> が要る');
    expect(() => requiredPositive(ctx({ body: 'x' }), 'body', '胴体')).toThrow('--opt body は数: x');
    expect(() => requiredPositive(ctx({ body: '0' }), 'body', '胴体')).toThrow('--opt body は正の数: 0');
  });
});

describe('intOption', () => {
  it('0 以上の整数だけを受ける', () => {
    expect(intOption(ctx({}), 'step', undefined)).toBeUndefined();
    expect(intOption(ctx({ step: '30' }), 'step', 1)).toBe(30);
    expect(() => intOption(ctx({ step: '-1' }), 'step', 1)).toThrow('--opt step は 0 以上の整数: -1');
    expect(() => intOption(ctx({ step: '1.5' }), 'step', 1)).toThrow();
    expect(() => intOption(ctx({ step: '0' }), 'step', 30, 1)).toThrow('--opt step は 1 以上の整数: 0');
    expect(() => intOption(ctx({ step: '' }), 'step', 30)).toThrow('--opt step は 0 以上の整数');
  });
});

describe('レシピの数の --opt', () => {
  // 観測値の無い録画。録画の実体を読む前に止まる
  const recipeCtx = (options: Record<string, string>) =>
    ({ recording: { id: '0000', fixedSpec: false, team: [] }, options }) as unknown as RecipeContext;

  it('数でない値は、録画を読む前に引数の名前の分かる誤りになる', async () => {
    await expect(nearLanding.run(recipeCtx({ step: 'x' }))).rejects.toThrow('--opt step は 1 以上の整数: x');
    await expect(smgCores.run(recipeCtx({ body: 'x' }))).rejects.toThrow('--opt body は数: x');
    await expect(sgIntervals(recipeCtx({ pellet: 'x' }))).rejects.toThrow('--opt pellet は数: x');
    await expect(sgIntervals(recipeCtx({ pellet: '100', cuts: '' }))).rejects.toThrow(
      '--opt cuts=<f>,<f>,... の値が無い',
    );
  });
});
