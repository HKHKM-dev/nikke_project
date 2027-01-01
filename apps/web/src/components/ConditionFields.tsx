// 敵の詳細設定の「射撃条件を手で直す」（ボスとカスタムの敵）。直したい人だけが開く。武器種ごとの値で、目安の値も直した値も無い武器種は既定値
import type { SlotCondition, WeaponType } from '@nikke/core';
import type { Dispatch } from 'react';
import { DEFAULT_SLOT_CONDITION, WEAPON_TYPES, type TeamAction, type WeaponConditions } from '../team.ts';
import { IntInput } from './IntInput.tsx';

type Props = { conditions: WeaponConditions; hasCore: boolean; dispatch: Dispatch<TeamAction> };

export function ConditionFields({ conditions, hasCore, dispatch }: Props) {
  const set = (weaponType: WeaponType, patch: Partial<SlotCondition>) =>
    dispatch({
      type: 'setCondition',
      weaponType,
      condition: { ...DEFAULT_SLOT_CONDITION, ...conditions[weaponType], ...patch },
    });
  const percent = (type: WeaponType, label: string, ratio: number, key: 'coreHitRate' | 'hitRate') => (
    <label className="field">
      <span>{label}</span>
      <IntInput
        value={Math.round(ratio * 100)}
        min={0}
        max={100}
        aria-label={`${type} ${label}（%）`}
        onCommit={(n) => set(type, { [key]: n / 100 })}
      />
    </label>
  );
  return (
    <details className="condition-fields">
      <summary>射撃条件を手で直す（任意）</summary>
      <p className="hint">
        ボスを選ぶと、分かっている武器種にだけ目安の値が入ります。ほかの武器種は、コア命中率 100%・弾丸命中率
        100%・距離ボーナスありで計算します（実戦より高く出ます）。
      </p>
      {WEAPON_TYPES.map((type) => {
        const c = conditions[type] ?? DEFAULT_SLOT_CONDITION;
        return (
          <div key={type} className="condition-row">
            <strong>{type}</strong>
            {hasCore && percent(type, 'コア命中', c.coreHitRate, 'coreHitRate')}
            {percent(type, '弾丸命中', c.hitRate ?? 1, 'hitRate')}
            <label className="field checkbox">
              <input
                type="checkbox"
                aria-label={`${type} 距離ボーナス`}
                checked={c.distanceBonus}
                onChange={(e) => set(type, { distanceBonus: e.target.checked })}
              />
              <span>距離</span>
            </label>
          </div>
        );
      })}
    </details>
  );
}
