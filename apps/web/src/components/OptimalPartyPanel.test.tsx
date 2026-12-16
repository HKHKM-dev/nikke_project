// @vitest-environment happy-dom
// 最適編成計算のポップアップ（OptimalPartyPanel.tsx の OptimalPartyPopover。クラシックの ClassicView が置く）:
// フルバーストでの候補の絞り込みと、ポップアップを閉じても計算の Worker を捨てずに使い回すこと、「採用」で閉じないこと、
// 開き直しても覚え（App が持つ memory）で計算し直さないこと、前に測った時間の長い候補から Worker に渡すこと。
// 設定の「バックグラウンドで計算」を入れると、閉じている間に先に計算した結果を「計算」ですぐ出し、開いている間は裏の計算を止めること
// （同じ Worker の組を使う）。裏の計算の働く割合。育成状況があれば、ポップアップも裏の計算も、設定の「候補のスキルレベルの合計」に
// 届くニケだけを読んで計算すること（スペック固定では絞らない）。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える。
// ファイルごとに隔離しないので、ほかのテストが @nikke/core を差し替えて読んだ部品（useCharacterCache など）を使わないように、
// 前後でモジュールを読み直す。最適編成計算の Worker の組はページに 1 つなので、テストごとに作り直す
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  characterDataPath,
  loadBuildMasters,
  loadCharacterIndex,
  loadEnemyPresets,
  type BuildMasters,
  type BuildSnapshot,
  type CharacterIndex,
  type EnemyPresetMaster,
  skillDefinitionPath,
} from '@nikke/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeWorker, installFakeWorker, liveWorkers } from '../__tests__/fakeWorker.ts';
import { rosterOf, withCharacters } from '../__tests__/team.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type { OptimalPartyMemory, createOptimalPartyMemory as CreateMemory } from '../optimalParty.ts';
import type { OptimalPartyPopover as Popover } from './OptimalPartyPanel.tsx';
import type * as BackgroundModule from './OptimalPartyBackground.tsx';
import type { OptimalPartySettings as Settings } from './OptimalPartySettings.tsx';
import type * as BackgroundStore from '../optimalBackground.ts';
import type { resetOptimalPartyWorkers as ResetWorkers } from '../batchWorkers.ts';

// ほかのテストの読み込みの覚え（useCharacterCache・useSkillDefinitions）と混ざらない置き場所
const BASE_URL = '/optimal-party-test/';
const dataFetch = (url: string | URL | Request) => {
  const path = String(url).replace(BASE_URL, '');
  try {
    const text = readFileSync(join(import.meta.dirname, '../../../../packages/core/data', path), 'utf8');
    return Promise.resolve(new Response(text, { status: 200 }));
  } catch {
    return Promise.resolve(new Response('', { status: 404 }));
  }
};

// 基本の段のまま変わらないニケ: ネオン（I）、デルタ（II）、ラピ（III）、D（III）
const [I, II, III, III2] = [11, 20, 10, 40];

let masters: BuildMasters;
let enemyMaster: EnemyPresetMaster;
let index: CharacterIndex['characters'];
let OptimalPartyPopover: typeof Popover;
let createOptimalPartyMemory: typeof CreateMemory;
let defaultMinSkillTotal: number;
let background: typeof BackgroundModule;
let OptimalPartySettings: typeof Settings;
let store: typeof BackgroundStore;
let resetOptimalPartyWorkers: typeof ResetWorkers;

