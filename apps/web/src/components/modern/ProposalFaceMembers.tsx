// 最適編成計算の提案の 5 人の並びを、四角の顔の絵と下の名前で出す（モダン UI。plan/design-optimal-party-build-faces.md 3 節）。
// いまと違う枠は、絵を囲む線と、名前の下線・太字で示す。絵とバッジは読み上げず、名前と「変更」を読む。
// 絵は先に読まない（見える所に来てから読む。CharacterVisual の loading="lazy"）
import { useMemo } from 'react';
import { CharacterVisual } from './CharacterVisual.tsx';
import { nikkeName } from '../../optimalParty.ts';
import type { ProposalFaces, ProposalMembersProps } from '../proposalFaces.ts';

function FaceMembers({ members, current, index, className }: ProposalMembersProps) {
  const entries = useMemo(() => new Map(index.map((c) => [c.resourceId, c])), [index]);
  return (
    <span className={className === undefined ? 'proposal-faces' : `${className} proposal-faces`}>
      {members.map((id, i) => {
        const entry = id === null ? undefined : entries.get(id);
        const moved = id !== current[i];
        return (
          <span key={i} className={moved ? 'proposal-face proposal-face-moved' : 'proposal-face'}>
            <span className="proposal-face-visual" aria-hidden="true">
              {/* 空きの枠と、一覧に無いニケは、同じ大きさの枠だけを出す */}
              {entry ? <CharacterVisual character={entry} size="compact" /> : <span className="proposal-face-empty" />}
            </span>
            <span className="proposal-face-name">{nikkeName(index, id) || '空'}</span>
            {moved && <span className="visually-hidden">（変更）</span>}
          </span>
        );
      })}
    </span>
  );
}

/** ModernView が文脈（ProposalFacesContext）に入れる値 */
export const PROPOSAL_FACES: ProposalFaces = {
  Members: FaceMembers,
  legend: '枠で囲んだ絵は、いまと違う枠です。',
};
