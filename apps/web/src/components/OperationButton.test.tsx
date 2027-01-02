// @vitest-environment happy-dom
// 手動の操作のボタン（OperationButton.tsx）: 使えるニケが操作キャラのときだけ出ること、選ぶ・消す・使っていない指定の表示
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { HoldChargeView, InputView } from '../inputView.ts';
import { OperationButton } from './OperationButton.tsx';

afterEach(cleanup);

const NIKKE = { resourceId: 143, name: 'ア' };

function show(holdCharge: HoldChargeView) {
  const dispatch = vi.fn();
  render(<OperationButton party={0} inputView={{ holdCharge } as InputView} dispatch={dispatch} />);
  const button = screen.queryByRole('button');
  if (button) fireEvent.click(button);
  return { dispatch, label: button?.textContent };
}

it('使えるニケが操作キャラでなく、指定も無ければ出さない', () => {
  expect(show({ nikke: null, on: false, unused: false }).label).toBeUndefined();
});

it.each([
  [false, '操作: オート', 143],
  [true, '操作: 指定あり', null],
])('チェックで指定を入れ替える（いまの指定 %s）', (on, text, resourceId) => {
  const { dispatch, label } = show({ nikke: NIKKE, on, unused: false });
  expect(label).toBe(text);
  fireEvent.click(screen.getByRole('checkbox', { name: /アのフルチャージを保つ/ }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'setHoldCharge', resourceId });
});

it('使っていない指定は知らせ、消せる', () => {
  const { dispatch, label } = show({ nikke: null, on: false, unused: true });
  expect(label).toBe('操作: オート');
  expect(screen.getByText(/使っていません/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '指定を消す' }));
  expect(dispatch).toHaveBeenCalledWith({ type: 'setHoldCharge', resourceId: null });
});
