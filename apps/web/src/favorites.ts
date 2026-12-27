// ニケのお気に入り（育成・設定の窓の main_○○ のバッジ 5 種）。ニケ（resourceId）ごとに押したバッジを持ち、ブラウザに覚える
import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import { readStorage, writeStorage } from './storage.ts';

export const FAVORITE_MARKS = ['star', 'spade', 'heart', 'diamond', 'club'] as const;
export type FavoriteMark = (typeof FAVORITE_MARKS)[number];

/** バッジの名前（ボタンの読み上げと、マウスを載せたときの知らせ） */
export const FAVORITE_LABEL: Record<FavoriteMark, string> = {
  star: 'スター',
  spade: 'スペード',
  heart: 'ハート',
  diamond: 'ダイヤ',
  club: 'クラブ',
};

/** ニケ（resourceId の文字列）ごとの押したバッジ（FAVORITE_MARKS の順）。どれも押していないニケは持たない */
export type Favorites = Readonly<Record<string, readonly FavoriteMark[]>>;

const FAVORITES_STORAGE_KEY = 'nikke-calc.favorites.v1';

/** 覚えたお気に入りを読む。読めない値・知らないバッジは捨てる */
export function parseFavorites(raw: string | null): Favorites {
  if (raw === null) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return {};
  const out: Record<string, FavoriteMark[]> = {};
  for (const [id, marks] of Object.entries(data)) {
    if (!Array.isArray(marks)) continue;
    const kept = FAVORITE_MARKS.filter((m) => marks.includes(m));
    if (kept.length > 0) out[id] = kept;
  }
  return out;
}

/** 押したバッジの並びで、バッジを 1 つ押す（押してあれば外す。並びは FAVORITE_MARKS の順に保つ） */
export function toggleFavoriteMark(marks: readonly FavoriteMark[], mark: FavoriteMark): readonly FavoriteMark[] {
  return marks.includes(mark)
    ? marks.filter((m) => m !== mark)
    : FAVORITE_MARKS.filter((m) => m === mark || marks.includes(m));
}

/** そのニケのバッジを 1 つ押す（押してあれば外す） */
export function toggleFavorite(favorites: Favorites, resourceId: number, mark: FavoriteMark): Favorites {
  const key = String(resourceId);
  const next = toggleFavoriteMark(favorites[key] ?? [], mark);
  const { [key]: _, ...rest } = favorites;
  return next.length > 0 ? { ...rest, [key]: next } : rest;
}

export function favoriteMarksOf(favorites: Favorites, resourceId: number): readonly FavoriteMark[] {
  return favorites[String(resourceId)] ?? [];
}

/** お気に入りの絞り込み: 押したバッジ（marks）のどれかが付いたニケだけ（OR）。どれも押していなければ全部 */
export function filterByFavorites<T extends { resourceId: number }>(
  list: readonly T[],
  favorites: Favorites,
  marks: readonly FavoriteMark[],
): readonly T[] {
  if (marks.length === 0) return list;
  return list.filter((c) => favoriteMarksOf(favorites, c.resourceId).some((m) => marks.includes(m)));
}

/** 立ち絵（CharacterVisual）がバッジを出すために読む。モダン UI（ModernView）とコックピット（CockpitView）が渡す */
export const FavoritesContext = createContext<Favorites>({});

/** いまのお気に入りと、バッジを押す関数（押した結果はブラウザに覚える） */
export function useFavorites(): [Favorites, (resourceId: number, mark: FavoriteMark) => void] {
  const [favorites, setFavorites] = useState(() => parseFavorites(readStorage(FAVORITES_STORAGE_KEY)));
  // 押した結果を覚える（読んだだけの最初の描画では書かない）
  const loaded = useRef(favorites);
  useEffect(() => {
    if (favorites !== loaded.current) writeStorage(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
  }, [favorites]);
  const toggle = useCallback((resourceId: number, mark: FavoriteMark) => {
    setFavorites((prev) => toggleFavorite(prev, resourceId, mark));
  }, []);
  return [favorites, toggle];
}
