// 走っている探索の種類（「この編成を組み直す」store.ts と「全部の編成を組む」buildStore.ts）。ページに 1 つで、同時に走るのは 1 つだけ
// （Worker の組の借り手が 1 つなので。plan/design-optimal-party-build-stage2.md 4.2 節）。探索の間は、1 スロットの計算の欄
// （OptimalPartyPanel.tsx）と裏の計算（OptimalPartyBackground.tsx）が計算の部品を外して、Worker の組を空ける。
// 始めるときは、beginSearch の後に同じ処理の中で組を借り、終わるときは、組を返してから endSearch を呼ぶ（先に呼ぶと、描き直した
// 1 スロットの欄や裏の計算が先に借りる）
import { useSyncExternalStore } from 'react';

export type SearchKind = 'party' | 'build';

let running: SearchKind | null = null;
const listeners = new Set<() => void>();

function set(next: SearchKind | null) {
  running = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 探索を始める印を付ける。ほかの探索が走っていれば false（始めない） */
export function beginSearch(kind: SearchKind): boolean {
  if (running !== null) return false;
  set(kind);
  return true;
}

/** 探索が終わった印（その種類が走っているときだけ） */
export function endSearch(kind: SearchKind) {
  if (running === kind) set(null);
}

export function runningSearch(): SearchKind | null {
  return running;
}

/** 走っている探索の種類（無ければ null） */
export function useRunningSearch(): SearchKind | null {
  return useSyncExternalStore(subscribe, runningSearch);
}
