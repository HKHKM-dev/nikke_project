// @vitest-environment happy-dom
// 画面（App.tsx）が 1 度読めなかったデータ（スキル定義・その一覧・キャラのデータ）を、「最適編成計算」が読み直したら、画面の計算にも入れること。
// 探索は、読み直した後の値を「いまの合計」にして始めること
import { characterDataPath, skillDefinitionPath, type TeamInput } from '@nikke/core';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { coreDataFetch } from './__tests__/coreData.ts';
import { installFakeWorker, liveWorkers } from './__tests__/fakeWorker.ts';
import type * as AppModule from './App.tsx';
import type { PartyBuildStart } from './partySearch/buildStore.ts';

const startPartyBuild = vi.hoisted(() => vi.fn<(start: PartyBuildStart) => void>());
vi.mock('./partySearch/buildStore.ts', async (original) => ({ ...(await original<object>()), startPartyBuild }));

const ANIS = 12;
configure({ asyncUtilTimeout: 10_000 });

const dataFetch = coreDataFetch(import.meta.env.BASE_URL);
let App: typeof AppModule.App;
/** 1 回目に読めないファイル */
let broken = '';
/** broken を読んだ回数 */
let tries = 0;
/** 2 回目の読み込みを、ほかのニケより後に済ませる */
let answer: () => void;
/** 答えていない読み込みの数 */
let pending = 0;

beforeEach(async () => {
  // 読んだデータの表と押した状態はページに 1 つなので、テストごとに読み直す
  vi.resetModules();
  ({ App } = await import('./App.tsx'));
  tries = 0;
  startPartyBuild.mockClear();
  localStorage.clear();
  installFakeWorker();
  const gate = new Promise<void>((resolve) => (answer = resolve));
  vi.stubGlobal('fetch', async (url: string) => {
    pending++;
    try {
      if (url.endsWith(broken)) {
        tries++;
        if (tries === 1) return new Response('', { status: 500 });
        await gate;
      }
      return await dataFetch(url);
    } finally {
      pending--;
    }
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const totalOf = (input: TeamInput) =>
  input.slots.some((s) => s?.skills?.definition?.resourceId === ANIS) ? 1000 : 100;
/** 計算の Worker に、まだ答えていない要求があれば答える（スキル定義があれば 1000、無ければ 100） */
const answered = new Set<unknown>();
const reply = () =>
  act(() => {
    for (const w of liveWorkers())
      if (w.last && !answered.has(w.last)) {
        answered.add(w.last);
        w.reply({ ok: true, result: { totalDamage: totalOf(w.last.input), slots: [], enemyNotes: [] } });
      }
  });

it.each([
  ['スキル定義', skillDefinitionPath(ANIS)],
  ['スキル定義の一覧', 'skills/support.json'],
  ['キャラのデータ', characterDataPath(ANIS)],
])('画面が読めなかった%sを、最適編成計算が読み直したら、その値で計算してから探索を始める', async (_, path) => {
  broken = path;
  render(<App />);
  const list = await screen.findByRole('group', { name: 'ニケ' });
  fireEvent.click(within(list).getByText(/^アニス(（未）)?$/));
  await waitFor(() => {
    reply();
    expect(tries).toBe(1);
    expect(screen.getAllByText('100').length).toBeGreaterThan(0);
  });
  fireEvent.click(screen.getByRole('button', { name: '最適編成計算' }));
  await waitFor(() => expect(tries).toBe(2));
  // ほかの候補を読み終えるまで待つ
  await waitFor(() => expect(pending).toBe(1));
  answer();
  await waitFor(() => {
    reply();
    expect(startPartyBuild).toHaveBeenCalled();
  });
  expect(startPartyBuild.mock.calls[0]![0].currentTotals[0]).toBe(1000);
});
