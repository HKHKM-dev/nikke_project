// ニケを選んで足す選択欄と、選んだニケの一覧（外すボタンつき）。設定の「候補から除くニケ」（OptimalPartySettings.tsx）と、
// 「全部の編成を組む」の「必ず入れるニケ」（PartyBuildPanel.tsx）が使う
import type { CharacterIndexEntry } from '@nikke/core';

type Props = {
  /** 欄の名前（選択欄と一覧の名前にする） */
  label: string;
  /** 選んだニケ（この順に出す） */
  ids: readonly number[];
  /** 足せるニケ（選んだニケは、出さない） */
  choices: readonly CharacterIndexEntry[];
  nameOf: (id: number) => string;
  onAdd: (id: number) => void;
  onRemove: (id: number) => void;
  /** 変えられない間（足す・外すを止める） */
  disabled?: boolean;
};

export function NikkePickList({ label, ids, choices, nameOf, onAdd, onRemove, disabled = false }: Props) {
  return (
    <div className="optimal-excluded">
      <label className="popover-option">
        <span>{label}</span>
        <select
          value=""
          disabled={disabled}
          onChange={(e) => {
            if (e.currentTarget.value !== '') onAdd(Number(e.currentTarget.value));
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
              <span>{nameOf(id)}</span>
              <button
                type="button"
                className="optimal-excluded-remove"
                aria-label={`${nameOf(id)}を、${label}から外す`}
                disabled={disabled}
                onClick={() => onRemove(id)}
              >
                外す
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
