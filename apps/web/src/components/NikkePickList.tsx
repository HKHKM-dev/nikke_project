// ニケを選んで足す選択欄と、選んだニケの一覧（外すボタンつき）。設定の「候補から除くニケ」（OptimalPartySettings.tsx）と、
// 「全部の編成を組む」の「必ず入れるニケ」（PartyBuildPanel.tsx）が使う
import type { CharacterIndexEntry } from '@nikke/core';
import { memo } from 'react';
import { InertButton } from './InertButton.tsx';
import { inertControlProps } from './inertControl.ts';
import { nikkeLabel } from '../optimalParty.ts';

type Props = {
  /** 欄の名前（選択欄と一覧の名前にする） */
  label: string;
  /** 選んだニケ（この順に出す） */
  ids: readonly number[];
  /** 足せるニケ（選んだニケは、出さない） */
  choices: readonly CharacterIndexEntry[];
  /** ニケの一覧（選んだニケの名前を引く） */
  index: readonly CharacterIndexEntry[];
  onAdd: (id: number) => void;
  onRemove: (id: number) => void;
  /** 変えられない間（足す・外すを止める） */
  disabled?: boolean;
};

/** 引数が同じ間は、描き直さない（探索の進み具合のたびに、選択欄の全部を作り直さない） */
export const NikkePickList = memo(function NikkePickList({
  label,
  ids,
  choices,
  index,
  onAdd,
  onRemove,
  disabled = false,
}: Props) {
  return (
    <div className="optimal-excluded">
      <label className="popover-option">
        <span>{label}</span>
        <select
          value=""
          {...inertControlProps(disabled)}
          onChange={(e) => {
            if (!disabled && e.currentTarget.value !== '') onAdd(Number(e.currentTarget.value));
          }}
        >
          <option value="">ニケを足す…</option>
          {choices
            .filter((c) => !ids.includes(c.resourceId))
            .map((c) => (
              <option key={c.resourceId} value={c.resourceId}>
                {c.name.ja}
              </option>
            ))}
        </select>
      </label>
      {ids.length > 0 && (
        <ul className="optimal-excluded-list" aria-label={label}>
          {ids.map((id) => (
            <li key={id} className="optimal-excluded-item">
              <span>{nikkeLabel(index, id)}</span>
              <InertButton
                className="optimal-excluded-remove"
                label={`${nikkeLabel(index, id)}を、${label}から外す`}
                enabled={!disabled}
                onPress={() => onRemove(id)}
              >
                外す
              </InertButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
