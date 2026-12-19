// @vitest-environment happy-dom
// 最適編成計算のポップアップの「この編成を組み直す」の欄（PartySearchPanel.tsx）と、探索を走らせる所（partySearch/store.ts）:
// 始める → 進み具合 → 結果 → 入れる。ポップアップを閉じても続き、開き直すと結果が見えること。探索の間は、1 スロットの計算と裏の計算が
// 動かないこと。条件の見張り（PartySearchWatch.tsx）: 編成・選んでいる編成・レイドのモード・育成状況・候補のスキルレベルの合計・画面の種類が
// 変わると探索を止めて結果を消し、一覧の並べ替えでは止めないこと。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える（編成のニケごとの値の合計）。
// ファイルごとに隔離しないので、前後でモジュールを読み直す（OptimalPartyPanel.test.tsx と同じ）
import {
  loadBuildMasters,
  loadCharacter,
  loadCharacterIndex,
  loadEnemyPresets,
  loadSkillDefinition,
  type BuildMasters,
  type BuildSnapshot,
  type CharacterIndex,
  type EnemyPresetMaster,
} from '@nikke/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { FakeWorker, installFakeWorker, liveWorkers, sentCount } from '../__tests__/fakeWorker.ts';
import { rosterOf, withCharacters } from '../__tests__/team.ts';
import { initialParties, type RaidMode } from '../parties.ts';
import type { ProposalPreview } from '../proposalPreview.ts';
import type { TeamState } from '../team.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';
import type * as BackgroundStore from '../optimalBackground.ts';
import type * as OptimalPartyModule from '../optimalParty.ts';
import type * as SearchStore from '../partySearch/store.ts';
import type * as BackgroundModule from './OptimalPartyBackground.tsx';
import type * as PanelModule from './OptimalPartyPanel.tsx';
import type * as WatchModule from './PartySearchWatch.tsx';
import type * as FacesModule from './proposalFaces.ts';
import type * as FaceMembersModule from './modern/ProposalFaceMembers.tsx';

const BASE_URL = '/party-search-test/';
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
let faces: typeof FacesModule;
let faceMembers: typeof FaceMembersModule;
let background: typeof BackgroundModule;
let backgroundStore: typeof BackgroundStore;
let search: typeof SearchStore;
let workers: typeof BatchWorkersModule;
let optimalParty: typeof OptimalPartyModule;

beforeAll(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyPanel.tsx');
  watch = await import('./PartySearchWatch.tsx');
  faces = await import('./proposalFaces.ts');
  faceMembers = await import('./modern/ProposalFaceMembers.tsx');
  background = await import('./OptimalPartyBackground.tsx');
  backgroundStore = await import('../optimalBackground.ts');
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
  search.resetPartySearch();
  backgroundStore.setOptimalBackgroundEnabled(false);
  backgroundStore.setOptimalSkillTotal(optimalParty.DEFAULT_MIN_SKILL_TOTAL);
  workers.resetOptimalPartyWorkers();
  vi.unstubAllGlobals();
});

type Conditions = {
  team: TeamState;
  mode?: RaidMode;
  activeParty?: number;
  roster?: BuildSnapshot | null;
  /** ポップアップを置かない（入口を外した画面） */
  noPanel?: boolean;
  /** 提案の並びを顔の絵で出す（モダン UI の置き方） */
  faces?: boolean;
  onPreview?: (preview: ProposalPreview) => void;
  list?: CharacterIndex['characters'];
};

/** App と同じ置き方: 条件の見張りと裏の計算を画面の外に、ポップアップを画面（クラシック・モダン）に置く */
function screenOf(c: Conditions, onAdoptMembers: (members: readonly (number | null)[]) => void) {
  const { team, mode = 'solo', activeParty = 0, roster = null, noPanel = false, list = index } = c;
  const shared = { team, roster, otherPartyIds: new Map<number, unknown>(), masters, enemyMaster };
  const memory = memoryOf(team);
  const parties = { ...initialParties(mode), active: activeParty };
  return (
    <>
      <watch.PartySearchWatch {...shared} index={index} parties={parties} />
      <background.OptimalPartyBackground {...shared} index={index} baseUrl={BASE_URL} memory={memory} />
      {!noPanel && (
        <faces.ProposalFacesContext
          value={
            c.faces
              ? c.onPreview
                ? { ...faceMembers.PROPOSAL_FACES, onPreview: c.onPreview }
                : faceMembers.PROPOSAL_FACES
              : null
          }
        >
          <panel.OptimalPartyPopover
            {...shared}
            parties={parties}
            totals={[]}
            totalsPending={false}
            index={list}
            baseUrl={BASE_URL}
            memory={memory}
            onAdopt={() => {}}
            onAdoptMembers={onAdoptMembers}
            onAdoptParties={() => {}}
          />
        </faces.ProposalFacesContext>
      )}
    </>
  );
}

