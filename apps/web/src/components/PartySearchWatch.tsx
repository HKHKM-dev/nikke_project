// 最適編成計算の 2 つの探索（「この編成を組み直す」partySearch/store.ts と「全部の編成を組む」partySearch/buildStore.ts）の条件の見張り。
// App が、クラシックとモダンの画面の外に置く（画面を切り替えても外れない）。条件が変わるたびに知らせ、store が、覚えを捨てるか・
// 探索を止めて結果を消すかを決める（plan/design-optimal-party-build-stage1.md 3.3 節・plan/design-optimal-party-build-stage2.md 4.3 節）。
// 画面には何も描かない。条件の中身は、探索ごとに store の関数（partySearchConditions・partyBuildConditions）が作る。
// ここは、その材料（編成・設定と、候補のニケの集合）を集める。
// 候補のニケは集合で比べる（ID の順に並べた文字列）。一覧の並べ替えで替わる一覧そのものは見ない。
// 探索への指定（partySearch/directives.ts）に、いまのモードを知らせ、いまの編成に合わなくなった指定を消す
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { useOptimalBackground } from '../optimalBackground.ts';
import { buildCandidatePool, candidateEntries, requirableEntries, type CandidatePool } from '../optimalParty.ts';
import { allPartyTeams, customNikkeFieldsKey, type PartiesState } from '../parties.ts';
import { partyBuildConditions, watchPartyBuildConditions } from '../partySearch/buildStore.ts';
import { fixedNikkesOf, pruneDirectives, setDirectivesMode, useDirectives } from '../partySearch/directives.ts';
import { partySearchConditions, watchPartySearchConditions } from '../partySearch/store.ts';
import type { TeamState } from '../team.ts';
import type { UiMode } from '../uiMode.ts';

type Props = {
  team: TeamState;
  /** 編成の組（モードと、選んでいる編成と、ほかの編成の中身） */
  parties: PartiesState;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  index: readonly CharacterIndexEntry[];
  otherPartyIds: ReadonlyMap<number, unknown>;
  uiMode: UiMode;
};

/** 候補のニケの集合の鍵 */
function poolKey(pool: CandidatePool): string {
  return pool.entries
    .map((c) => c.resourceId)
    .sort((a, b) => a - b)
    .join(',');
}

export function PartySearchWatch({ team, parties, roster, masters, enemyMaster, index, otherPartyIds, uiMode }: Props) {
  const { minSkillTotal, excluded } = useOptimalBackground();
  const directives = useDirectives();
  const { fixedParties, required, ownOnly } = directives;
  const conditions = { team, parties, roster, masters, enemyMaster, excluded, uiMode };
  const { mode } = parties;
  // 指定は、モードごと。ほかの effect（条件の知らせ・指定の掃除）より先に替える
  useEffect(() => setDirectivesMode(mode), [mode]);

  // この編成を組み直す（選んでいる編成）
  const candidates = useMemo(
    () => poolKey(candidateEntries(index, team, otherPartyIds, roster, minSkillTotal, excluded)),
    [index, team, otherPartyIds, roster, minSkillTotal, excluded],
  );
  const fixed = fixedNikkesOf(directives, parties.active);
  useEffect(() => {
    watchPartySearchConditions(partySearchConditions({ ...conditions, candidates, fixed }));
  });

  // 全部の編成を組む（全部の編成）
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const buildCandidates = useMemo(
    () => poolKey(buildCandidatePool(index, teams, fixedParties, required, roster, minSkillTotal, excluded, ownOnly)),
    [index, teams, fixedParties, required, roster, minSkillTotal, excluded, ownOnly],
  );
  // 指定の掃除（固定するニケが編成からいなくなった・必ず入れるニケを選べなくなった）
  const requirable = useMemo(
    () => new Set(requirableEntries(index, teams, roster, excluded).map((c) => c.resourceId)),
    [index, teams, roster, excluded],
  );
  useEffect(() => {
    pruneDirectives(
      teams.map((t) => t.slots.map((s) => s.resourceId)),
      (id) => requirable.has(id),
    );
  }, [mode, teams, requirable]);
  const custom = useMemo(() => customNikkeFieldsKey(teams, roster), [teams, roster]);
  useEffect(() => {
    watchPartyBuildConditions(partyBuildConditions({ ...conditions, teams, custom, candidates: buildCandidates }));
  });
  return null;
}
