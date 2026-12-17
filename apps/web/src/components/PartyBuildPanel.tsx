// 最適編成計算のポップアップ（OptimalPartyPanel.tsx）の「全部の編成を組む」の欄（plan/design-optimal-party-build-stage2.md 5 節）。
// 「組む」で、ソロレイドの編成 01〜05 のうち「組み直す」にチェックのある編成を、候補のニケでまとめて組む探索（partySearch/buildStore.ts）を
// 始める。探索はページに 1 つで、ポップアップを閉じても続き、開き直すと進み具合か提案が見える。途中でも、その時点のいちばん良い組を出す。
// 提案は、「全部を入れる」を押したときだけ、組み直す編成の全部にまとめて置く（いまの編成は上書きしない）。
// 候補は、1 スロットの欄と同じ絞りから、固定する編成のニケと、設定の「候補から除くニケ」を引いたもの（useOptimalParty.ts の usePartyBuildData）。
// 「この編成を組み直す」（PartySearchPanel.tsx）が走っている間は始められない
import type { BuildMasters, BuildSnapshot, CharacterIndexEntry, EnemyPresetMaster } from '@nikke/core';
import { useMemo } from 'react';
import { InertButton } from './InertButton.tsx';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { allPartyTeams, partyLabel, type PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { BUILD_LIMIT, type BuildPhase } from '../partySearch/buildSearch.ts';
import {
  clearPartyBuild,
  setPartyBuildFixed,
  startPartyBuild,
  stopPartyBuild,
  usePartyBuild,
  usePartyBuildFixed,
  type BuildProposal,
  type BuildRow,
  type BuildView,
  type PartyBuildNotes,
} from '../partySearch/buildStore.ts';
import { candidateNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import type { Members } from '../partySearch/search.ts';
import { DEFAULT_CONTROLLED_SLOT, DEFAULT_SLOT_CONDITION, type TeamState } from '../team.ts';
import { loadingText, optimalSlotSettled, optimalSlotStatus, usePartyBuildData } from '../useOptimalParty.ts';

type Props = {
  /** 編成の組と、選んでいる編成の中身 */
  parties: PartiesState;
  team: TeamState;
  roster: BuildSnapshot | null;
  index: readonly CharacterIndexEntry[];
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  baseUrl: string;
  /** 編成ごとの、いまのダメージ（画面の合計と同じもの）と、それを計算している途中か */
  totals: readonly PartyTotal[];
  totalsPending: boolean;
  /** 候補を絞るスキルレベルの合計の下限と、候補から除くニケ（設定の値） */
  minSkillTotal: number;
  excluded: ReadonlySet<number>;
  /** 組み直した編成（編成の番号 → 枠の順のニケ）を、まとめて置く（全部を入れる） */
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

/** どこまで進んだか */
function phaseText(phase: BuildPhase | { kind: 'notes' }): string {
  switch (phase.kind) {
    case 'solo':
      return '出発点を並べています';
    case 'exchange':
      return `${phase.from === 'current' ? 'いまの編成からの入れ替え' : '入れ替え'}の ${phase.pass} 周目`;
    case 'single':
      return `1 編成ずつ組んでいます（${phase.index + 1} 編成目）`;
    case 'select':
      return '計算した編成から選び直しています';
    case 'seats':
      return '並べ方を試しています';
    case 'notes':
      return '未対応の効果を調べています';
  }
}

/** 編成に、既定に戻る値（射撃条件の手入力・バーストしない・操作キャラ）があるか（ニケのいない編成は見ない） */
function hasResetValues(team: TeamState): boolean {
  if (team.slots.every((s) => s.resourceId === null)) return false;
  const { coreHitRate, distanceBonus, hitRate } = DEFAULT_SLOT_CONDITION;
  return (
    team.controlledSlot !== DEFAULT_CONTROLLED_SLOT ||
    team.slots.some(
      (s) =>
        s.noBurst ||
        s.condition.coreHitRate !== coreHitRate ||
        s.condition.distanceBonus !== distanceBonus ||
        s.condition.hitRate !== hitRate,
    )
  );
}

const RESET_TEXT = '組み直す編成の、射撃条件の手入力・バーストしない・操作キャラは既定に戻ります。';

/** 提案に添える文 */
function noteTexts(proposal: BuildProposal): string[] {
  const { notes, end, view } = proposal;
  const built = view.rows.filter((row) => !row.fixed);
  const fullBurst = built.filter((row) => row.fullBurst).length;
  return [
    ...(end === 'stopped' ? ['途中で止めたので、そこまでのいちばん良い組です。'] : []),
    ...(end === 'limit'
      ? [`計算した編成の数が上限（${BUILD_LIMIT} 通り）に届いたので、そこまでのいちばん良い組です。`]
      : []),
    ...(fullBurst < built.length ? [`フルバーストが起きる編成: ${fullBurst} / ${built.length} 編成`] : []),
    ...(proposal.forced && proposal.adoptable && !proposal.better
      ? ['候補から除くニケを外した組なので、いまの合計よりダメージが下がります。']
      : []),
    ...(built.some((row) => row.unsupported)
      ? [
          '「未対応あり」の編成には、計算に入っていない効果を持つニケがいます。入れた後に、未対応の一覧で確かめられます。',
        ]
      : []),
    ...(built.some((row) => row.unsupported === null) ? ['未対応の効果があるかは、調べていません。'] : []),
    ...candidateNoteTexts(notes),
    ...(notes.defaultGrowth ? ['育成状況が無いので、どの編成にもいないニケは、既定の育成で計算しています。'] : []),
    ...(notes.resets ? [RESET_TEXT] : []),
    ...(notes.customEnemy
      ? [
          'カスタムの敵では、射撃条件を既定（コア命中率 100%・距離ボーナスあり・弾丸命中率 100%）で計算します。コアや距離に頼る編成は、実際より大きく出ることがあります。',
        ]
      : []),
    '生存・ギミックへの対応・操作の難しさは測っていません。',
  ];
}

export function PartyBuildPanel(props: Props) {
  return (
    <fieldset className="popover-group optimal-party party-search party-build">
      <legend>全部の編成を組む</legend>
      {props.parties.mode === 'solo' ? (
        <SoloBuild {...props} />
      ) : (
        <p className="optimal-party-status" role="status">
          ユニオンレイドでは、まだ使えません。
        </p>
      )}
    </fieldset>
  );
}

function SoloBuild({
  parties,
  team,
  roster,
  index,
  masters,
  enemyMaster,
  baseUrl,
  totals,
  totalsPending,
  minSkillTotal,
  excluded,
  onAdoptParties,
}: Props) {
  const build = usePartyBuild();
  const fixed = usePartyBuildFixed();
  const other = useRunningSearch() === 'party';
  const teams = useMemo(() => allPartyTeams(parties, team), [parties, team]);
  const data = usePartyBuildData(teams, fixed, index, baseUrl, roster, minSkillTotal, excluded);
  const status = useMemo(() => optimalSlotStatus(data, null), [data]);
  const settled = optimalSlotSettled(status, masters);
  const rebuilt = teams.flatMap((t, i) => (fixed.has(i) ? [] : [t]));
  const resets = rebuilt.some(hasResetValues);
  const nameOf = (id: number | null) => index.find((c) => c.resourceId === id)?.name.ja ?? '';
  /** 始められない訳（始められるなら null） */
  const blocked = other
    ? '「この編成を組み直す」の計算が終わるまで使えません。'
    : masters === null
      ? '育成のデータを読み込み中…'
      : !settled
        ? loadingText(status)
        : rebuilt.length === 0
          ? '組み直す編成を、1 つ以上選んでください。'
          : status.ready.length === 0
            ? '組めるニケがいません。'
            : totalsPending
              ? '編成のダメージを計算中…'
              : null;

  const start = () => {
    if (masters === null) return;
    const notes: PartyBuildNotes = {
      excluded: status.excluded,
      excludedByUser: data.excludedByUser,
      skillFilter: data.skillFilter,
      minSkillTotal,
      defaultGrowth: roster === null && !team.fixedSpec,
      resets,
      customEnemy: team.enemyKind === 'custom',
    };
    startPartyBuild({
      parties,
      team,
      roster,
      masters,
      enemyMaster,
      characters: data.characters,
      skills: data.skills,
      candidates: status.ready.map((c) => c.resourceId),
      excluded,
      currentTotals: teams.map((_, i) => totals[i]?.total ?? null),
      notes,
    });
  };

  const running = build.kind === 'running';
  return (
    <>
      <p className="optimal-party-note party-search-lead">
        候補のニケで、編成をまとめて組みます。数分かかります。途中で止めても、そこまでの結果を使えます。
      </p>
      <div className="party-build-targets" role="group" aria-label="組み直す編成">
        <span>組み直す編成</span>
        {teams.map((_, i) => (
          <label key={i} className="party-build-target">
            <input
              type="checkbox"
              checked={!fixed.has(i)}
              disabled={running}
              onChange={(e) => setPartyBuildFixed(i, !e.currentTarget.checked)}
            />
            {partyLabel(i)}
          </label>
        ))}
      </div>
      {!running && resets && <p className="optimal-party-note">{RESET_TEXT}</p>}
      <div className="optimal-party-controls">
        {running ? (
          <button type="button" className="party-optimize-run" onClick={stopPartyBuild}>
            止める
          </button>
        ) : (
          <InertButton className="party-optimize-run" enabled={blocked === null} onPress={start}>
            組む
          </InertButton>
        )}
        {!running && blocked !== null && (
          <span className="optimal-party-status" role="status">
            {blocked}
          </span>
        )}
      </div>
      {build.kind === 'running' && (
        <>
          <p className="optimal-party-status" role="status">
            {phaseText(build.phase)}（計算した編成: {build.evaluated} 通り）
          </p>
          {build.view !== null && <ProposalRows view={build.view} nameOf={nameOf} />}
        </>
      )}
      {build.kind === 'failed' && <p className="error">{build.message}</p>}
      {build.kind === 'done' && (
        <>
          <ProposalRows view={build.proposal.view} nameOf={nameOf} />
          {build.proposal.adoptable ? (
            <div className="optimal-party-controls">
              <button
                type="button"
                className="optimal-party-adopt"
                onClick={() => {
                  const rows = build.proposal.view.rows.filter((row) => !row.fixed);
                  onAdoptParties(new Map(rows.map((row) => [row.party, row.members])));
                  clearPartyBuild();
                }}
              >
                全部を入れる
              </button>
            </div>
          ) : (
            <p className="optimal-party-base">いまの編成より良い組は見つかりませんでした。</p>
          )}
          <p className="optimal-party-note">計算した編成: {build.proposal.evaluated} 通り</p>
          {noteTexts(build.proposal).map((text) => (
            <p key={text} className="optimal-party-note">
              {text}
            </p>
          ))}
        </>
      )}
    </>
  );
}

/** 提案の一覧（編成ごとのニケ・ダメージ・いまとの差）と、合計 */
function ProposalRows({ view, nameOf }: { view: BuildView; nameOf: (id: number | null) => string }) {
  return (
    <>
      <ol className="party-build-list">
        {view.rows.map((row) => (
          <ProposalRow key={row.party} row={row} nameOf={nameOf} />
        ))}
      </ol>
      <p className="optimal-party-base">
        合計 <strong>{formatCompact(view.total)}</strong>（いまの合計 {formatDamage(view.currentTotal)}・差{' '}
        {percentDiff(view.total, view.currentTotal)}）
      </p>
      {view.rows.some((row) => !row.fixed && row.members.some((id, i) => id !== row.current[i])) && (
        <p className="optimal-party-note">下線の名前は、いまと違う枠です。</p>
      )}
    </>
  );
}

function ProposalRow({ row, nameOf }: { row: BuildRow; nameOf: (id: number | null) => string }) {
  return (
    <li className="party-build-row">
      <span className="party-build-label">
        {partyLabel(row.party)}
        {row.fixed && <span className="party-search-changed">固定</span>}
        {row.unsupported && <span className="party-search-changed">未対応あり</span>}
      </span>
      <span className="party-build-members">
        {row.members.map((id, i) => (
          <span
            key={i}
            className={id !== row.current[i] ? 'party-build-member party-build-moved' : 'party-build-member'}
          >
            {nameOf(id) || '空'}
          </span>
        ))}
      </span>
      <span className="optimal-party-total">{row.total === null ? '—' : formatCompact(row.total)}</span>
      <span className="optimal-party-diff">
        {row.fixed || row.total === null ? '—' : percentDiff(row.total, row.currentTotal)}
      </span>
    </li>
  );
}
