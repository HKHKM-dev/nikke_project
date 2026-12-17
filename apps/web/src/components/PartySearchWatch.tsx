// 最適編成計算の 2 つの探索（「この編成を組み直す」partySearch/store.ts と「全部の編成を組む」partySearch/buildStore.ts）の条件の見張り。
// App が、クラシックとモダンの画面の外に置く（画面を切り替えても外れない）。条件が変わるたびに知らせ、store が、覚えを捨てるか・
// 探索を止めて結果を消すかを決める（plan/design-optimal-party-build-stage1.md 3.3 節・plan/design-optimal-party-build-stage2.md 4.3 節）。
// 画面には何も描かない。条件は探索ごとに分ける: 「この編成を組み直す」は選んでいる編成を見るので、編成の切り替えで変わる。
// 「全部の編成を組む」は、全部の編成の中身を番号の順に見るので、編成の切り替えでは変わらない。
// 候補のニケは集合で比べる（ID の順に並べた文字列）。一覧の並べ替えで替わる一覧そのものは見ない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { useOptimalBackground } from '../optimalBackground.ts';
import { buildCandidatePool, candidateEntries, type CandidatePool } from '../optimalParty.ts';
import { allPartyTeams, sharedSettingsOf, type PartiesState } from '../parties.ts';
import { usePartyBuildFixed, watchPartyBuildConditions } from '../partySearch/buildStore.ts';
import { watchPartySearchConditions } from '../partySearch/store.ts';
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
  const fixed = usePartyBuildFixed();
  const { mode, active } = parties;

  // この編成を組み直す（選んでいる編成。空の編成どうしの切り替えは、編成の中身を比べても分からないので、番号も見る）
  const candidates = useMemo(
    () => poolKey(candidateEntries(index, team, otherPartyIds, roster, minSkillTotal, excluded)),
    [index, team, otherPartyIds, roster, minSkillTotal, excluded],
  );
  useEffect(() => {
    watchPartySearchConditions({
      value: [team, mode, active, roster, masters, enemyMaster],
      extra: [candidates, excluded, uiMode],
    });
  }, [team, mode, active, roster, masters, enemyMaster, candidates, excluded, uiMode]);

  // 全部の編成を組む（全部の編成の中身を、番号の順に見る。共通の設定は文字列にして比べる）
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const buildCandidates = useMemo(
    () => poolKey(buildCandidatePool(index, teams, fixed, roster, minSkillTotal, excluded)),
    [index, teams, fixed, roster, minSkillTotal, excluded],
  );
  const shared = JSON.stringify(sharedSettingsOf(team, mode));
  const contents = useMemo(() => teams.flatMap((t) => [t.slots, t.controlledSlot]), [teams]);
  useEffect(() => {
    watchPartyBuildConditions({
      value: [...contents, shared, mode, roster, masters, enemyMaster],
      extra: [buildCandidates, excluded, uiMode],
    });
  }, [contents, shared, mode, roster, masters, enemyMaster, buildCandidates, excluded, uiMode]);
  return null;
}
