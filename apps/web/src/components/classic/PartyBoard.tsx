// クラシックの表（plan/design-classic-layout.md 4.1 節）: 1 行が 1 編成。左端の番号と合計は表示だけ（灰色の地）、
// マスは押すと選ぶボタン（白い面）
import type { CharacterIndexEntry } from '@nikke/core';
import { formatDamage } from '../../format.ts';
import { partyLabel, partyNumber, type PartySlotRef } from '../../parties.ts';
import type { PartyTotal } from '../../partyTotals.ts';
import { BURST_STEP_LABEL } from '../../skillLabels.ts';
import type { EnemyLabel, TeamState } from '../../team.ts';
import { PartyEnemyTag } from '../PartyEnemyTag.tsx';
import { PartyTabTotal } from '../PartyTabs.tsx';
import { NikkeName } from './NikkeName.tsx';

/** バースト段階の短い表記（全段階のニケは「全」） */
export const STEP_TEXT = { ...BURST_STEP_LABEL, AllStep: '全' } as const;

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
                  label={`${partyLabel(party)} スロット ${index + 1}`}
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
  label,
  index,
  character,
  controlled,
  noBurst,
  damage,
  computing,
  selected,
  onPress,
}: {
  label: string;
  index: number;
  character: CharacterIndexEntry | undefined;
  controlled: boolean;
  noBurst: boolean;
  damage: number | null;
  computing: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  if (character === undefined) {
    return (
      <button
        type="button"
        className="classic-cell classic-cell-empty"
        aria-pressed={selected}
        aria-label={`${label} 空き`}
        onClick={onPress}
      >
        <span className="classic-cell-name">S{index + 1} 空き</span>
        <span className="classic-cell-foot">一覧から選んで配置</span>
      </button>
    );
  }
  const step = `B${STEP_TEXT[character.burstStep]}${noBurst ? '・バーストしない' : ''}`;
  const damageText = formatDamage(damage);
  return (
    <button
      type="button"
      className="classic-cell"
      aria-pressed={selected}
      aria-label={`${label} ${character.name.ja} ${step}${controlled ? ' 操作キャラ' : ''} ダメージ ${damageText}`}
      onClick={onPress}
    >
      <span className="classic-cell-name">
        {controlled && <span className="classic-cell-controlled">操</span>}
        <NikkeName name={character.name.ja} />
      </span>
      <span className="classic-cell-foot">
        <span>{step}</span>
        <b data-computing={computing}>{damageText}</b>
      </span>
    </button>
  );
}
