// 「全部の編成を組む」の欄（PartyBuildPanel.tsx）の「残した提案」の一覧（plan/design-optimal-party-build-stage2b.md 4 節）。
// 残した提案（partySearch/savedProposals.ts）を新しい順に並べ、行を開くと、編成ごとの並びと値・「入れる」・「消す」が出る。
// 「入れる」は、残した時に組み直した編成の全部を置く（行ごとのチェックは置かない）。いまの一覧に無いニケの枠は、空きにして置く。
// 値の条件（useProposalStamp）が残した時と違う提案は、「値は、残した時のもの」と出し、いまの合計との差は出さない。
// どちらかの探索が走っている間は、入れられない
import { jstDateTime, type BuildSnapshot, type CharacterIndexEntry, type EnemyPresetMaster } from '@nikke/core';
import { memo, useCallback, useMemo } from 'react';
import { InertButton } from './InertButton.tsx';
import { ProposalPreviewButton, ProposalRows, VacancyNote, type ProposalView } from './PartyBuildRows.tsx';
import { BUILD_LABEL } from '../buildLabel.ts';
import { formatCompact, percentDiff } from '../format.ts';
import { customNikkeFieldsKey, partyLabel, settingsWithoutEnemyOf, vacanciesOf, type RaidMode } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { BUILD_LIMIT } from '../partySearch/buildSearch.ts';
import { endNoteTexts } from '../partySearch/notes.ts';
import { useRunningSearch } from '../partySearch/running.ts';
import {
  digest,
  proposalStamp,
  stableJson,
  useSavedProposalsUnsaved,
  removeSavedProposal,
  useSavedProposals,
  type SavedProposal,
} from '../partySearch/savedProposals.ts';
import type { Members } from '../partySearch/search.ts';
import { enemyKeyOf, type EnemyLabel, type TeamState } from '../team.ts';

/**
 * いまの値の条件の要約を、提案の行（固定した編成の印）から作る関数。値の条件: 共通の設定（敵のほか）・レイドのモード・育成状況の中身・育成状況と違う値を持つ
 * 編成のニケ・全部の編成の敵・固定した編成の中身（枠と操作キャラ）・育成のデータと敵のプリセットを読めているか・ビルドの印
 */
export type StampOf = (rows: readonly { fixed: boolean }[]) => string;

export function useProposalStamp(
  teams: readonly TeamState[],
  mode: RaidMode,
  team: TeamState,
  roster: BuildSnapshot | null,
  mastersLoaded: boolean,
  enemyMaster: EnemyPresetMaster | null,
): StampOf {
  // 敵は、計算に使う敵の鍵で比べる（画面の入力は、選んでいない種類の欄の値を持ったまま）
  const shared = useMemo(() => stableJson(settingsWithoutEnemyOf(team)), [team]);
  // 育成状況は大きいので、変わったときだけ要約にする。ビルドの印: ツールが新しくなったら、残した値は古いとみなす
  const rosterText = useMemo(() => digest(stableJson(roster)), [roster]);
  const base = useMemo(
    () =>
      JSON.stringify([
        BUILD_LABEL,
        mode,
        shared,
        rosterText,
        customNikkeFieldsKey(teams, roster),
        mastersLoaded,
        enemyMaster !== null,
        teams.map((t) => enemyKeyOf(t, enemyMaster)),
      ]),
    [mode, shared, rosterText, roster, teams, mastersLoaded, enemyMaster],
  );
  return useCallback(
    (rows) =>
      proposalStamp(
        base,
        rows.flatMap((row, party) => {
          const team = row.fixed ? teams[party] : undefined;
          return team === undefined ? [] : [[party, team.slots, team.controlledSlot]];
        }),
      ),
    [base, teams],
  );
}

