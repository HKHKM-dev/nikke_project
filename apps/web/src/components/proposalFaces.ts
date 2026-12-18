// 最適編成計算の提案の「5 人の並び」を、何で描くか（plan/design-optimal-party-build-faces.md 4 節）。
// 文脈に部品を入れた画面（モダン UI）では、その部品（顔の絵）と添える文で出す。入れない画面（クラシック）では、
// 使う側（PartyBuildRows.tsx・PartySearchPanel.tsx）が、名前の文字で出す。
// 入れる値は、描くたびに作り直さない（作り直すと、memo にした残した提案が毎回描き直される）
import type { CharacterIndexEntry } from '@nikke/core';
import { createContext, createElement, useContext, type ComponentType } from 'react';
import type { Members } from '../partySearch/search.ts';
import type { ProposalPreview } from '../proposalPreview.ts';

export type ProposalMembersProps = {
  /** 提案の並び（枠の順） */
  members: Members;
  /** いまの並び（違う枠に印を付ける） */
  current: Members;
  /** ニケの一覧（名前と絵を引く） */
  index: readonly CharacterIndexEntry[];
};

export const ProposalFacesContext = createContext<ProposalFaces | null>(null);

export type ProposalFaces = {
  /** 5 人の並び */
  Members: ComponentType<ProposalMembersProps>;
  /** いまと違う枠があるときに添える文 */
  legend: string;
  /** 提案を、編成の行で見る（提案の欄が「編成の行で見る」を出す。無ければ出さない。plan/design-optimal-party-build-preview.md） */
  onPreview?: (preview: ProposalPreview) => void;
};

/** 「編成の行で見る」のボタン（文脈に onPreview がある画面でだけ出る）。preview は、押したときに作る */
export function ProposalPreviewButton({ preview }: { preview: () => ProposalPreview }) {
  const onPreview = useContext(ProposalFacesContext)?.onPreview;
  if (onPreview === undefined) return null;
  return createElement(
    'button',
    { type: 'button', className: 'proposal-preview-button', onClick: () => onPreview(preview()) },
    '編成の行で見る',
  );
}
