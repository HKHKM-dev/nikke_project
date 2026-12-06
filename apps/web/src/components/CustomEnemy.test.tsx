// @vitest-environment happy-dom
// カスタムの敵の欄（敵情報の枠）と、スロットの詳細設定の射撃条件の欄（plan/design-union-raid.md 10.2 節）
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptySlot, initialTeamState, type ManualConditionFields, type SlotState, type TeamState } from '../team.ts';
import { SlotOptions } from './SlotOptions.tsx';
import { TeamSettingsForm } from './TeamSettingsForm.tsx';

afterEach(cleanup);

function form(over: Partial<Pick<TeamState, 'enemyKind' | 'enemy'>> = {}) {
  const team = { ...initialTeamState(), ...over };
  const dispatch = vi.fn();
  render(
    <TeamSettingsForm
      enemyKind={team.enemyKind}
      enemy={team.enemy}
      fixedSpec={team.fixedSpec}
      consoleInput={team.console}
      synchroLevel={team.synchroLevel}
      durationSeconds={team.durationSeconds}
      rangeJump={team.rangeJump}
      rosterCommon={null}
      dispatch={dispatch}
    />,
  );
  return dispatch;
}

describe('敵情報の枠のカスタムの敵', () => {
  it('射撃場の敵では、防御力とコアの欄を出さず、敵の選択で選び方を変える', () => {
    const dispatch = form();
    expect(screen.queryByLabelText('防御力')).toBeNull();
    expect(screen.queryByLabelText('コア')).toBeNull();
    fireEvent.change(screen.getByLabelText('敵'), { target: { value: 'custom' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'setEnemyKind', enemyKind: 'custom' });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.getByLabelText('ジャンプ移動')).toBeTruthy();
  });

  it('カスタムの敵では、防御力・属性・コアを変えてもほかの値を残し、ジャンプ移動の欄を出さない', () => {
    const enemy = { defence: 11607, element: 'Wind' as const, hasCore: true };
    const dispatch = form({ enemyKind: 'custom', enemy });
    fireEvent.change(screen.getByLabelText('防御力'), { target: { value: '12181' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, defence: 12181 } });
    fireEvent.change(screen.getByLabelText('コア'), { target: { value: 'no' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, hasCore: false } });
    fireEvent.change(screen.getByLabelText('属性'), { target: { value: '' } });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'setEnemy', enemy: { ...enemy, element: null } });
    fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
    expect(screen.getByLabelText('戦闘時間（秒）')).toBeTruthy();
    expect(screen.queryByLabelText('ジャンプ移動')).toBeNull();
  });
});

describe('スロットの詳細設定の射撃条件', () => {
  function options(manualCondition: ManualConditionFields, slot: SlotState = emptySlot()) {
    const dispatch = vi.fn();
    render(
      <SlotOptions
        slotIndex={1}
        slot={slot}
        usesHpRatio={false}
        manualCondition={manualCondition}
        dispatch={dispatch}
      />,
    );
    return dispatch;
  }

  it('射撃場の敵では出さない', () => {
    options(null);
    expect(screen.queryByLabelText('コア命中率（%）')).toBeNull();
    expect(screen.queryByLabelText('弾丸命中率（%）')).toBeNull();
    expect(screen.queryByLabelText('距離ボーナス')).toBeNull();
  });

  it('カスタムの敵では、スロットの射撃条件を出して書き換える', () => {
    const slot = { ...emptySlot(), condition: { coreHitRate: 0.3, distanceBonus: true } };
    const dispatch = options({ hasCore: true }, slot);
    expect(screen.getByLabelText<HTMLInputElement>('コア命中率（%）').value).toBe('30');
    // 弾丸命中率の欠落は 100%
    expect(screen.getByLabelText<HTMLInputElement>('弾丸命中率（%）').value).toBe('100');
    fireEvent.change(screen.getByLabelText('コア命中率（%）'), { target: { value: '10' } });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.1, distanceBonus: true },
    });
    fireEvent.change(screen.getByLabelText('弾丸命中率（%）'), { target: { value: '80' } });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.3, distanceBonus: true, hitRate: 0.8 },
    });
    fireEvent.click(screen.getByLabelText('距離ボーナス'));
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'setSlotCondition',
      index: 1,
      condition: { coreHitRate: 0.3, distanceBonus: false },
    });
  });

  it('コアの無い敵では、コア命中率の欄を出さない', () => {
    options({ hasCore: false });
    expect(screen.queryByLabelText('コア命中率（%）')).toBeNull();
    expect(screen.getByLabelText('弾丸命中率（%）')).toBeTruthy();
  });
});