/** 1 スロットの計算の覚え（編成ごとに 1 つ。描き直しても同じものを渡す） */
const memories = new WeakMap<TeamState, OptimalPartyModule.OptimalPartyMemory>();
function memoryOf(team: TeamState) {
  if (!memories.has(team)) memories.set(team, optimalParty.createOptimalPartyMemory());
  return memories.get(team)!;
}

function renderScreen(c: Conditions) {
  const onAdoptMembers = vi.fn();
  const view = render(screenOf(c, onAdoptMembers));
  return { onAdoptMembers, rerender: (next: Conditions) => view.rerender(screenOf(next, onAdoptMembers)) };
}

const openButton = () => screen.getByRole('button', { name: '最適編成計算' });
const openDialog = () => {
  fireEvent.click(openButton());
  return screen.getByRole('dialog', { name: '最適編成計算' });
};

/** 「組み直す」が押せるようになるのを待って押す */
async function startSearch(dialog: HTMLElement) {
  const button = within(dialog).getByRole('button', { name: '組み直す' });
  await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
  fireEvent.click(button);
  expect(search.getPartySearch().kind).toBe('running');
}

/** 送られた件に、編成のニケごとの値の合計で答える */
function answerAll() {
  for (const w of liveWorkers()) {
    const request = w.last;
    if (request === undefined) continue;
    const total = request.input.slots.reduce((sum, s) => sum + (s === null ? 0 : WEIGHTS[s.character.resourceId]!), 0);
    w.reply({ ok: true, result: { totalDamage: total, slots: [], enemyNotes: [] } }, request);
  }
}

/** 探索が終わるまで、送られた件に答え続ける */
const finishSearch = () =>
  waitFor(
    () => {
      act(() => answerAll());
      expect(search.getPartySearch().kind).not.toBe('running');
    },
    { timeout: 10_000, interval: 2 },
  );

