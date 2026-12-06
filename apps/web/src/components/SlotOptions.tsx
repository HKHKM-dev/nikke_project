// スロットの詳細設定（クラシックのポップアップとモダンの育成のモーダルで共通）。バーストしないと、想定 HP の欄
// （HP の割合の条件を持つ効果のあるスロットにだけ出す。calcView.ts の usesHpRatio。plan/design-ui-rebuild.md 5.2 節）と、
// 射撃条件の欄（カスタムの敵でだけ出す。plan/design-union-raid.md 10.2 節）
import type { Dispatch } from 'react';
import type { SlotCondition } from '@nikke/core';
import type { ManualConditionFields, SlotState, TeamAction } from '../team.ts';
import { IntInput } from './IntInput.tsx';

type Props = {
  slotIndex: number;
  slot: SlotState;
  usesHpRatio: boolean;
  /** 射撃条件の欄の出し方（team.ts の manualConditionFieldsOf。null は出さない） */
  manualCondition: ManualConditionFields;
  dispatch: Dispatch<TeamAction>;
};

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
        <label className="field">
          <span>想定 HP（%）</span>
          <IntInput
            value={Math.round(slot.hpRatio * 100)}
            min={1}
            max={100}
            onCommit={(n) => dispatch({ type: 'setHpRatio', index: slotIndex, hpRatio: n / 100 })}
          />
        </label>
      )}
      {manualCondition && (
        <div className="slot-condition">
          {manualCondition.hasCore && (
            <label className="field">
              <span>コア命中率（%）</span>
              <IntInput
                value={Math.round(slot.condition.coreHitRate * 100)}
                min={0}
                max={100}
                onCommit={(n) => setCondition({ coreHitRate: n / 100 })}
              />
            </label>
          )}
          <label className="field">
            <span>弾丸命中率（%）</span>
            <IntInput
              value={Math.round((slot.condition.hitRate ?? 1) * 100)}
              min={0}
              max={100}
              onCommit={(n) => setCondition({ hitRate: n / 100 })}
            />
          </label>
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
