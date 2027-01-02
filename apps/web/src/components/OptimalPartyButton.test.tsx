// @vitest-environment happy-dom
// 「最適編成計算」のボタン（OptimalPartyButton.tsx の OptimalPartyButton）と、探索を走らせる所（partySearch/buildStore.ts）:
// 押す → 候補を読む → 探索 → 終わったら、いまより良い組を全部の編成に置く（onAdoptParties）。ポップアップは出さない。
// その間はボタンを「止める」にし、右に印（準備中か、探索の進み具合）を出すこと。進み具合は、段階と調べた件数
// （plan/design-optimal-party-build-progress.md 2 節）。「止める」で、準備をやめる・探索を止めてそこまでのいちばん良い組を置くこと。
// 条件の見張り（PartySearchWatch.tsx）: 探索の間に編成の編集・共通の設定・候補から除くニケが変わると、探索を消す（何も置かない）こと。
// 始められない訳と探索の失敗と、データを読めずに候補から外したニケの数を、ボタンの下に出すこと。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える（編成のニケごとの値の合計）。
// ファイルごとに隔離しないので、モジュールを読み直す。押した状態（OptimalPartyButton.tsx の request）はページに 1 つで、テストの間に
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
import { allPartyTeams, initialParties, partyOf, type PartiesState } from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { selectBest, type SelectRequest } from '../partySearch/select.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';
import type * as SettingsStore from '../optimalSettings.ts';
import type * as BuildStore from '../partySearch/buildStore.ts';
import type * as PanelModule from './OptimalPartyButton.tsx';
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
let workers: typeof BatchWorkersModule;

