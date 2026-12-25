// @vitest-environment happy-dom
// バーストの撃つ順の欄（BurstOrderButton.tsx）: 足す・消す・オートに戻すと、待った時間の表示
import type { CharacterData } from '@nikke/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { InputView } from '../inputView.ts';
import { BurstOrderButton } from './BurstOrderButton.tsx';

afterEach(cleanup);

const nikke = (resourceId: number, ja: string) => ({ resourceId, name: { ja } }) as CharacterData;
const A = nikke(1, 'ア');
const B = nikke(2, 'イ');

function open(order: CharacterData[], unused = false) {
  const dispatch = vi.fn();
  const inputView = { burstOrder: [{ step: 'Step2', candidates: [A, B], order, unused }] } as unknown as InputView;
  const burst = { fullBursts: 10, chainTimeouts: 1, orderWaitSeconds: 10.44 };
  const shown = {
    source: inputView,
    computed: { ok: true as const, result: { totalDamage: 1, slots: [], enemyNotes: [], burst } },
  };
  render(<BurstOrderButton party={0} inputView={inputView} shown={shown} dispatch={dispatch} />);
  fireEvent.click(screen.getByRole('button'));
  return (name: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name }));
    return dispatch.mock.lastCall?.[0];
  };
}

it('足す・消す・オートに戻す', () => {
  const press = open([A, B]);
  expect(press(/イを足す/)).toEqual({ type: 'setBurstOrder', step: 'Step2', order: [1, 2, 2] });
  expect(press(/1 番目のアを消す/)).toEqual({ type: 'setBurstOrder', step: 'Step2', order: [2] });
  expect(press(/オートに戻す/)).toEqual({ type: 'setBurstOrder', step: 'Step2', order: [] });
  expect(screen.getByRole('status').textContent).toBe('フルバースト 10 回・順番待ち 合計 10.4 秒・時間切れ 1 回');
});

it('使っていない指定は知らせ、足すと新しく作り直す', () => {
  const press = open([], true);
  expect(screen.getByText(/使っていません/)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('フルバースト 10 回・時間切れ 1 回');
  expect(press(/アを足す/)).toEqual({ type: 'setBurstOrder', step: 'Step2', order: [1] });
});