/** 指定の要約（1 行） */
function directivesText(saved: SavedProposal): string {
  const { locked, required, excluded, minSkillTotal, ownOnly } = saved.directives;
  const fixed = saved.rows.flatMap((row, party) => (row.fixed ? [partyLabel(party)] : []));
  const parts = [
    ...(fixed.length > 0 ? [`固定した編成: ${fixed.join('・')}`] : []),
    ...(ownOnly ? ['いまの編成のニケだけ'] : []),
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
  stampOf: StampOf;
  /** レイドのモード（そのモードの提案だけを出す） */
  mode: RaidMode;
  /** 編成ごとの、いまの、計算に使う敵の鍵（番号の順）。敵のデータを読み込む前は null（鍵が定まらないので、敵を比べない） */
  enemyKeys: readonly string[] | null;
  /** 編成ごとの、いまの敵（編成が敵を持つモードだけ） */
  enemies: readonly EnemyLabel[] | null;
  onAdoptParties: (built: ReadonlyMap<number, Members>) => void;
};

/** 探索の進み具合では、描き直さない（props は、編成・合計・一覧が変わったときだけ替わる） */
export const SavedProposals = memo(function SavedProposals(props: Props) {
  const all = useSavedProposals();
  const { mode } = props;
  const saved = useMemo(() => all.filter((p) => p.mode === mode), [all, mode]);
  const unsaved = useSavedProposalsUnsaved();
  if (saved.length === 0) return null;
  return (
    <div className="party-build-saved" role="group" aria-label="残した提案">
      <span>残した提案</span>
      {unsaved && <p className="error">ブラウザに保存できませんでした。この一覧は、再読み込みすると消えます。</p>}
      <ul className="party-build-saved-list">
        {saved.map((proposal) => (
          <SavedItem key={proposal.id} saved={proposal} {...props} />
        ))}
      </ul>
    </div>
  );
});

const STALE_NOTE = '残した後に、育成・敵・設定のどれかが変わりました。値は、残した時のものです。';

function SavedItem({
  saved,
  teams,
  currents,
  index,
  totals,
  totalsPending,
  stampOf,
  enemyKeys,
  enemies,
  onAdoptParties,
}: Props & { saved: SavedProposal }) {
  const running = useRunningSearch() !== null;
  const known = useMemo(() => new Set(index.map((entry) => entry.resourceId)), [index]);
  // 編成の数が残した時と違う提案（いまは起きない）は、いまある編成の分だけを見る
  const rows = saved.rows.slice(0, teams.length);
  const stale = stampOf(rows) !== saved.stamp;
  /** いまの一覧に無いニケ（置くときに、空きにする） */
  const missing = (id: number | null) => id !== null && known.size > 0 && !known.has(id);
  const built = new Map(
    rows.flatMap((row, party) =>
      row.fixed ? [] : [[party, row.members.map((id) => (missing(id) ? null : id))] as const],
    ),
  );
  const hasMissing = [...built].some(([party, members]) => members.some((id, i) => id !== rows[party]!.members[i]));
  // 空きにして置く提案の値は、そのニケがいた時のもの。いまの合計とは比べない
  const compare = !stale && !hasMissing && !totalsPending;
  const currentTotal = compare
    ? totals.reduce<number | null>((sum, t) => (t.total === null ? sum : (sum ?? 0) + t.total), null)
    : null;
  const view: ProposalView = {
    rows: rows.map((row, party) => ({
      party,
      // 敵は、残した時のもの（入れても、いまの敵は変えない）。固定していた編成は置かないので、並びと同じく、いまの敵を出す
      enemy: row.fixed ? (enemies?.[party] ?? null) : (row.enemy ?? null),
      enemyChanged: row.enemy !== undefined && !row.fixed && enemyKeys !== null && row.enemy.key !== enemyKeys[party],
      fixed: row.fixed,
      // 固定していた編成は置かないので、いまの並びを出す
      members: built.get(party) ?? currents[party]!,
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
  const enemyChanged = view.rows.some((row) => row.enemyChanged);
  const notes = [
    ...endNoteTexts(saved.end, BUILD_LIMIT, '組'),
    ...(rows.some((row) => !row.fixed && row.unsupported === null) ? ['未対応の効果があるかは、調べていません。'] : []),
    ...(saved.extended > 0 ? [`「さらに探す」で足した探索: ${saved.extended} 回`] : []),
  ];
  return (
    <li>
      <details className="party-build-saved-item">
        <summary>
          <span>{jstDateTime(saved.savedAt)}</span>
          <strong>合計 {formatCompact(saved.total)}</strong>
          {compare && <span>（いまとの差 {percentDiff(saved.total, currentTotal)}）</span>}
          {stale && <span className="party-search-changed">値は残した時のもの</span>}
          <span className="optimal-party-note">{directivesText(saved)}</span>
        </summary>
        {stale && (
          <p className="optimal-party-note" role="status">
            {STALE_NOTE}
          </p>
        )}
        {enemyChanged && (
          <p className="optimal-party-note" role="status">
            「敵が違う」の編成は、残した時と敵が違います。入れても、いまの敵は変わりません。
          </p>
        )}
        <ProposalRows view={view} index={index} compare={compare} />
        {notes.map((text) => (
          <p key={text} className="optimal-party-note">
            {text}
          </p>
        ))}
        {hasMissing && (
          <p className="optimal-party-note">
            いまの一覧に無いニケの枠は、空きにして入れます。値は、そのニケがいた時のものです。
          </p>
        )}
        <VacancyNote vacancies={vacanciesOf(currents, built)} />
        {!view.moved && <p className="optimal-party-base">いまの編成と同じです。</p>}
        <div className="optimal-party-controls">
          {view.moved && (
            <InertButton className="optimal-party-adopt" enabled={!running} onPress={() => onAdoptParties(built)}>
              入れる
            </InertButton>
          )}
          {/* いまの合計を計算している間は出さない（プレビューは、押した時の値の写しなので、差が出ないままになる） */}
          {view.moved && !totalsPending && (
            <ProposalPreviewButton
              preview={() => ({
                source: 'saved',
                adopt: () => onAdoptParties(built),
                built,
                rows: new Map(view.rows.map((row) => [row.party, row])),
                total: { label: '残した提案の合計', value: saved.total, currentTotal },
                notes: [
                  ...(stale ? [STALE_NOTE] : []),
                  ...(hasMissing
                    ? ['いまの一覧に無いニケの枠は、空きにしています。値は、そのニケがいた時のものです。']
                    : []),
                  ...(enemyChanged ? ['残した時と敵が違う編成があります。入れても、いまの敵は変わりません。'] : []),
                ],
              })}
            />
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
