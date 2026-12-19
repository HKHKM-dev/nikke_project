// @vitest-environment happy-dom
// 最適編成計算のポップアップ（OptimalPartyPanel.tsx の OptimalPartyPopover。クラシックの ClassicView が置く）: styles.css の
// 配置の規則が当たるクラスと、開いたときに「全部の編成を組む」の候補のニケを読み始めること（何も計算しない）。
// 育成状況があれば、設定の「候補のスキルレベルの合計」に届くニケだけを読むこと（組み直す編成のニケと、スペック固定では絞らない）。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、Worker は偽のものに替える。
// ファイルごとに隔離しないので、ほかのテストが @nikke/core を差し替えて読んだ部品（useCharacterCache など）を使わないように、
// 前後でモジュールを読み直す。最適編成計算の Worker の組はページに 1 つなので、テストごとに作り直す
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
import type { OptimalPartyPopover as Popover } from './OptimalPartyPanel.tsx';
import type { OptimalPartySettings as Settings } from './OptimalPartySettings.tsx';
import type * as SettingsStore from '../optimalSettings.ts';
import type { resetOptimalPartyWorkers as ResetWorkers } from '../batchWorkers.ts';

// ほかのテストの読み込みの覚え（useCharacterCache・useSkillDefinitions）と混ざらない置き場所
const BASE_URL = '/optimal-party-test/';
const dataFetch = coreDataFetch(BASE_URL);

// 基本の段のまま変わらないニケ: ネオン（I）、デルタ（II）、ラピ（III）、D（III）
const [I, II, III, III2] = [11, 20, 10, 40];

let masters: BuildMasters;
let enemyMaster: EnemyPresetMaster;
let index: CharacterIndex['characters'];
let OptimalPartyPopover: typeof Popover;
let defaultMinSkillTotal: number;
let OptimalPartySettings: typeof Settings;
let store: typeof SettingsStore;
let resetOptimalPartyWorkers: typeof ResetWorkers;

beforeAll(async () => {
  vi.resetModules();
  ({ OptimalPartyPopover } = await import('./OptimalPartyPanel.tsx'));
  ({ DEFAULT_MIN_SKILL_TOTAL: defaultMinSkillTotal } = await import('../optimalParty.ts'));
  ({ OptimalPartySettings } = await import('./OptimalPartySettings.tsx'));
  store = await import('../optimalSettings.ts');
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
  store.setOptimalSkillTotal(defaultMinSkillTotal);
  resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

type PopoverOptions = {
  baseUrl?: string;
  roster?: BuildSnapshot | null;
};

function renderPopover(team: TeamState, { baseUrl = BASE_URL, roster = null }: PopoverOptions = {}) {
  render(
    <OptimalPartyPopover
      team={team}
      parties={INITIAL_PARTIES}
      totals={[]}
      totalsPending={false}
      onAdoptParties={() => {}}
      roster={roster}
      index={index}
      masters={masters}
      enemyMaster={enemyMaster}
      baseUrl={baseUrl}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '最適編成計算' }));
  return { dialog: screen.getByRole('dialog', { name: '最適編成計算' }) };
}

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

/** 育成状況: スキルレベルの合計は、ネオンが 30、D が 12（既定の下限 15 に届かない）。デルタとラピはいない */
const ROSTER = () => rosterOf({ [I]: [10, 10, 10], [III2]: [4, 4, 4] });

describe('OptimalPartyPopover', () => {
  // 結果が出ても枠が縦にずれず、中身の幅が結果の一覧に押し広げられないことは、この枠と中身のクラスに当たる styles.css の規則で決まる
  // （styles.test.ts）
  it('puts the classes the fixed-position rules in styles.css select on', () => {
    const { dialog } = renderPopover(withCharacters([II, III]));
    expect([...dialog.classList]).toEqual(expect.arrayContaining(['popover-panel-center', 'optimal-party-popover']));
    expect(dialog.querySelector(':scope > fieldset.optimal-party > .optimal-party-controls')).not.toBeNull();
  });

  it('starts loading the candidates of 全部の編成を組む when opened, and computes nothing', async () => {
    // 読み込みの覚えは baseUrl ごとなので、ほかのテストが読んだものと混ざらない置き場所から読む
    const baseUrl = '/optimal-party-preload-test/';
    const urls = trackFetch(baseUrl);
    renderPopover(withCharacters([II, III]), { baseUrl });
    // 育成状況が無いので、どの編成にもいないネオンと D も候補（キャラデータとスキル定義を読む）
    await waitFor(() =>
      expect(urls()).toEqual(expect.arrayContaining([I, II, III, III2].flatMap((id) => dataUrls(baseUrl, id)))),
    );
    await pause(20);
    expect(sentCount()).toBe(0);
  });

  it('loads only the trained candidates, and loads the others when the minimum is lowered', async () => {
    const baseUrl = '/optimal-party-trained-test/';
    const urls = trackFetch(baseUrl);
    renderPopover(withCharacters([II, III]), { baseUrl, roster: ROSTER() });
    // 組み直す編成にいるデルタとラピは、育成状況にいなくても読む
    await waitFor(() =>
      expect(urls()).toEqual(expect.arrayContaining([I, II, III].flatMap((id) => dataUrls(baseUrl, id)))),
    );
    await pause(20);
    expect(loadedOf(urls(), baseUrl, III2)).toEqual([]);
    // 下限を下げると、D を読む
    act(() => store.setOptimalSkillTotal(12));
    await waitFor(() => expect(loadedOf(urls(), baseUrl, III2).sort()).toEqual(dataUrls(baseUrl, III2).sort()));
  });

  it('does not narrow by the skill levels with fixed spec', async () => {
    // D はスキルレベルの合計が 12 だが、スペック固定ではどのニケも 10/10/10 で計算するので、候補に入れる
    const baseUrl = '/optimal-party-fixed-spec-test/';
    const urls = trackFetch(baseUrl);
    const team = teamReducer(withCharacters([II, III]), { type: 'setFixedSpec', fixedSpec: true });
    renderPopover(team, { baseUrl, roster: ROSTER() });
    await waitFor(() => expect(loadedOf(urls(), baseUrl, III2).sort()).toEqual(dataUrls(baseUrl, III2).sort()));
  });

  it('chooses the minimum skill total in the settings', () => {
    const view = render(<OptimalPartySettings index={index} />);
    const select = view.getByRole('combobox', { name: /候補のスキルレベルの合計/ });
    expect(select).toHaveProperty('value', String(defaultMinSkillTotal));
    fireEvent.change(select, { target: { value: '20' } });
    expect(store.getOptimalSettings().minSkillTotal).toBe(20);
  });
});

/** そのニケのキャラデータとスキル定義の URL */
const dataUrls = (baseUrl: string, id: number) => [baseUrl + characterDataPath(id), baseUrl + skillDefinitionPath(id)];
