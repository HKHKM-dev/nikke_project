import { useDraggable } from '@dnd-kit/core';
import { memo, type ReactNode } from 'react';
import checkIcon from '../../assets/badges/ui_check.svg';
import { maskIconStyle } from '../maskIcon.ts';
import type { CharacterIndexEntry } from '@nikke/core';
import type { Badge } from './badges.ts';
import { CharacterVisual } from './CharacterVisual.tsx';
import type { GrowthMarks } from './GrowthMarks.tsx';
import type { TrayShape } from '../../trayShape.ts';
import { SlotCharName } from './ModernSlotCard.tsx';
import type { ActiveDragData } from './dropIntent.ts';
import { PartyNumberBadges } from './PartyNumberBadges.tsx';

type Props = {
  character: CharacterIndexEntry;
  /** いまの編成のどこかのスロットにいる（sameNikke でなければ置けない。plan/design-ui-rebuild.md 5.2 節） */
  isTaken: boolean;
  /** 同じニケを 2 体以上置けるモードか（parties.ts の RAID_MODE_DEFS） */
  sameNikke?: boolean;
  /** ほかの編成で使っている（置けない） */
  inOtherParty: boolean;
  /** ほかの編成で使っていても押せるか（暗くしない） */
  otherPartySelectable?: boolean;
  /** 右上（限界突破・コア強化の下）に P1・P2 と出す編成の番号（1 から。いまの編成にいればいまの編成、ほかは otherParties） */
  partyNumbers: readonly number[];
  /** 置くスロットのクリックを待っている */
  isPending: boolean;
  /** 右上に出す限界突破・コア強化（育成状況に無ければ null） */
  growthMarks: GrowthMarks | null;
  /** 縦長の絵のバッジの列の最後に出すコレクション（trayCollectionBadge。無ければ null） */
  collectionBadge: Badge | null;
  /** 立ち絵の形（四角・縦長） */
  shape: TrayShape;
  /** null: 一覧から置けない間（クリックもドラッグも受けない） */
  onClick: (() => void) | null;
};

/**
 * ニケ一覧の絵（一覧の項目と、一覧から持ち上げた絵）。四角（顔の絵）も縦長（立ち絵）もスロットと同じ見た目
 * （左上に属性・武器種・バースト段階のバッジを縦に、下部に名前と限界突破・コア強化を重ねる）を一覧の幅に縮めたもの
 */
function TrayVisual({
  character,
  growthMarks,
  collectionBadge,
  shape,
}: {
  character: CharacterIndexEntry;
  growthMarks: GrowthMarks | null;
  collectionBadge: Badge | null;
  shape: TrayShape;
}) {
  if (shape === 'tall') {
    return (
      <div className="modern-slot-char-area char-tray-tall-area">
        <CharacterVisual character={character} size="tall" extraBadge={collectionBadge} />
        <SlotCharName name={character.name.ja} marks={growthMarks} />
      </div>
    );
  }
  // 四角も縦長と同じく、名前と限界突破・コア強化を絵の下部に重ねる（名前の背景は縦長より暗くする。styles.css の .char-tray-square-area）
  return (
    <div className="modern-slot-char-area char-tray-tall-area char-tray-square-area">
      <CharacterVisual character={character} size="compact" />
      <SlotCharName name={character.name.ja} marks={growthMarks} />
    </div>
  );
}

/**
 * ニケ一覧の項目の見た目（絵の枠。名前は絵の下部に重ねる）。一覧の項目と、一覧から持ち上げた絵（ModernView）が使う。
 * overlay は絵の上に重ねるもの（配置中の ✓）
 */
export function TrayItemFace({
  character,
  growthMarks,
  collectionBadge,
  shape,
  overlay,
}: {
  character: CharacterIndexEntry;
  growthMarks: GrowthMarks | null;
  collectionBadge: Badge | null;
  shape: TrayShape;
  overlay?: ReactNode;
}) {
  return (
    <>
      <span className="char-tray-item-visual">
        <TrayVisual character={character} growthMarks={growthMarks} collectionBadge={collectionBadge} shape={shape} />
        {overlay}
      </span>
    </>
  );
}

export function CharacterTrayItem({
  character,
  isTaken,
  sameNikke = false,
  inOtherParty,
  otherPartySelectable = false,
  partyNumbers,
  isPending,
  growthMarks,
  collectionBadge,
  shape,
  onClick,
}: Props) {
  const unavailable = inOtherParty && !otherPartySelectable;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `tray-${character.resourceId}`,
    data: {
      type: 'tray-character',
      character,
    } satisfies ActiveDragData,
    // いまの編成にいるニケ（sameNikke のほか）と、ほかの編成で使っているニケは持ち上げられない
    disabled: (isTaken && !sameNikke) || inOtherParty || onClick === null,
  });
  // いまの編成にいるニケは、実機の部隊編成と同じく水色の枠と ✓ を重ねて示す（右上にいまの編成の P○ のバッジも出す）
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`char-tray-item ${isTaken ? 'char-tray-item-taken' : ''} ${unavailable ? 'char-tray-item-other-party' : ''} ${isDragging ? 'char-tray-item-dragging' : ''} ${isPending ? 'char-tray-item-pending' : ''}`}
      // いまの編成にいるニケのクリックは View が決める（モダンは外す、コックピットは選ぶ。sameNikke なら、どちらももう 1 体置く）。ドラッグはできない（useDraggable の disabled）が、
      // クリックはできるので aria-disabled は付けない（attributes が付けるものを打ち消す）。ほかの編成で使っているニケは、
      // otherPartySelectable でなければクリックしても何もしないので aria-disabled を付ける
      // スロットとの間を動くアニメーションが、このニケの絵を探す（ModernView の trayVisualAt）
      data-resource-id={character.resourceId}
      onClick={onClick ?? undefined}
      {...attributes}
      aria-disabled={unavailable || onClick === null || undefined}
      {...listeners}
    >
      <TrayItemContent
        character={character}
        isTaken={isTaken}
        partyNumbers={partyNumbers}
        growthMarks={growthMarks}
        collectionBadge={collectionBadge}
        shape={shape}
      />
    </button>
  );
}

/**
 * 一覧の項目の中身（絵と、配置中の ✓ と、編成の P○ のバッジ）。持ち上げている間は、ドラッグの状態（useDraggable）が動くたびに
 * どの項目も描き直されるので、memo で中身まで描き直さないようにする
 */
const TrayItemContent = memo(function TrayItemContent({
  character,
  isTaken,
  partyNumbers,
  growthMarks,
  collectionBadge,
  shape,
}: Omit<Props, 'isPending' | 'onClick' | 'inOtherParty' | 'otherPartySelectable' | 'sameNikke'>) {
  return (
    <TrayItemFace
      character={character}
      growthMarks={growthMarks}
      collectionBadge={collectionBadge}
      shape={shape}
      overlay={
        <>
          {isTaken && (
            // ✓ はバッジの絵（ui_check.svg）を型に、水色で塗る（縁取りの影は外側の箱に付ける。型で切ると縁取りも切れるので）
            <span className="char-tray-item-check" aria-hidden="true">
              <span className="mask-icon" style={maskIconStyle(checkIcon)} />
            </span>
          )}
          <PartyNumberBadges parties={partyNumbers} className="char-tray-item-parties" />
        </>
      }
    />
  );
});
