// @vitest-environment happy-dom
// 「最適編成計算」のボタン（OptimalPartyPanel.tsx の OptimalPartyButton）と、探索を走らせる所（partySearch/buildStore.ts）:
// 押す → 候補を読む → 探索 → 終わったら、いまより良い組を全部の編成に置く（onAdoptParties）。ポップアップは出さない。
// その間はボタンの右に印（準備中・計算中）と「止める」を出すこと。「止める」で、準備をやめる・探索を止めてそこまでのいちばん良い組を置くこと。
// 固定した編成を動かさないこと・準備と探索の間に、計算のボタンを押しても何もしないこと。
// 条件の見張り（PartySearchWatch.tsx）: 探索の間に編成の編集・共通の設定・候補から除くニケが変わると、探索を消す（何も置かない）こと。
// 始められない訳と探索の失敗を、ボタンの下に出すこと。
// 指定のうち、組み直さない編成は、画面に置き場所が無いので、partySearch/directives.ts の関数を直に呼んで決める。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える（編成のニケごとの値の合計）。
// ファイルごとに隔離しないので、モジュールを読み直す。押した状態（OptimalPartyPanel.tsx の request）はページに 1 つで、テストの間に
// 残るので、テストごとに読み直す
import {
  loadBuildMasters,
  loadCharacterIndex,
  loadEnemyPresets,
  type BuildMasters,
  type BuildSnapshot,
  type CharacterIndex,
  type EnemyPresetMaster,
} from '@nikke/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { FakeWorker, installFakeWorker, liveWorkers, sentCount } from '../__tests__/fakeWorker.ts';
import { withCharacters } from '../__tests__/team.ts';
import type { ComputeRequest } from '../compute.ts';
import { allPartyTeams, initialParties, partyOf, type PartiesState, type RaidMode } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { selectBest, selectTop, type SelectRequest, type SelectTopRequest } from '../partySearch/select.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';
import type * as SettingsStore from '../optimalSettings.ts';
import type * as BuildStore from '../partySearch/buildStore.ts';
import type * as DirectivesModule from '../partySearch/directives.ts';
import type * as PanelModule from './OptimalPartyPanel.tsx';
import type * as WatchModule from './PartySearchWatch.tsx';

const BASE_URL = '/optimal-party-button-test/';
const dataFetch = coreDataFetch(BASE_URL);

// ネオン（I）、デルタ（II）、ポリ（II）、ラピ（III）、D（III）、ブリッド（III）
const [I, II, II2, III, III2, III3] = [11, 20, 30, 10, 40, 70];
/** 偽の Worker が答える、ニケごとの値（編成の値は合計） */
const WEIGHTS: Record<number, number> = { [I]: 10, [II]: 20, [II2]: 5, [III]: 30, [III2]: 40, [III3]: 70 };

let masters: BuildMasters;
let enemyMaster: EnemyPresetMaster;
let index: CharacterIndex['characters'];
let panel: typeof PanelModule;
let watch: typeof WatchModule;
let settingsStore: typeof SettingsStore;
let build: typeof BuildStore;
let directives: typeof DirectivesModule;
let workers: typeof BatchWorkersModule;

