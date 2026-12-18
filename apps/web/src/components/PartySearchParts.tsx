// 最適編成計算の 2 つの探索の欄（PartySearchPanel.tsx・PartyBuildPanel.tsx）で同じ部品
import type { CharacterIndexEntry } from '@nikke/core';
import { memo } from 'react';
import { InertButton } from './InertButton.tsx';
import { nikkeLabel } from '../optimalParty.ts';
import { partyLabel, type RaidMode } from '../parties.ts';
import { fixedNikkesOf, setNikkeFixed, useDirectives } from '../partySearch/directives.ts';
import type { Members } from '../partySearch/search.ts';

/**
 * 編成 party の 5 つの枠のニケのボタン。押すと、そのニケをその編成に固定する（押した形で出す。もう一度押すと外す。
 * partySearch/directives.ts）。空きの枠は押せない。引数が同じ間は、描き直さない
 */
export const FixedNikkeButtons = memo(function FixedNikkeButtons({
  mode,
  party,
  members,
  index,
  disabled,
}: {
  mode: RaidMode;
  /** 編成の番号（0 から） */
  party: number;
  members: Members;
  index: readonly CharacterIndexEntry[];
  /** 変えられない間（探索の間・組み直さない編成） */
  disabled: boolean;
}) {
  const fixed = fixedNikkesOf(useDirectives(mode), party);
  return (
    <span className="party-fixed-nikkes" role="group" aria-label={`${partyLabel(party)}の固定するニケ`}>
      {members.map((id, i) =>
        id === null ? (
          <span key={i} className="party-fixed-empty">
            空
          </span>
        ) : (
          <button
            key={i}
            type="button"
            className="party-fixed-nikke"
            aria-pressed={fixed.has(id)}
            disabled={disabled}
            onClick={() => setNikkeFixed(mode, party, id, !fixed.has(id))}
          >
            {nikkeLabel(index, id)}
          </button>
        ),
      )}
    </span>
  );
});

/** 「止める」（探索の間）か、始めるボタン。始められないときは、その訳（blocked）を添える */
export function SearchControls({
  running,
  label,
  blocked,
  onStart,
  onStop,
}: {
  running: boolean;
  /** 始めるボタンの名前 */
  label: string;
  /** 始められない訳（始められるなら null） */
  blocked: string | null;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <div className="optimal-party-controls">
      {running ? (
        <button type="button" className="party-optimize-run" onClick={onStop}>
          止める
        </button>
      ) : (
        <InertButton className="party-optimize-run" enabled={blocked === null} onPress={onStart}>
          {label}
        </InertButton>
      )}
      {!running && blocked !== null && (
        <span className="optimal-party-status" role="status">
          {blocked}
        </span>
      )}
    </div>
  );
}

/** 結果の末尾: 計算した編成の数と、添える文 */
export function SearchNotes({ evaluated, texts }: { evaluated: number; texts: readonly string[] }) {
  return (
    <>
      <p className="optimal-party-note">計算した編成: {evaluated} 通り</p>
      {texts.map((text) => (
        <p key={text} className="optimal-party-note">
          {text}
        </p>
      ))}
    </>
  );
}
