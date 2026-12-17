// 最適編成計算のポップアップ（OptimalPartyPanel.tsx）の「この編成を組み直す」の欄（plan/design-optimal-party-build-stage1.md 4 節）。
// 「組み直す」で、いまの編成を候補のニケで組み直す探索（partySearch/store.ts）を始める。探索はページに 1 つで、ポップアップを閉じても続き、
// 開き直すと進み具合か結果が見える。結果は提案として出し、「入れる」を押したときだけ 5 つの枠にまとめて置く（いまの編成は上書きしない）。
// 候補は 1 スロットの欄と同じ（useOptimalParty.ts の useOptimalPartyData）で、これに、いまの編成のニケを足す
// （設定の「候補から除くニケ」は足さず、その枠を空きにして探す）。全部の編成を組む探索（PartyBuildPanel.tsx）が走っている間は始められない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo } from 'react';
import { InertButton } from './InertButton.tsx';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { candidateNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import { SEARCH_LIMIT, type Members, type SearchPhase } from '../partySearch/search.ts';
import {
  clearPartySearch,
  startPartySearch,
  stopPartySearch,
  usePartySearch,
  type PartyProposal,
  type PartySearchNotes,
} from '../partySearch/store.ts';
import type { TeamState } from '../team.ts';
import { loadingText, optimalSlotSettled, optimalSlotStatus, type OptimalPartyData } from '../useOptimalParty.ts';

type Props = {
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

/** 提案の値が、いまの編成の値より大きいか（いまの値が無ければ、大きいとみなす） */
function higher(proposal: PartyProposal): boolean {
  return proposal.total !== null && (proposal.currentTotal === null || proposal.total > proposal.currentTotal);
}

/** 結果に添える文 */
function noteTexts(proposal: PartyProposal): string[] {
  const { notes, end } = proposal;
  return [
    ...(end === 'stopped' ? ['途中で止めたので、そこまでのいちばん良い編成です。'] : []),
    ...(end === 'limit'
      ? [`計算した編成の数が上限（${SEARCH_LIMIT} 通り）に届いたので、そこまでのいちばん良い編成です。`]
      : []),
    ...(proposal.total !== null && !proposal.fullBurst ? ['フルバーストが起きる編成は見つかりませんでした。'] : []),
    ...(proposal.forced && proposal.better && !higher(proposal)
      ? ['候補から除くニケを外した編成なので、いまの編成よりダメージが下がります。']
      : []),
    ...candidateNoteTexts(notes),
    ...(notes.slotGrowth
      ? ['育成状況が無いので、入れ替えたニケは、入れた枠に残っている育成の値で計算しています。']
      : []),
  ];
}

export function PartySearchPanel({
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
  const status = useMemo(() => optimalSlotStatus(data, null), [data]);
  const settled = optimalSlotSettled(status, masters);
  const nameOf = (id: number | null) => index.find((c) => c.resourceId === id)?.name.ja ?? '';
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
    const notes: PartySearchNotes = {
      excluded: status.excluded,
      excludedByUser: data.excludedByUser,
      skillFilter: data.skillFilter,
      minSkillTotal,
      slotGrowth: roster === null && !team.fixedSpec,
    };
    startPartySearch({
      team,
      roster,
      masters,
      enemyMaster,
      characters: data.characters,
      skills: data.skills,
      candidates: status.ready.map((c) => c.resourceId),
      excluded,
      notes,
    });
  };

  return (
    <fieldset className="popover-group optimal-party party-search">
      <legend>この編成を組み直す</legend>
      <p className="optimal-party-note party-search-lead">
        いまの編成から始めて、枠を順に入れ替え、最後に並べ方を試します。数十秒かかります。
      </p>
      <div className="optimal-party-controls">
        {search.kind === 'running' ? (
          <button type="button" className="party-optimize-run" onClick={stopPartySearch}>
            止める
          </button>
        ) : (
          <InertButton className="party-optimize-run" enabled={blocked === null} onPress={start}>
            組み直す
          </InertButton>
        )}
        {search.kind !== 'running' && blocked !== null && (
          <span className="optimal-party-status" role="status">
            {blocked}
          </span>
        )}
      </div>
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
          {search.proposal.better && search.proposal.total !== null ? (
            <>
              <ol className="party-search-list">
                {search.proposal.members.map((id, i) => (
                  <li key={i} className="party-search-row">
                    <span className="optimal-party-name">{nameOf(id) || '空'}</span>
                    {id !== team.slots[i]?.resourceId && <span className="party-search-changed">変更</span>}
                  </li>
                ))}
              </ol>
              <p className="optimal-party-base">
                編成のダメージ <strong>{formatCompact(search.proposal.total)}</strong>（いまの編成{' '}
                {formatDamage(search.proposal.currentTotal)}・差{' '}
                {percentDiff(search.proposal.total, search.proposal.currentTotal)}）
              </p>
              <div className="optimal-party-controls">
                <button
                  type="button"
                  className="optimal-party-adopt"
                  onClick={() => {
                    onAdoptMembers(search.proposal.members);
                    clearPartySearch();
                  }}
                >
                  入れる
                </button>
              </div>
            </>
          ) : (
            <p className="optimal-party-base">いまの編成より良い編成は見つかりませんでした。</p>
          )}
          <p className="optimal-party-note">計算した編成: {search.proposal.evaluated} 通り</p>
          {noteTexts(search.proposal).map((text) => (
            <p key={text} className="optimal-party-note">
              {text}
            </p>
          ))}
        </>
      )}
    </fieldset>
  );
}