beforeAll(async () => {
  masters = await loadBuildMasters({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  enemyMaster = await loadEnemyPresets({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  const all = await loadCharacterIndex({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  index = all.characters.filter((c) => c.resourceId in WEIGHTS);
});

afterAll(() => vi.resetModules());

// 押した状態・探索・設定・キャラの読み込みの覚えを、テストごとに新しくする
beforeEach(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyButton.tsx');
  watch = await import('./PartySearchWatch.tsx');
  settingsStore = await import('../optimalSettings.ts');
  build = await import('../partySearch/buildStore.ts');
  workers = await import('../batchWorkers.ts');
  installFakeWorker();
  vi.stubGlobal('fetch', dataFetch);
});

afterEach(() => {
  cleanup();
  build.clearPartyBuild();
  build.resetPartyBuild();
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
  /** 育成のマスタを読めなかった訳（渡すと、マスタは無い） */
  mastersError?: string | null;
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
    return { kind: 'ready', total: total > 0 ? total : null, slots: null, computing: false };
  });
}

type Adopt = (built: ReadonlyMap<number, readonly (number | null)[]>) => void;

/** App と同じ置き方: 条件の見張りを画面の外に、ボタンを画面に置く */
function screenOf(c: Conditions, onAdoptParties: Adopt) {
  const { team, parties, roster = null, baseUrl = BASE_URL, mastersError = null } = c;
  const shared = { team, roster, masters: mastersError === null ? masters : null, enemyMaster };
  return (
    <>
      <watch.PartySearchWatch {...shared} index={index} parties={parties} />
      <panel.OptimalPartyButton
        {...shared}
        mastersError={mastersError}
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

/** 計算のボタン（準備と探索の間は「止める」） */
const button = () => screen.getByRole('button', { name: /^(最適編成計算|止める)$/ });
const label = () => button().textContent;
const press = () => fireEvent.click(screen.getByRole('button', { name: '最適編成計算' }));
/** ボタンの右に出す印（出ていなければ null） */
const side = () => document.querySelector('.party-optimize-side')?.textContent ?? null;
const stop = () => fireEvent.click(screen.getByRole('button', { name: '止める' }));

/** 押して、候補を読み終えて探索が始まるのを待つ */
async function start() {
  press();
  expect(button().getAttribute('aria-busy')).toBe('true');
  expect(label()).toBe('止める');
  expect(side()).toBe('準備中');
  await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
  expect(side()).toMatch(/^段階 1\/4 · \d+件$/);
  expect(label()).toBe('止める');
}

/** 走っている探索の印の材料（走っていなければ null） */
function running() {
  const state = build.getPartyBuild();
  return state.kind === 'running' ? state : null;
}

/** 選び直しの Worker への依頼か */
function selectRequestOf(request: ComputeRequest | undefined): SelectRequest | null {
  return request !== undefined && 'nodeLimit' in request ? (request as unknown as SelectRequest) : null;
}

/**
 * 送られた件に答える。計算は、編成のニケごとの値の合計。
 * 選び直しは、select.ts の答え
 */
function answerAll() {
  for (const w of liveWorkers()) {
    const request = w.last;
    if (request === undefined) continue;
    const select = selectRequestOf(request);
    if (select !== null) {
      w.dispatchEvent(new MessageEvent('message', { data: selectBest(select) }));
      continue;
    }
    const ids = request.input.slots.map((s) => (s === null ? null : s.character.resourceId));
    const slots = ids.map((id) => (id === null ? null : { resourceId: id, totalDamage: 0, notes: [] }));
    w.reply({ ok: true, result: { totalDamage: weightOf(ids), slots, enemyNotes: [] } }, request);
  }
}

/** 探索が終わるまで、送られた件に答え続ける（終わると、ボタンが結果を置いて消すので、idle に戻る）。seen: その間の印の材料 */
const finish = (seen?: (state: NonNullable<ReturnType<typeof running>>) => void) =>
  waitFor(
    () => {
      const state = running();
      if (state !== null) seen?.(state);
      act(() => answerAll());
      expect(build.getPartyBuild().kind).toBe('idle');
    },
    { timeout: 20_000, interval: 2 },
  );

/** ms だけ待つ（その間の描き直しも済ませる） */
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

/** 空のまま置く、編成 03〜05 */
const EMPTY_REST = [2, 3, 4].map((i) => [i, [null, null, null, null, null]]);

/** 編成 01: ネオン・デルタ・ラピ（60）、編成 02: D（40） */
const BASE = () => setOf([I, II, III], [III2]);

describe('OptimalPartyButton', () => {
  it('turns the button into 止める and shows the marks beside it, and places the parties it built when it is done', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    expect(label()).toBe('最適編成計算');
    expect(side()).toBeNull();
    expect(button().getAttribute('aria-busy')).toBe('false');
    await start();
    expect(button().getAttribute('aria-busy')).toBe('true');
    // ポップアップは出さない
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onAdoptParties).not.toHaveBeenCalled();
    await finish();
    // 編成 01 に、フルバーストが起きる 5 人。残った 1 人は編成 02
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III3, III2, III]],
      [1, [II2, null, null, null, null]],
      ...EMPTY_REST,
    ]);
    expect(label()).toBe('最適編成計算');
    expect(button().getAttribute('aria-busy')).toBe('false');
    expect(side()).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('searches the coop party with the level the mode fixes', async () => {
    renderScreen({ team: withCharacters([I, II, III]), parties: initialParties('coop') });
    await start();
    await finish();
    const levels = FakeWorker.instances
      .flatMap((w) => w.posted)
      .filter((r) => selectRequestOf(r) === null)
      .flatMap((r) => r.input.slots.flatMap((s) => (s === null ? [] : [s.growth.level])));
    expect(new Set(levels)).toEqual(new Set([40]));
  });

  it('builds the coop party with one of each nikke, from a party that has the same nikke twice', async () => {
    const { onAdoptParties } = renderScreen({
      team: withCharacters([III, III, I, II]),
      parties: initialParties('coop'),
    });
    await start();
    await finish();
    const placed = onAdoptParties.mock.calls[0]![0].get(0)!;
    expect(placed.every((id) => id !== null)).toBe(true);
    expect(new Set(placed).size).toBe(5);
  });

  it('keeps the same nikke placed twice when no party of distinct nikkes is better', async () => {
    const { onAdoptParties } = renderScreen({
      team: withCharacters([III3, III3, III3, I, II]),
      parties: initialParties('coop'),
    });
    await start();
    await finish();
    expect(onAdoptParties).not.toHaveBeenCalled();
  });

  it('shows the step and the number of teams it has evaluated', async () => {
    renderScreen(BASE());
    await start();
    // 段階を、段階が替わったときに読み上げる（件数は読み上げない）
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('段階 1/4');
    // 段階は 1 から 4 へ進み、戻らない。件数は増えるだけ
    const steps: number[] = [];
    const counts: number[] = [];
    await finish((state) => {
      if (steps.at(-1) !== state.step) steps.push(state.step);
      counts.push(state.evaluated);
      expect(side()).toBe(`段階 ${state.step}/4 · ${state.evaluated.toLocaleString('ja-JP')}件`);
    });
    // 答えの間に段が 2 つ進むこともあるので、飛んだ番号は見ない
    expect(steps[0]).toBe(1);
    expect(steps.at(-1)).toBe(4);
    expect(steps).toEqual([...steps].sort((x, y) => x - y));
    expect(counts).toEqual([...counts].sort((x, y) => x - y));
    expect(counts.at(-1)).toBeGreaterThan(0);
  });

  it('reselects in its own worker when every party is full, and throws the worker away', async () => {
    const base = BASE();
    const { onAdoptParties } = renderScreen({ ...base, parties: { ...base.parties, parties: [null] } });
    await start();
    await finish();
    const selectWorkers = FakeWorker.instances.filter((w) => selectRequestOf(w.posted[0]) !== null);
    expect(selectWorkers.length).toBeGreaterThan(0);
    expect(selectWorkers.every((w) => w.terminated)).toBe(true);
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
  });

  it('places nothing when no better set is found', async () => {
    const { onAdoptParties } = renderScreen(setOf([I, II, III3, III2, III], [II2]));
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
    await start();
    await finish();
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III, II2, null]],
      [1, [null, null, null, null, null]],
      ...EMPTY_REST,
    ]);
  });

  it('stops on 止める while it runs, and places the best teams so far', async () => {
    const { onAdoptParties } = renderScreen(BASE());
    // 置くときの提案が、止めた探索のものか
    const ends: unknown[] = [];
    onAdoptParties.mockImplementation(() => {
      const state = build.getPartyBuild();
      ends.push(state.kind === 'done' ? state.end : state.kind);
    });
    await start();
    // いまより良い組が途中の組に出るまで、1 回ずつ答える
    let best: [number, readonly (number | null)[]][] = [];
    await waitFor(
      () => {
        const state = build.getPartyBuild();
        if (state.kind === 'running' && state.adopt !== null) {
          best = [...state.adopt];
          return;
        }
        act(() => answerAll());
        throw new Error('まだ良い組が無い');
      },
      { timeout: 20_000, interval: 2 },
    );
    expect(best.length).toBe(5);
    stop();
    await finish();
    expect(onAdoptParties).toHaveBeenCalledTimes(1);
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual(best);
    expect(ends).toEqual(['stopped']);
    expect(label()).toBe('最適編成計算');
  });

  it('places nothing when stopped before the first teams', async () => {
    // 編成 01 に候補から除くニケがいる（合計が下がっても入れられる）
    act(() => settingsStore.setOptimalExcluded([III3]));
    const { onAdoptParties } = renderScreen(setOf([I, II, III3], [III2]));
    await start();
    stop();
    await finish();
    expect(onAdoptParties).not.toHaveBeenCalled();
    expect(label()).toBe('最適編成計算');
  });

  it('cancels on 止める while it prepares', async () => {
    renderScreen(BASE());
    press();
    expect(side()).toBe('準備中');
    stop();
    expect(side()).toBeNull();
    await pause(50);
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
  });

  it('drops the search when a party is edited while it runs', async () => {
    const base = BASE();
    const { onAdoptParties, rerender } = renderScreen(base);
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

  it('drops the search when the burst order changes while it runs', async () => {
    const base = BASE();
    const { onAdoptParties, rerender } = renderScreen(base);
    await start();
    rerender({ ...base, team: teamReducer(base.team, { type: 'setBurstOrder', step: 'Step2', order: [II] }) });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(label()).toBe('最適編成計算');
    act(() => answerAll());
    await pause(20);
    expect(onAdoptParties).not.toHaveBeenCalled();
  });

  it('drops the search when the excluded characters change while it runs', async () => {
    const { onAdoptParties } = renderScreen(BASE());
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
    // D は候補でないが、編成の値に要る
    act(() => settingsStore.setOptimalExcluded([III2]));
    renderScreen({ ...BASE(), baseUrl });
    press();
    await pause(50);
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
    release();
    await waitFor(() => expect(build.getPartyBuild().kind).toBe('running'), { timeout: 5000 });
    expect(label()).toBe('止める');
  });

  it('says why it cannot start when there is no character to build with', async () => {
    // 一覧のニケを、全員除く
    act(() => settingsStore.setOptimalExcluded([I, II, II2, III, III2, III3]));
    renderScreen(BASE());
    press();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('組めるニケがいません。'), {
      timeout: 5000,
    });
    expect(label()).toBe('最適編成計算');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
  });

  it.each([
    ['the data of a party', `characters/${III2}.json`],
    ['the skill definition of a party', `skills/${III2}.json`],
    ['the list of the skill definitions', 'skills/support.json'],
  ])('says that %s could not be loaded, and loads it again on the next press', async (_, file) => {
    const baseUrl = `/optimal-party-button-fail-test/${file}/`;
    const failFetch = coreDataFetch(baseUrl);
    let failing = true;
    vi.stubGlobal('fetch', async (url: string | URL | Request) =>
      failing && String(url).endsWith(file) ? new Response('', { status: 503 }) : failFetch(url),
    );
    renderScreen({ ...BASE(), baseUrl });
    press();
    await waitFor(
      () => expect(screen.getByRole('status').textContent).toContain('ニケのデータを読み込めませんでした'),
      { timeout: 5000 },
    );
    expect(label()).toBe('最適編成計算');
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(sentCount()).toBe(0);
    failing = false;
    await start();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([`characters/${II2}.json`, `skills/${II2}.json`])(
    'builds without a candidate outside the parties whose %s could not be loaded, and says so',
    async (file) => {
      const baseUrl = `/optimal-party-button-candidate-fail-test/${file}/`;
      const failFetch = coreDataFetch(baseUrl);
      vi.stubGlobal('fetch', async (url: string | URL | Request) =>
        String(url).endsWith(file) ? new Response('', { status: 503 }) : failFetch(url),
      );
      const { onAdoptParties } = renderScreen({ ...BASE(), baseUrl });
      await start();
      await finish();
      expect([...onAdoptParties.mock.calls[0]![0]].flatMap(([, ids]) => ids)).not.toContain(II2);
      expect(screen.getByRole('status').textContent).toBe(
        'ニケ 1 体のデータを読み込めなかったので、候補から外しました。',
      );
    },
  );

  it('says that the build masters could not be loaded', async () => {
    renderScreen({ ...BASE(), mastersError: 'HTTP 503' });
    press();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('育成のマスタの読み込みに失敗しました'),
    );
    expect(label()).toBe('最適編成計算');
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('shows the error under the button when the search fails', { timeout: 15_000 }, async () => {
    // 計算の Worker を作れない（作り直しもあきらめる）
    FakeWorker.failCreates = Infinity;
    const { onAdoptParties } = renderScreen(BASE());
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

describe('buildStepOf', () => {
  it('numbers the phases, and keeps the number through a reselection', () => {
    expect(build.buildStepOf({ kind: 'solo' }, 1)).toBe(1);
    expect(build.buildStepOf({ kind: 'screen' }, 1)).toBe(1);
    expect(build.buildStepOf({ kind: 'exchange', from: 'seeds', pass: 0 }, 1)).toBe(2);
    expect(build.buildStepOf({ kind: 'exchange', from: 'current', pass: 1 }, 2)).toBe(2);
    expect(build.buildStepOf({ kind: 'select' }, 2)).toBe(2);
    expect(build.buildStepOf({ kind: 'single', index: 0 }, 2)).toBe(3);
    expect(build.buildStepOf({ kind: 'select' }, 3)).toBe(3);
    expect(build.buildStepOf({ kind: 'seats' }, 3)).toBe(4);
    // 席の並びの後の、仕上げの入れ替えで、番号が戻らない
    expect(build.buildStepOf({ kind: 'exchange', from: 'refine', pass: 1 }, 4)).toBe(4);
  });
});
