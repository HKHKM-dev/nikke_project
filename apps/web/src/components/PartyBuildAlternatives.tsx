// 「全部の編成を組む」の別解の一覧（plan/design-optimal-party-build-stage3.md 2 節・6 節）。提案（1 位）の次に合計の大きい組を、
// 閉じた形で並べる。行の「この組を見る」で、提案の表示（PartyBuildPanel.tsx）が、その組に替わる
import { useMemo } from 'react';
import { InertButton } from './InertButton.tsx';
import { formatCompact, percentDiff } from '../format.ts';
import { alternativeDiff, type AlternativeDiff } from '../partySearch/alternatives.ts';
import type { BuildProposal } from '../partySearch/buildStore.ts';

const percent = (gap: number) => `${(gap * 100).toFixed(1)}%`;

/** 1 位の組と入れ替わるニケ */
function swapText(diff: AlternativeDiff, nameOf: (id: number | null) => string): string {
  if (diff.entering.length === 0 && diff.leaving.length === 0) return '顔ぶれは同じ（分け方が違う）';
  const names = (ids: readonly number[]) => ids.map(nameOf).join('・');
  return [
    ...(diff.entering.length > 0 ? [`入る: ${names(diff.entering)}`] : []),
    ...(diff.leaving.length > 0 ? [`外れる: ${names(diff.leaving)}`] : []),
  ].join(' ／ ');
}

/** at: 見ている組（0: 提案。1 から: 別解）。別解が無ければ、何も出さない */
export function AlternativeList({
  proposal,
  at,
  onPick,
  nameOf,
}: {
  proposal: BuildProposal;
  at: number;
  onPick: (at: number) => void;
  nameOf: (id: number | null) => string;
}) {
  const { alternatives } = proposal;
  const diffs = useMemo(
    () => proposal.alternatives.map((alternative) => alternativeDiff(proposal.view, alternative.view)),
    [proposal],
  );
  if (alternatives.length === 0) return null;
  const gaps = diffs.map((diff) => diff.gap);
  const look = (index: number) => (
    <InertButton className="party-build-alternative-pick" enabled={at !== index} onPress={() => onPick(index)}>
      {at === index ? '表示中' : 'この組を見る'}
    </InertButton>
  );
  return (
    <>
      {at > 0 && (
        <p className="optimal-party-note" role="status">
          別解 {at + 1} 位を表示中です。
        </p>
      )}
      <details className="party-build-alternatives">
        <summary>
          別解: {alternatives.length} 組（1 位との差 {percent(Math.min(...gaps))}〜{percent(Math.max(...gaps))}）
        </summary>
        <ol className="party-build-alternative-list">
          <li className="party-build-alternative" aria-current={at === 0 ? 'true' : undefined}>
            <span className="party-build-alternative-rank">1 位</span>
            <span className="optimal-party-total">{formatCompact(proposal.view.total)}</span>
            <span className="optimal-party-diff">—</span>
            {look(0)}
            <span className="party-build-alternative-swap">提案</span>
          </li>
          {alternatives.map((alternative, i) => (
            <li key={i} className="party-build-alternative" aria-current={at === i + 1 ? 'true' : undefined}>
              <span className="party-build-alternative-rank">{i + 2} 位</span>
              <span className="optimal-party-total">{formatCompact(alternative.view.total)}</span>
              <span className="optimal-party-diff">{percentDiff(alternative.view.total, proposal.view.total)}</span>
              {look(i + 1)}
              <span className="party-build-alternative-swap">
                違う編成: {diffs[i]!.teams}・{swapText(diffs[i]!, nameOf)}
              </span>
            </li>
          ))}
        </ol>
        <p className="optimal-party-note">
          差は、1 位の合計との差です。同じ顔ぶれの組は、合計のいちばん大きい 1
          つだけを出しています（顔ぶれの違う組が足りないときを除く）。
        </p>
        {!proposal.alternativesComplete && <p className="optimal-party-note">別解の探索を途中で打ち切りました。</p>}
      </details>
    </>
  );
}