beforeAll(async () => {
  vi.resetModules();
  ({ OptimalPartyPopover } = await import('./OptimalPartyPanel.tsx'));
  ({ createOptimalPartyMemory, DEFAULT_MIN_SKILL_TOTAL: defaultMinSkillTotal } = await import('../optimalParty.ts'));
  background = await import('./OptimalPartyBackground.tsx');
  ({ OptimalPartySettings } = await import('./OptimalPartySettings.tsx'));
  store = await import('../optimalBackground.ts');
  ({ resetOptimalPartyWorkers } = await import('../batchWorkers.ts'));
  masters = await loadBuildMasters({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  enemyMaster = await loadEnemyPresets({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  const all = await loadCharacterIndex({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  index = all.characters.filter((c) => [I, II, III, III2].includes(c.resourceId));
});

afterAll(() => vi.resetModules());

beforeEach(() => {
  installFakeWorker();
  vi.stubGlobal('fetch', dataFetch);
});

afterEach(() => {
  cleanup();
  store.setOptimalBackgroundEnabled(false);
  store.setOptimalSkillTotal(defaultMinSkillTotal);
  resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

type PopoverOptions = {
  memory?: OptimalPartyMemory;
  baseUrl?: string;
  otherPartyIds?: ReadonlyMap<number, readonly number[]>;
  roster?: BuildSnapshot | null;
};

function renderPopover(
  team: TeamState,
  {
    memory = createOptimalPartyMemory(),
    baseUrl = BASE_URL,
    otherPartyIds = new Map(),
    roster = null,
  }: PopoverOptions = {},
) {
  const onAdopt = vi.fn();
  const onAdoptMembers = vi.fn();
  render(
    <OptimalPartyPopover
      team={team}
      roster={roster}
      index={index}
      otherPartyIds={otherPartyIds}
      masters={masters}
      enemyMaster={enemyMaster}
      baseUrl={baseUrl}
      memory={memory}
      onAdopt={onAdopt}
      onAdoptMembers={onAdoptMembers}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '最適編成計算' }));
  return { dialog: screen.getByRole('dialog', { name: '最適編成計算' }), onAdopt, onAdoptMembers, memory };
}

/** fetch を、baseUrl から packages/core/data を読むものに替える。返す関数は、それまでに読んだ URL */
function trackFetch(baseUrl: string): () => string[] {
  const fetched = vi.fn((url: string | URL | Request) => dataFetch(String(url).replace(baseUrl, BASE_URL)));
  vi.stubGlobal('fetch', fetched);
  return () => fetched.mock.calls.map(([url]) => String(url));
}

/** Worker に送られた件の数 */
const sentCount = () => FakeWorker.instances.flatMap((w) => w.posted).length;

/** ms だけ待つ（その間の描き直しも済ませる） */
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** スロットを選んで「計算」を押し、Worker に送られた件が count 件になるまで待つ */
async function run(dialog: HTMLElement, slot: number, count: number) {
  fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: String(slot) } });
  fireEvent.click(within(dialog).getByRole('button', { name: '計算' }));
  await waitFor(() => expect(sentCount()).toBe(count), { timeout: 5000 });
}

/** 送られた件に、送った順で大きくなる総ダメージで答える */
function answerAll() {
  for (const w of liveWorkers()) {
    if (w.posted.length === 0) continue;
    w.reply({ ok: true, result: { totalDamage: w.last!.seq * 100, slots: [], enemyNotes: [] } });
  }
}

const rowNames = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('.optimal-party-name')].map((e) => e.textContent).sort();

describe('OptimalPartyPopover', () => {
  // 計算の前後で選択欄と「計算」のボタンが動かないことは、この枠と中身のクラスに当たる styles.css の規則で決まる（styles.test.ts）
  it('puts the classes the fixed-position rules in styles.css select on', () => {
    const { dialog } = renderPopover(withCharacters([II, III]));
    expect([...dialog.classList]).toEqual(expect.arrayContaining(['popover-panel-center', 'optimal-party-popover']));
    expect(dialog.querySelector(':scope > fieldset.optimal-party > .optimal-party-controls')).not.toBeNull();
  });

  it('starts loading the candidates when opened, before 計算 is pressed, and computes only them', async () => {
    // 読み込みの覚えは baseUrl ごとなので、ほかのテストが読んだものと混ざらない置き場所から読む
    const baseUrl = '/optimal-party-preload-test/';
    const urls = trackFetch(baseUrl);
    const { dialog } = renderPopover(withCharacters([II, III]), { baseUrl, otherPartyIds: new Map([[I, [2]]]) });
    // 候補の D のキャラデータとスキル定義を読む。ほかの編成にいるネオンは候補でないので読まない
    await waitFor(() => expect(urls()).toEqual(expect.arrayContaining(dataUrls(baseUrl, III2))));
    expect(urls().filter((url) => dataUrls(baseUrl, I).includes(url))).toEqual([]);
    expect(sentCount()).toBe(0);
    // 計算するのは、いまの編成と、ネオンを除いた D だけ（どの候補でもフルバーストが起きない編成なので、絞らない）
    await run(dialog, 1, 2);
    answerAll();
    expect(rowNames(await waitForRows(dialog))).toEqual(['D']);
  });

  it('does not make the inputs again when a character that stopped being a candidate finishes loading', async () => {
    const baseUrl = '/optimal-party-late-load-test/';
    // ネオンのキャラデータだけ、計算が始まった後まで待たせる
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let requested = false;
    let heldDone = false;
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      const path = String(url).replace(baseUrl, BASE_URL);
      if (!path.endsWith(`characters/${I}.json`)) return dataFetch(path);
      requested = true;
      await held;
      heldDone = true;
      return dataFetch(path);
    });
    // スキルレベルの合計が 12 のネオンは、下限が 12 なら候補で、15 なら候補でない
    act(() => store.setOptimalSkillTotal(12));
    const roster = rosterOf({ [I]: [4, 4, 4], [III2]: [10, 10, 10] });
    const memory = createOptimalPartyMemory();
    const { dialog } = renderPopover(withCharacters([II, III]), { memory, baseUrl, roster });
    await waitFor(() => expect(requested).toBe(true));
    // 読んでいる間に下限を上げると、候補は D だけになり、計算を始められる
    act(() => store.setOptimalSkillTotal(15));
    await run(dialog, 1, 2);
    // 入力を作り直すと、計算を始めるときに覚えた結果を全部の入力で引く。その回数で作り直したかを見る
    const lookups = vi.spyOn(memory.results, 'get');
    release();
    await waitFor(() => expect(heldDone).toBe(true));
    await pause(50);
    expect(lookups).not.toHaveBeenCalled();
    answerAll();
    expect(rowNames(await waitForRows(dialog))).toEqual(['D']);
  });

  it('loads and computes only the trained candidates, notes how many it left out, and adds them when the minimum is lowered', async () => {
    const baseUrl = '/optimal-party-trained-test/';
    const urls = trackFetch(baseUrl);
    // スキルレベルの合計は、ネオンが 30、D が 12（既定の下限 15 に届かない）
    const roster = rosterOf({ [I]: [10, 10, 10], [III2]: [4, 4, 4] });
    const { dialog } = renderPopover(withCharacters([II, III]), { baseUrl, roster });
    await run(dialog, 1, 2);
    expect(urls()).toEqual(expect.arrayContaining(dataUrls(baseUrl, I)));
    expect(urls().filter((url) => dataUrls(baseUrl, III2).includes(url))).toEqual([]);
    answerAll();
    expect(rowNames(await waitForRows(dialog))).toEqual(['ネオン']);
    within(dialog).getByText('スキルレベルの合計が 15 に届かないため除いたニケ: 1 人（育成状況にいないニケを含む）');
    expect(within(dialog).queryByText(/育成状況が無いので/)).toBeNull();
    // 下限を下げると、D を読み、D だけを計算する（「現在」とネオンは覚えから引く）
    act(() => store.setOptimalSkillTotal(12));
    await waitFor(() => expect(sentCount()).toBe(3), { timeout: 5000 });
    expect(urls()).toEqual(expect.arrayContaining(dataUrls(baseUrl, III2)));
    answerAll();
    await waitFor(() => expect(rowNames(dialog)).toEqual(['D', 'ネオン']));
    expect(within(dialog).queryByText(/届かないため除いたニケ/)).toBeNull();
  });

  it('does not narrow by the skill levels with fixed spec', async () => {
    // D はスキルレベルの合計が 12 だが、スペック固定ではどのニケも 10/10/10 で計算するので、候補に入れる
    const team = teamReducer(withCharacters([II, III]), { type: 'setFixedSpec', fixedSpec: true });
    const { dialog } = renderPopover(team, { roster: rosterOf({ [I]: [10, 10, 10], [III2]: [4, 4, 4] }) });
    await run(dialog, 1, 3);
    answerAll();
    expect(rowNames(await waitForRows(dialog))).toEqual(['D', 'ネオン']);
    within(dialog).getByText('スペック固定なので、スキルレベルでは絞っていません。');
    expect(within(dialog).queryByText(/届かないため除いたニケ|育成状況が無いので/)).toBeNull();
  });

  it('leaves out the candidates that stop the full burst, in a team with empty slots', async () => {
    const { dialog } = renderPopover(withCharacters([II, III]));
    // 空のスロット 3 に入れる。ネオン（I）なら I・II・III がそろい、D（III）ではそろわない
    await run(dialog, 2, 2);
    answerAll();
    expect(rowNames(await waitForRows(dialog))).toEqual(['ネオン']);
  });

  it('keeps every candidate when no candidate makes a full burst', async () => {
    const { dialog } = renderPopover(withCharacters([III]));
    // 1 人だけの編成は、誰を入れても I・II・III がそろわない
    await run(dialog, 1, 4);
    answerAll();
    await within(dialog).findByText(/フルバーストが起きるかでは絞っていません/);
    expect(rowNames(dialog)).toEqual(['D', 'デルタ', 'ネオン']);
    // 育成状況が無いので、スキルレベルでも絞らない
    within(dialog).getByText('育成状況が無いので、スキルレベルでは絞っていません。');
    expect(within(dialog).queryByText(/入れ替えられるニケがいません/)).toBeNull();
  });

  it('does not close on 採用', async () => {
    const { dialog, onAdopt } = renderPopover(withCharacters([II, III]));
    await run(dialog, 2, 2);
    answerAll();
    fireEvent.click(await within(dialog).findByRole('button', { name: '採用' }));
    expect(onAdopt).toHaveBeenCalledWith(2, I);
    expect(screen.getByRole('dialog', { name: '最適編成計算' })).toBe(dialog);
  });

  it('keeps the workers when closed, even while computing, drops the answers that come after, and uses them again', async () => {
    const team = withCharacters([II, III]);
    const { dialog, memory } = renderPopover(team);
    await run(dialog, 2, 2);
    const workers = liveWorkers();
    expect(workers.length).toBeGreaterThan(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '最適編成計算' })).toBeNull();
    expect(liveWorkers()).toEqual(workers);
    // 計算中だった件の答えは捨て（覚えない）、次の件も送らない
    answerAll();
    await pause(20);
    expect(sentCount()).toBe(2);
    // 開き直して計算すると、同じ Worker に送る
    cleanup();
    const again = renderPopover(team, { memory });
    await run(again.dialog, 2, 4);
    expect(FakeWorker.instances).toEqual(workers);
    answerAll();
    expect(rowNames(await waitForRows(again.dialog))).toEqual(['ネオン']);
  });

  it('uses the remembered results after reopening, without computing again', async () => {
    const team = withCharacters([II, III]);
    const { dialog, memory } = renderPopover(team);
    await run(dialog, 2, 2);
    answerAll();
    await within(dialog).findByRole('button', { name: '採用' });
    fireEvent.keyDown(document, { key: 'Escape' });
    cleanup();
    const before = sentCount();
    const again = renderPopover(team, { memory });
    fireEvent.change(within(again.dialog).getByRole('combobox'), { target: { value: '2' } });
    fireEvent.click(within(again.dialog).getByRole('button', { name: '計算' }));
    expect(rowNames(await waitForRows(again.dialog))).toEqual(['ネオン']);
    expect(sentCount()).toBe(before);
  });

  it('hands the candidates that took longer last time to the workers first', async () => {
    const memory = createOptimalPartyMemory();
    memory.durations.set(III2, 100).set(II, 50);
    const { dialog } = renderPopover(withCharacters([III]), { memory });
    await run(dialog, 1, 4);
    const sent = FakeWorker.instances
      .flatMap((w) => w.posted)
      .sort((a, b) => a.seq - b.seq)
      .map((r) => r.input.slots[1]?.character.resourceId ?? null);
    // 「現在」（スロット 2 は空）が先頭、続いて時間の長い順（D・デルタ）、測っていないネオン
    expect(sent).toEqual([null, III2, II, I]);
    answerAll();
    await waitForRows(dialog);
    // どれも作ったばかりの Worker の 1 件目（立ち上げの時間を含む）なので、時間を覚え直さない
    expect([...memory.durations]).toEqual([
      [III2, 100],
      [II, 50],
    ]);
  });

  it('shows the results at once when the background computed them while closed', async () => {
    const team = withCharacters([II, III]);
    const memory = createOptimalPartyMemory();
    act(() => store.setOptimalBackgroundEnabled(true));
    const { OptimalPartyBackground } = background;
    const view = render(
      <>
        <OptimalPartyBackground
          team={team}
          roster={null}
          index={index}
          otherPartyIds={new Map()}
          masters={masters}
          enemyMaster={enemyMaster}
          baseUrl={BASE_URL}
          memory={memory}
        />
        <OptimalPartySettings />
      </>,
    );
    // 「計算」を押す前から、全スロットの分を計算する（答えるたびに次の件が送られる）
    await waitFor(() => expect(sentCount()).toBeGreaterThan(0), {
      timeout: 5000,
    });
    await waitFor(
      () => {
        answerAll();
        expect(store.getOptimalBackground().progress.kind).toBe('done');
      },
      { timeout: 5000 },
    );
    expect(view.getByRole('status').textContent).toMatch(/^計算済み/);
    view.unmount();
    // 開いて「計算」を押すと、覚えから引くので Worker に送らずに結果を出す
    const before = sentCount();
    const { dialog } = renderPopover(team, { memory });
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '計算' }));
    expect(rowNames(await waitForRows(dialog))).toEqual(['ネオン']);
    expect(sentCount()).toBe(before);
  });

  it('stops the background while the popover is open, and goes on with the same workers when closed', async () => {
    act(() => store.setOptimalBackgroundEnabled(true));
    const team = withCharacters([II, III]);
    const memory = createOptimalPartyMemory();
    render(backgroundOf(team, { memory }));
    await waitFor(() => expect(sentCount()).toBeGreaterThan(0), { timeout: 5000 });
    const workers = [...FakeWorker.instances];
    renderPopover(team, { memory });
    await waitFor(() => expect(store.getOptimalBackground().progress.kind).toBe('paused'), { timeout: 5000 });
    // ポップアップは裏の計算と同じ組を借りる。裏の計算の送った件は取り消し、その答えが来ても次の件は送らない
    expect(FakeWorker.instances).toEqual(workers);
    expect(workers.filter((w) => w.posted.length > 0).every((w) => w.cancels > 0)).toBe(true);
    const before = sentCount();
    answerAll();
    await pause(20);
    expect(sentCount()).toBe(before);
    // 閉じると、同じ Worker で、覚えに無い件から続ける
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sentCount()).toBeGreaterThan(before));
    expect(FakeWorker.instances).toEqual(workers);
  });

  it('keeps computing while the page is hidden', async () => {
    act(() => store.setOptimalBackgroundEnabled(true));
    render(backgroundOf(withCharacters([II, III])));
    await waitFor(() => expect(sentCount()).toBeGreaterThan(0));
    setVisibility('hidden');
    expect(liveWorkers().length).toBeGreaterThan(0);
    const before = sentCount();
    answerAll();
    await waitFor(() => expect(sentCount()).toBeGreaterThan(before));
    expect(store.getOptimalBackground().progress.kind).toBe('computing');
    setVisibility('visible');
  });

  it('computes the same trained candidates as the popover, for every slot', async () => {
    act(() => store.setOptimalBackgroundEnabled(true));
    const team = withCharacters([II, III]);
    // D はスキルレベルの合計が 12 なので、どのスロットの候補もネオンだけ（「現在」と、スロットごとに 1 件）
    render(backgroundOf(team, { roster: rosterOf({ [I]: [10, 10, 10], [III2]: [4, 4, 4] }) }));
    await waitFor(
      () =>
        expect(store.getOptimalBackground().progress).toMatchObject({
          kind: 'computing',
          total: 1 + team.slots.length,
        }),
      { timeout: 5000 },
    );
  });

  it('chooses the minimum skill total in the settings', () => {
    const view = render(<OptimalPartySettings />);
    const select = view.getByRole('combobox', { name: /候補のスキルレベルの合計/ });
    expect(select).toHaveProperty('value', String(defaultMinSkillTotal));
    fireEvent.change(select, { target: { value: '20' } });
    expect(store.getOptimalBackground().minSkillTotal).toBe(20);
  });

  it('waits a while after the team changes before starting again', async () => {
    act(() => store.setOptimalBackgroundEnabled(true));
    const view = render(backgroundOf(withCharacters([II, III])));
    await waitFor(() => expect(sentCount()).toBeGreaterThan(0));
    view.rerender(backgroundOf(withCharacters([II, III2])));
    expect(store.getOptimalBackground().progress.kind).toBe('waiting');
    // 待っている間は、前の入力の続きも新しい入力も送らない
    const before = sentCount();
    answerAll();
    await pause(300);
    expect(sentCount()).toBe(before);
    await waitFor(() => expect(sentCount()).toBeGreaterThan(before), { timeout: 3000 });
  });
});

