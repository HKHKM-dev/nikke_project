// 最適編成計算の「全部の編成を組む」の欄（PartyBuildPanel.tsx）と探索（partySearch/buildStore.ts）が使う部品。
// 全部の編成のニケと、その探索の候補のキャラとスキル定義を読み（usePartyBuildData）、読み込みの状況を出す（candidateLoadStatus）
import type { BuildMasters, BuildSnapshot, CharacterData, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo, useState } from 'react';
import type { CalcDeps } from './calcView.ts';
import { buildCandidatePool, type BurstMember, type CandidatePool, type SkillFilter } from './optimalParty.ts';
import type { TeamState } from './team.ts';
import { useCharacterCache } from './useCharacterCache.ts';
import { slotSkillsStatus, useSkillDefinitions, type SkillDefinitionCache } from './useSkillDefinitions.ts';

/** 計算に使う、読み込んだキャラとスキル定義（編成と候補のニケの読み込みの状況が変わったときだけ替わる） */
export type OptimalPartyData = {
  /** 探索の候補のニケ（optimalParty.ts の buildCandidatePool） */
  candidates: readonly CharacterIndexEntry[];
  /** スキルレベルで候補を絞ったか（絞ったときは除いた人数） */
  skillFilter: SkillFilter;
  /** 設定の「候補から除くニケ」のために除いた人数 */
  excludedByUser: number;
  /** 全部の編成のニケ（番号の順。空のスロットは null） */
  teamIds: readonly (number | null)[];
  characters: ReadonlyMap<number, CharacterData>;
  errors: ReadonlyMap<number, unknown>;
  skills: SkillDefinitionCache;
};

/** 読み込みの状況と、読み込みの済んだ候補 */
export type CandidateLoadStatus = {
  /** 読み込みの済んだ候補 */
  ready: readonly CharacterIndexEntry[];
  /** 読み込み中の候補の数 */
  loading: number;
  /** スキル定義が無い・読めないため除いた候補の数 */
  excluded: number;
  /** 編成のニケ（teamIds）に、読み込み中のものがある */
  teamLoading: boolean;
};

/** 読み込みを待っている間の文（候補が済んでいて、編成のニケだけを待っているときは、人数を出さない） */
export function loadingText(status: CandidateLoadStatus): string {
  return status.loading > 0 ? `ニケのデータを読み込み中…（あと ${status.loading} 人）` : 'ニケのデータを読み込み中…';
}

/**
 * 全部の編成（teams。番号の順）のニケと、全部の編成を組む探索の候補（optimalParty.ts の buildCandidatePool。fixed: 固定する編成の番号。
 * ownOnly: いまの編成のニケだけで組む）の
 * キャラとスキル定義を読み、計算に使う表を返す。teamIds は、全部の編成のニケ
 */
export function usePartyBuildData(
  teams: readonly TeamState[],
  fixed: ReadonlySet<number>,
  required: ReadonlySet<number>,
  index: readonly CharacterIndexEntry[],
  baseUrl: string,
  roster: BuildSnapshot | null,
  minSkillTotal: number,
  excluded: ReadonlySet<number>,
  ownOnly: boolean,
): OptimalPartyData {
  const pool = useMemo(
    () => buildCandidatePool(index, teams, fixed, required, roster, minSkillTotal, excluded, ownOnly),
    [index, teams, fixed, required, roster, minSkillTotal, excluded, ownOnly],
  );
  const teamIds = useMemo(() => teams.flatMap((t) => t.slots.map((s) => s.resourceId)), [teams]);
  return useLoadedPartyData(teamIds, pool, baseUrl);
}

/**
 * 編成のニケ（teamIds）と候補（pool）のキャラとスキル定義を読み、計算に使う表を返す。
 * 計算に使う表は、編成と候補のニケの読み込みの状況が変わったときだけ替える。候補でないニケ（画面のほかの所が読む）の
 * 読み込みが計算の途中で済んでも、計算の入力を作り直さない（作り直すと、計算を始めからやり直す）。
 * 表は読んだものを足していくだけなので、状況が変わったときの表に、編成と候補のニケのデータは全部入っている
 */
