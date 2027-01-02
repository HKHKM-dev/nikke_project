// @vitest-environment happy-dom
// 最適編成計算の設定（optimalSettings.ts）: ブラウザに保存し、読み込んだときに
// 保存どおりに始める。スキルレベルの合計は、保存が無い・範囲の外なら既定で始め、範囲の外の値は選べない。候補から除くニケは、
// 保存が無い・読めないなら空で始める。設定はモジュールに 1 つなので、読み直すテストはモジュールを読み直す
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MIN_SKILL_TOTAL, MIN_SKILL_TOTAL_RANGE } from './optimalParty.ts';

const KEY = 'nikke-calc.optimalParty.minSkillTotal';

async function freshStore() {
  vi.resetModules();
  return import('./optimalSettings.ts');
}

afterEach(() => localStorage.clear());

describe('setOptimalSkillTotal', () => {
  it('starts at the default, saves the chosen value and starts from it after reloading', async () => {
    let store = await freshStore();
    expect(store.getOptimalSettings().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    store.setOptimalSkillTotal(18);
    expect(store.getOptimalSettings().minSkillTotal).toBe(18);
    expect(localStorage.getItem(KEY)).toBe('18');
    store = await freshStore();
    expect(store.getOptimalSettings().minSkillTotal).toBe(18);
    // 既定に戻すと、保存を消す
    store.setOptimalSkillTotal(DEFAULT_MIN_SKILL_TOTAL);
    expect(store.getOptimalSettings().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('starts at the default when the saved value is out of the range', async () => {
    for (const saved of ['2', '31', '15.5', 'x', '']) {
      localStorage.setItem(KEY, saved);
      expect((await freshStore()).getOptimalSettings().minSkillTotal).toBe(DEFAULT_MIN_SKILL_TOTAL);
    }
  });

  it('ignores a value out of the range', async () => {
    const store = await freshStore();
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.min);
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.min - 1);
    store.setOptimalSkillTotal(MIN_SKILL_TOTAL_RANGE.max + 1);
    store.setOptimalSkillTotal(20.5);
    expect(store.getOptimalSettings().minSkillTotal).toBe(MIN_SKILL_TOTAL_RANGE.min);
    expect(localStorage.getItem(KEY)).toBe(String(MIN_SKILL_TOTAL_RANGE.min));
  });
});

describe('setOptimalExcluded', () => {
  const EXCLUDED_KEY = 'nikke-calc.optimalParty.excluded';

  it('starts empty, saves the excluded characters in the order of the IDs and starts from them after reloading', async () => {
    let store = await freshStore();
    expect([...store.getOptimalSettings().excluded]).toEqual([]);
    store.setOptimalExcluded([30, 10, 30]);
    expect([...store.getOptimalSettings().excluded]).toEqual([10, 30]);
    expect(localStorage.getItem(EXCLUDED_KEY)).toBe('[10,30]');
    store = await freshStore();
    expect([...store.getOptimalSettings().excluded]).toEqual([10, 30]);
    // 空にすると、保存を消す
    store.setOptimalExcluded([]);
    expect(store.getOptimalSettings().excluded.size).toBe(0);
    expect(localStorage.getItem(EXCLUDED_KEY)).toBeNull();
  });

  it('keeps the same set while the characters are the same (the readers compare it with ===)', async () => {
    const store = await freshStore();
    store.setOptimalExcluded([10, 30]);
    const before = store.getOptimalSettings().excluded;
    store.setOptimalExcluded([30, 10]);
    expect(store.getOptimalSettings().excluded).toBe(before);
    store.setOptimalExcluded([10]);
    expect(store.getOptimalSettings().excluded).not.toBe(before);
  });

  it('starts empty when the saved value cannot be read, and drops what is not an ID', async () => {
    for (const saved of ['x', '{}', '"10"', '']) {
      localStorage.setItem(EXCLUDED_KEY, saved);
      expect((await freshStore()).getOptimalSettings().excluded.size).toBe(0);
    }
    localStorage.setItem(EXCLUDED_KEY, '[10,"x",2.5,null,30]');
    expect([...(await freshStore()).getOptimalSettings().excluded]).toEqual([10, 30]);
  });

  it('reads the saved IDs in the order of the IDs, so that the same set is not taken as changed', async () => {
    localStorage.setItem(EXCLUDED_KEY, '[30,10]');
    const store = await freshStore();
    const before = store.getOptimalSettings().excluded;
    expect([...before]).toEqual([10, 30]);
    store.setOptimalExcluded([10, 30]);
    expect(store.getOptimalSettings().excluded).toBe(before);
  });
});

describe('setOptimalFlag・toggleOptimalFavoriteMark', () => {
  it('starts off, saves what is chosen, starts from it after reloading, and removes the save when turned off', async () => {
    let store = await freshStore();
    const off = { ssrOnly: false, overloadedOnly: false, favoriteMarks: [] };
    expect(store.getOptimalSettings()).toMatchObject(off);
    store.setOptimalFlag('ssrOnly', true);
    store.setOptimalFlag('overloadedOnly', true);
    store.toggleOptimalFavoriteMark('club');
    store.toggleOptimalFavoriteMark('star');
    store = await freshStore();
    const on = { ssrOnly: true, overloadedOnly: true, favoriteMarks: ['star', 'club'] };
    expect(store.getOptimalSettings()).toMatchObject(on);
    store.setOptimalFlag('ssrOnly', false);
    store.setOptimalFlag('overloadedOnly', false);
    store.toggleOptimalFavoriteMark('star');
    store.toggleOptimalFavoriteMark('club');
    expect(store.getOptimalSettings()).toMatchObject(off);
    expect(localStorage.length).toBe(0);
  });

  it('drops the saved marks it cannot read', async () => {
    const KEY = 'nikke-calc.optimalParty.favoriteMarks';
    for (const [saved, marks] of [
      ['x', []],
      ['{}', []],
      ['["club","x","star"]', ['star', 'club']],
    ] as const) {
      localStorage.setItem(KEY, saved);
      expect((await freshStore()).getOptimalSettings().favoriteMarks).toEqual(marks);
    }
  });
});
