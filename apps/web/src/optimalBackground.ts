// 最適編成計算の設定（右上の設定の「最適編成計算」の欄の「バックグラウンドで計算」・「候補のスキルレベルの合計」・「候補から除くニケ」）と、
// 裏で先に進めておく計算の進み具合。設定はブラウザに保存する。候補のスキルレベルの合計と、候補から除くニケは、ポップアップと裏の計算が
// 候補を絞るのに使う（optimalParty.ts の candidatePool。1 スロットの入れ替え・この編成を組み直す・全部の編成を組むの、どれにも効く）。裏の計算（OptimalPartyBackground.tsx）は、最適編成計算のポップアップを開いている間は止まり
// （ポップアップの計算と Worker を取り合わない）、閉じると続きから進める。編成を組み直している間（partySearch/store.ts）も止まる。ページが隠れている間は止めない。進み具合は設定の欄（OptimalPartySettings.tsx）に出す。
// 画面全体で 1 つに持つ（App を描き直さずに、設定の欄・裏の計算の部品・ポップアップだけが読む）
import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_MIN_SKILL_TOTAL, MIN_SKILL_TOTAL_RANGE } from './optimalParty.ts';
import { readStorage, removeStorage, writeStorage } from './storage.ts';

const STORAGE_KEY = 'nikke-calc.optimalParty.background';
const SKILL_TOTAL_KEY = 'nikke-calc.optimalParty.minSkillTotal';
const EXCLUDED_KEY = 'nikke-calc.optimalParty.excluded';

/** 裏の計算の進み具合 */
export type OptimalBackgroundProgress =
  | { kind: 'idle' }
  | { kind: 'empty' }
  | { kind: 'loading' }
  | { kind: 'paused' }
  /** 編成を組み直している間（partySearch/store.ts）は止める */
  | { kind: 'searching' }
  | { kind: 'waiting' }
  | { kind: 'computing'; remaining: number; total: number }
  | { kind: 'done'; total: number };

export type OptimalBackgroundState = {
  /** 設定で入れているか */
  enabled: boolean;
  /** 最適編成計算のポップアップを開いているか（開いている間は裏の計算を止める） */
  panelOpen: boolean;
  progress: OptimalBackgroundProgress;
  /** 候補にするニケの、3 つのスキルのレベルの合計の下限（育成状況があるとき） */
  minSkillTotal: number;
  /** 候補から除くニケ（変えるまで、同じ Set） */
  excluded: ReadonlySet<number>;
};

/** 選べる範囲の整数か */
function isSkillTotal(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_SKILL_TOTAL_RANGE.min && value <= MIN_SKILL_TOTAL_RANGE.max;
}

/** 保存した候補のスキルレベルの合計。無い・範囲の外なら既定 */
function storedSkillTotal(): number {
  const value = Number(readStorage(SKILL_TOTAL_KEY) ?? NaN);
  return isSkillTotal(value) ? value : DEFAULT_MIN_SKILL_TOTAL;
}

/** 保存した「候補から除くニケ」。無い・読めないなら空 */
function storedExcluded(): ReadonlySet<number> {
  try {
    const value: unknown = JSON.parse(readStorage(EXCLUDED_KEY) ?? '[]');
    const ids = Array.isArray(value) ? value.filter((id): id is number => Number.isInteger(id)) : [];
    // setOptimalExcluded と同じ ID の順にする（同じ集合を、順の違いで「変わった」としない）
    return new Set(ids.sort((a, b) => a - b));
  } catch {
    return new Set();
  }
}

let state: OptimalBackgroundState = {
  enabled: readStorage(STORAGE_KEY) === '1',
  panelOpen: false,
  progress: { kind: 'idle' },
  minSkillTotal: storedSkillTotal(),
  excluded: storedExcluded(),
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

/** 候補のスキルレベルの合計を選ぶ。範囲の外の値は無視する */
export function setOptimalSkillTotal(value: number) {
  if (!isSkillTotal(value)) return;
  if (value === DEFAULT_MIN_SKILL_TOTAL) removeStorage(SKILL_TOTAL_KEY);
  else writeStorage(SKILL_TOTAL_KEY, String(value));
  if (value !== state.minSkillTotal) setState({ minSkillTotal: value });
}

/** 候補から除くニケを決める（ID の順に保存する） */
export function setOptimalExcluded(ids: Iterable<number>) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  if (sorted.length === 0) removeStorage(EXCLUDED_KEY);
  else writeStorage(EXCLUDED_KEY, JSON.stringify(sorted));
  if (sorted.join(',') !== [...state.excluded].join(',')) setState({ excluded: new Set(sorted) });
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