describe('この編成を組み直す（PartySearchPanel）', () => {
  it('searches from the current team, shows the progress, proposes the team, and places it on 入れる', async () => {
    const { onAdoptMembers } = renderScreen({ team: withCharacters([I, II, III, III2]) });
    const dialog = openDialog();
    await startSearch(dialog);
    const group = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    expect(within(group).getByRole('status').textContent).toContain('計算した編成');
    expect(within(group).getByRole('button', { name: '止める' })).toBeDefined();
    await finishSearch();
    // 空きの枠に、1 人だけの値がいちばん大きい III（ブリッド）が入る。いまの編成は変えない
    expect([...group.querySelectorAll('.party-search-row')].map((row) => row.textContent)).toEqual([
      'ネオン',
      'デルタ',
      'ラピ',
      'D',
      'ブリッド変更',
    ]);
    expect(group.textContent).toContain('+70.0%');
    expect(group.textContent).toContain(
      '育成状況が無いので、入れ替えたニケは、入れた枠に残っている育成の値で計算しています。',
    );
    expect(group.querySelector('.proposal-face')).toBeNull();
    expect(onAdoptMembers).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole('button', { name: '入れる' }));
    expect(onAdoptMembers).toHaveBeenCalledWith([I, II, III, III2, III3]);
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('says so when no better team is found, and offers nothing to place', async () => {
    renderScreen({ team: withCharacters([I, II, III, III2, III3]) });
    const dialog = openDialog();
    await startSearch(dialog);
    await finishSearch();
    const group = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    expect(group.textContent).toContain('いまの編成より良い編成は見つかりませんでした。');
    expect(within(group).queryByRole('button', { name: '入れる' })).toBeNull();
  });

  it('uses the remembered totals when searching again under the same conditions, with the same result', async () => {
    renderScreen({ team: withCharacters([I, II, III, III2, III3]) });
    const dialog = openDialog();
    await startSearch(dialog);
    await finishSearch();
    const first = search.getPartySearch();
    const sent = sentCount();
    await startSearch(dialog);
    await waitFor(() => expect(search.getPartySearch().kind).toBe('done'));
    // Worker には送らない。計算した編成の数は、覚えから返した分も数えるので変わらない
    expect(sentCount()).toBe(sent);
    expect(search.getPartySearch()).toEqual(first);
  });

  it('keeps searching when the popover is closed, marks the button, and shows the proposal when opened again', async () => {
    renderScreen({ team: withCharacters([I, II, III, III2]) });
    await startSearch(openDialog());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(openButton().textContent).toContain('計算中');
    await finishSearch();
    expect(search.getPartySearch().kind).toBe('done');
    expect(openButton().textContent).toContain('提案あり');
    const group = within(openDialog()).getByRole('group', { name: 'この編成を組み直す' });
    expect(within(group).getByRole('button', { name: '入れる' })).toBeDefined();
  });

  it('gives the best team so far when stopped', async () => {
    renderScreen({ team: withCharacters([I, II, III, III2]) });
    const dialog = openDialog();
    await startSearch(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: '止める' }));
    await waitFor(() => expect(search.getPartySearch().kind).toBe('done'));
    expect(dialog.textContent).toContain('途中で止めた');
    // 止めた後は、組を返してある（送った件は取り消す）
    expect(
      liveWorkers()
        .filter((w) => w.posted.length > 0)
        .every((w) => w.cancels > 0),
    ).toBe(true);
  });

  it('stops the one-slot computation and the background while searching, and lets them go on after', async () => {
    act(() => backgroundStore.setOptimalBackgroundEnabled(true));
    renderScreen({ team: withCharacters([I, II, III, III2]) });
    await waitFor(() => expect(sentCount()).toBeGreaterThan(0), { timeout: 5000 });
    const made = [...FakeWorker.instances];
    const dialog = openDialog();
    const swap = within(dialog).getByRole('group', { name: '1 スロットを入れ替える' });
    expect(within(swap).getByRole('button', { name: '計算' })).toBeDefined();
    await startSearch(dialog);
    // 同じ Worker の組を使う。1 スロットの欄は計算の部品を外し、裏の計算は止めた訳を出す
    expect(FakeWorker.instances).toEqual(made);
    expect(within(swap).queryByRole('button', { name: '計算' })).toBeNull();
    expect(swap.textContent).toContain('編成を組み直している間は使えません。');
    expect(backgroundStore.getOptimalBackground().progress.kind).toBe('searching');
    await finishSearch();
    expect(within(swap).getByRole('button', { name: '計算' })).toBeDefined();
    expect(backgroundStore.getOptimalBackground().progress.kind).toBe('paused');
    // ポップアップを閉じると、裏の計算が同じ組で続ける
    const before = sentCount();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(sentCount()).toBeGreaterThan(before), { timeout: 5000 });
    expect(FakeWorker.instances).toEqual(made);
  });

  it('keeps the chosen slot of the one-slot section over a search', async () => {
    renderScreen({ team: withCharacters([I, II, III, III2]) });
    const dialog = openDialog();
    const swap = within(dialog).getByRole('group', { name: '1 スロットを入れ替える' });
    fireEvent.change(within(swap).getByLabelText('入れ替えるスロット'), { target: { value: '3' } });
    await startSearch(dialog);
    await finishSearch();
    expect((within(swap).getByLabelText('入れ替えるスロット') as HTMLSelectElement).value).toBe('3');
  });

  it('does not use the remembered totals once a skill definition of the team becomes readable', async () => {
    const team = withCharacters([I, II, III, III2, III3]);
    const ids = [I, II, III, III2, III3];
    const characters = new Map(
      await Promise.all(ids.map(async (id) => [id, await loadCharacter(id, { baseUrl: BASE_URL })] as const)),
    );
    const definitions = new Map(
      await Promise.all(ids.map(async (id) => [id, await loadSkillDefinition(id, { baseUrl: BASE_URL })] as const)),
    );
    const skillsOf = (errors: ReadonlyMap<number, string>) => ({
      index: new Set(ids),
      indexError: null,
      fullySupported: null,
      definitions,
      errors,
    });
    const notes = {
      excluded: 0,
      excludedByUser: 0,
      skillFilter: { kind: 'noRoster' } as const,
      minSkillTotal: 0,
      slotGrowth: true,
    };
    const start = (errors: ReadonlyMap<number, string>) =>
      act(() =>
        search.startPartySearch({
          team,
          roster: null,
          masters,
          enemyMaster,
          characters,
          skills: skillsOf(errors),
          candidates: [],
          excluded: new Set(),
          locked: new Set(),
          notes,
        }),
      );
    const unreadable = new Map([[III, '読めない']]);
    start(unreadable);
    await finishSearch();
    const sent = sentCount();
    expect(sent).toBeGreaterThan(0);
    // 同じ読み込みの状況では、覚えから返す
    start(unreadable);
    await finishSearch();
    expect(sentCount()).toBe(sent);
    // 定義を読めたら、そのニケのいる並びの値は変わるので、計算し直す
    start(new Map());
    await finishSearch();
    expect(sentCount()).toBeGreaterThan(sent);
  });

  it('does not start while the data is loading, or when there is no one to place', async () => {
    renderScreen({ team: withCharacters([]), list: [] });
    const dialog = openDialog();
    const button = within(dialog).getByRole('button', { name: '組み直す' });
    await waitFor(() => expect(dialog.textContent).toContain('組み直せるニケがいません。'));
    fireEvent.click(button);
    expect(search.getPartySearch().kind).toBe('idle');
  });
});