beforeAll(async () => {
  masters = await loadBuildMasters({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  enemyMaster = await loadEnemyPresets({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  const all = await loadCharacterIndex({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  index = all.characters.filter((c) => c.resourceId in WEIGHTS);
});

afterAll(() => vi.resetModules());

// 押した状態・探索・指定・設定・キャラの読み込みの覚えを、テストごとに新しくする
beforeEach(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyPanel.tsx');
  watch = await import('./PartySearchWatch.tsx');
  settingsStore = await import('../optimalSettings.ts');
  build = await import('../partySearch/buildStore.ts');
  directives = await import('../partySearch/directives.ts');
  workers = await import('../batchWorkers.ts');
  installFakeWorker();
  vi.stubGlobal('fetch', dataFetch);
});

afterEach(() => {
  cleanup();
  build.clearPartyBuild();
  build.resetPartyBuild();
  directives.resetDirectives();
  settingsStore.setOptimalExcluded([]);
  workers.resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type Conditions = {
  team: TeamState;
  parties: PartiesState;
  roster?: BuildSnapshot | null;
  baseUrl?: string;
};

/** 編成 01 に first、編成 02 に second を置いた組（編成 01 を選んでいる） */
function setOf(first: readonly (number | null)[], second: readonly (number | null)[]): Conditions {
  const parties = initialParties('solo');
  return {
    team: withCharacters(first),
    parties: {
      ...parties,
      parties: parties.parties.map((_, i) => (i === 1 ? partyOf(withCharacters(second), 'solo') : null)),
    },
  };
}

const weightOf = (ids: readonly (number | null)[]) =>
  ids.reduce<number>((sum, id) => sum + (id === null ? 0 : WEIGHTS[id]!), 0);

/** 編成ごとの、いまの値（偽の Worker と同じ数え方） */
function totalsOf(c: Conditions): PartyTotal[] {
  return allPartyTeams(c.parties, c.team).map((t) => {
    const total = weightOf(t.slots.map((s) => s.resourceId));
    return { kind: 'ready', total: total > 0 ? total : null, computing: false };
  });
}

type Adopt = (built: ReadonlyMap<number, readonly (number | null)[]>) => void;

/** App と同じ置き方: 条件の見張りを画面の外に、ボタンを画面に置く */
function screenOf(c: Conditions, onAdoptParties: Adopt) {
  const { team, parties, roster = null, baseUrl = BASE_URL } = c;
  const shared = { team, roster, masters, enemyMaster };
  return (
    <>
      <watch.PartySearchWatch {...shared} index={index} parties={parties} />
      <panel.OptimalPartyButton
        {...shared}
        parties={parties}
        totals={totalsOf(c)}
        totalsPending={false}
        index={index}
        baseUrl={baseUrl}
        onAdoptParties={onAdoptParties}
      />
    </>
  );
}

function renderScreen(c: Conditions) {
  const onAdoptParties = vi.fn<Adopt>();
  const view = render(screenOf(c, onAdoptParties));
  return { onAdoptParties, rerender: (next: Conditions) => view.rerender(screenOf(next, onAdoptParties)) };
}

const button = () => screen.getByRole('button', { name: /^最適編成計算/ });
/** ボタンの文字（準備と探索の間も変えない） */
const label = () => button().textContent;
const press = () => fireEvent.click(button());
/** ボタンの右に出す、印と「止める」（出ていなければ null） */
const side = () => document.querySelector('.party-optimize-side')?.textContent ?? null;
const stop = () => fireEvent.click(screen.getByRole('button', { name: '止める' }));

/** 編成 i を、組み直す編成から外す・組み直す編成に戻す（固定する編成の指定を切り替える） */
function toggle(i: number, mode: RaidMode = 'solo') {
  const fixed = directives.getDirectives(mode).fixedParties.has(i);
  act(() => directives.setPartyFixed(mode, i, !fixed));
}

/** 編成 01・02 だけを組み直す（編成 03〜05 は空なので、固定しても結果は変わらない。探索が短くなる） */
function fixEmptyParties() {
  for (const i of [2, 3, 4]) toggle(i);
}

/** 押して、候補を読み終えて探索が始まるのを待つ */
async function start() {
  press();
  expect(button().getAttribute('aria-busy')).toBe('true');
  expect(side()).toBe('準備中止める');
  await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
  expect(side()).toBe('計算中止める');
  expect(label()).toBe('最適編成計算');
}

/** 選び直しの Worker への依頼か */
function selectRequestOf(request: ComputeRequest | undefined): SelectRequest | null {
  return request !== undefined && 'nodeLimit' in request ? (request as unknown as SelectRequest) : null;
}

/**
 * 送られた件に答える。計算は、編成のニケごとの値の合計。
 * 選び直しと、上位の組を集める走りは、select.ts の答え
 */
function answerAll() {
  for (const w of liveWorkers()) {
    const request = w.last;
    if (request === undefined) continue;
    const select = selectRequestOf(request);
    if (select !== null) {
      const data = 'top' in select ? selectTop(select as SelectTopRequest) : selectBest(select);
      w.dispatchEvent(new MessageEvent('message', { data }));
      continue;
    }
    const ids = request.input.slots.map((s) => (s === null ? null : s.character.resourceId));
    const slots = ids.map((id) => (id === null ? null : { resourceId: id, totalDamage: 0, notes: [] }));
    w.reply({ ok: true, result: { totalDamage: weightOf(ids), slots, enemyNotes: [] } }, request);
  }
}

/** 探索が終わるまで、送られた件に答え続ける（終わると、ボタンが結果を置いて消すので、idle に戻る） */
const finish = () =>
  waitFor(
    () => {
      act(() => answerAll());
      expect(build.getPartyBuild().kind).toBe('idle');
    },
    { timeout: 20_000, interval: 2 },
  );

/** ms だけ待つ（その間の描き直しも済ませる） */
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** 編成 01: ネオン・デルタ・ラピ（60）、編成 02: D（40） */
const BASE = () => setOf([I, II, III], [III2]);

describe('OptimalPartyButton', () => {
  it('shows the marks and 止める beside the button, and places the parties it built when it is done', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    expect(label()).toBe('最適編成計算');
    expect(side()).toBeNull();
    expect(button().getAttribute('aria-busy')).toBe('false');
    fixEmptyParties();
    await start();
    expect(button().getAttribute('aria-busy')).toBe('true');
    // ポップアップは出さない
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onAdoptParties).not.toHaveBeenCalled();
    await finish();
    // 編成 01 に、フルバーストが起きる 5 人。残った 1 人は編成 02（固定した編成 03〜05 は渡さない）
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III3, III2, III]],
      [1, [II2, null, null, null, null]],
    ]);
    expect(label()).toBe('最適編成計算');
    expect(button().getAttribute('aria-busy')).toBe('false');
    expect(side()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not move a fixed party or use its members', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    fixEmptyParties();
    toggle(1);
    await start();
    await finish();
    // 5 人そろってフルバーストが起きる 1 編成なので、選び直しの Worker に頼む（終わったら捨てる）
    const selectWorkers = FakeWorker.instances.filter((w) => selectRequestOf(w.posted[0]) !== null);
    expect(selectWorkers.length).toBeGreaterThan(0);
    expect(selectWorkers.every((w) => w.terminated)).toBe(true);
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([[0, [I, II, III3, III, II2]]]);
  });

  it('places nothing when no better set is found', async () => {
    const { onAdoptParties } = renderScreen(setOf([I, II, III3, III2, III], [II2]));
    fixEmptyParties();
    await start();
    await finish();
    expect(onAdoptParties).not.toHaveBeenCalled();
    expect(label()).toBe('最適編成計算');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('places a smaller set when a party to rebuild has an excluded character', async () => {
    act(() => settingsStore.setOptimalExcluded([III2, III3]));
    // 編成 01: ネオン・デルタ・ブリッド（100）、編成 02: D（40）。ブリッドと D は除く
    const { onAdoptParties } = renderScreen(setOf([I, II, III3], [III2]));
    fixEmptyParties();
    await start();
    await finish();
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III, II2, null]],
      [1, [null, null, null, null, null]],
    ]);
  });

  it('ignores presses while it prepares and while it runs', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    fixEmptyParties();
    press();
    // 準備の間に押しても、やめない
    press();
    expect(label()).toBe('最適編成計算');
    await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
    // 探索の間に押しても、止めない
    act(() => answerAll());
    press();
    expect(build.getPartyBuild().kind).toBe('running');
    expect(label()).toBe('最適編成計算');
    await finish();
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
    const state = build.getPartyBuild();
    expect(state.kind).toBe('idle');
  });

  it('stops on 止める while it runs, and places the best teams so far', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    // 置くときの提案が、止めた探索のものか
    const ends: unknown[] = [];
    onAdoptParties.mockImplementation(() => {
      const state = build.getPartyBuild();
      ends.push(state.kind === 'done' ? state.proposal.end : state.kind);
    });
    fixEmptyParties();
    await start();
    // いまより良い組が途中の組に出るまで、1 回ずつ答える
    let best: [number, readonly (number | null)[]][] = [];
    await waitFor(
      () => {
        const state = build.getPartyBuild();
        if (state.kind === 'running' && state.view !== null && state.view.total > (state.view.currentTotal ?? 0)) {
          best = state.view.rows.filter((row) => !row.fixed).map((row) => [row.party, row.members]);
          return;
        }
        act(() => answerAll());
        throw new Error('まだ良い組が無い');
      },
      { timeout: 20_000, interval: 2 },
    );
    expect(best.length).toBe(2);
    stop();
    // 止めた後に、提案の編成の印を調べる（計算の Worker を借り直す）ので、それにも答える
    await finish();
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual(best);
    expect(ends).toEqual(['stopped']);
    expect(label()).toBe('最適編成計算');
  });

  it('places nothing when stopped before the first teams', async () => {
    // 編成 01 に候補から除くニケがいる（合計が下がっても入れられる）。固定した編成 02 に値があるので、提案の合計は 0 でない
    act(() => settingsStore.setOptimalExcluded([III3]));
    const { onAdoptParties } = renderScreen(setOf([I, II, III3], [III2]));
    fixEmptyParties();
    toggle(1);
    await start();
    stop();
    await finish();
    expect(onAdoptParties).not.toHaveBeenCalled();
    expect(label()).toBe('最適編成計算');
  });

  it('cancels on 止める while it prepares', async () => {
    renderScreen(BASE());
    fixEmptyParties();
    press();
    expect(side()).toBe('準備中止める');
    stop();
    expect(side()).toBeNull();
    await pause(50);
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
  });

  it('drops the search when a party is edited while it runs', async () => {
    const base = BASE();
    const { onAdoptParties, rerender } = renderScreen(base);
    fixEmptyParties();
    await start();
    act(() => answerAll());
    rerender({ ...base, team: teamReducer(base.team, { type: 'clearSlot', index: 0 }) });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(label()).toBe('最適編成計算');
    act(() => answerAll());
    await pause(20);
    expect(onAdoptParties).not.toHaveBeenCalled();
  });

  it('drops the search when a shared setting changes, but not when only the team object is made again', async () => {
    const base = BASE();
    const { onAdoptParties, rerender } = renderScreen(base);
    fixEmptyParties();
    await start();
    rerender({ ...base, team: { ...base.team } });
    expect(build.getPartyBuild().kind).toBe('running');
    rerender({ ...base, team: teamReducer(base.team, { type: 'setDuration', durationSeconds: 60 }) });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(label()).toBe('最適編成計算');
    act(() => answerAll());
    await pause(20);
    expect(onAdoptParties).not.toHaveBeenCalled();
  });

  it('drops the search when the excluded characters change while it runs', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    fixEmptyParties();
    await start();
    act(() => settingsStore.setOptimalExcluded([III3]));
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(label()).toBe('最適編成計算');
    act(() => answerAll());
    await pause(20);
    expect(onAdoptParties).not.toHaveBeenCalled();
  });

  it('does not start until the characters of the other parties are loaded', async () => {
    // 読み込みの覚えは baseUrl ごとなので、ほかのテストが読んだものと混ざらない置き場所から読む
    const baseUrl = '/optimal-party-button-late-test/';
    const lateFetch = coreDataFetch(baseUrl);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      if (String(url).includes(`characters/${III2}.json`)) await held;
      return lateFetch(url);
    });
    renderScreen({ ...BASE(), baseUrl });
    fixEmptyParties();
    // D のいる編成 02 を固定する（D は候補でないが、編成の値に要る）
    toggle(1);
    press();
    await pause(50);
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
    release();
    await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
    expect(label()).toBe('最適編成計算');
  });

  it('says why it cannot start when there is no party to rebuild', async () => {
    renderScreen(BASE());
    for (const i of [0, 1, 2, 3, 4]) toggle(i);
    press();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('組み直す編成がありません。'), {
      timeout: 5000,
    });
    expect(label()).toBe('最適編成計算');
    expect(button().getAttribute('aria-busy')).toBe('false');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
    // もう一度押すと、文を消す
    toggle(0);
    press();
    expect(screen.queryByRole('status')).toBeNull();
    // 押したままテストを終えない（候補を読み終えると、探索を始める）
    await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
  });

  it('says why it cannot start when there is no character to build with', async () => {
    renderScreen(setOf([], [III2]));
    fixEmptyParties();
    toggle(1);
    act(() => directives.setOwnOnly('solo', true));
    press();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('編成に、ニケがいません。'), {
      timeout: 5000,
    });
    expect(label()).toBe('最適編成計算');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
  });

  it('shows the error under the button when the search fails', { timeout: 15_000 }, async () => {
    // 計算の Worker を作れない（作り直しもあきらめる）
    FakeWorker.failCreates = Infinity;
    const { onAdoptParties } = renderScreen(BASE());
    fixEmptyParties();
    press();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('計算の Worker が止まりました'), {
      timeout: 10_000,
    });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(label()).toBe('最適編成計算');
    expect(button().getAttribute('aria-busy')).toBe('false');
    expect(onAdoptParties).not.toHaveBeenCalled();
  });
});
