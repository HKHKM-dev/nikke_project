// @vitest-environment happy-dom
// 最適編成計算のポップアップの「全部の編成を組む」の欄（PartyBuildPanel.tsx）と、探索を走らせる所（partySearch/buildStore.ts）:
// 始める → 進み具合と途中の提案 → 提案 → 全部を入れる。固定した編成を動かさないこと・選び直しの Worker・未対応の印。
// 条件の見張り（PartySearchWatch.tsx）: 選んでいる編成を切り替えても提案が残り（「この編成を組み直す」の結果は消える）、編成の編集・
// 候補から除くニケ・「組み直す」のチェック・モードの切り替えで消えること。探索の間は、ほかの計算が動かないこと。
// 候補から除くニケ（設定の欄と、「この編成を組み直す」での扱い）も、ここで見る。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える（編成のニケごとの値の合計）。
// ファイルごとに隔離しないので、前後でモジュールを読み直す（PartySearchPanel.test.tsx と同じ）
import {
  loadBuildMasters,
  loadCharacterIndex,
  loadEnemyPresets,
  type BuildMasters,
  type BuildSnapshot,
  type CharacterIndex,
  type EnemyPresetMaster,
} from '@nikke/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { FakeWorker, installFakeWorker, liveWorkers } from '../__tests__/fakeWorker.ts';
import { withCharacters } from '../__tests__/team.ts';
import type { ComputeRequest } from '../compute.ts';
import {
  allPartyTeams,
  initialParties,
  otherPartyResourceIds,
  partyLabel,
  partyOf,
  switchParty,
  type PartiesState,
} from '../parties.ts';
import type { PartyTotal } from '../partyTotals.ts';
import { selectBest, type SelectRequest } from '../partySearch/select.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';
import type * as BackgroundStore from '../optimalBackground.ts';
import type * as OptimalPartyModule from '../optimalParty.ts';
import type * as BuildStore from '../partySearch/buildStore.ts';
import type * as SearchStore from '../partySearch/store.ts';
import type * as PanelModule from './OptimalPartyPanel.tsx';
import type * as SettingsModule from './OptimalPartySettings.tsx';
import type * as WatchModule from './PartySearchWatch.tsx';

const BASE_URL = '/party-build-test/';
const dataFetch = coreDataFetch(BASE_URL);

// ネオン（I）、デルタ（II）、ポリ（II）、ラピ（III）、D（III）、ブリッド（III）
const [I, II, II2, III, III2, III3] = [11, 20, 30, 10, 40, 70];
/** 偽の Worker が答える、ニケごとの値（編成の値は合計） */
const WEIGHTS: Record<number, number> = { [I]: 10, [II]: 20, [II2]: 5, [III]: 30, [III2]: 40, [III3]: 70 };

let masters: BuildMasters;
let enemyMaster: EnemyPresetMaster;
let index: CharacterIndex['characters'];
let panel: typeof PanelModule;
let settings: typeof SettingsModule;
let watch: typeof WatchModule;
let backgroundStore: typeof BackgroundStore;
let build: typeof BuildStore;
let search: typeof SearchStore;
let workers: typeof BatchWorkersModule;
let optimalParty: typeof OptimalPartyModule;

