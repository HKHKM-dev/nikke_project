// 最適編成計算の探索（「全部の編成を組む」partySearch/buildStore.ts）の条件の見張り。
// App が、クラシックとモダンの画面の外に置く（画面を切り替えても外れない）。条件が変わるたびに知らせ、store が、覚えを捨てるか・
// 探索を止めて結果を消すかを決める（plan/design-optimal-party-build-stage1.md 3.3 節・plan/design-optimal-party-build-stage2.md 4.3 節）。
// 画面には何も描かない。条件の中身は、store の関数（partyBuildConditions）が作る。
// ここは、その材料（編成・設定と、候補のニケの集合）を集める。
// 候補のニケは集合で比べる（ID の順に並べた文字列）。一覧の並べ替えで替わる一覧そのものは見ない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { useCandidateRules } from '../optimalSettings.ts';
import { buildCandidatePool } from '../optimalParty.ts';
import { allPartyTeams, customNikkeFieldsKey, type PartiesState } from '../parties.ts';
import { partyBuildConditions, watchPartyBuildConditions } from '../partySearch/buildStore.ts';
import type { TeamState } from '../team.ts';

type Props = {
  team: TeamState;
  /** 編成の組（モードと、選んでいる編成と、ほかの編成の中身） */
  parties: PartiesState;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  index: readonly CharacterIndexEntry[];
};

/** 候補と、そのうち必ず残すニケの、集合の鍵 */
function poolKey({ entries, sure }: ReturnType<typeof buildCandidatePool>): string {
  return [entries.map((c) => c.resourceId), [...sure]].map((ids) => ids.sort((a, b) => a - b).join(',')).join('|');
}

export function PartySearchWatch({ team, parties, roster, masters, enemyMaster, index }: Props) {
  const rules = useCandidateRules();
  const conditions = { team, parties, roster, masters, enemyMaster, excluded: rules.excluded };

  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const buildCandidates = useMemo(
    () => poolKey(buildCandidatePool(index, teams, roster, rules)),
    [index, teams, roster, rules],
  );
  const custom = useMemo(() => customNikkeFieldsKey(teams, roster), [teams, roster]);
  useEffect(() => {
    watchPartyBuildConditions(partyBuildConditions({ ...conditions, teams, custom, candidates: buildCandidates }));
  });
  return null;
}
