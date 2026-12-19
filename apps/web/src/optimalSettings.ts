// 最適編成計算の設定（右上の設定の「最適編成計算」の欄の「候補のスキルレベルの合計」・「候補から除くニケ」）。設定はブラウザに保存する。
// どちらも、候補を絞るのに使う（optimalParty.ts の candidatePool。1 スロットの入れ替え・この編成を組み直す・全部の編成を組むの、どれにも効く）。
// 画面全体で 1 つに持つ（App を描き直さずに、設定の欄・条件の見張り・ポップアップだけが読む）
import { DEFAULT_MIN_SKILL_TOTAL, MIN_SKILL_TOTAL_RANGE } from './optimalParty.ts';
import { readStorage, removeStorage, writeStorage } from './storage.ts';
import { createValueStore } from './valueStore.ts';

const SKILL_TOTAL_KEY = 'nikke-calc.optimalParty.minSkillTotal';
const EXCLUDED_KEY = 'nikke-calc.optimalParty.excluded';
// いまは読まない設定の保存を消す
removeStorage('nikke-calc.optimalParty.background');

export type OptimalSettingsState = {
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

const store = createValueStore<OptimalSettingsState>({
  minSkillTotal: storedSkillTotal(),
  excluded: storedExcluded(),
});
function setState(next: Partial<OptimalSettingsState>) {
  store.set({ ...store.get(), ...next });
}

export const getOptimalSettings = store.get;
export const useOptimalSettings = store.use;

/** 候補のスキルレベルの合計を選ぶ。範囲の外の値は無視する */
export function setOptimalSkillTotal(value: number) {
  if (!isSkillTotal(value)) return;
  if (value === DEFAULT_MIN_SKILL_TOTAL) removeStorage(SKILL_TOTAL_KEY);
  else writeStorage(SKILL_TOTAL_KEY, String(value));
  if (value !== store.get().minSkillTotal) setState({ minSkillTotal: value });
}

/** 候補から除くニケを決める（ID の順に保存する） */
export function setOptimalExcluded(ids: Iterable<number>) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  if (sorted.length === 0) removeStorage(EXCLUDED_KEY);
  else writeStorage(EXCLUDED_KEY, JSON.stringify(sorted));
  if (sorted.join(',') !== [...store.get().excluded].join(',')) setState({ excluded: new Set(sorted) });
}