describe('backgroundDuty', () => {
  it('keeps BACKGROUND_DUTY up to 8 workers, and keeps the workers within 2 cores above that', () => {
    const { backgroundDuty, BACKGROUND_DUTY } = background;
    expect([1, 3, 8].map(backgroundDuty)).toEqual([BACKGROUND_DUTY, BACKGROUND_DUTY, BACKGROUND_DUTY]);
    expect(backgroundDuty(14)).toBeCloseTo(2 / 14);
    expect(backgroundDuty(16)).toBe(0.125);
  });
});

/** 裏の計算の部品（覚えはテストごとに新しくする） */
function backgroundOf(
  team: TeamState,
  {
    memory = createOptimalPartyMemory(),
    roster = null,
  }: { memory?: OptimalPartyMemory; roster?: BuildSnapshot | null } = {},
) {
  return (
    <background.OptimalPartyBackground
      team={team}
      roster={roster}
      index={index}
      otherPartyIds={new Map()}
      masters={masters}
      enemyMaster={enemyMaster}
      baseUrl={BASE_URL}
      memory={memory}
    />
  );
}

/** ページが隠れた・戻った知らせを出す */
function setVisibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** そのニケのキャラデータとスキル定義の URL */
const dataUrls = (baseUrl: string, id: number) => [baseUrl + characterDataPath(id), baseUrl + skillDefinitionPath(id)];

/** 上位の行が出るまで待つ */
async function waitForRows(dialog: HTMLElement) {
  await within(dialog).findAllByRole('button', { name: '採用' });
  return dialog;
}
