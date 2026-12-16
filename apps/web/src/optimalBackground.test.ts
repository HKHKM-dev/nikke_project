// @vitest-environment happy-dom
// 最適編成計算の設定（optimalBackground.ts）のうち、候補のスキルレベルの合計: ブラウザに保存し、読み込んだときに保存どおりに始める。
// 保存が無い・範囲の外なら既定で始め、範囲の外の値は選べない。設定はモジュールに 1 つなので、読み直すテストはモジュールを読み直す
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MIN_SKILL_TOTAL, MIN_SKILL_TOTAL_RANGE } from './optimalParty.ts';

const KEY = 'nikke-calc.optimalParty.minSkillTotal';

async function freshStore() {
  vi.resetModules();
  return import('./optimalBackground.ts');
}

afterEach(() => localStorage.clear());

describe('setOptimalSkillTotal', () => {
  it('starts at the default, saves the chosen value and starts from it after reloading', async () => {
    let store = await freshStore();
    expect(store.getOptimalBackground().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    store.setOptimalSkillTotal(21);
    expect(store.getOptimalBackground().minSkillTotal).toBe(21);
    expect(localStorage.getItem(KEY)).toBe('21');
    store = await freshStore();
    expect(store.getOptimalBackground().minSkillTotal).toBe(21);
    // 既定に戻すと、保存を消す
    store.setOptimalSkillTotal(DEFAULT_MIN_SKILL_TOTAL);
    expect(store.getOptimalBackground().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('starts at the default when the saved value is out of the range', async () => {
    for (const saved of ['2', '31', '15.5', 'x', '']) {
      localStorage.setItem(KEY, saved);
      expect((await freshStore()).getOptimalBackground().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    }
  });

  it('ignores a value out of the range', async () => {
    const store = await freshStore();
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.min);
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.min - 1);
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.max + 1);
    store.setOptimalSkillTotal(20.5);
    expect(store.getOptimalBackground().minSkillTotal).toBe(MIN_SKILL_TOTAL_RANGE.min);
    expect(localStorage.getItem(KEY)).toBe(String(MIN_SKILL_TOTAL_RANGE.min));
  });
});
