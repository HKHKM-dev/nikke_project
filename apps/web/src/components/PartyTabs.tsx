// 編成の番号のボタンと、編成のダメージの欄（3 つの表示モードの編成の行が使う）
import type { MouseEvent, PointerEvent } from 'react';
import { formatDamage } from '../format.ts';
import { partyLabel, partyNumber } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';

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

/** 編成の番号のボタン 1 つ（モダン UI の PartyPreviewRow の PartyRowLabel と、コックピットの行） */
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
