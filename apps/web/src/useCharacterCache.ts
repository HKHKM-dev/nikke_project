import { loadCharacter, type CharacterData } from '@nikke/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from './compute.ts';
import { loadKey, SharedLoads } from './sharedLoads.ts';

export type CharacterCache = {
  /** 読み込み済みのキャラデータ。一度読んだものは枠から外しても保持する */
  characters: ReadonlyMap<number, CharacterData>;
  /** 読み込みに失敗した resourceId とメッセージ */
  errors: ReadonlyMap<number, string>;
};

// 読んだキャラデータと読んでいる途中のものは、画面全体で 1 つに持つ（スロット・育成状況の編集の窓のどちらで読んだものも、
// 開き直した窓でもすぐ出す）。失敗したものは持たず、次に要るときに読み直す
const loaded = new SharedLoads<CharacterData>();

function loadShared(id: number, baseUrl: string): Promise<CharacterData> {
  return loaded.load(loadKey(baseUrl, id), () => loadCharacter(id, { baseUrl }));
}

/** 次に要りそうなキャラ（育成状況の編集の窓の前後のニケ）を先に読んでおく。失敗は、要るときに読み直して知らせる */
export function prefetchCharacters(resourceIds: readonly (number | null)[], baseUrl: string): void {
  for (const id of resourceIds) if (id !== null) loadShared(id, baseUrl).catch(() => {});
}

/** 枠が参照している resourceId をまとめて読み込み、キャッシュする。 */
export function useCharacterCache(resourceIds: readonly (number | null)[], baseUrl: string): CharacterCache {
  // 配列の同一性に依存しないよう、必要な id を文字列キーにして依存に使う
  const wantedKey = resourceIds.filter((id): id is number => id !== null).join(',');
  // 画面全体で読み終えているものは、最初の表に入れる（開き直した窓で、表に入るまでの描画で表が別の物に変わらない。
  // 呼び手は表を計算の入力の依存にする）
  const [characters, setCharacters] = useState<ReadonlyMap<number, CharacterData>>(() => {
    const initial = new Map<number, CharacterData>();
    for (const id of resourceIds) {
      const character = id === null ? undefined : loaded.get(loadKey(baseUrl, id));
      if (character !== undefined) initial.set(id!, character);
    }
    return initial;
  });
  const [errors, setErrors] = useState<ReadonlyMap<number, string>>(() => new Map());
  const inflight = useRef(new Set<number>());

  useEffect(() => {
    if (wantedKey === '') return;
    for (const text of wantedKey.split(',')) {
      const id = Number(text);
      // 読めなかったものは、ほかの所で読み終えたときだけ取り直す（共有のキャッシュから。fetch はしない）
      if (characters.has(id) || inflight.current.has(id)) continue;
      if (errors.has(id) && !loaded.has(loadKey(baseUrl, id))) continue;
      inflight.current.add(id);
      loadShared(id, baseUrl)
        .then(
          (character) => {
            setCharacters((m) => new Map(m).set(id, character));
            setErrors((m) => {
              if (!m.has(id)) return m;
              const next = new Map(m);
              next.delete(id);
              return next;
            });
          },
          (e: unknown) => setErrors((m) => new Map(m).set(id, errorMessage(e))),
        )
        .finally(() => inflight.current.delete(id));
    }
  }, [wantedKey, baseUrl, characters, errors]);

  // 画面全体で読み終えているもの（ほかの所で読んだ・先に読んだ）は、表に入る前のこの描画から出す（上の読み込みはすぐ済み、次の描画で表に入る）。
  // ここで読めなかったものも、ほかの所で読み終えていれば、データを出してエラーは出さない（上の読み込みは依存が変わるまで回らない）。
  // 足すものが無ければ、持っている表をそのまま返す。足した表は、足すものが変わるまで同じ表を返す（呼び手は表を計算の入力の依存にする。
  // 描くたびに作り直すと、表に入るまでの描画ごとに入力を作り直す）
  const extraKey =
    wantedKey === ''
      ? ''
      : wantedKey
          .split(',')
          .filter((text) => !characters.has(Number(text)) && loaded.has(loadKey(baseUrl, Number(text))))
          .join(',');
  const merged = useMemo(() => {
    if (extraKey === '') return characters;
    const next = new Map(characters);
    for (const id of extraKey.split(',').map(Number)) next.set(id, loaded.get(loadKey(baseUrl, id))!);
    return next;
  }, [characters, extraKey, baseUrl]);
  if (extraKey === '') return { characters, errors };
  const extra = extraKey.split(',').map(Number);
  if (!extra.some((id) => errors.has(id))) return { characters: merged, errors };
  // エラーの表は持っている状態から消す（描画のたびに新しい表を返さない。React はすぐ描き直し、次の描画ではここに来ない）
  const remaining = new Map(errors);
  for (const id of extra) remaining.delete(id);
  setErrors(remaining);
  return { characters: merged, errors: remaining };
}