describe('探索の条件の見張り（PartySearchWatch）', () => {
  const team = withCharacters([I, II, III, III2]);
  const roster = rosterOf({ [I]: [10, 10, 10], [II]: [10, 10, 10], [III]: [10, 10, 10], [III2]: [10, 10, 10] });
  // ブリッドはスキルレベルの合計が 12（既定の 15 に届かない）
  const rosterWithLow = rosterOf({
    ...Object.fromEntries([I, II, III, III2].map((id) => [id, [10, 10, 10]])),
    [III3]: [4, 4, 4],
  });

  it.each<[string, Conditions, Conditions]>([
    ['the team', { team }, { team: withCharacters([I, II, III, III3]) }],
    ['the selected party', { team }, { team, activeParty: 1 }],
    ['the raid mode', { team }, { team, mode: 'union' }],
    ['the roster', { team }, { team, roster }],
  ])('stops the search when %s changes', async (_name, before, after) => {
    const view = renderScreen(before);
    await startSearch(openDialog());
    view.rerender(after);
    expect(search.getPartySearch().kind).toBe('idle');
    // 止めた探索の答えが来ても、何も起きない
    act(() => answerAll());
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('stops the search when the minimum skill total changes the candidates', async () => {
    renderScreen({ team, roster: rosterWithLow });
    await startSearch(openDialog());
    act(() => backgroundStore.setOptimalSkillTotal(12));
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('drops the proposal when a condition changes after the search', async () => {
    const view = renderScreen({ team });
    await startSearch(openDialog());
    await finishSearch();
    expect(search.getPartySearch().kind).toBe('done');
    view.rerender({ team, activeParty: 1 });
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('goes on when only the order of the list changes', async () => {
    const view = renderScreen({ team });
    await startSearch(openDialog());
    view.rerender({ team, list: [...index].reverse() });
    expect(search.getPartySearch().kind).toBe('running');
    await finishSearch();
    expect(search.getPartySearch().kind).toBe('done');
  });

  it('shows the proposal with faces when the screen gives them (plan/design-optimal-party-build-faces.md)', async () => {
    const onPreview = vi.fn<(preview: ProposalPreview) => void>();
    renderScreen({ team: withCharacters([I, II, III, III2]), faces: true, onPreview });
    const dialog = openDialog();
    await startSearch(dialog);
    await finishSearch();
    const group = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    expect(group.querySelector('.party-search-row')).toBeNull();
    const shown = [...group.querySelectorAll('.proposal-face')];
    // 名前と、いまと違う枠の「変更」を読む。絵とバッジは読み上げない
    expect(shown.map((face) => face.textContent)).toEqual(['ネオン', 'デルタ', 'ラピ', 'D', 'ブリッド（変更）']);
    expect(shown.map((face) => face.classList.contains('proposal-face-moved'))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(
      shown.every((face) => face.querySelector('.proposal-face-visual')!.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);
    expect(shown.every((face) => face.querySelector('.char-visual') !== null)).toBe(true);
    expect(group.textContent).toContain('枠で囲んだ絵は、いまと違う枠です。');
    // 「編成の行で見る」は、選んでいる編成の並びと値を渡す（plan/design-optimal-party-build-preview.md 3.1 節）
    fireEvent.click(within(group).getByRole('button', { name: '編成の行で見る' }));
    const done = search.getPartySearch();
    if (done.kind !== 'done') throw new Error('not done');
    const preview = onPreview.mock.lastCall![0];
    expect(preview.source).toBe('search');
    expect([...preview.built]).toEqual([[0, done.proposal.members]]);
    expect(preview.total).toEqual({
      label: '編成01のダメージ',
      value: done.proposal.total,
      currentTotal: done.proposal.currentTotal,
    });
    expect(search.getPartySearch().kind).toBe('done');
  });

  it('goes on, and keeps the proposal, when the screen changes (the entry is taken off and put back)', async () => {
    const view = renderScreen({ team });
    await startSearch(openDialog());
    view.rerender({ team, noPanel: true });
    expect(search.getPartySearch().kind).toBe('running');
    view.rerender({ team });
    await finishSearch();
    expect(search.getPartySearch().kind).toBe('done');
    view.rerender({ team, noPanel: true });
    expect(search.getPartySearch().kind).toBe('done');
  });
});
