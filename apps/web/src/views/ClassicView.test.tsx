// @vitest-environment happy-dom
// クラシック表示（ClassicView.tsx）を App ごと動かす: 一覧から置く・差し替えて元に戻す・別の編成の育成・検索の Enter
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { installFakeWorker } from '../__tests__/fakeWorker.ts';
import { App } from '../App.tsx';

beforeEach(async () => {
  localStorage.clear();
  installFakeWorker();
  vi.stubGlobal('fetch', coreDataFetch(import.meta.env.BASE_URL));
  render(<App />);
  await screen.findByRole('group', { name: 'ニケ' });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const list = () => screen.getByRole('group', { name: 'ニケ' });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** 一覧の、名前がこれのニケを押す（未対応のスキルがあれば「（未）」が付く） */
const pick = (name: string) => fireEvent.click(within(list()).getByText(new RegExp(`^${name}(（未）)?$`)));
const cell = (party: number, slot: number) =>
  screen.getByRole('button', { name: new RegExp(`^編成0${party} スロット ${slot} `) });
const nameAt = (party: number, slot: number) =>
  cell(party, slot)
    .getAttribute('aria-label')!
    .replace(/^編成\d+ スロット \d /, '')
    .replace(/ B[ⅠⅡⅢ全].*$/, '');

it('空きに続けて置き、差し替えて元に戻す。ほかを変えたら戻せない', () => {
  pick('アニス');
  pick('アリス');
  expect([nameAt(1, 1), nameAt(1, 2), nameAt(1, 3)]).toEqual(['アニス', 'アリス', '空き']);

  fireEvent.click(cell(1, 1));
  pick('ドロシー');
  expect(nameAt(1, 1)).toBe('ドロシー');
  press('元に戻す');
  expect(nameAt(1, 1)).toBe('アニス');
  expect(screen.getByRole('button', { name: '元に戻す' }).getAttribute('aria-disabled')).toBe('true');

  pick('ドロシー');
  fireEvent.click(screen.getByRole('checkbox', { name: 'バーストしない' }));
  press('元に戻す');
  expect(nameAt(1, 1)).toBe('ドロシー');
});

it('編成にいるニケを一覧で押すと、そのマスを選ぶ。入れ替えは次に押したマスと', () => {
  pick('アニス');
  fireEvent.click(cell(2, 3));
  pick('アリス');
  pick('アニス');
  expect(cell(1, 1).getAttribute('aria-pressed')).toBe('true');
  press('入れ替え');
  fireEvent.click(cell(2, 3));
  expect([nameAt(1, 1), nameAt(2, 3)]).toEqual(['アリス', 'アニス']);
  expect(cell(2, 3).getAttribute('aria-pressed')).toBe('true');
});

it('別の編成のマスを選んで育成を変えると、そのニケだけが変わる', async () => {
  pick('アニス');
  fireEvent.click(cell(2, 1));
  pick('アリス');
  fireEvent.click(cell(1, 1));
  fireEvent.click(screen.getByRole('radio', { name: 'ニケの育成' }));
  const skill1 = async () => (await screen.findByLabelText('スキル1LV')) as HTMLInputElement;
  const before = (await skill1()).value;
  // 入力の途中の値は、別のニケの欄に持ち越さない
  fireEvent.change(await skill1(), { target: { value: '' } });
  fireEvent.click(cell(2, 1));
  expect((await skill1()).value).toBe(before);
  fireEvent.change(await skill1(), { target: { value: '3' } });
  fireEvent.blur(await skill1());
  fireEvent.click(cell(1, 1));
  expect((await skill1()).value).toBe(before);
  fireEvent.click(cell(2, 1));
  expect((await skill1()).value).toBe('3');
});

it('検索の欄の Enter で先頭の未配置のニケを置く。変換を確定する Enter では置かない', () => {
  pick('アニス');
  const search = screen.getByRole('searchbox', { name: 'ニケの名前で探す' });
  fireEvent.change(search, { target: { value: 'アニス' } });
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
  expect(nameAt(1, 2)).toBe('空き');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(nameAt(1, 2)).toMatch(/^アニス：/);
});
