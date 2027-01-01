// スロットの詳細設定（クラシックとコックピットの育成の欄と、モダンの育成のモーダルで共通）。バーストしないと、想定 HP の欄
// （HP の割合の条件を持つ効果のあるスロットにだけ出す。inputView.ts の usesHpRatio。plan/design-ui-rebuild.md 5.2 節）
import type { Dispatch } from 'react';
import type { SlotState, TeamAction } from '../team.ts';
import { IntInput } from './IntInput.tsx';

type Props = {
  slotIndex: number;
  slot: SlotState;
  usesHpRatio: boolean;
  hideNoBurst?: boolean;
  dispatch: Dispatch<TeamAction>;
};

/** 割合（0..1）を % の整数で入れる欄 */
function PercentField({
  label,
  ratio,
  min,
  onCommit,
}: {
  label: string;
  ratio: number;
  /** 下限（%） */
  min: number;
  onCommit: (ratio: number) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <IntInput value={Math.round(ratio * 100)} min={min} max={100} onCommit={(n) => onCommit(n / 100)} />
    </label>
  );
}

export function SlotOptions({ slotIndex, slot, usesHpRatio, hideNoBurst = false, dispatch }: Props) {
  return (
    <>
      {!hideNoBurst && (
        <div className="slot-toggles">
          <button
            type="button"
            className="toggle-button"
            aria-pressed={slot.noBurst}
            onClick={() => dispatch({ type: 'setNoBurst', index: slotIndex, noBurst: !slot.noBurst })}
          >
            バーストしない
          </button>
        </div>
      )}
      {usesHpRatio && (
        <PercentField
          label="想定 HP（%）"
          ratio={slot.hpRatio}
          min={1}
          onCommit={(hpRatio) => dispatch({ type: 'setHpRatio', index: slotIndex, hpRatio })}
        />
      )}
    </>
  );
}
