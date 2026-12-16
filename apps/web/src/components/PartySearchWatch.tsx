// 「この編成を組み直す」の探索（partySearch/store.ts）の条件の見張り。App が、クラシックとモダンの画面の外に置く（画面を切り替えても
// 外れない）。条件が変わるたびに知らせ、store が、覚えを捨てるか・探索を止めて結果を消すかを決める
// （plan/design-optimal-party-build-stage1.md 3.3 節）。画面には何も描かない。
// 候補のニケは集合で比べる（ID の順に並べた文字列）。一覧の並べ替えで替わる一覧そのものは見ない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useEffect, useMemo } from 'react';
import { useOptimalBackground } from '../optimalBackground.ts';
import { candidateEntries } from '../optimalParty.ts';
import type { RaidMode } from '../parties.ts';
import { watchPartySearchConditions } from '../partySearch/store.ts';
import type { TeamState } from '../team.ts';
import type { UiMode } from '../uiMode.ts';

type Props = {
  team: TeamState;
  /** レイドのモードと、選んでいる編成（空の編成どうしの切り替えは、編成の中身を比べても分からない） */
  mode: RaidMode;
  activeParty: number;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  index: readonly CharacterIndexEntry[];
  otherPartyIds: ReadonlyMap<number, unknown>;
  uiMode: UiMode;
};

export function PartySearchWatch({
  team,
  mode,
  activeParty,
  roster,
  masters,
  enemyMaster,
  index,
  otherPartyIds,
  uiMode,
}: Props) {
  const { minSkillTotal } = useOptimalBackground();
  const candidates = useMemo(
    () =>
      candidateEntries(index, team, otherPartyIds, roster, minSkillTotal)
        .entries.map((c) => c.resourceId)
        .sort((a, b) => a - b)
        .join(','),
    [index, team, otherPartyIds, roster, minSkillTotal],
  );
  useEffect(() => {
    watchPartySearchConditions({
      value: [team, mode, activeParty, roster, masters, enemyMaster],
      extra: [candidates, uiMode],
    });
  }, [team, mode, activeParty, roster, masters, enemyMaster, candidates, uiMode]);
  return null;
}
