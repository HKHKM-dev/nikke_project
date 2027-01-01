// @vitest-environment happy-dom
// 隔離して回す: ボタンが useCharacterCache.ts などまで読むので、隔離しないと、後のファイルの vi.mock が効かない
// バーストの撃つ順の欄（BurstOrderButton.tsx）: 足す・消す・オートに戻すと、待った時間の表示。自動で探す欄（BurstOrderSearch.tsx）:
// 押したときだけ入れること、見つからないとき、編成が変わったとき
import type { CharacterData, TeamInput } from '@nikke/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker } from '../__tests__/fakeWorker.ts';
import { resetOptimalPartyWorkers } from '../batchWorkers.ts';
import { clearOrderSearch } from '../burstOrderStore.ts';
import type { Shown } from '../compute.ts';
import type { InputView } from '../inputView.ts';
import * as buildStore from '../partySearch/buildStore.ts';
import { BurstOrderButton } from './BurstOrderButton.tsx';
import { orderText } from './BurstOrderSearch.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearOrderSearch();
  resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

const nikke = (resourceId: number, ja: string) => ({ resourceId, name: { ja } }) as CharacterData;
const A = nikke(1, 'ア');
const B = nikke(2, 'イ');
const C = nikke(3, 'ウ');

function open(order: CharacterData[], unused = false) {
  const dispatch = vi.fn();
  const inputView = { burstOrder: [{ step: 'Step2', candidates: [A, B], order, unused }] } as unknown as InputView;
  const burst = {
    fullBursts: 10,
    chainTimeouts: 1,
    orderWaitSeconds: 10.44,
    fired: { Step1: [], Step2: [], Step3: [] },
  };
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

/** 自動で探す欄を開く。枠 0・1 が ア・イ。rate: イを撃った回の割合 → 総ダメージ */
async function search(rate: (share: number) => number) {
  installFakeWorker();
  const viewOf = (durationSeconds: number) =>
    ({
      slots: [{ character: A }, { character: B }],
      burstOrder: [{ step: 'Step2', candidates: [A, B], order: [A], unused: false }],
      input: { slots: [], enemy: {}, durationSeconds, burstOrder: { Step2: [0] } } as unknown as TeamInput,
    }) as unknown as InputView;
  const dispatch = vi.fn();
  const button = (inputView: InputView) => (
    <BurstOrderButton
      party={0}
      inputView={inputView}
      shown={{ source: inputView, computed: { ok: true, result: { totalDamage: 1, slots: [], enemyNotes: [] } } }}
      dispatch={dispatch}
    />
  );
  const { rerender } = render(button(viewOf(180)));
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button', { name: 'いちばん高い順を探す' }));
  const answered = new Set<unknown>();
  await act(async () => {
    for (let idle = 0; idle < 20; idle++) {
      for (const worker of FakeWorker.instances)
        for (const request of worker.posted.filter((r) => !answered.has(r))) {
          answered.add(request);
          idle = 0;
          const seq = request.input.burstOrder?.Step2 ?? [0, 1];
          const fired = Array.from({ length: 4 }, (_, i) => seq[i % seq.length]!);
          const burst = {
            fullBursts: 4,
            chainTimeouts: 0,
            orderWaitSeconds: 0,
            fired: { Step1: [], Step2: fired, Step3: [] },
          };
          const totalDamage = rate(fired.filter((s) => s === 1).length / 4);
          worker.reply({ ok: true, result: { totalDamage, slots: [], enemyNotes: [], burst } }, request);
        }
      await Promise.resolve();
    }
  });
  /** 枠 1 のイを外しても、同じ段に撃てるニケが 2 人残る編成 */
  const removed = {
    ...viewOf(180),
    slots: [{ character: A }, { character: undefined }, { character: C }],
    burstOrder: [{ step: 'Step2', candidates: [A, C], order: [], unused: false }],
    input: { slots: [null], enemy: {}, durationSeconds: 180 },
  } as unknown as InputView;
  return { dispatch, change: () => rerender(button(viewOf(90))), remove: () => rerender(button(removed)) };
}

it('見つけた順は、押したときだけ入れる', async () => {
  const { dispatch } = await search((share) => 100 + 100 * share);
  // 短いくり返しと同じ順なので、1 つだけ出す
  expect(screen.getAllByRole('region')).toHaveLength(1);
  expect(screen.getByRole('region', { name: 'いちばん高い順' }).textContent).toContain('オートより +33.33%');
  expect(screen.getByText(/始めた時の指定は、オートより −33.33%/)).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'いちばん高い順を入れる' }));
  expect(dispatch.mock.calls).toEqual([[{ type: 'setBurstOrder', step: 'Step2', order: [2] }]]);
});

it('オートがいちばん高ければ、そう出して、入れるボタンを出さない', async () => {
  const { dispatch } = await search((share) => (share === 0.5 ? 100 : 90));
  expect(screen.getByText(/オートより高い順は見つかりませんでした/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /を入れる/ })).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

it('編成や設定が変わったら、結果を消す', async () => {
  const { change } = await search((share) => 100 + share);
  expect(screen.getByRole('button', { name: 'いちばん高い順を入れる' })).toBeTruthy();
  change();
  expect(screen.queryByRole('button', { name: /を入れる/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'いちばん高い順を探す' })).toBeTruthy();
});

it('結果に入っているニケを外しても落ちず、結果を消す', async () => {
  const { remove } = await search((share) => 100 + share);
  // 結果の順を新しい編成で描くと、枠 1 のニケが無くて落ちる
  remove();
  expect(screen.queryByRole('region')).toBeNull();
});

it('いまの編成の結果が出るまでと、最適編成計算の間は、探し始められない', () => {
  const inputView = {
    burstOrder: [{ step: 'Step2', candidates: [A, B], order: [], unused: false }],
  } as unknown as InputView;
  const ok = { ok: true as const, result: { totalDamage: 1, slots: [], enemyNotes: [] } };
  const button = (shown: Shown<InputView> | null) => (
    <BurstOrderButton party={0} inputView={inputView} shown={shown} dispatch={vi.fn()} />
  );
  const { rerender } = render(button(null));
  fireEvent.click(screen.getByRole('button'));
  const disabled = () => screen.getByRole<HTMLButtonElement>('button', { name: 'いちばん高い順を探す' }).disabled;
  expect(disabled()).toBe(true);
  rerender(button({ source: { ...inputView }, computed: ok }));
  expect(disabled()).toBe(true);
  rerender(button({ source: inputView, computed: { ok: false, error: 'だめ' } }));
  expect(disabled()).toBe(true);
  rerender(button({ source: inputView, computed: ok }));
  expect(disabled()).toBe(false);

  vi.spyOn(buildStore, 'usePartyBuild').mockReturnValue({ kind: 'running', adopt: null, step: 1, evaluated: 0 });
  cleanup();
  render(button({ source: inputView, computed: ok }));
  fireEvent.click(screen.getByRole('button'));
  expect(disabled()).toBe(true);
});

it('順の書き方', () => {
  expect(orderText(['ア'])).toBe('アだけ');
  expect(orderText(['ア', 'ア', 'ア', 'ア', 'ア'])).toBe('アだけ');
  expect(orderText(['ア', 'ア', 'イ'])).toBe('くり返し: ア → ア → イ');
  expect(orderText(['ア', 'ア', 'イ', 'ア', 'ア', 'イ'])).toBe('イは 3・6 回目、ほかはア（6 回でひと回り）');
});
