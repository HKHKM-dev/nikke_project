// 最適編成計算のポップアップ（OptimalPartyPanel.tsx）の「この編成を組み直す」の欄（plan/design-optimal-party-build-stage1.md 4 節）。
// 「組み直す」で、いまの編成を候補のニケで組み直す探索（partySearch/store.ts）を始める。探索はページに 1 つで、ポップアップを閉じても続き、
// 開き直すと進み具合か結果が見える。結果は提案として出し、「入れる」を押したときだけ 5 つの枠にまとめて置く（いまの編成は上書きしない）。
// 候補は 1 スロットの欄と同じ（useOptimalParty.ts の useOptimalPartyData）で、これに、いまの編成のニケを足す
// （設定の「候補から除くニケ」は足さず、その枠を空きにして探す）。全部の編成を組む探索（PartyBuildPanel.tsx）が走っている間は始められない。
// ソロレイドでは、枠のニケのボタンで、そのニケを編成に固定できる（partySearch/directives.ts。「全部の編成を組む」の欄と同じ指定）
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useContext, useMemo } from 'react';
import { FixedNikkeButtons, SearchControls, SearchNotes } from './PartySearchParts.tsx';
import { ProposalPreviewButton } from './PartyBuildRows.tsx';
import { ProposalFacesContext } from './proposalFaces.ts';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { nikkeName } from '../optimalParty.ts';
import { partyLabel, type PartiesState } from '../parties.ts';
import { lockedIn, useDirectives } from '../partySearch/directives.ts';
import { candidateNoteTexts, endNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import { SEARCH_LIMIT, type Members, type SearchPhase } from '../partySearch/search.ts';
import {
  clearPartySearch,
  startPartySearch,
  stopPartySearch,
  usePartySearch,
  type PartyProposal,
} from '../partySearch/store.ts';
import type { TeamState } from '../team.ts';
import { candidateLoadStatus, loadingText, optimalSlotSettled, type OptimalPartyData } from '../useOptimalParty.ts';

type Props = {
  /** 編成の組（モードと、選んでいる編成の番号を読む） */
  parties: PartiesState;
  team: TeamState;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  /** いまの編成と候補のニケの、読み込んだキャラとスキル定義 */
  data: OptimalPartyData;
  /** 候補を絞るスキルレベルの合計の下限（設定の値） */
  minSkillTotal: number;
  /** 設定の「候補から除くニケ」 */
  excluded: ReadonlySet<number>;
  /** 5 つの枠に、この並びのニケをまとめて置く（入れる） */
  onAdoptMembers: (members: Members) => void;
};

/** どこまで進んだか */
function phaseText(phase: SearchPhase): string {
  switch (phase.kind) {
    case 'start':
      return '出発点を作っています';
    case 'descent':
      return `${phase.second ? 'いまの編成からも探しています。' : ''}${phase.pass > 1 ? `並べ直しの後（${phase.pass} 回目）の ` : ''}${phase.round} 周目: スロット ${phase.slot + 1} を入れ替えています`;
    case 'seats':
      return `${phase.second ? 'いまの編成からも探しています。' : ''}並べ方を試しています`;
  }
}

/** 結果に添える文 */
function noteTexts(proposal: PartyProposal): string[] {
  const { notes, end } = proposal;
  return [
    ...endNoteTexts(end, SEARCH_LIMIT, '編成'),
    ...(proposal.total !== null && !proposal.fullBurst ? ['フルバーストが起きる編成は見つかりませんでした。'] : []),
    ...(proposal.adoptable && !proposal.better
      ? ['候補から除くニケを外した編成なので、いまの編成よりダメージが下がります。']
      : []),
    ...candidateNoteTexts(notes),
    ...(notes.slotGrowth
      ? ['育成状況が無いので、入れ替えたニケは、入れた枠に残っている育成の値で計算しています。']
      : []),
  ];
}

export function PartySearchPanel({
  parties,
  team,
  roster,
  index,
  masters,
  enemyMaster,
  data,
  minSkillTotal,
  excluded,
  onAdoptMembers,
}: Props) {
  const search = usePartySearch();
  const building = useRunningSearch() === 'build';
  // 固定するニケ（選んでいる編成のもの。いまいるニケだけ）
  const directives = useDirectives(parties.mode);
  const members = useMemo(() => team.slots.map((s) => s.resourceId), [team.slots]);
  const faces = useContext(ProposalFacesContext);
  /** 提案の「入れる」（提案の欄と、プレビューの帯が使う） */
  const adoptProposal = () => {
    if (search.kind !== 'done') return;
    onAdoptMembers(search.proposal.members);
    clearPartySearch();
  };
  const locked = useMemo(() => lockedIn(directives, parties.active, members), [directives, parties.active, members]);
  const status = useMemo(() => candidateLoadStatus(data), [data]);
  const settled = optimalSlotSettled(status, masters);
  const empty = status.ready.length === 0 && team.slots.every((s) => s.resourceId === null);
  /** 始められない訳（始められるなら null） */
  const blocked = building
    ? '全部の編成を組んでいる間は使えません。'
    : masters === null
      ? '育成のデータを読み込み中…'
      : !settled
        ? loadingText(status)
        : empty
          ? '組み直せるニケがいません。'
          : null;

  const start = () => {
    if (masters === null) return;
    startPartySearch({
      team,
      roster,
      masters,
      enemyMaster,
      characters: data.characters,
      skills: data.skills,
      candidates: status.ready.map((c) => c.resourceId),
      excluded,
      locked,
      notes: {
        excluded: status.excluded,
        excludedByUser: data.excludedByUser,
        skillFilter: data.skillFilter,
        minSkillTotal,
        slotGrowth: roster === null && !team.fixedSpec,
      },
    });
  };

  return (
    <fieldset className="popover-group optimal-party party-search">
      <legend>この編成を組み直す</legend>
      <p className="optimal-party-note party-search-lead">
        いまの編成から始めて、枠を順に入れ替え、最後に並べ方を試します。数十秒かかります。
      </p>
      {members.some((id) => id !== null) && (
        <div className="party-build-targets">
          <span>固定するニケ</span>
          <FixedNikkeButtons
            mode={parties.mode}
            party={parties.active}
            members={members}
            index={index}
            disabled={search.kind === 'running' || building}
          />
        </div>
      )}
      <SearchControls
        running={search.kind === 'running'}
        label="組み直す"
        blocked={blocked}
        onStart={start}
        onStop={stopPartySearch}
      />
      {search.kind === 'running' && (
        <p className="optimal-party-status" role="status">
          {phaseText(search.progress.phase)}（計算した編成: {search.progress.evaluated} 通り）
          {Number.isFinite(search.progress.bestTotal) && (
            <>
              <br />
              いまのところ、いちばん良い編成のダメージ <strong>{formatCompact(search.progress.bestTotal)}</strong>
              （いまとの差{' '}
              {percentDiff(
                search.progress.bestTotal,
                Number.isFinite(search.progress.currentTotal) ? search.progress.currentTotal : null,
              )}
              ）
            </>
          )}
        </p>
      )}
      {search.kind === 'failed' && <p className="error">{search.message}</p>}
      {search.kind === 'done' && (
        <>
          {search.proposal.adoptable && search.proposal.total !== null ? (
            <>
              {faces !== null ? (
                <>
                  <faces.Members members={search.proposal.members} current={members} index={index} />
                  {search.proposal.members.some((id, i) => id !== members[i]) && (
                    <p className="optimal-party-note">{faces.legend}</p>
                  )}
                </>
              ) : (
                <ol className="party-search-list">
                  {search.proposal.members.map((id, i) => (
                    <li key={i} className="party-search-row">
                      <span className="optimal-party-name">{nikkeName(index, id) || '空'}</span>
                      {id !== members[i] && <span className="party-search-changed">変更</span>}
                    </li>
                  ))}
                </ol>
              )}
              <p className="optimal-party-base">
                編成のダメージ <strong>{formatCompact(search.proposal.total)}</strong>（いまの編成{' '}
                {formatDamage(search.proposal.currentTotal)}・差{' '}
                {percentDiff(search.proposal.total, search.proposal.currentTotal)}）
              </p>
              <div className="optimal-party-controls">
                <button type="button" className="optimal-party-adopt" onClick={adoptProposal}>
                  入れる
                </button>
                <ProposalPreviewButton
                  preview={() => ({
                    source: 'search',
                    adopt: adoptProposal,
                    built: new Map([[parties.active, search.proposal.members]]),
                    rows: new Map([
                      [parties.active, { total: search.proposal.total, currentTotal: search.proposal.currentTotal }],
                    ]),
                    total: {
                      label: `${partyLabel(parties.active)}のダメージ`,
                      value: search.proposal.total,
                      currentTotal: search.proposal.currentTotal,
                    },
                    notes: [],
                  })}
                />
              </div>
            </>
          ) : (
            <p className="optimal-party-base">いまの編成より良い編成は見つかりませんでした。</p>
          )}
          <SearchNotes evaluated={search.proposal.evaluated} texts={noteTexts(search.proposal)} />
        </>
      )}
    </fieldset>
  );
}
