// @vitest-environment happy-dom
// クラシック表示（ClassicView.tsx）を App ごと動かす: 一覧から置く・差し替えて元に戻す・別の編成の育成・検索の Enter
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { installFakeWorker, liveWorkers } from '../__tests__/fakeWorker.ts';
import { rosterOf } from '../__tests__/team.ts';
import { App } from '../App.tsx';
import { ROSTER_STORAGE_KEY } from '../roster.ts';

const ANIS = 12;
const DRAKE = 101;
// App ごと描くので、ほかのテストと並んで走ると、データを読み終えるまでが既定の 1 秒を超えうる
configure({ asyncUtilTimeout: 5000 });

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
  screen.getByRole('button', { name: new RegExp(`^部隊0${party} スロット ${slot} `) });
const nameAt = (party: number, slot: number) =>
  cell(party, slot)
    .getAttribute('aria-label')!
    .replace(/^部隊\d+ スロット \d /, '')
    .replace(/ [ⅠⅡⅢ全] .*$/, '');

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

it('編成にいるニケを一覧で押すと、そのマスを選ぶ', () => {
  pick('アニス');
  fireEvent.click(cell(2, 3));
  pick('アリス');
  pick('アニス');
  expect(cell(1, 1).getAttribute('aria-pressed')).toBe('true');
});

