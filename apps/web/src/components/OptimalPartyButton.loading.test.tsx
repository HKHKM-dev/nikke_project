// @vitest-environment happy-dom
// 最適編成計算のボタン（OptimalPartyButton.tsx の OptimalPartyButton。クラシックとモダンの画面が置く）: 押すまでは何も読まず、
// 押すと「全部の編成を組む」の候補のニケを読み始めること（ポップアップは出さない）。
// 育成状況があれば、そこにいて、設定の絞りに残るニケだけを読むこと（組み直す編成のニケと、スペック固定では絞らない）。
// 探索を始めてからのこと（印・結果を置くこと・止めること・始められない訳）は、OptimalPartyButton.test.tsx で見る。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、Worker は偽のものに替える。
// ファイルごとに隔離しないので、ほかのテストが @nikke/core を差し替えて読んだ部品（useCharacterCache など）を使わないように、
// モジュールを読み直す。押した状態（OptimalPartyButton.tsx の request）・探索・最適編成計算の Worker の組はページに 1 つなので、
// テストごとに読み直す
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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { installFakeWorker, sentCount } from '../__tests__/fakeWorker.ts';
import { rosterOf, withCharacters } from '../__tests__/team.ts';
import { INITIAL_PARTIES } from '../parties.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type * as PanelModule from './OptimalPartyButton.tsx';
import type * as SettingsModule from './OptimalPartySettings.tsx';
import type * as SettingsStore from '../optimalSettings.ts';
import type * as BuildStore from '../partySearch/buildStore.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';

// ほかのテストの読み込みの覚え（useCharacterCache・useSkillDefinitions）と混ざらない置き場所
const BASE_URL = '/optimal-party-test/';
const dataFetch = coreDataFetch(BASE_URL);

// 基本の段のまま変わらないニケ: ネオン（I）、デルタ（II）、ラピ（III）、D（III）
const [I, II, III, III2] = [11, 20, 10, 40];

let masters: BuildMasters;
let enemyMaster: EnemyPresetMaster;
let index: CharacterIndex['characters'];
let panel: typeof PanelModule;
let defaultMinSkillTotal: number;
let settings: typeof SettingsModule;
let store: typeof SettingsStore;
let build: typeof BuildStore;
let workers: typeof BatchWorkersModule;