beforeAll(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyPanel.tsx');
  settings = await import('./OptimalPartySettings.tsx');
  watch = await import('./PartySearchWatch.tsx');
  backgroundStore = await import('../optimalBackground.ts');
  build = await import('../partySearch/buildStore.ts');
  search = await import('../partySearch/store.ts');
  workers = await import('../batchWorkers.ts');
  optimalParty = await import('../optimalParty.ts');
  masters = await loadBuildMasters({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  enemyMaster = await loadEnemyPresets({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  const all = await loadCharacterIndex({ baseUrl: BASE_URL, fetchImpl: dataFetch as typeof fetch });
  index = all.characters.filter((c) => c.resourceId in WEIGHTS);
});

afterAll(() => vi.resetModules());

beforeEach(() => {
  installFakeWorker();
  vi.stubGlobal('fetch', dataFetch);
});

afterEach(() => {
  cleanup();
  build.resetPartyBuild();
  search.resetPartySearch();
  backgroundStore.setOptimalExcluded([]);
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

/** App と同じ置き方: 条件の見張りを画面の外に、ポップアップをクラシックの画面に置く */
function screenOf(c: Conditions, onAdoptParties: (built: ReadonlyMap<number, readonly (number | null)[]>) => void) {
  const { team, parties, roster = null, baseUrl = BASE_URL } = c;
  const shared = { team, roster, otherPartyIds: otherPartyResourceIds(parties), masters, enemyMaster };
  return (
    <>
      <watch.PartySearchWatch {...shared} index={index} parties={parties} uiMode="classic" />
      <panel.OptimalPartyPopover
        {...shared}
        parties={parties}
        totals={totalsOf(c)}
        totalsPending={false}
        index={index}
        baseUrl={baseUrl}
        memory={memory}
        onAdopt={() => {}}
        onAdoptMembers={() => {}}
        onAdoptParties={onAdoptParties}
      />
    </>
  );
}

let memory: OptimalPartyModule.OptimalPartyMemory;
beforeEach(() => {
  memory = optimalParty.createOptimalPartyMemory();
});

function renderScreen(c: Conditions) {
  const onAdoptParties = vi.fn<(built: ReadonlyMap<number, readonly (number | null)[]>) => void>();
  const view = render(screenOf(c, onAdoptParties));
  fireEvent.click(screen.getByRole('button', { name: '最適編成計算' }));
  const dialog = screen.getByRole('dialog', { name: '最適編成計算' });
  return {
    onAdoptParties,
    dialog,
    group: within(dialog).getByRole('group', { name: '全部の編成を組む' }),
    rerender: (next: Conditions) => view.rerender(screenOf(next, onAdoptParties)),
  };
}

/** 編成 i の「組み直す」のチェックを切り替える */
function toggle(group: HTMLElement, i: number) {
  fireEvent.click(within(group).getByRole('checkbox', { name: partyLabel(i) }));
}

/** 編成 01・02 だけを組み直す（編成 03〜05 は空なので、固定しても結果は変わらない。探索が短くなる） */
function fixEmptyParties(group: HTMLElement) {
  for (const i of [2, 3, 4]) toggle(group, i);
}

/** 「組む」が押せるようになるのを待って押す */
async function start(group: HTMLElement) {
  const button = within(group).getByRole('button', { name: '組む' });
  await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
  fireEvent.click(button);
  expect(build.getPartyBuild().kind).toBe('running');
}

/** 選び直しの Worker への依頼か */
function selectRequestOf(request: ComputeRequest | undefined): SelectRequest | null {
  return request !== undefined && 'nodeLimit' in request ? (request as unknown as SelectRequest) : null;
}

/**
 * 送られた件に答える。計算は、編成のニケごとの値の合計。内訳のある計算では、ポリに未対応の注記を付ける。
 * 選び直しは、select.ts の答え（crashSelect なら、選び直しの Worker を落とす）
 */
function answerAll(crashSelect = false) {
  for (const w of liveWorkers()) {
    const request = w.last;
    if (request === undefined) continue;
    const select = selectRequestOf(request);
    if (select !== null) {
      if (crashSelect) w.crash();
      else w.dispatchEvent(new MessageEvent('message', { data: selectBest(select) }));
      continue;
    }
    const ids = request.input.slots.map((s) => (s === null ? null : s.character.resourceId));
    const slots = ids.map((id) =>
      id === null
        ? null
        : {
            resourceId: id,
            totalDamage: 0,
            notes:
              id === II2 && request.totalOnly !== true
                ? [{ level: 'unsupported' as const, code: 'test', message: { ja: 'テストの未対応', en: '' } }]
                : [],
          },
    );
    w.reply({ ok: true, result: { totalDamage: weightOf(ids), slots, enemyNotes: [] } }, request);
  }
}

/** 探索が終わるまで、送られた件に答え続ける */
const finish = (crashSelect = false) =>
  waitFor(
    () => {
      act(() => answerAll(crashSelect));
      expect(build.getPartyBuild().kind).not.toBe('running');
    },
    { timeout: 20_000, interval: 2 },
  );

/** 提案の一覧の行ごとの、ニケの名前 */
const rowMembers = (group: HTMLElement) =>
  [...group.querySelectorAll('.party-build-row')].map((row) =>
    [...row.querySelectorAll('.party-build-member')].map((m) => m.textContent),
  );
const rowTexts = (group: HTMLElement) => [...group.querySelectorAll('.party-build-row')].map((row) => row.textContent);

async function buildOnce(c: Conditions) {
  const rendered = renderScreen(c);
  fixEmptyParties(rendered.group);
  await start(rendered.group);
  await finish();
  expect(build.getPartyBuild().kind).toBe('done');
  return rendered;
}

/** 編成 01: ネオン・デルタ・ラピ（60）、編成 02: D（40） */
const BASE = () => setOf([I, II, III], [III2]);

describe('全部の編成を組む（PartyBuildPanel）', () => {
  it('builds the parties, shows the progress and the teams so far, proposes them, and places them on 全部を入れる', async () => {
    const { group, onAdoptParties } = renderScreen(BASE());
    fixEmptyParties(group);
    await start(group);
    expect(within(group).getByRole('button', { name: '止める' })).toBeDefined();
    // 途中でも、その時点のいちばん良い組を出す（「全部を入れる」は出さない）
    await waitFor(
      () => {
        act(() => answerAll());
        expect(group.querySelectorAll('.party-build-row').length).toBe(5);
        expect(build.getPartyBuild().kind).toBe('running');
      },
      { timeout: 20_000, interval: 2 },
    );
    expect(within(group).getByRole('status').textContent).toContain('計算した編成');
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
    await finish();
    // 編成 01 に、フルバーストが起きる 5 人。残った 1 人は編成 02。固定した編成 03〜05 は空のまま
    expect(rowMembers(group)).toEqual([
      ['ネオン', 'デルタ', 'ブリッド', 'D', 'ラピ'],
      ['ポリ', '空', '空', '空', '空'],
      ['空', '空', '空', '空', '空'],
      ['空', '空', '空', '空', '空'],
      ['空', '空', '空', '空', '空'],
    ]);
    const rows = rowTexts(group);
    expect(rows[0]).toContain('+183.3%');
    expect(rows[1]).toContain('-87.5%');
    expect(rows[2]).toContain('固定');
    // 合計は、入れた後の編成のニケの値の合計と同じ（175。いまは 100）
    expect(group.textContent).toContain('+75.0%');
    // 未対応の印は、未対応の注記のあるニケ（ポリ）がいる編成 02 に付く
    expect(rows[1]).toContain('未対応あり');
    expect(group.textContent).toContain('フルバーストが起きる編成: 1 / 2 編成');
    expect(group.textContent).toContain('生存・ギミックへの対応・操作の難しさは測っていません。');
    expect(group.textContent).toContain('育成状況が無いので、どの編成にもいないニケは、既定の育成で計算しています。');
    expect(onAdoptParties).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III3, III2, III]],
      [1, [II2, null, null, null, null]],
    ]);
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('does not move a fixed party or use its members, and selects again with its own worker', async () => {
    const { group, onAdoptParties } = renderScreen(BASE());
    fixEmptyParties(group);
    toggle(group, 1);
    await start(group);
    // 5 人そろってフルバーストが起きる 1 編成なので、選び直しの Worker に頼む
    await waitFor(
      () => {
        act(() => answerAll());
        expect(FakeWorker.instances.some((w) => selectRequestOf(w.posted[0]) !== null)).toBe(true);
      },
      { timeout: 20_000, interval: 2 },
    );
    await finish();
    expect(FakeWorker.instances.filter((w) => selectRequestOf(w.posted[0]) !== null).every((w) => w.terminated)).toBe(
      true,
    );
    expect(rowMembers(group).slice(0, 2)).toEqual([
      ['ネオン', 'デルタ', 'ブリッド', 'ラピ', 'ポリ'],
      ['D', '空', '空', '空', '空'],
    ]);
    expect(rowTexts(group)[1]).toContain('固定');
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([[0, [I, II, III3, III, II2]]]);
  });

  it('keeps its own teams when the worker that selects again dies', async () => {
    const { group } = renderScreen(BASE());
    fixEmptyParties(group);
    toggle(group, 1);
    await start(group);
    await finish(true);
    expect(build.getPartyBuild().kind).toBe('done');
    expect(rowMembers(group)[0]).toEqual(['ネオン', 'デルタ', 'ブリッド', 'ラピ', 'ポリ']);
  });

  it('proposes the best teams so far when stopped', async () => {
    const { group } = renderScreen(BASE());
    fixEmptyParties(group);
    await start(group);
    await waitFor(
      () => {
        act(() => answerAll());
        expect(group.querySelectorAll('.party-build-row').length).toBe(5);
      },
      { timeout: 20_000, interval: 2 },
    );
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    // 止めた後に、提案の編成の未対応の印を調べる（計算の Worker を借り直す）
    await finish();
    const state = build.getPartyBuild();
    expect(state.kind === 'done' && state.proposal.end).toBe('stopped');
    expect(group.textContent).toContain('途中で止めたので、そこまでのいちばん良い組です。');
    expect(rowTexts(group)[1]).toContain('未対応あり');
  });

  it('does not offer to place empty parties when stopped before the first teams', async () => {
    // 編成 01 に候補から除くニケがいる（合計が下がっても入れられる）。固定した編成 02 に値があるので、提案の合計は 0 でない
    act(() => backgroundStore.setOptimalExcluded([III3]));
    const { group } = renderScreen(setOf([I, II, III3], [III2]));
    fixEmptyParties(group);
    toggle(group, 1);
    await start(group);
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
    const state = build.getPartyBuild();
    expect(state.kind === 'done' && state.proposal.end).toBe('stopped');
    expect(rowMembers(group)[0]).toEqual(['空', '空', '空', '空', '空']);
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
  });

  it('says so when no better set is found, and offers nothing to place', async () => {
    const { group } = await buildOnce(setOf([I, II, III3, III2, III], [II2]));
    expect(group.textContent).toContain('いまの編成より良い組は見つかりませんでした。');
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
  });

  it('keeps the proposal when the active party is switched, while the result of この編成を組み直す goes away', async () => {
    const base = BASE();
    const { dialog, group, rerender } = renderScreen(base);
    // この編成を組み直す
    const searchGroup = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    const searchButton = within(searchGroup).getByRole('button', { name: '組み直す' });
    await waitFor(() => expect(searchButton.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    fireEvent.click(searchButton);
    await waitFor(
      () => {
        act(() => answerAll());
        expect(search.getPartySearch().kind).toBe('done');
      },
      { timeout: 20_000, interval: 2 },
    );
    fixEmptyParties(group);
    await start(group);
    await finish();
    expect(search.getPartySearch().kind).toBe('done');
    const switched = switchParty(base.parties, base.team, 1);
    rerender({ team: switched.team, parties: switched.parties });
    expect(search.getPartySearch().kind).toBe('idle');
    expect(build.getPartyBuild().kind).toBe('done');
    expect(rowMembers(group)[0]).toEqual(['ネオン', 'デルタ', 'ブリッド', 'D', 'ラピ']);
  });

  it('drops the proposal when a party is edited', async () => {
    const base = BASE();
    const { rerender } = await buildOnce(base);
    rerender({ ...base, team: teamReducer(base.team, { type: 'clearSlot', index: 0 }) });
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('drops the proposal when a shared setting changes, but not when only the team object is made again', async () => {
    const base = BASE();
    const { rerender } = await buildOnce(base);
    rerender({ ...base, team: { ...base.team } });
    expect(build.getPartyBuild().kind).toBe('done');
    rerender({ ...base, team: teamReducer(base.team, { type: 'setDuration', durationSeconds: 60 }) });
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('drops the proposal when a 組み直す check changes, even of an empty party', async () => {
    const { group } = await buildOnce(BASE());
    toggle(group, 4);
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(within(group).getByRole('checkbox', { name: partyLabel(4) })).toHaveProperty('checked', true);
  });

  it('drops the proposal when the excluded characters change', async () => {
    await buildOnce(BASE());
    act(() => backgroundStore.setOptimalExcluded([III3]));
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('is not available in the union raid, and drops the proposal when the mode changes', async () => {
    const base = BASE();
    const { group, rerender } = await buildOnce(base);
    rerender({ ...base, parties: initialParties('union') });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(group.textContent).toContain('ユニオンレイドでは、まだ使えません。');
    expect(within(group).queryByRole('button', { name: '組む' })).toBeNull();
  });

  it('stops the other computations while it runs, and does not start while この編成を組み直す runs', async () => {
    const { dialog, group } = renderScreen(BASE());
    fixEmptyParties(group);
    await start(group);
    expect(within(dialog).getByRole('group', { name: '1 スロットを入れ替える' }).textContent).toContain(
      '全部の編成を組んでいる間は使えません。',
    );
    const searchGroup = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    expect(searchGroup.textContent).toContain('全部の編成を組んでいる間は使えません。');
    fireEvent.click(within(searchGroup).getByRole('button', { name: '組み直す' }));
    expect(search.getPartySearch().kind).toBe('idle');
    expect(screen.getByRole('button', { name: /最適編成計算/ }).textContent).toContain('計算中');
    await finish();
    expect(screen.getByRole('button', { name: /最適編成計算/ }).textContent).toContain('提案あり');
    // 逆: この編成を組み直している間は、始められない
    fireEvent.click(within(searchGroup).getByRole('button', { name: '組み直す' }));
    expect(search.getPartySearch().kind).toBe('running');
    expect(group.textContent).toContain('「この編成を組み直す」の計算が終わるまで使えません。');
    fireEvent.click(within(group).getByRole('button', { name: '組む' }));
    expect(build.getPartyBuild().kind).toBe('done');
  });

  it('does not start until the characters of the other parties are loaded, or with no party to rebuild', async () => {
    // 読み込みの覚えは baseUrl ごとなので、ほかのテストが読んだものと混ざらない置き場所から読む
    const baseUrl = '/party-build-late-test/';
    const lateFetch = coreDataFetch(baseUrl);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal('fetch', async (url: string | URL | Request) => {
      if (String(url).includes(`characters/${III2}.json`)) await held;
      return lateFetch(url);
    });
    const { group } = renderScreen({ ...BASE(), baseUrl });
    fixEmptyParties(group);
    // D のいる編成 02 を固定する（D は候補でないが、編成の値に要る）
    toggle(group, 1);
    const button = within(group).getByRole('button', { name: '組む' });
    await waitFor(() => expect(group.textContent).toContain('ニケのデータを読み込み中…'));
    fireEvent.click(button);
    expect(build.getPartyBuild().kind).toBe('idle');
    release();
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    // 組み直す編成が無いと、始められない
    toggle(group, 0);
    expect(group.textContent).toContain('組み直す編成を、1 つ以上選んでください。');
    fireEvent.click(button);
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('says that the values of the seats go back to the defaults when a party to rebuild has them', () => {
    const base = BASE();
    const team = teamReducer(base.team, { type: 'setControlledSlot', index: 0 });
    const { group } = renderScreen({ ...base, team });
    expect(group.textContent).toContain('射撃条件の手入力・バーストしない・操作キャラは既定に戻ります。');
    // その編成を固定すれば、出さない
    toggle(group, 0);
    expect(group.textContent).not.toContain('既定に戻ります。');
  });
});

describe('候補から除くニケ', () => {
  it('builds without the excluded characters, and lets the smaller proposal be placed when a party had one', async () => {
    act(() => backgroundStore.setOptimalExcluded([III2, III3]));
    // 編成 01: ネオン・デルタ・ブリッド（100）、編成 02: D（40）。ブリッドと D は除く
    const { group, onAdoptParties } = await buildOnce(setOf([I, II, III3], [III2]));
    expect(rowMembers(group).slice(0, 2)).toEqual([
      ['ネオン', 'デルタ', 'ラピ', 'ポリ', '空'],
      ['空', '空', '空', '空', '空'],
    ]);
    expect(group.textContent).toContain('候補から除くニケを外した組なので、いまの合計よりダメージが下がります。');
    expect(group.textContent).toContain('設定の「候補から除くニケ」のため除いたニケ: 2 人');
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III, II2, null]],
      [1, [null, null, null, null, null]],
    ]);
  });

  it('takes the excluded member out in この編成を組み直す, and lets the smaller team be placed', async () => {
    act(() => backgroundStore.setOptimalExcluded([III3]));
    const { dialog } = renderScreen(setOf([I, II, III, III2, III3], []));
    const group = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    const button = within(group).getByRole('button', { name: '組み直す' });
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    fireEvent.click(button);
    await waitFor(
      () => {
        act(() => answerAll());
        expect(search.getPartySearch().kind).toBe('done');
      },
      { timeout: 20_000, interval: 2 },
    );
    const state = search.getPartySearch();
    expect(state.kind === 'done' && state.proposal.members).toEqual([I, II, III, III2, II2]);
    expect(group.textContent).toContain('候補から除くニケを外した編成なので、いまの編成よりダメージが下がります。');
    expect(within(group).getByRole('button', { name: '入れる' })).toBeDefined();
    // 除くニケを変えると、結果は消える（いまの編成のニケでも）
    act(() => backgroundStore.setOptimalExcluded([]));
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('adds and removes the excluded characters in the settings', () => {
    const view = render(<settings.OptimalPartySettings index={index} />);
    const select = view.getByRole('combobox', { name: /候補から除くニケ/ });
    fireEvent.change(select, { target: { value: String(III3) } });
    expect([...backgroundStore.getOptimalBackground().excluded]).toEqual([III3]);
    const list = view.getByRole('list', { name: '候補から除くニケ' });
    expect(list.textContent).toContain('ブリッド');
    // 除いたニケは、足す選択欄に出さない
    expect(within(select).queryByRole('option', { name: 'ブリッド' })).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: /ブリッドを、候補から除くニケから外す/ }));
    expect(backgroundStore.getOptimalBackground().excluded.size).toBe(0);
    expect(view.queryByRole('list', { name: '候補から除くニケ' })).toBeNull();
  });
});
