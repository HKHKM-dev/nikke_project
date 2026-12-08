// 編成の切り替えボタン（parties.ts。ソロレイドは 01〜05、ユニオンレイドは 01〜03）。スロットの並びの上に置き、各ボタンの下にその編成の
// ダメージを小さく出す。ユニオンレイドでは、その下に編成の敵も出す
import type { MouseEvent, PointerEvent } from 'react';
import { formatDamage } from '../format.ts';
import { RAID_MODE_DEFS, partyLabel, partyNumber, type RaidMode } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import type { EnemyLabel } from '../team.ts';
import { PartyEnemyTag } from './PartyEnemyTag.tsx';

type Props = {
  mode: RaidMode;
  active: number;
  onSelect: (index: number) => void;
  /** 編成ごとのダメージ（partyTotals.ts）。編成の数だけある */
  totals: readonly PartyTotal[];
  /** 編成ごとの敵（敵が全編成で共通のモードは null） */
  enemies: readonly EnemyLabel[] | null;
};

/** 編成のダメージの欄（format.ts の formatDamage。出せない値は「—」）。エラーの文は読み上げにだけ渡す（名前を読ませるため role を付ける） */
export function PartyTabTotal({ total }: { total: PartyTotal | undefined }) {
  return (
    <span
      className="party-tab-total"
      data-computing={total?.computing ?? false}
      role={total?.error === undefined ? undefined : 'img'}
      aria-label={total?.error === undefined ? undefined : `計算できない: ${total.error}`}
    >
      {formatDamage(total?.total ?? null)}
    </span>
  );
}

export function PartyTabs({ mode, active, onSelect, totals, enemies }: Props) {
  return (
    <div
      className={enemies === null ? 'party-tabs' : 'party-tabs party-tabs-with-enemies'}
      role="group"
      aria-label={`${RAID_MODE_DEFS[mode].label}の編成`}
    >
      {totals.map((total, i) => {
        const enemy = enemies?.[i];
        return (
          <div className="party-tab-cell" key={i}>
            <PartyTabButton partyIndex={i} active={i === active} onClick={() => onSelect(i)} />
            <PartyTabTotal total={total} />
            {enemy && <PartyEnemyTag enemy={enemy} />}
          </div>
        );
      })}
    </div>
  );
}

/** 編成の番号のボタン 1 つ（ここの切り替えと、モダン UI の行の左の番号。PartyPreviewRow の PartyRowLabel） */
export function PartyTabButton({
  partyIndex,
  active,
  onClick,
  onPointerDown,
}: {
  partyIndex: number;
  active: boolean;
  onClick: (event: MouseEvent) => void;
  onPointerDown?: (event: PointerEvent) => void;
}) {
  return (
    <button
      type="button"
      className="toggle-button party-tab"
      aria-pressed={active}
      aria-label={partyLabel(partyIndex)}
      onClick={onClick}
      onPointerDown={onPointerDown}
    >
      {partyNumber(partyIndex)}
    </button>
  );
}
