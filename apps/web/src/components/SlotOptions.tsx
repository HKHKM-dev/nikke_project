// スロットの詳細設定（クラシックとコックピットの育成の欄と、モダンの育成のモーダルで共通）。バーストしないと、想定 HP の欄
// （HP の割合の条件を持つ効果のあるスロットにだけ出す。inputView.ts の usesHpRatio。plan/design-ui-rebuild.md 5.2 節）と、
// 射撃条件の欄（ボスとカスタムの敵で出す。plan/design-union-raid.md 10.2 節）
import type { Dispatch } from 'react';
import type { SlotCondition } from '@nikke/core';
import type { ManualConditionFields, SlotState, TeamAction } from '../team.ts';
import { IntInput } from './IntInput.tsx';

type Props = {
  slotIndex: number;
  slot: SlotState;
  usesHpRatio: boolean;
  /** 射撃条件の欄の出し方（team.ts の ResolvedEnemy.manualCondition。null は出さない） */
  manualCondition: ManualConditionFields;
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

export function SlotOptions({ slotIndex, slot, usesHpRatio, manualCondition, dispatch }: Props) {
  const setCondition = (patch: Partial<SlotCondition>) =>
    dispatch({ type: 'setSlotCondition', index: slotIndex, condition: { ...slot.condition, ...patch } });
  return (
    <>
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
      {usesHpRatio && (
        <PercentField
          label="想定 HP（%）"
          ratio={slot.hpRatio}
          min={1}
          onCommit={(hpRatio) => dispatch({ type: 'setHpRatio', index: slotIndex, hpRatio })}
        />
      )}
      {manualCondition && (
        <div className="slot-condition">
          {manualCondition.hasCore && (
            <PercentField
              label="コア命中率（%）"
              ratio={slot.condition.coreHitRate}
              min={0}
              onCommit={(coreHitRate) => setCondition({ coreHitRate })}
            />
          )}
          <PercentField
            label="弾丸命中率（%）"
            ratio={slot.condition.hitRate ?? 1}
            min={0}
            onCommit={(hitRate) => setCondition({ hitRate })}
          />
          <label className="field checkbox">
            <input
              type="checkbox"
              checked={slot.condition.distanceBonus}
              onChange={(e) => setCondition({ distanceBonus: e.target.checked })}
            />
            <span>距離ボーナス</span>
          </label>
        </div>
      )}
    </>
  );
}
