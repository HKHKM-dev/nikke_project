// @vitest-environment happy-dom
// コックピット表示（CockpitView.tsx）を App ごと動かす: 一覧から置いたスロットを選ぶ・選んでいる編成のバーストの段階・打ちかけの値・編成の保存・宝物のバッジ
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { installFakeWorker } from '../__tests__/fakeWorker.ts';
import { App } from '../App.tsx';
import { treasureOptionValue } from '../collectionChoice.ts';
import { UI_MODE_STORAGE_KEY } from '../uiMode.ts';

// App ごと描くので、ほかのテストと並んで走ると、データを読み終えるまでが既定の 1 秒を超えうる
configure({ asyncUtilTimeout: 5000 });

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem(UI_MODE_STORAGE_KEY, 'cockpit');
  installFakeWorker();
  vi.stubGlobal('fetch', coreDataFetch(import.meta.env.BASE_URL));
  render(<App />);
  await screen.findByRole('region', { name: '育成' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const stage = () => screen.getByRole('region', { name: '部隊01' });
const slot = (n: number) => within(stage()).getByRole('button', { name: new RegExp(`^スロット ${n}`) });
const pick = (name: string) => {
  const list = document.querySelector<HTMLElement>('.cockpit-list')!;
  fireEvent.click(within(list).getByText(name).closest('button')!);
};
/** 育成の欄に出ているニケの名前 */
const growthOf = () => within(screen.getByRole('region', { name: '育成' })).getByRole('heading').textContent;

it('一覧から置いたニケのスロットを選び、そのニケの育成を出す', () => {
  pick('アニス');
  pick('アリス');
  expect(slot(2).getAttribute('aria-pressed')).toBe('true');
  expect(growthOf()).toBe('アリス');
});

it('協同作戦では、部隊にいるニケを一覧で押すと、もう 1 体置く', () => {
  fireEvent.click(screen.getByRole('button', { name: '協同作戦' }));
  pick('アニス');
  pick('アニス');
  expect([slot(1), slot(2)].map((s) => s.textContent!.includes('アニス'))).toEqual([true, true]);
});

it('選んでいる編成の、足りないバーストの段階を出す', async () => {
  pick('ラピ');
  await waitFor(() => expect(within(stage()).getByText('バースト Ⅰ・Ⅱ が足りません')).toBeTruthy());
});

it('スペック固定では、舞台の立ち絵に限界突破を出す', async () => {
  pick('アニス');
  fireEvent.click(screen.getByRole('checkbox', { name: /スペック固定/ }));
  await waitFor(() => expect(within(stage()).getByLabelText(/^限界突破 /)).toBeTruthy());
});

it('育成の欄の打ちかけの値を、次のニケへ持ち越さない', async () => {
  pick('アニス');
  pick('アリス');
  const skill1 = async () => (await screen.findByLabelText('スキル1LV')) as HTMLInputElement;
  const before = (await skill1()).value;
  fireEvent.change(await skill1(), { target: { value: '' } });
  fireEvent.click(slot(1));
  expect(growthOf()).toBe('アニス');
  expect((await skill1()).value).toBe(before);
});

it('右上の「編成」のメニューで、保存した編成を読み込む', () => {
  const menu = (name: string) => fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name }));
  pick('アニス');
  menu('編成の保存');
  menu('保存');
  fireEvent.keyDown(document, { key: 'Escape' });
  pick('アリス');
  expect(slot(2).textContent).toContain('アリス');
  menu('編成の保存');
  menu('編成1 を読込');
  menu('読込');
  expect(slot(1).textContent).toContain('アニス');
  expect(slot(2).textContent).not.toContain('アリス');
});

it('舞台の立ち絵に、宝物のバッジを出す', async () => {
  pick('ポリ');
  expect(within(stage()).queryByLabelText(/^宝物 /)).toBeNull();
  const option = await screen.findByRole('option', { name: /^宝物 .*3/ });
  fireEvent.change(option.closest('select')!, { target: { value: treasureOptionValue(3) } });
  expect(within(stage()).getByLabelText('宝物 段階 3')).toBeTruthy();
});
