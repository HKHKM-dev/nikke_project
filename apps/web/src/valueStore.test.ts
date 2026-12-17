// 値を持つ小さい store（valueStore.ts）: 値を替えると購読している所に知らせること・購読を外せること
import { describe, expect, it, vi } from 'vitest';
import { createValueStore } from './valueStore.ts';

describe('createValueStore', () => {
  it('holds a value and tells the listeners when it is set', () => {
    const store = createValueStore({ count: 0 });
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    expect(store.get()).toEqual({ count: 0 });
    store.set({ count: 1 });
    expect(store.get()).toEqual({ count: 1 });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.set({ count: 2 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('lets a listener unsubscribe while the listeners are told', () => {
    const store = createValueStore(0);
    const second = vi.fn();
    const unsubscribe = store.subscribe(() => unsubscribe());
    store.subscribe(second);
    store.set(1);
    store.set(2);
    expect(second).toHaveBeenCalledTimes(2);
  });
});
