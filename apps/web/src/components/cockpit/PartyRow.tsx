// コックピットの編成の行（番号・バーストの段階・顔 5 枚・ダメージの棒と値）。選んでいる編成の顔は、押すと舞台のスロットを選ぶ
// （ドラッグは舞台で受ける）。ほかの編成の顔は、押すとその編成を選び、ドラッグでニケを出し入れできる
import { TEAM_SIZE, type BurstStepKey, type CharacterIndexEntry } from '@nikke/core';
import { partyLabel } from '../../parties.ts';
import type { PartyTotal } from '../../partyTotals.ts';
import type { EnemyLabel } from '../../team.ts';
import { PartyEnemyTag } from '../PartyEnemyTag.tsx';
import { PartyTabButton, PartyTabTotal } from '../PartyTabs.tsx';
import { CharacterVisual } from '../modern/CharacterVisual.tsx';
import { useDropAndDrag } from '../modern/useDropAndDrag.ts';
import { BurstPips } from './BurstPips.tsx';

type Props = {
  partyIndex: number;
  active: boolean;
  /** スロットの順のニケ（空は undefined） */
  members: readonly (CharacterIndexEntry | undefined)[];
  missing: readonly BurstStepKey[] | null;
  total: PartyTotal | undefined;
  /** 棒の長さの基準（いちばん大きい編成のダメージ） */
  maxTotal: number;
  enemy: EnemyLabel | undefined;
  onSelectParty: () => void;
  onSelectSlot: (index: number) => void;
};

export function PartyRow(props: Props) {
  const { partyIndex, active, members, missing, total, maxTotal, enemy, onSelectParty, onSelectSlot } = props;
  const slots = Array.from({ length: TEAM_SIZE }, (_, i) => members[i]);
  return (
    <div className={`cockpit-row ${active ? 'cockpit-row-active' : ''}`}>
      <PartyNumber partyIndex={partyIndex} active={active} onSelect={onSelectParty} />
      <BurstPips missing={missing} />
      {active ? (
        <div className="cockpit-faces">
          {slots.map((character, i) => (
            <button
              key={i}
              type="button"
              className="cockpit-face"
              aria-label={`スロット ${i + 1}（${character?.name.ja ?? '空き'}）を選ぶ`}
              onClick={() => onSelectSlot(i)}
            >
              <Face character={character} />
            </button>
          ))}
        </div>
      ) : (
        <button
          type="button"
          className="cockpit-faces"
          aria-label={`${partyLabel(partyIndex)}を選ぶ`}
          onClick={onSelectParty}
        >
          {slots.map((character, i) => (
            <OtherPartyFace key={i} partyIndex={partyIndex} slotIndex={i} character={character} />
          ))}
        </button>
      )}
      <DamageBar ratio={maxTotal > 0 ? (total?.total ?? 0) / maxTotal : 0} />
      <div className="cockpit-row-total">
        <PartyTabTotal total={total} />
        {enemy && <PartyEnemyTag enemy={enemy} elementBadge />}
      </div>
    </div>
  );
}

const Face = ({ character }: { character: CharacterIndexEntry | undefined }) =>
  character ? <CharacterVisual character={character} size="compact" badges={false} /> : null;

/** ダメージの棒（値は横の文字で読めるので、読み上げない） */
export function DamageBar({ ratio }: { ratio: number }) {
  return (
    <span className="cockpit-bar" aria-hidden="true">
      <span style={{ width: `${ratio * 100}%` }} />
    </span>
  );
}

/** 編成の番号。別の番号に落とすと、2 つの編成の中身を入れ替える */
function PartyNumber({ partyIndex, active, onSelect }: { partyIndex: number; active: boolean; onSelect: () => void }) {
  const { setNodeRef, isOver, isDragging, listeners } = useDropAndDrag(
    { id: `party-label-drop-${partyIndex}`, data: { type: 'party-label', partyIndex } },
    { id: `party-label-drag-${partyIndex}`, data: { type: 'party-label', partyIndex } },
    (type) => type === 'party-label',
  );
  return (
    <div
      ref={setNodeRef}
      className={`cockpit-row-number ${isOver ? 'cockpit-drop-over' : ''} ${isDragging ? 'cockpit-dragging' : ''}`}
      {...listeners}
    >
      <PartyTabButton partyIndex={partyIndex} active={active} onClick={onSelect} />
    </div>
  );
}

function OtherPartyFace({
  partyIndex,
  slotIndex,
  character,
}: {
  partyIndex: number;
  slotIndex: number;
  character: CharacterIndexEntry | undefined;
}) {
  const { setNodeRef, isOver, isDragging, listeners } = useDropAndDrag(
    { id: `party-${partyIndex}-slot-${slotIndex}`, data: { type: 'party-slot', partyIndex, slotIndex } },
    {
      id: `party-${partyIndex}-drag-${slotIndex}`,
      data: { type: 'party-character', partyIndex, slotIndex, character },
      disabled: !character,
    },
    (type) => type !== 'party-label' && type !== 'controller',
  );
  return (
    <div
      ref={setNodeRef}
      className={`cockpit-face ${isOver ? 'cockpit-drop-over' : ''} ${isDragging ? 'cockpit-dragging' : ''}`}
      {...listeners}
    >
      <Face character={character} />
    </div>
  );
}