it('別の編成のマスを選んで育成を変えると、そのニケだけが変わる', async () => {
  pick('アニス');
  fireEvent.click(cell(2, 1));
  pick('アリス');
  fireEvent.click(cell(1, 1));
  fireEvent.click(screen.getByRole('radio', { name: 'ニケの育成' }));
  // 「バーストしない」は下の操作の欄のチェックだけ（育成の欄には出さない）
  expect(screen.queryByRole('button', { name: 'バーストしない' })).toBeNull();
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

it('検索の欄の Enter で先頭の未配置のニケを置く。変換を確定する Enter と、押し続けた繰り返しでは置かない', () => {
  pick('アニス');
  const search = screen.getByRole('searchbox', { name: 'ニケの名前で探す' });
  fireEvent.change(search, { target: { value: 'アニス' } });
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(search, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(search, { key: 'Enter', repeat: true });
  expect(nameAt(1, 2)).toBe('空き');
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(nameAt(1, 2)).toMatch(/^アニス：/);
});

it('モードを切り替えると、最初の空きを選び直す', () => {
  press('ユニオンレイド');
  pick('アニス');
  press('ソロレイド');
  fireEvent.click(cell(1, 1));
  press('ユニオンレイド');
  pick('アリス');
  expect([nameAt(1, 1), nameAt(1, 2)]).toEqual(['アニス', 'アリス']);
});

it('協同作戦ではシンクロ LV の欄が 40 で押せず、戻すと元の値になる', () => {
  const synchro = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'シンクロ LV' });
  const before = synchro().value;
  expect(before).not.toBe('40');
  press('協同作戦');
  expect([synchro().value, synchro().readOnly]).toEqual(['40', true]);
  press('ソロレイド');
  expect([synchro().value, synchro().readOnly]).toEqual([before, false]);
});

it('協同作戦では、部隊にいるニケをもう 1 体置け、育成は別々で、読み込み直しても残る。ほかのモードでは置けない', async () => {
  press('協同作戦');
  pick('アニス');
  pick('アニス');
  const search = screen.getByRole('searchbox', { name: 'ニケの名前で探す' });
  fireEvent.change(search, { target: { value: 'アニス' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  const names = () => [1, 2, 3, 4].map((slot) => nameAt(1, slot));
  expect(names()).toEqual(['アニス', 'アニス', 'アニス', '空き']);

  fireEvent.click(cell(1, 2));
  fireEvent.click(screen.getByRole('radio', { name: 'ニケの育成' }));
  const skill1 = async () => (await screen.findByLabelText('スキル1LV')) as HTMLInputElement;
  const before = (await skill1()).value;
  fireEvent.change(await skill1(), { target: { value: '3' } });
  fireEvent.blur(await skill1());
  fireEvent.click(cell(1, 1));
  expect((await skill1()).value).toBe(before);

  cleanup();
  render(<App />);
  await screen.findByRole('group', { name: 'ニケ' });
  expect(names()).toEqual(['アニス', 'アニス', 'アニス', '空き']);

  press('ソロレイド');
  pick('アニス');
  pick('アニス');
  expect([nameAt(1, 1), nameAt(1, 2)]).toEqual(['アニス', '空き']);
});

it('差し替えて外れたニケの育成状況を変えたら、元に戻せない', async () => {
  const undoable = () => screen.getByRole('button', { name: '元に戻す' }).getAttribute('aria-disabled') !== 'true';
  const importRoster = async (level: number) => {
    const file = new File([JSON.stringify(rosterOf({ [ANIS]: [level, 1, 1] }))], 'roster.json');
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(localStorage.getItem(ROSTER_STORAGE_KEY)).toContain(`"skill1":${level}`));
  };
  press('育成');
  await importRoster(1);
  pick('アニス');
  fireEvent.click(cell(1, 1));
  pick('ドロシー');
  expect(undoable()).toBe(true);
  // 編成の中身（ドロシーと共通の設定）は変わらない
  await importRoster(9);
  expect(undoable()).toBe(false);
});

it('計算できない編成の訳を、編成の名前を付けて出す', async () => {
  pick('アニス');
  // 計算は、ニケのデータを読むたびに送り直すことがある。来たものに、毎回エラーで答える
  await waitFor(() => {
    act(() => {
      for (const w of liveWorkers()) if (w.last) w.reply({ ok: false, error: 'だめ' });
    });
    expect(screen.getByText('部隊01: だめ')).toBeTruthy();
  });
});

it('一覧のニケをドラッグして別の編成のマスに置き、元に戻す', async () => {
  // happy-dom は位置を持たないので、落とす先のマスだけに位置を付ける
  const target = cell(2, 4);
  target.getBoundingClientRect = () => new DOMRect(200, 100, 50, 50);
  const row = within(list()).getByText('アニス').closest('button')!;
  fireEvent.mouseDown(row, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(document, { clientX: 30, clientY: 30 });
  fireEvent.mouseMove(document, { clientX: 220, clientY: 120 });
  await waitFor(() => expect(target.className).toContain('classic-cell-over'));
  fireEvent.mouseUp(document);
  await waitFor(() => expect(nameAt(2, 4)).toBe('アニス'));
  // 離した直後のクリックは 1 回止まる（suppressNextClick）。外れるまで待つ
  await new Promise((resolve) => setTimeout(resolve));
  press('元に戻す');
  expect(nameAt(2, 4)).toBe('空き');
});

it('空きのマスを選ぶと、左の欄を一覧に戻す。埋まったマスでは育成のまま', () => {
  const growth = () => screen.getByRole<HTMLInputElement>('radio', { name: 'ニケの育成' });
  pick('アニス');
  pick('アリス');
  fireEvent.click(growth());
  fireEvent.click(cell(1, 1));
  expect(growth().checked).toBe(true);
  fireEvent.click(cell(2, 1));
  expect(growth().checked).toBe(false);
  expect(list()).toBeTruthy();
});

it('育成を開いていても、マスのニケを持ち上げると一覧が出て、そこに落として外す', async () => {
  pick('アニス');
  const target = list();
  fireEvent.click(screen.getByRole('radio', { name: 'ニケの育成' }));
  target.getBoundingClientRect = () => new DOMRect(200, 100, 50, 50);
  fireEvent.mouseDown(cell(1, 1), { button: 0, clientX: 10, clientY: 10 });
  fireEvent.mouseMove(document, { clientX: 30, clientY: 30 });
  fireEvent.mouseMove(document, { clientX: 220, clientY: 120 });
  await waitFor(() => expect(target.className).toContain('classic-list-over'));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'ニケ一覧' }).checked).toBe(true);
  fireEvent.mouseUp(document);
  await waitFor(() => expect(nameAt(1, 1)).toBe('空き'));
  await new Promise((resolve) => setTimeout(resolve));
});

it('「未配置のみ」で、編成にいるニケを一覧から除く', () => {
  const listed = (name: string) => within(list()).queryByText(name) !== null;
  pick('アニス');
  const unplaced = screen.getByRole('checkbox', { name: '未配置のみ' });
  fireEvent.click(unplaced);
  expect([listed('アニス'), listed('アリス')]).toEqual([false, true]);
  fireEvent.click(unplaced);
  expect(listed('アニス')).toBe(true);
});

it('「操作キャラ」のチェックで、選んでいるマスのニケを操作キャラにする', () => {
  const controlled = () => screen.getByRole<HTMLInputElement>('checkbox', { name: '操作キャラ' }).checked;
  pick('アニス');
  pick('アリス');
  fireEvent.click(cell(1, 2));
  expect(controlled()).toBe(false);
  fireEvent.click(screen.getByRole('checkbox', { name: '操作キャラ' }));
  expect(controlled()).toBe(true);
  fireEvent.click(cell(1, 1));
  expect(controlled()).toBe(false);
});

it('データを読めなかったニケの訳を、部隊とニケの名前を付けて出す', async () => {
  const load = coreDataFetch(import.meta.env.BASE_URL);
  vi.stubGlobal('fetch', (url: string) =>
    String(url).includes(`characters/${DRAKE}`) ? Promise.reject(new Error('通信できない')) : load(url),
  );
  fireEvent.click(cell(2, 1));
  pick('ドレイク');
  expect(await screen.findByText(/^部隊02・ドレイク: .*通信できない/)).toBeTruthy();
});
