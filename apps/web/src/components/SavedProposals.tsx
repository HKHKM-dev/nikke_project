// 「全部の編成を組む」の欄（PartyBuildPanel.tsx）の「残した提案」の一覧（plan/design-optimal-party-build-stage2b.md 4 節）。
// 残した提案（partySearch/savedProposals.ts）を新しい順に並べ、行を開くと、編成ごとの並びと値・「入れる」・「消す」が出る。
// 「入れる」は、残した時に組み直した編成の全部を置く（行ごとのチェックは置かない）。いまの一覧に無いニケの枠は、空きにして置く。
// 値の条件（useProposalStamp）が残した時と違う提案は、「値は、残した時のもの」と出し、いまの合計との差は出さない。
// どちらかの探索が走っている間は、入れられない
import type { BuildSnapshot, CharacterIndexEntry } from '@nikke/core';
import { useCallback, useMemo } from 'react';
import { ProposalRows, VacancyNote, type ProposalView } from './PartyBuildRows.tsx';
import { formatCompact, percentDiff } from '../format.ts';
import { nikkeName } from '../optimalParty.ts';
import { customNikkeFieldsKey, partyLabel, sharedSettingsOf, vacanciesOf, type RaidMode } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { BUILD_LIMIT } from '../partySearch/buildSearch.ts';
import { endNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import {
  proposalStamp,
  removeSavedProposal,
  stampBase,
  useSavedProposals,
  type SavedProposal,
} from '../partySearch/savedProposals.ts';
import type { Members } from '../partySearch/search.ts';
import type { TeamState } from '../team.ts';

/** ビルドの印（ツールが新しくなったら、残した値は古いとみなす） */
const BUILD_LABEL: string = import.meta.env.VITE_BUILD_LABEL ?? '';

/**
 * いまの値の条件の要約を、固定した編成の番号から作る関数。値の条件: 共通の設定・レイドのモード・育成状況の中身・育成状況と違う値を持つ
 * 編成のニケ・固定した編成の中身（枠と操作キャラ）・育成のデータと敵のプリセットを読めているか・ビルドの印
 */
export function useProposalStamp(
  teams: readonly TeamState[],
  mode: RaidMode,
  team: TeamState,
  roster: BuildSnapshot | null,
  mastersLoaded: boolean,
  enemyMasterLoaded: boolean,
): (fixed: readonly number[]) => string {
  const shared = JSON.stringify(sharedSettingsOf(team, mode));
  const base = useMemo(
    () =>
      stampBase([
        BUILD_LABEL,
        mode,
        shared,
        roster,
        customNikkeFieldsKey(teams, roster),
        mastersLoaded,
        enemyMasterLoaded,
      ]),
    [mode, shared, roster, teams, mastersLoaded, enemyMasterLoaded],
  );
  return useCallback(
    (fixed) =>
      proposalStamp(
        base,
        fixed.map((party) => [party, teams[party]?.slots ?? null, teams[party]?.controlledSlot ?? null]),
      ),
    [base, teams],
  );
}

const TIME_FORMAT = new Intl.DateTimeFormat('ja-JP', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** 指定の要約（1 行） */
function directivesText(saved: SavedProposal): string {
  const { locked, required, excluded, minSkillTotal } = saved.directives;
  const fixed = saved.rows.flatMap((row, party) => (row.fixed ? [partyLabel(party)] : []));
  const parts = [
    ...(fixed.length > 0 ? [`固定した編成: ${fixed.join('・')}`] : []),
    ...(locked > 0 ? [`固定するニケ ${locked} 人`] : []),
    ...(required > 0 ? [`必ず入れるニケ ${required} 人`] : []),
    ...(excluded > 0 ? [`候補から除くニケ ${excluded} 人`] : []),
    ...(minSkillTotal !== null ? [`スキルレベルの合計 ${minSkillTotal} 以上`] : []),
  ];
  return parts.length === 0 ? '指定なし' : parts.join('／');
}

type Props = {
  /** 全部の編成と、そのいまのニケ */
  teams: readonly TeamState[];
  currents: readonly Members[];
  index: readonly CharacterIndexEntry[];
  /** 編成ごとの、いまのダメージと、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  /** いまの値の条件の要約（useProposalStamp） */
  stampOf: (fixed: readonly number[]) => string;
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

export function SavedProposals(props: Props) {
  const saved = useSavedProposals();
  if (saved.length === 0) return null;
  return (
    <div className="party-build-saved" role="group" aria-label="残した提案">
      <span>残した提案</span>
      <ul className="party-build-saved-list">
        {saved.map((proposal) => (
          <SavedItem key={proposal.id} saved={proposal} {...props} />
        ))}
      </ul>
    </div>
  );
}

function SavedItem({
  saved,
  teams,
  currents,
  index,
  totals,
  totalsPending,
  stampOf,
  onAdoptParties,
}: Props & { saved: SavedProposal }) {
  const running = useRunningSearch() !== null;
  const known = useMemo(() => new Set(index.map((entry) => entry.resourceId)), [index]);
  const nameOf = (id: number | null) => nikkeName(index, id);
  // 編成の数が残した時と違う提案（いまは起きない）は、いまある編成の分だけを見る
  const rows = saved.rows.slice(0, teams.length);
  const fixed = rows.flatMap((row, party) => (row.fixed ? [party] : []));
  const stale = stampOf(fixed) !== saved.stamp;
  /** いまの一覧に無いニケ（置くときに、空きにする） */
  const missing = (id: number | null) => id !== null && known.size > 0 && !known.has(id);
  const built = new Map(
    rows.flatMap((row, party) =>
      row.fixed ? [] : [[party, row.members.map((id) => (missing(id) ? null : id))] as const],
    ),
  );
  const hasMissing = rows.some((row) => !row.fixed && row.members.some(missing));
  const compare = !stale && !totalsPending;
  const currentTotal = compare
    ? totals.reduce<number | null>((sum, t) => (t.total === null ? sum : (sum ?? 0) + t.total), null)
    : null;
  const view: ProposalView = {
    rows: rows.map((row, party) => ({
      party,
      fixed: row.fixed,
      members: built.get(party) ?? row.members,
      current: currents[party]!,
      total: row.total,
      currentTotal: compare ? (totals[party]?.total ?? null) : null,
      unsupported: row.unsupported,
      indirect: row.indirect,
    })),
    total: saved.total,
    currentTotal,
    // 固定していた編成は置かないので、いまと違っても数えない
    moved: [...built].some(([party, members]) => members.some((id, i) => id !== currents[party]![i])),
  };
  const notes = [
    ...endNoteTexts(saved.end, BUILD_LIMIT, '組'),
    ...(saved.extended > 0 ? [`「さらに探す」で足した探索: ${saved.extended} 回`] : []),
  ];
  return (
    <li>
      <details className="party-build-saved-item">
        <summary>
          <span>{TIME_FORMAT.format(saved.savedAt)}</span>
          <strong>合計 {formatCompact(saved.total)}</strong>
          {compare && <span>（いまとの差 {percentDiff(saved.total, currentTotal)}）</span>}
          {stale && <span className="party-search-changed">値は残した時のもの</span>}
          <span className="optimal-party-note">{directivesText(saved)}</span>
        </summary>
        {stale && (
          <p className="optimal-party-note" role="status">
            残した後に、育成・敵・設定のどれかが変わりました。値は、残した時のものです。
          </p>
        )}
        <ProposalRows view={view} nameOf={nameOf} compare={compare} />
        {notes.map((text) => (
          <p key={text} className="optimal-party-note">
            {text}
          </p>
        ))}
        {hasMissing && <p className="optimal-party-note">いまの一覧に無いニケの枠は、空きにして入れます。</p>}
        <VacancyNote vacancies={vacanciesOf(currents, built)} />
        {!view.moved && <p className="optimal-party-base">いまの編成と同じです。</p>}
        <div className="optimal-party-controls">
          {view.moved && (
            <button
              type="button"
              className="optimal-party-adopt"
              disabled={running}
              onClick={() => onAdoptParties(built)}
            >
              入れる
            </button>
          )}
          <button type="button" className="party-build-saved-remove" onClick={() => removeSavedProposal(saved.id)}>
            消す
          </button>
          {running && view.moved && <span className="optimal-party-note">計算が終わるまで、入れられません。</span>}
        </div>
      </details>
    </li>
  );
}
