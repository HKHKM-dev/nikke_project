// 最適編成計算の提案を、編成の行で見る間の部品（モダン UI。plan/design-optimal-party-build-preview.md 3.2 節）。
// 行は見るだけ（押せない入れ物。ドラッグも受けない）で、入れた後の並びを四角の絵で出す。帯は、提案の値と「入れる」「提案に戻る」「やめる」
import type { BuildSnapshot, CharacterIndexEntry } from '@nikke/core';
import { useEffect, type Ref } from 'react';
import { formatCompact, percentDiff } from '../../format.ts';
import { partyLabel, partyNumber, vacanciesOf } from '../../parties.ts';
import { usePartyBuild } from '../../partySearch/buildStore.ts';
import type { Members } from '../../partySearch/search.ts';
import { useRunningSearch } from '../../partySearch/running.ts';
import { usePartySearch } from '../../partySearch/store.ts';
import type { PreviewRow, ProposalPreview } from '../../proposalPreview.ts';
import type { EnemyLabel } from '../../team.ts';
import { InertButton } from '../InertButton.tsx';
import { VacancyNote } from '../PartyBuildRows.tsx';
import { PartyEnemyTag } from '../PartyEnemyTag.tsx';
import { CharacterVisual } from './CharacterVisual.tsx';
import { trayGrowthMarks } from './GrowthMarks.tsx';
import { EmptySlotFace, SlotCharName } from './ModernSlotCard.tsx';

/** 編成の行の上の帯 */
export function ProposalPreviewBar({
  preview,
  currents,
  onAdopt,
  onBack,
  onExit,
}: {
  preview: ProposalPreview;
  /** 全部の編成の、いまのニケ（空きができる編成を出す） */
  currents: readonly Members[];
  onAdopt: () => void;
  /** 何も置かずに、提案のポップアップへ戻る */
  onBack: () => void;
  /** 何も置かずに、プレビューを出る */
  onExit: () => void;
}) {
  const running = useRunningSearch() !== null;
  const build = usePartyBuild();
  const search = usePartySearch();
  // 元の提案が消えたら（探索の条件が変わった・探し直した）、出る
  const gone =
    (preview.source === 'build' && build.kind !== 'done') || (preview.source === 'search' && search.kind !== 'done');
  useEffect(() => {
    if (gone) onExit();
  }, [gone, onExit]);
  // 残した提案は、探索が走っている間は置けない（残した提案の欄の「入れる」と同じ）
  const blocked = preview.source === 'saved' && running;
  const { total } = preview;
  return (
    <section className="proposal-preview-bar" aria-label="提案のプレビュー">
      <p className="proposal-preview-title" role="status">
        <strong>提案を表示中</strong>
        {total === null ? (
          <span>一部の編成だけを表示中（入れた後の合計は、計算していません）</span>
        ) : (
          <span>
            {total.label} <strong>{formatCompact(total.value)}</strong>
            {total.currentTotal !== null && <>（いまとの差 {percentDiff(total.value, total.currentTotal)}）</>}
          </span>
        )}
      </p>
      <VacancyNote vacancies={vacanciesOf(currents, preview.built)} />
      {preview.notes.map((text) => (
        <p key={text} className="optimal-party-note">
          {text}
        </p>
      ))}
      <p className="optimal-party-note">
        枠で囲んだ絵は、いまと違う枠です。編成の行とニケ一覧は、表示中は動かせません。ニケ一覧の印は、いまの編成です。
      </p>
      <div className="optimal-party-controls">
        <InertButton className="optimal-party-adopt" enabled={!blocked} onPress={onAdopt}>
          入れる
        </InertButton>
        <button type="button" className="proposal-preview-button" onClick={onBack}>
          提案に戻る
        </button>
        <button type="button" className="proposal-preview-button" onClick={onExit}>
          やめる
        </button>
        {blocked && <span className="optimal-party-note">計算が終わるまで、入れられません。</span>}
      </div>
    </section>
  );
}

/** 行の左の、編成の番号（押せない）と、提案の値・いまとの差 */
export function ProposalPreviewLabel({
  partyIndex,
  active,
  row,
  enemy,
}: {
  partyIndex: number;
  active: boolean;
  row: PreviewRow;
  enemy: EnemyLabel | undefined;
}) {
  return (
    <div className="party-tab-cell modern-party-row-label">
      <span
        className={`party-tab proposal-preview-number ${active ? 'proposal-preview-number-active' : ''}`}
        aria-label={partyLabel(partyIndex)}
        role="img"
      >
        {partyNumber(partyIndex)}
      </span>
      <span className="party-tab-total">{row.total}</span>
      {row.diff !== null && (
        <span className="party-tab-total proposal-preview-diff">
          <span className="visually-hidden">いまとの差 </span>
          {row.diff}
        </span>
      )}
      {enemy && <PartyEnemyTag enemy={enemy} elementBadge />}
    </div>
  );
}

/** 編成の行 1 つ（入れた後の並び。スロット 5 枚。四角の絵）。gridRef: スロットの幅の計算（useSlotFit）が見張る行に付ける */
export function ProposalPreviewRow({
  partyIndex,
  row,
  indexMap,
  roster,
  fixedSpec,
  gridRef,
}: {
  partyIndex: number;
  row: PreviewRow;
  indexMap: ReadonlyMap<number, CharacterIndexEntry>;
  roster: BuildSnapshot | null;
  fixedSpec: boolean;
  gridRef?: Ref<HTMLDivElement> | undefined;
}) {
  return (
    <div
      ref={gridRef}
      className="modern-slots-grid modern-party-preview proposal-preview-row"
      role="list"
      aria-label={`${partyLabel(partyIndex)}（入れた後の並び）`}
    >
      {row.members.map((id, i) => {
        const entry = id === null ? undefined : indexMap.get(id);
        const moved = id !== row.current[i];
        return (
          <div
            key={i}
            role="listitem"
            className={`modern-slot-card modern-party-preview-card ${moved ? 'proposal-preview-moved' : ''}`}
          >
            <div className="modern-slot-body">
              <div className="modern-slot-char-area">
                {entry ? (
                  <>
                    <CharacterVisual character={entry} size="portrait" />
                    <SlotCharName name={entry.name.ja} marks={trayGrowthMarks(entry, roster, fixedSpec)} />
                  </>
                ) : (
                  <>
                    <EmptySlotFace />
                    <span className="visually-hidden">空</span>
                  </>
                )}
                {moved && <span className="visually-hidden">（変更）</span>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
