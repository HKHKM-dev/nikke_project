// 最適編成計算の入力を組む部品。ポップアップ（OptimalPartyPanel.tsx）と、裏で先に計算しておく部品（OptimalPartyBackground.tsx）が使う。
// 候補と読み込みの状況（useOptimalPartyData・optimalSlotStatus）は、「この編成を組み直す」の欄（PartySearchPanel.tsx）も使う。
// 両方が同じ組み方で入力を作るので、裏で計算した結果（App が持つ覚え。optimalParty.ts の OptimalPartyMemory）を、ポップアップが
// 「計算」を押したときにそのまま引ける（覚えは入力の中身で引く。compute.ts の ComputeCache）
import type {
  BuildMasters,
  BuildSnapshot,
  CharacterData,
  CharacterIndexEntry,
  EnemyPresetMaster,
  TeamInput,
} from '@nikke/core';
import { useMemo, useState } from 'react';
import { buildCalcView, type CalcDeps } from './calcView.ts';
import {
  candidateEntries,
  fullBurstCandidates,
  optimalOrder,
  swappedTeam,
  type BurstMember,
  type SkillFilter,
} from './optimalParty.ts';
import type { TeamState } from './team.ts';
import { useCharacterCache } from './useCharacterCache.ts';
import { slotSkillsStatus, useSkillDefinitions, type SkillDefinitionCache } from './useSkillDefinitions.ts';

/** 計算に使う、読み込んだキャラとスキル定義（いまの編成と候補のニケの読み込みの状況が変わったときだけ替わる） */
export type OptimalPartyData = {
  /** 入れ替え先のニケ（いまの編成とほかの編成にいるニケと、育成していないニケを除く。スロットに依らない） */
  candidates: readonly CharacterIndexEntry[];
  /** スキルレベルで候補を絞ったか（絞ったときは除いた人数） */
  skillFilter: SkillFilter;
  /** いまの編成のニケ（空のスロットは null） */
  teamIds: readonly (number | null)[];
  characters: ReadonlyMap<number, CharacterData>;
  errors: ReadonlyMap<number, unknown>;
  skills: SkillDefinitionCache;
};

/** 1 つのスロットを入れ替えるときの読み込みの状況と、計算する候補 */
export type OptimalSlotStatus = {
  /** 計算する候補（読み込みが済み、入れてもフルバーストが起きる） */
  ready: readonly CharacterIndexEntry[];
  /** 読み込み中の候補の数 */
  loading: number;
  /** スキル定義が無い・読めないため除いた候補の数 */
  excluded: number;
  /** いまの編成のニケに、読み込み中のものがある */
  teamLoading: boolean;
  /** どの候補を入れてもフルバーストが起きない編成なので、フルバーストでは絞っていない */
  noneFullBurst: boolean;
};

/** 読み込みを待っている間の文（候補が済んでいて、いまの編成のニケだけを待っているときは、人数を出さない） */
export function loadingText(status: OptimalSlotStatus): string {
  return status.loading > 0 ? `ニケのデータを読み込み中…（あと ${status.loading} 人）` : 'ニケのデータを読み込み中…';
}

/** 計算の入力: 先頭が「いまの編成」、続いて ready の順に 1 人ずつ入れ替えた編成。order は Worker に渡す順、candidateOf は入力から候補を引く表 */
export type OptimalSlotInputs = {
  inputs: TeamInput[];
  order: number[];
  candidateOf: Map<TeamInput, number>;
};

/**
 * いまの編成と候補のニケのキャラとスキル定義を読み（候補はスロットに依らない。育成状況があれば、スキルレベルの合計が
 * minSkillTotal 以上のニケだけ。スペック固定では絞らない。optimalParty.ts の candidateEntries）、計算に使う表を返す。
 * 計算に使う表は、いまの編成と候補のニケの読み込みの状況が変わったときだけ替える。候補でないニケ（ほかの編成のニケなど。
 * 画面のほかの所が読む）の読み込みが計算の途中で済んでも、計算の入力を作り直さない（作り直すと、計算を始めからやり直す）。
 * 表は読んだものを足していくだけなので、状況が変わったときの表に、いまの編成と候補のニケのデータは全部入っている
 */
