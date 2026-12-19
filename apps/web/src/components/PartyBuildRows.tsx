// 「全部の編成を組む」の提案の一覧（編成ごとのニケ・ダメージ・いまとの差と、合計）。いまの提案（PartyBuildPanel.tsx）と、残した提案
// （SavedProposals.tsx）が使う。5 人の並びは、文脈に部品があればそれ（モダン UI の顔の絵。proposalFaces.ts）、無ければ名前の文字で出す
import type { CharacterIndexEntry } from '@nikke/core';
import { memo, useContext } from 'react';
import { formatCompact, formatDamage, percentDiff } from '../format.ts';
import { nikkeName } from '../optimalParty.ts';
import { partyLabel } from '../parties.ts';
import type { BuildRow, BuildView } from '../partySearch/buildStore.ts';
import type { ProposalPreview } from '../proposalPreview.ts';
import { PartyEnemyTag } from './PartyEnemyTag.tsx';
import { ProposalFacesContext } from './proposalFaces.ts';

/** 一覧に出す 1 編成（BuildRow のうち、一覧が読むもの）。enemyChanged: 敵が、残した時と違う（残した提案） */
type ProposalRowView = Omit<BuildRow, 'fullBurst' | 'enemyKey'> & { enemyChanged?: boolean };
export type ProposalView = Omit<BuildView, 'rows'> & { rows: readonly ProposalRowView[] };

/** 入れると空きができる編成と、その数（parties.ts の vacanciesOf）。無ければ出さない */
export function VacancyNote({ vacancies }: { vacancies: readonly { party: number; count: number }[] }) {
  if (vacancies.length === 0) return null;
  return (
    <p className="optimal-party-note" role="status">
      入れると、{vacancies.map((v) => `${partyLabel(v.party)}に空きが ${v.count} つ`).join('・')}できます。
    </p>
  );
}

/** 「編成の行で見る」のボタン（文脈に onPreview がある画面でだけ出る。proposalFaces.ts）。preview は、押したときに作る */
export function ProposalPreviewButton({ preview }: { preview: () => ProposalPreview }) {
  const onPreview = useContext(ProposalFacesContext)?.onPreview;
  if (onPreview === undefined) return null;
  return (
    <button type="button" onClick={() => onPreview(preview())}>
      編成の行で見る
    </button>
  );
}

/** 行のチェック（入れる編成を選ぶ）。off: チェックを外した編成 */
type Picked = { off: ReadonlySet<number>; toggle: (party: number, on: boolean) => void };

/**
 * 提案の一覧（編成ごとのニケ・ダメージ・いまとの差）と、合計。picked: 行のチェックを出すとき。
 * compare: いまの合計との差を出すか（残した提案の値が古いときは、出さない）。
 * 引数が同じ間は、描き直さない（探索の間の、途中の組の行。進み具合のたびに、顔の絵を描き直さない）
 */
export const ProposalRows = memo(function ProposalRows({
  view,
  index,
  picked,
  compare = true,
}: {
  view: ProposalView;
  index: readonly CharacterIndexEntry[];
  picked?: Picked | undefined;
  compare?: boolean;
}) {
  const faces = useContext(ProposalFacesContext);
  return (
    <>
      <ol className="party-build-list">
        {view.rows.map((row) => (
          <ProposalRow key={row.party} row={row} index={index} picked={picked} />
        ))}
      </ol>
      <p className="optimal-party-base">
        合計 <strong>{formatCompact(view.total)}</strong>
        {compare && (
          <>
            （いまの合計 {formatDamage(view.currentTotal)}・差 {percentDiff(view.total, view.currentTotal)}）
          </>
        )}
      </p>
      {view.moved && <p className="optimal-party-note">{faces?.legend ?? '下線の名前は、いまと違う枠です。'}</p>}
    </>
  );
});

function ProposalRow({
  row,
  index,
  picked,
}: {
  row: ProposalRowView;
  index: readonly CharacterIndexEntry[];
  picked?: Picked | undefined;
}) {
  const faces = useContext(ProposalFacesContext);
  return (
    <li className="party-build-row">
      <span className="party-build-label">
        {picked !== undefined && !row.fixed ? (
          <label className="party-build-pick">
            <input
              type="checkbox"
              aria-label={`${partyLabel(row.party)}を入れる`}
              checked={!picked.off.has(row.party)}
              onChange={(e) => picked.toggle(row.party, e.currentTarget.checked)}
            />
            {partyLabel(row.party)}
          </label>
        ) : (
          partyLabel(row.party)
        )}
        {row.enemy !== null && <PartyEnemyTag enemy={row.enemy} />}
        {row.enemyChanged && <span className="party-search-changed">敵が違う</span>}
        {row.fixed && <span className="party-search-changed">固定</span>}
        {row.unsupported && <span className="party-search-changed">未対応あり</span>}
        {row.indirect && <span className="party-search-changed">間接あり</span>}
      </span>
      {faces !== null ? (
        <faces.Members members={row.members} current={row.current} index={index} />
      ) : (
        <span className="party-build-members">
          {row.members.map((id, i) => (
            <span
              key={i}
              className={id !== row.current[i] ? 'party-build-member party-build-moved' : 'party-build-member'}
            >
              {nikkeName(index, id) || '空'}
            </span>
          ))}
        </span>
      )}
      <span className="optimal-party-total">{row.total === null ? '—' : formatCompact(row.total)}</span>
      <span className="optimal-party-diff">
        {row.fixed || row.total === null ? '—' : percentDiff(row.total, row.currentTotal)}
      </span>
    </li>
  );
}