function useLoadedPartyData(
  teamIds: readonly (number | null)[],
  pool: CandidatePool,
  baseUrl: string,
): OptimalPartyData {
  const { entries: candidates, skillFilter, excludedByUser } = pool;
  // 読むニケ（編成と候補。空のスロットの null は読む側が除く）
  const ids = useMemo(() => [...new Set([...teamIds, ...candidates.map((c) => c.resourceId)])], [teamIds, candidates]);
  // useCharacterCache の返す箱は描くたびに作り直される。表の Map（中身が変わるまで同じ）だけを以降の依存にする
  // （箱を依存にすると、描くたびに候補の入力を作り直して、鍵（JSON）を作り直す）
  const loaded = useCharacterCache(ids, baseUrl);
  const loadedSkills = useSkillDefinitions(ids, baseUrl);
  const dataKey = ids
    .map((id) =>
      id === null
        ? '-'
        : `${id}:${loaded.characters.has(id) ? 1 : 0}${loaded.errors.has(id) ? 1 : 0}:${slotSkillsStatus(loadedSkills, id).kind}`,
    )
    .join(',');
  const [data, setData] = useState({
    key: dataKey,
    characters: loaded.characters,
    errors: loaded.errors,
    skills: loadedSkills,
  });
  if (data.key !== dataKey) {
    setData({ key: dataKey, characters: loaded.characters, errors: loaded.errors, skills: loadedSkills });
  }
  return useMemo(
    () => ({
      candidates,
      skillFilter,
      excludedByUser,
      teamIds,
      characters: data.characters,
      errors: data.errors,
      skills: data.skills,
    }),
    [candidates, skillFilter, excludedByUser, teamIds, data],
  );
}

/** 読み込んだキャラとスキル定義の表 */
type LoadedData = Pick<OptimalPartyData, 'characters' | 'skills'>;

/** フルバーストの判定（optimalParty.ts の canFullBurst）に渡す枠。キャラを読んでいなければ null。スキル定義が無い・読めないときは定義なし */
export function burstMemberOf(data: LoadedData, id: number | null): BurstMember | null {
  const character = id === null ? undefined : data.characters.get(id);
  if (id === null || character === undefined) return null;
  const skill = slotSkillsStatus(data.skills, id);
  return { character, definition: skill.kind === 'ready' ? skill.definition : null };
}

/** 編成 team の計算の入力を作る材料（calcView.ts の buildCalcView に渡す） */
export function calcDepsOf(
  data: LoadedData,
  team: TeamState,
  masters: BuildMasters,
  enemyMaster: EnemyPresetMaster | null,
): CalcDeps {
  return {
    characters: data.characters,
    skillsStatuses: team.slots.map((s) => (s.resourceId === null ? null : slotSkillsStatus(data.skills, s.resourceId))),
    masters,
    enemyMaster,
  };
}

/**
 * 読み込みの状況（全部の編成を組む欄は、これだけを見る）。キャラかスキル定義が読み込み中のものがあるうちは計算しない
 * （スキル定義が無い・読めないニケは候補から除く）
 */
export function candidateLoadStatus(data: OptimalPartyData): CandidateLoadStatus {
  const { candidates, teamIds, characters, errors, skills } = data;
  const teamLoading = teamIds.some(
    (id) => id !== null && (!characters.has(id) || slotSkillsStatus(skills, id).kind === 'loading'),
  );
  const ready: CharacterIndexEntry[] = [];
  let loading = 0;
  let excluded = 0;
  for (const c of candidates) {
    const id = c.resourceId;
    const skill = slotSkillsStatus(skills, id);
    if (errors.has(id) || skill.kind === 'undefined' || skill.kind === 'error') excluded++;
    else if (!characters.has(id) || skill.kind === 'loading') loading++;
    else ready.push(c);
  }
  return { ready, loading, excluded, teamLoading };
}

/** 計算を始められるか（候補と編成のニケの読み込みが済み、育成のデータがある） */
export function optimalSlotSettled(status: CandidateLoadStatus, masters: BuildMasters | null): boolean {
  return status.loading === 0 && !status.teamLoading && masters !== null;
}