export function useOptimalPartyData(
  team: TeamState,
  index: readonly CharacterIndexEntry[],
  otherPartyIds: ReadonlyMap<number, unknown>,
  baseUrl: string,
  roster: BuildSnapshot | null,
  minSkillTotal: number,
): OptimalPartyData {
  const { entries: candidates, skillFilter } = useMemo(
    () => candidateEntries(index, team, otherPartyIds, roster, minSkillTotal),
    [index, team, otherPartyIds, roster, minSkillTotal],
  );
  const teamIds = useMemo(() => team.slots.map((s) => s.resourceId), [team.slots]);
  // 読むニケ（いまの編成と候補。候補はいまの編成のニケを含まないので重ならない。空のスロットの null は読む側が除く）
  const ids = useMemo(() => [...teamIds, ...candidates.map((c) => c.resourceId)], [teamIds, candidates]);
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
    () => ({ candidates, skillFilter, teamIds, characters: data.characters, errors: data.errors, skills: data.skills }),
    [candidates, skillFilter, teamIds, data],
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
 * スロット active を入れ替えるときの状況。キャラかスキル定義が読み込み中のものがあるうちは計算しない（スキル定義が無い・読めないニケは
 * 候補から除く）。読み込みが済んだら、入れるとフルバーストが起きなくなるニケも候補から省く（計算と同じ編成での段で見る。
 * どの候補でも起きない編成では省かない。optimalParty.ts の fullBurstCandidates）
 */
export function optimalSlotStatus(data: OptimalPartyData, active: number | null): OptimalSlotStatus {
  const { candidates, teamIds, characters, errors, skills } = data;
  const memberOf = (id: number | null) => burstMemberOf(data, id);
  const teamLoading = teamIds.some(
    (id) => id !== null && (!characters.has(id) || slotSkillsStatus(skills, id).kind === 'loading'),
  );
  const teamMembers = teamIds.map(memberOf);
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
  const { kept, noneFullBurst } =
    teamLoading || active === null
      ? { kept: ready, noneFullBurst: false }
      : fullBurstCandidates(ready, (c) => teamMembers.map((m, i) => (i === active ? memberOf(c.resourceId) : m)));
  return { ready: kept, loading, excluded, teamLoading, noneFullBurst };
}

/** 計算を始められるか（候補といまの編成の読み込みが済み、育成のデータがある） */
export function optimalSlotSettled(status: OptimalSlotStatus, masters: BuildMasters | null): boolean {
  return status.loading === 0 && !status.teamLoading && masters !== null;
}

/**
 * スロット active を ready の候補に入れ替えた計算の入力。渡す順（前に測った時間の長い候補から）と、
 * 入力から候補を引く表（1 件の時間を候補ごとに覚える）も、入力と一緒に組む
 */
export function optimalSlotInputs(
  data: OptimalPartyData,
  team: TeamState,
  roster: BuildSnapshot | null,
  active: number,
  ready: readonly CharacterIndexEntry[],
  masters: BuildMasters,
  enemyMaster: EnemyPresetMaster | null,
  durations: ReadonlyMap<number, number>,
): OptimalSlotInputs {
  const ids = ready.map((c) => c.resourceId);
  const inputs = [team, ...ids.map((id) => swappedTeam(team, roster, active, id))].map(
    (t) => buildCalcView(t, calcDepsOf(data, t, masters, enemyMaster)).input,
  );
  return {
    inputs,
    order: optimalOrder(ids, durations),
    candidateOf: new Map(ids.map((id, i) => [inputs[i + 1]!, id])),
  };
}
