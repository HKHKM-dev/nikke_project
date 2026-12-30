// クラシックの表（plan/design-classic-layout.md 4.1 節）: 1 行が 1 編成。左端の番号と合計は表示だけ（灰色の地）、
// マスは押すと選ぶボタン（白い面）で、一覧・ほかのマスとの間でドラッグできる
import type { CharacterIndexEntry, Element } from '@nikke/core';
import { formatDamage } from '../../format.ts';
import { partyLabel, partyNumber, type PartySlotRef } from '../../parties.ts';
import type { PartyTotal } from '../../partyTotals.ts';
import { BURST_STEP_LABEL } from '../../skillLabels.ts';
import type { EnemyLabel, TeamState } from '../../team.ts';
import { useDropAndDrag } from '../modern/useDropAndDrag.ts';
import { PartyEnemyTag } from '../PartyEnemyTag.tsx';
import { PartyTabTotal } from '../PartyTabs.tsx';
import { NikkeName } from './NikkeName.tsx';

/** バースト段階の短い表記（全段階のニケは「全」） */
export const STEP_TEXT = { ...BURST_STEP_LABEL, AllStep: '全' } as const;
/** 属性の 1 文字の表記 */
const ELEMENT_TEXT: Record<Element, string> = { Fire: '火', Wind: '風', Iron: '鉄', Electronic: '電', Water: '水' };

type Props = {
  /** 編成の中身（番号の順。parties.ts の allPartyTeams） */
  teams: readonly TeamState[];
  active: number;
  /** 選んでいる編成の、選んでいるスロット */
  selected: number;
  characters: ReadonlyMap<number, CharacterIndexEntry>;
  totals: readonly PartyTotal[];
  enemies: readonly EnemyLabel[] | null;
  onPress: (slot: PartySlotRef) => void;
};

export function PartyBoard({ teams, active, selected, characters, totals, enemies, onPress }: Props) {
  return (
    <section className="classic-board" aria-label="編成">
      {teams.map((team, party) => {
        const total = totals[party];
        const enemy = enemies?.[party];
        return (
          <div
            key={party}
            className={`classic-row ${party === active ? 'classic-row-active' : ''}`}
            role="group"
            aria-label={partyLabel(party)}
          >
            <div className="classic-row-head">
              <strong className="classic-row-name">編成 {partyNumber(party)}</strong>
              {enemy && <PartyEnemyTag enemy={enemy} />}
              <PartyTabTotal total={total} />
            </div>
            {team.slots.map((slot, index) => {
              const character = slot.resourceId === null ? undefined : characters.get(slot.resourceId);
              // 計算中は前の結果が残るので、いまのニケの結果のときだけ出す
              const result = total?.slots?.[index];
              return (
                <Cell
                  key={index}
                  party={party}
                  index={index}
                  character={character}
                  controlled={team.controlledSlot === index}
                  noBurst={slot.noBurst}
                  damage={result && result.resourceId === slot.resourceId ? result.totalDamage : null}
                  computing={total?.computing ?? false}
                  selected={party === active && index === selected}
                  onPress={() => onPress({ party, index })}
                />
              );
            })}
          </div>
        );
      })}
    </section>
  );
}

function Cell({
  party,
  index,
  character,
  controlled,
  noBurst,
  damage,
  computing,
  selected,
  onPress,
}: {
  party: number;
  index: number;
  character: CharacterIndexEntry | undefined;
  controlled: boolean;
  noBurst: boolean;
  damage: number | null;
  computing: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const { setNodeRef, isOver, isDragging, listeners } = useDropAndDrag(
    { id: `slot-drop-${party}-${index}`, data: { type: 'party-slot', partyIndex: party, slotIndex: index } },
    {
      id: `slot-drag-${party}-${index}`,
      data: { type: 'party-character', partyIndex: party, slotIndex: index, character },
      disabled: !character,
    },
    () => true,
  );
  const state = isDragging ? 'classic-dragging' : isOver ? 'classic-cell-over' : '';
  const label = `${partyLabel(party)} スロット ${index + 1}`;
  if (character === undefined) {
    return (
      <button
        ref={setNodeRef}
        type="button"
        className={`classic-cell classic-cell-empty ${state}`}
        aria-pressed={selected}
        aria-label={`${label} 空き`}
        onClick={onPress}
      >
        <span className="classic-cell-name">S{index + 1} 空き</span>
        <span className="classic-cell-foot">一覧から選んで配置</span>
      </button>
    );
  }
  const traits = `${STEP_TEXT[character.burstStep]} ${ELEMENT_TEXT[character.element]}${noBurst ? '・バーストしない' : ''}`;
  const damageText = formatDamage(damage);
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={`classic-cell ${state}`}
      {...listeners}
      aria-pressed={selected}
      aria-label={`${label} ${character.name.ja} ${traits}${controlled ? ' 操作キャラ' : ''} ダメージ ${damageText}`}
      onClick={onPress}
    >
      <span className="classic-cell-name">
        {controlled && <span className="classic-cell-controlled">操</span>}
        <NikkeName name={character.name.ja} />
      </span>
      <span className="classic-cell-foot">
        <span>{traits}</span>
        <b data-computing={computing}>{damageText}</b>
      </span>
    </button>
  );
}