beforeAll(async () => {
  masters = await loadBuildMasters({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  enemyMaster = await loadEnemyPresets({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  const all = await loadCharacterIndex({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  index = all.characters.filter((c) => [I, II, III, III2].includes(c.resourceId));
});

afterAll(() => vi.resetModules());

// 押した状態・探索・設定・キャラの読み込みの覚えを、テストごとに新しくする
beforeEach(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyButton.tsx');
  ({ DEFAULT_MIN_SKILL_TOTAL: defaultMinSkillTotal } = await import('../optimalParty.ts'));
  settings = await import('./OptimalPartySettings.tsx');
  store = await import('../optimalSettings.ts');
  build = await import('../partySearch/buildStore.ts');
  workers = await import('../batchWorkers.ts');
  installFakeWorker();
  vi.stubGlobal('fetch', dataFetch);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  store.setOptimalSkillTotal(defaultMinSkillTotal);
  build.resetPartyBuild();
  workers.resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

type ButtonOptions = {
  baseUrl?: string;
  roster?: BuildSnapshot | null;
  /** 編成のダメージを計算している途中にする（読み込みが済んでも探索を始めず、押した状態のまま候補を読み続ける） */
  totalsPending?: boolean;
};

function renderButton(
  team: TeamState,
  { baseUrl = BASE_URL, roster = null, totalsPending = false }: ButtonOptions = {},
) {
  render(
    <panel.OptimalPartyButton
      team={team}
      parties={INITIAL_PARTIES}
      totals={[]}
      totalsPending={totalsPending}
      onAdoptParties={() => {}}
      roster={roster}
      index={index}
      masters={masters}
      mastersError={null}
      enemyMaster={enemyMaster}
      baseUrl={baseUrl}
    />,
  );
}

/** 計算のボタン（準備と探索の間は「止める」） */
const button = () => document.querySelector<HTMLButtonElement>('.party-optimize-button')!;
const press = () => fireEvent.click(button());

/** fetch を、baseUrl から packages/core/data を読むものに替える。返す関数は、それまでに読んだ URL */
function trackFetch(baseUrl: string): () => string[] {
  const fetched = vi.fn((url: string | URL | Request) => dataFetch(String(url).replace(baseUrl, BASE_URL)));
  vi.stubGlobal('fetch', fetched);
  return () => fetched.mock.calls.map(([url]) => String(url));
}

/** ms だけ待つ（その間の描き直しも済ませる） */
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** 読んだ URL のうち、そのニケのキャラデータとスキル定義のもの */
const loadedOf = (urls: readonly string[], baseUrl: string, id: number) =>
  urls.filter((url) => dataUrls(baseUrl, id).includes(url));

/** 育成状況: スキルレベルの合計は、ネオンが 30、D が 12（既定の下限に届かない）。デルタとラピはいない */
const ROSTER = () => rosterOf({ [I]: [10, 10, 10], [III2]: [4, 4, 4] });

describe('OptimalPartyButton', () => {
  it('loads nothing until pressed, then loads the candidates of 全部の編成を組む without a popup', async () => {
    // 読み込みの覚えは baseUrl ごとなので、ほかのテストが読んだものと混ざらない置き場所から読む
    const baseUrl = '/optimal-party-preload-test/';
    const urls = trackFetch(baseUrl);
    renderButton(withCharacters([II, III]), { baseUrl });
    await pause(20);
    expect(urls()).toEqual([]);
    expect(sentCount()).toBe(0);
    press();
    expect(screen.queryByRole('dialog')).toBeNull();
    // 育成状況が無いので、どの編成にもいないネオンと D も候補（キャラデータとスキル定義を読む）
    await waitFor(() =>
      expect(urls()).toEqual(expect.arrayContaining([I, II, III, III2].flatMap((id) => dataUrls(baseUrl, id)))),
    );
    // 読み終えたら、探索を始める
    await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('loads the candidates of the roster, even below the minimum, and loads the others when an option is turned off', async () => {
    // ネオンは SR、D は SSR
    act(() => store.setOptimalFlag('ssrOnly', true));
    const baseUrl = '/optimal-party-trained-test/';
    const urls = trackFetch(baseUrl);
    // 編成のダメージを計算している途中なので、探索を始めずに待つ（その間に設定を変える）
    renderButton(withCharacters([II, III]), { baseUrl, roster: ROSTER(), totalsPending: true });
    press();
    // 組み直す編成にいるデルタとラピは、育成状況にいなくても読む
    await waitFor(() =>
      expect(urls()).toEqual(expect.arrayContaining([II, III, III2].flatMap((id) => dataUrls(baseUrl, id)))),
    );
    await pause(20);
    expect(loadedOf(urls(), baseUrl, I)).toEqual([]);
    // 絞りを外すと、ネオンを読む
    act(() => store.setOptimalFlag('ssrOnly', false));
    await waitFor(() => expect(loadedOf(urls(), baseUrl, I).sort()).toEqual(dataUrls(baseUrl, I).sort()));
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().textContent).toBe('止める');
    expect(sentCount()).toBe(0);
  });

  it('does not narrow by the roster with fixed spec', async () => {
    // D は育成状況にいないが、スペック固定ではどのニケも同じ育成で計算するので、候補に入れる
    const baseUrl = '/optimal-party-fixed-spec-test/';
    const urls = trackFetch(baseUrl);
    const team = teamReducer(withCharacters([II, III]), { type: 'setFixedSpec', fixedSpec: true });
    renderButton(team, { baseUrl, roster: rosterOf({ [I]: [10, 10, 10] }) });
    press();
    await waitFor(() => expect(loadedOf(urls(), baseUrl, III2).sort()).toEqual(dataUrls(baseUrl, III2).sort()));
  });

  it('chooses the minimum skill total in the settings', () => {
    const view = render(<settings.OptimalPartySettings index={index} />);
    const select = view.getByRole('combobox', { name: /候補のスキルレベルの合計/ });
    expect(select).toHaveProperty('value', String(defaultMinSkillTotal));
    fireEvent.change(select, { target: { value: '20' } });
    expect(store.getOptimalSettings().minSkillTotal).toBe(20);
  });

  it('chooses what to leave out in the settings', () => {
    const view = render(<settings.OptimalPartySettings index={index} />);
    fireEvent.click(view.getByRole('checkbox', { name: 'R・SR を外す' }));
    fireEvent.click(view.getByRole('checkbox', { name: 'オーバーロード装備の無いニケを外す' }));
    fireEvent.click(view.getByRole('button', { name: 'お気に入り（ハート）' }));
    expect(store.getOptimalSettings()).toMatchObject({ ssrOnly: true, overloadedOnly: true, favoriteMarks: ['heart'] });
    expect(view.getByRole('button', { name: 'お気に入り（ハート）' }).getAttribute('aria-pressed')).toBe('true');
  });
});

/** そのニケのキャラデータとスキル定義の URL */
const dataUrls = (baseUrl: string, id: number) => [baseUrl + characterDataPath(id), baseUrl + skillDefinitionPath(id)];
