// 最適編成計算のポップアップ（クラシックとモダン UI で同じ。plan/design-optimal-party-build-modern.md）。中身は「全部の編成を組む」の欄
// （PartyBuildPanel.tsx）だけ。「最適編成計算」のボタンで開く（OptimalPartyPopover。ClassicView と ModernView が置く）。
// 探索はページに 1 つで、ポップアップを閉じても続く（partySearch/buildStore.ts）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { PartyBuildPanel } from './PartyBuildPanel.tsx';
import { Popover } from './Popover.tsx';
import { useOptimalSettings } from '../optimalSettings.ts';
import type { PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { usePartyBuild } from '../partySearch/buildStore.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import type { Members } from '../partySearch/search.ts';
import type { TeamState } from '../team.ts';

type Props = {
  team: TeamState;
  /** 編成の組（全部の編成を組む欄が、ほかの編成の中身を読む） */
  parties: PartiesState;
  /** 編成ごとの、いまのダメージ（画面の合計と同じもの）と、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く（全部を入れる・選んだ編成を入れる） */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

export function OptimalPartyPanel(props: Props) {
  const { minSkillTotal, excluded } = useOptimalSettings();
  return <PartyBuildPanel {...props} minSkillTotal={minSkillTotal} excluded={excluded} />;
}

/** ボタンの中身。探索が走っている間と、入れられる提案がある間は、印を添える（ポップアップを閉じていても分かる） */
function PopoverButton() {
  const build = usePartyBuild();
  const proposed = build.kind === 'done' && build.proposal.adoptable;
  const mark = useRunningSearch() !== null ? '計算中' : proposed ? '提案あり' : null;
  return (
    <>
      最適編成計算
      {mark !== null && <span className="party-search-mark">{mark}</span>}
    </>
  );
}

/** 「最適編成計算」のボタンと、それで開くポップアップ（画面の上寄りの中央） */
export function OptimalPartyPopover({
  open,
  onOpenChange,
  ...props
}: Props & {
  /** 外から開け閉めするとき（Popover.tsx） */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      button={<PopoverButton />}
      buttonClassName="party-optimize-button"
      label="最適編成計算"
      align="center"
      panelClassName="optimal-party-popover"
    >
      <OptimalPartyPanel {...props} />
    </Popover>
  );
}
