// 画面の描画の外に持つ値の、小さい store（値・購読・React から読む口）。ページに 1 つの状態（走っている探索・最適編成計算の設定・
// 探索の指定・操作の記録）が、これで値を持つ
import { useSyncExternalStore } from 'react';

export type ValueStore<T> = {
  get(): T;
  /** 値を替えて、購読している所に知らせる（同じ値でも知らせる） */
  set(next: T): void;
  subscribe(listener: () => void): () => void;
  /** React から読む（値が替わると描き直す） */
  use(): T;
};

export function createValueStore<T>(initial: T): ValueStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const get = () => value;
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    get,
    set: (next) => {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, get),
  };
}
