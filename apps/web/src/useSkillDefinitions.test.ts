// @vitest-environment happy-dom
// スキル定義のキャッシュ（useSkillDefinitions.ts）: 画面全体で 1 つに持つ表、読めなかった後の取り直し、返す物の同一性。
// 表はモジュールに 1 つで、鍵に baseUrl を含むので、テストごとに baseUrl を変えて分ける。
// ファイルごとに隔離しないので（vitest.config.ts の isolate）、前のファイルが本物の @nikke/core で読んだ useSkillDefinitions.ts が
// 残っていると、差し替えた読み込みが効かない。前後でモジュールを読み直し、差し替えた後に読む
import type { SkillDefinition, SkillSupportIndex } from '@nikke/core';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { useSkillDefinitions as UseSkillDefinitions } from './useSkillDefinitions.ts';

const loadSkillDefinition = vi.hoisted(() =>
  vi.fn<(id: number, options: { baseUrl: string }) => Promise<SkillDefinition>>(),
);
const loadSkillSupportIndex = vi.hoisted(() => vi.fn<(options: { baseUrl: string }) => Promise<SkillSupportIndex>>());
vi.mock('@nikke/core', () => ({ loadSkillDefinition, loadSkillSupportIndex }));

const definition = (id: number) => ({ resourceId: id }) as unknown as SkillDefinition;
let n = 0;
/** テストごとに別の表を使う baseUrl */
let base = '';
let useSkillDefinitions: typeof UseSkillDefinitions;

beforeAll(async () => {
  vi.resetModules();
  ({ useSkillDefinitions } = await import('./useSkillDefinitions.ts'));
});

afterAll(() => vi.resetModules());

beforeEach(() => {
  n += 1;
  base = `/s${n}/`;
  loadSkillDefinition.mockReset();
  loadSkillDefinition.mockImplementation((id) => Promise.resolve(definition(id)));
  loadSkillSupportIndex.mockReset();
  loadSkillSupportIndex.mockResolvedValue({ defined: [1, 2, 3], fullySupported: [1] } as unknown as SkillSupportIndex);
});
afterEach(cleanup);

describe('useSkillDefinitions', () => {
  it('loads each definition once, shared by hooks reading at the same time', async () => {
    const a = renderHook(() => useSkillDefinitions([1, null, 2], base));
    const b = renderHook(() => useSkillDefinitions([2], base));
    await waitFor(() => expect(a.result.current.definitions.size).toBe(2));
    await waitFor(() => expect(b.result.current.definitions.has(2)).toBe(true));
    expect(loadSkillDefinition.mock.calls.map(([id]) => id).sort()).toEqual([1, 2]);
    expect(loadSkillSupportIndex).toHaveBeenCalledTimes(1);
    // 同じ定義はどこで読んでも同じ物（覚えの鍵がオブジェクトの番号で書くため）
    expect(b.result.current.definitions.get(2)).toBe(a.result.current.definitions.get(2));
  });

  it('returns definitions already loaded elsewhere on the first render, without loading them again', async () => {
    const a = renderHook(() => useSkillDefinitions([3], base));
    await waitFor(() => expect(a.result.current.definitions.has(3)).toBe(true));
    a.unmount();
    // 開き直したポップアップと同じ: 最初の描画から定義一覧と定義がある
    const b = renderHook(() => useSkillDefinitions([3], base));
    expect(b.result.current.index?.has(3)).toBe(true);
    expect(b.result.current.definitions.get(3)).toBe(a.result.current.definitions.get(3));
    expect(loadSkillDefinition).toHaveBeenCalledTimes(1);
    expect(loadSkillSupportIndex).toHaveBeenCalledTimes(1);
  });

  it('returns the same object while nothing changes', async () => {
    const { result, rerender } = renderHook(({ ids }) => useSkillDefinitions(ids, base), {
      initialProps: { ids: [1] },
    });
    await waitFor(() => expect(result.current.definitions.has(1)).toBe(true));
    const first = result.current;
    rerender({ ids: [1] });
    expect(result.current).toBe(first);
  });

  it('keeps the error without fetching again, and drops it once the definition is loaded elsewhere', async () => {
    loadSkillDefinition.mockRejectedValueOnce(new Error('network'));
    const a = renderHook(({ ids }) => useSkillDefinitions(ids, base), { initialProps: { ids: [1] } });
    await waitFor(() => expect(a.result.current.errors.get(1)).toBe('network'));
    a.rerender({ ids: [1] });
    expect(loadSkillDefinition).toHaveBeenCalledTimes(1);
    // ほかの所で読み終えたら、a を描き直さなくても、共有の表から取ってエラーを消す
    const b = renderHook(() => useSkillDefinitions([1], base));
    await waitFor(() => expect(b.result.current.definitions.has(1)).toBe(true));
    await waitFor(() => expect(a.result.current.definitions.has(1)).toBe(true));
    expect(a.result.current.errors.has(1)).toBe(false);
    expect(loadSkillDefinition.mock.calls.filter(([id]) => id === 1)).toHaveLength(2);
  });

  it('drops the index error once the index is loaded elsewhere, and then loads the definitions', async () => {
    loadSkillSupportIndex.mockRejectedValueOnce(new Error('network'));
    const a = renderHook(() => useSkillDefinitions([1], base));
    await waitFor(() => expect(a.result.current.indexError).toBe('network'));
    renderHook(() => useSkillDefinitions([], base));
    await waitFor(() => expect(a.result.current.definitions.has(1)).toBe(true));
    expect(a.result.current.indexError).toBeNull();
    expect(loadSkillSupportIndex).toHaveBeenCalledTimes(2);
  });
});
