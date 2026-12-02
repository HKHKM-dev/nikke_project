// 最適編成計算を裏で先に進めておく設定（右上の設定の「最適編成計算」の「バックグラウンドで計算」）と、その進み具合。
// 入り切りはブラウザに保存する。裏の計算（OptimalPartyBackground.tsx）は、最適編成計算のポップアップを開いている間は止まり
// （ポップアップの計算と Worker を取り合わない）、閉じると続きから進める。ページが隠れている間は止めない。進み具合は設定の欄に出す。
// 画面全体で 1 つに持つ（App を描き直さずに、設定の欄と裏の計算の部品だけが読む）
import { useEffect, useSyncExternalStore } from 'react';
import { readStorage, removeStorage, writeStorage } from './storage.ts';

const STORAGE_KEY = 'nikke-calc.optimalParty.background';

/** 裏の計算の進み具合 */
export type OptimalBackgroundProgress =
  | { kind: 'idle' }
  | { kind: 'empty' }
  | { kind: 'loading' }
  | { kind: 'paused' }
  | { kind: 'waiting' }
  | { kind: 'computing'; remaining: number; total: number }
  | { kind: 'done'; total: number };

export type OptimalBackgroundState = {
  /** 設定で入れているか */
  enabled: boolean;
  /** 最適編成計算のポップアップを開いているか（開いている間は裏の計算を止める） */
  panelOpen: boolean;
  progress: OptimalBackgroundProgress;
};

let state: OptimalBackgroundState = {
  enabled: readStorage(STORAGE_KEY) === '1',
  panelOpen: false,
  progress: { kind: 'idle' },
};
/** 開いているポップアップの数（StrictMode では開いた印の effect が 2 回動くので、数で持つ） */
let openPanels = 0;
const listeners = new Set<() => void>();

function setState(next: Partial<OptimalBackgroundState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOptimalBackground(): OptimalBackgroundState {
  return state;
}

export function useOptimalBackground(): OptimalBackgroundState {
  return useSyncExternalStore(subscribe, getOptimalBackground);
}

export function setOptimalBackgroundEnabled(on: boolean) {
  if (on) writeStorage(STORAGE_KEY, '1');
  else removeStorage(STORAGE_KEY);
  setState({ enabled: on, progress: { kind: 'idle' } });
}

function sameProgress(a: OptimalBackgroundProgress, b: OptimalBackgroundProgress) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 裏の計算が進み具合を知らせる（変わったときだけ、読み手に知らせる） */
export function setOptimalBackgroundProgress(progress: OptimalBackgroundProgress) {
  if (!sameProgress(state.progress, progress)) setState({ progress });
}

/** 最適編成計算のポップアップが、開いている間これを呼ぶ（裏の計算を止める） */
export function useOptimalPanelOpenMark() {
  useEffect(() => {
    openPanels++;
    setState({ panelOpen: true });
    return () => {
      openPanels--;
      setState({ panelOpen: openPanels > 0 });
    };
  }, []);
}
