import {
  loadSkillDefinition,
  loadSkillSupportIndex,
  type SkillDefinition,
  type SkillLevels,
  type TeamSlotSkills,
  type TreasurePhase,
} from '@nikke/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadKey, SharedLoads } from './sharedLoads.ts';

export type SkillDefinitionCache = {
  /** 定義済み resourceId の一覧（data/skills/support.json の defined）。読み込み前は null */
  index: ReadonlySet<number> | null;
  indexError: string | null;
  /**
   * すべてのスロットに未実装が無いキャラ（data/skills/support.json の fullySupported）。クラシックのニケ一覧の「（未）」に使う。読み込み前と、
   * 読めなかったときは null（印を付けない。計算には使わない）
   */
  fullySupported: ReadonlySet<number> | null;
  definitions: ReadonlyMap<number, SkillDefinition>;
  /** 定義ファイルの読み込み・検証に失敗した resourceId とメッセージ */
  errors: ReadonlyMap<number, string>;
};

/** 枠の skills 入力の状態 */
export type SlotSkillsStatus =
  | { kind: 'loading' }
  | { kind: 'undefined' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; definition: SkillDefinition };

/** 枠の並びに依存しないキー（重複を除いて昇順）。枠の入れ替えでは変わらない */
function wantedKeyOf(resourceIds: readonly (number | null)[]): string {
  return [...new Set(resourceIds.filter((id): id is number => id !== null))].sort((a, b) => a - b).join(',');
}

type Support = { defined: ReadonlySet<number>; fullySupported: ReadonlySet<number> };

// 読んだ定義一覧と定義は、画面全体で 1 つに持つ（useCharacterCache と同じ）。最適編成計算のポップアップを開き直しても同じ物を返し、
// 読み直さない（計算の結果の覚えの鍵は定義をオブジェクトの番号で書くので、作り直すと覚えに当たらない。compute.ts の inputKey）。
// 失敗したものは持たず、次に要るときに読み直す
const supports = new SharedLoads<Support>();
const loaded = new SharedLoads<SkillDefinition>();

/** 定義一覧（support.json）を 1 回読み、枠が参照している定義済みニケの定義をまとめて読み込んでキャッシュする。 */
export function useSkillDefinitions(resourceIds: readonly (number | null)[], baseUrl: string): SkillDefinitionCache {
  const wantedKey = useMemo(() => wantedKeyOf(resourceIds), [resourceIds]);
  // support.json の 2 つの一覧（読み込み前と、読めなかったときは null）。画面全体で読み終えていれば最初から出す
  const [support, setSupport] = useState<Support | null>(() => supports.get(baseUrl) ?? null);
  const [indexError, setIndexError] = useState<string | null>(null);
  // 画面全体で読み終えている定義は、最初の描画から出す（開き直したポップアップで、読み込み中の描画を挟まない）
  const [definitions, setDefinitions] = useState<ReadonlyMap<number, SkillDefinition>>(() => {
    const initial = new Map<number, SkillDefinition>();
    for (const text of wantedKey === '' ? [] : wantedKey.split(',')) {
      const def = loaded.get(loadKey(baseUrl, Number(text)));
      if (def !== undefined) initial.set(Number(text), def);
    }
    return initial;
  });
  const [errors, setErrors] = useState<ReadonlyMap<number, string>>(() => new Map());
  // 取得を開始した id（完了・失敗も含む）。state ではなく ref に持ち、取得完了で Effect を再実行させない
  const requested = useRef(new Set<number>(definitions.keys()));

  useEffect(() => {
    supports
      .load(baseUrl, () =>
        loadSkillSupportIndex({ baseUrl }).then((s) => ({
          defined: new Set(s.defined),
          fullySupported: new Set(s.fullySupported),
        })),
      )
      .then(setSupport, (e: unknown) => setIndexError(e instanceof Error ? e.message : String(e)));
  }, [baseUrl]);

  // 一覧を読めなかった後に、ほかの所（最適編成計算）が読み終えたら、描き直しを待たずに入れる（共有の表から。fetch はしない）
  useEffect(() => {
    if (indexError === null) return;
    const take = () => {
      const read = supports.get(baseUrl);
      if (read === undefined) return;
      setSupport(read);
      setIndexError(null);
    };
    take();
    return supports.subscribe(take);
  }, [indexError, baseUrl]);

  const index = support?.defined ?? null;

  const store = useCallback((id: number, def: SkillDefinition) => {
    setDefinitions((m) => (m.get(id) === def ? m : new Map(m).set(id, def)));
    setErrors((m) => {
      if (!m.has(id)) return m;
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (index === null || wantedKey === '') return;
    for (const text of wantedKey.split(',')) {
      const id = Number(text);
      if (!index.has(id)) continue;
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      loaded
        .load(loadKey(baseUrl, id), () => loadSkillDefinition(id, { baseUrl }))
        .then(
          (def) => store(id, def),
          (e: unknown) => setErrors((m) => new Map(m).set(id, e instanceof Error ? e.message : String(e))),
        );
    }
  }, [wantedKey, baseUrl, index, store]);

  // 読めなかったものを、ほかの所（最適編成計算）が読み終えたら、描き直しを待たずに入れる（共有の表から。fetch はしない）
  useEffect(() => {
    if (errors.size === 0) return;
    const take = () => {
      for (const id of errors.keys()) {
        const def = loaded.get(loadKey(baseUrl, id));
        if (def !== undefined) store(id, def);
      }
    };
    take();
    return loaded.subscribe(take);
  }, [errors, baseUrl, store]);

  // 返す物は中身が変わるまで同じにする。App.tsx の計算の入力（teamInput）がこれに依存し、毎回作り直すと、計算の結果が
  // 届いて描き直すたびに入力が変わって計算を出し直し続ける
  return useMemo(
    () => ({ index, indexError, fullySupported: support?.fullySupported ?? null, definitions, errors }),
    [index, indexError, support, definitions, errors],
  );
}

export function slotSkillsStatus(cache: SkillDefinitionCache, resourceId: number): SlotSkillsStatus {
  if (cache.indexError !== null) return { kind: 'error', message: cache.indexError };
  if (cache.index === null) return { kind: 'loading' };
  if (!cache.index.has(resourceId)) return { kind: 'undefined' };
  const error = cache.errors.get(resourceId);
  if (error !== undefined) return { kind: 'error', message: error };
  const definition = cache.definitions.get(resourceId);
  return definition ? { kind: 'ready', definition } : { kind: 'loading' };
}

/**
 * runSimulation に渡す skills。読み込み中・エラー・未定義は definition: null（味方の効果は受ける）。
 * treasurePhase は inputView.ts の実効値（宝物のないキャラは 0）
 */
export function toSlotSkills(
  status: SlotSkillsStatus,
  levels: SkillLevels,
  treasurePhase: TreasurePhase = 0,
): TeamSlotSkills {
  return { definition: status.kind === 'ready' ? status.definition : null, levels, treasurePhase };
}
