// 最適編成計算の設定（右上の設定の「最適編成計算」の欄）。設定はブラウザに保存する。
// どれも、候補を絞るのに使う（optimalParty.ts の buildCandidatePool。全部の編成を組む探索に効く）。
// 画面全体で 1 つに持つ（App を描き直さずに、設定の欄・条件の見張り・ポップアップだけが読む）
import { useMemo } from 'react';
import { FAVORITE_MARKS, toggleFavoriteMark, useFavorites, type FavoriteMark } from './favorites.ts';
import { DEFAULT_MIN_SKILL_TOTAL, MIN_SKILL_TOTAL_RANGE, type CandidateRules } from './optimalParty.ts';
import { readStorage, removeStorage, writeStorage } from './storage.ts';
import { createValueStore } from './valueStore.ts';

const SKILL_TOTAL_KEY = 'nikke-calc.optimalParty.minSkillTotal';
const EXCLUDED_KEY = 'nikke-calc.optimalParty.excluded';
const FLAG_KEYS = {
  ssrOnly: 'nikke-calc.optimalParty.ssrOnly',
  overloadedOnly: 'nikke-calc.optimalParty.overloadedOnly',
} as const;
const FAVORITE_MARKS_KEY = 'nikke-calc.optimalParty.favoriteMarks';
// いまは読まない設定の保存を消す
removeStorage('nikke-calc.optimalParty.background');

/** 候補の決まりのうち、設定で選ぶもの（excluded と favoriteMarks は、変えるまで同じもの） */
export type OptimalSettingsState = Omit<CandidateRules, 'favorites'>;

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

/** 保存した「お気に入りだけにする」のバッジ。無い・読めないなら空 */
function storedFavoriteMarks(): readonly FavoriteMark[] {
  try {
    const value: unknown = JSON.parse(readStorage(FAVORITE_MARKS_KEY) ?? '[]');
    return Array.isArray(value) ? FAVORITE_MARKS.filter((m) => value.includes(m)) : [];
  } catch {
    return [];
  }
}

const store = createValueStore<OptimalSettingsState>({
  minSkillTotal: storedSkillTotal(),
  excluded: storedExcluded(),
  ssrOnly: readStorage(FLAG_KEYS.ssrOnly) === '1',
  overloadedOnly: readStorage(FLAG_KEYS.overloadedOnly) === '1',
  favoriteMarks: storedFavoriteMarks(),
});
function setState(next: Partial<OptimalSettingsState>) {
  store.set({ ...store.get(), ...next });
}

export const getOptimalSettings = store.get;
export const useOptimalSettings = store.use;

/** 候補の決まり（設定と、いまのお気に入り） */
export function useCandidateRules(): CandidateRules {
  const settings = useOptimalSettings();
  const [favorites] = useFavorites();
  return useMemo(() => ({ ...settings, favorites }), [settings, favorites]);
}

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

/** 「R・SR を外す」・「オーバーロードの無いニケを外す」を選ぶ */
export function setOptimalFlag(flag: keyof typeof FLAG_KEYS, on: boolean) {
  if (on) writeStorage(FLAG_KEYS[flag], '1');
  else removeStorage(FLAG_KEYS[flag]);
  setState({ [flag]: on });
}

/** 「お気に入りだけにする」のバッジを 1 つ押す（押してあれば外す） */
export function toggleOptimalFavoriteMark(mark: FavoriteMark) {
  const favoriteMarks = toggleFavoriteMark(store.get().favoriteMarks, mark);
  if (favoriteMarks.length === 0) removeStorage(FAVORITE_MARKS_KEY);
  else writeStorage(FAVORITE_MARKS_KEY, JSON.stringify(favoriteMarks));
  setState({ favoriteMarks });
}
