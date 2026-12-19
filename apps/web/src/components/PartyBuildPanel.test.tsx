// @vitest-environment happy-dom
// 最適編成計算のポップアップの「全部の編成を組む」の欄（PartyBuildPanel.tsx）と、探索を走らせる所（partySearch/buildStore.ts）:
// 始める → 進み具合と途中の提案 → 提案 → 全部を入れる。固定した編成を動かさないこと・選び直しの Worker・未対応の印。
// 条件の見張り（PartySearchWatch.tsx）: 選んでいる編成を切り替えても提案が残り（「この編成を組み直す」の結果は消える）、編成の編集・
// 候補から除くニケ・「組み直す」のチェック・モードの切り替えで消えること。探索の間は、ほかの計算が動かないこと。
// 候補から除くニケ（設定の欄と、「この編成を組み直す」での扱い）・残した提案（SavedProposals.tsx）・別解の一覧（PartyBuildAlternatives.tsx）も、ここで見る。
// キャラとスキル定義は packages/core/data から読み（fetch の代わり）、計算は偽の Worker が答える（編成のニケごとの値の合計）。
// ファイルごとに隔離しないので、前後でモジュールを読み直す（PartySearchPanel.test.tsx と同じ）
import {
  loadBuildMasters,
  loadCharacterIndex,
  loadEnemyPresets,
  type BuildMasters,
  type BuildSnapshot,
  type CharacterIndex,
  type Element,
  type EnemyPresetMaster,
} from '@nikke/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { coreDataFetch } from '../__tests__/coreData.ts';
import { FakeWorker, installFakeWorker, liveWorkers } from '../__tests__/fakeWorker.ts';
import { rosterOf, withBoss, withCharacters } from '../__tests__/team.ts';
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
import type { ProposalPreview } from '../proposalPreview.ts';
import { selectBest, selectTop, type SelectRequest, type SelectTopRequest } from '../partySearch/select.ts';
import { teamReducer, type TeamState } from '../team.ts';
import type * as BatchWorkersModule from '../batchWorkers.ts';
import type * as BackgroundStore from '../optimalBackground.ts';
import type * as OptimalPartyModule from '../optimalParty.ts';
import type * as BuildStore from '../partySearch/buildStore.ts';
import type * as DirectivesModule from '../partySearch/directives.ts';
import type * as SavedModule from '../partySearch/savedProposals.ts';
import type * as SearchStore from '../partySearch/store.ts';
import type * as PanelModule from './OptimalPartyPanel.tsx';
import type * as SettingsModule from './OptimalPartySettings.tsx';
import type * as WatchModule from './PartySearchWatch.tsx';
import type * as FacesModule from './proposalFaces.ts';
import type * as FaceMembersModule from './modern/ProposalFaceMembers.tsx';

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
let faces: typeof FacesModule;
let faceMembers: typeof FaceMembersModule;
let backgroundStore: typeof BackgroundStore;
let build: typeof BuildStore;
let directives: typeof DirectivesModule;
let saved: typeof SavedModule;
let search: typeof SearchStore;
let workers: typeof BatchWorkersModule;
let optimalParty: typeof OptimalPartyModule;

beforeAll(async () => {
  vi.resetModules();
  panel = await import('./OptimalPartyPanel.tsx');
  settings = await import('./OptimalPartySettings.tsx');
  watch = await import('./PartySearchWatch.tsx');
  faces = await import('./proposalFaces.ts');
  faceMembers = await import('./modern/ProposalFaceMembers.tsx');
  backgroundStore = await import('../optimalBackground.ts');
  build = await import('../partySearch/buildStore.ts');
  directives = await import('../partySearch/directives.ts');
  saved = await import('../partySearch/savedProposals.ts');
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
  directives.resetDirectives();
  saved.resetSavedProposals();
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
  /** 敵のデータを読み込む前の画面にするとき */
  enemyUnloaded?: boolean;
  /** 提案の並びを顔の絵で出す（モダン UI の置き方） */
  faces?: boolean;
  /** 提案を編成の行で見る（モダン UI の置き方。faces と一緒に使う） */
  onPreview?: (preview: ProposalPreview) => void;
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
  const shared = {
    team,
    roster,
    otherPartyIds: otherPartyResourceIds(parties),
    masters,
    enemyMaster: c.enemyUnloaded ? null : enemyMaster,
  };
  return (
    <faces.ProposalFacesContext
      value={
        c.faces
          ? c.onPreview
            ? { ...faceMembers.PROPOSAL_FACES, onPreview: c.onPreview }
            : faceMembers.PROPOSAL_FACES
          : null
      }
    >
      <watch.PartySearchWatch {...shared} index={index} parties={parties} />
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
    </faces.ProposalFacesContext>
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

/** 偽の Worker が、敵の属性で足す値（無ければ足さない。テストごとに戻す） */
let enemyBonus: ((ids: readonly (number | null)[], element: Element | null) => number) | null = null;
afterEach(() => {
  enemyBonus = null;
});

/**
 * 送られた件に答える。計算は、編成のニケごとの値の合計（と、enemyBonus）。内訳のある計算では、ポリに未対応の注記を付ける。
 * 選び直しと、上位の組を集める走りは、select.ts の答え（crashSelect なら、その Worker を落とす）
 */
function answerAll(crashSelect = false) {
  for (const w of liveWorkers()) {
    const request = w.last;
    if (request === undefined) continue;
    const select = selectRequestOf(request);
    if (select !== null) {
      if (crashSelect) w.crash();
      else {
        const data = 'top' in select ? selectTop(select as SelectTopRequest) : selectBest(select);
        w.dispatchEvent(new MessageEvent('message', { data }));
      }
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
    const totalDamage = weightOf(ids) + (enemyBonus?.(ids, request.input.enemy.element) ?? 0);
    w.reply({ ok: true, result: { totalDamage, slots, enemyNotes: [] } }, request);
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

/** もう一度組む（「組み直す」のチェックはそのまま） */
async function buildOnceMore(group: HTMLElement) {
  await start(group);
  await finish();
  expect(build.getPartyBuild().kind).toBe('done');
}

/** 編成 01: ネオン・デルタ・ラピ（60）、編成 02: D（40） */
const BASE = () => setOf([I, II, III], [III2]);

describe('提案の並びを顔の絵で出す（plan/design-optimal-party-build-faces.md）', () => {
  it('shows the rows of the proposal and of a saved proposal with faces, and marks the slots that differ', async () => {
    const { group } = await buildOnce({ ...BASE(), faces: true });
    expect(group.querySelector('.party-build-member')).toBeNull();
    const rows = [...group.querySelectorAll('.party-build-list')][0]!.querySelectorAll<HTMLElement>('.party-build-row');
    const facesOf = (row: HTMLElement) => [...row.querySelectorAll('.proposal-face')];
    // 編成 01: いまは ネオン・デルタ・ラピ・空・空。提案は 5 人で、3 枠目から後が違う
    expect(facesOf(rows[0]!).map((face) => face.querySelector('.proposal-face-name')!.textContent)).toEqual([
      'ネオン',
      'デルタ',
      'ブリッド',
      'D',
      'ラピ',
    ]);
    expect(facesOf(rows[0]!).map((face) => face.classList.contains('proposal-face-moved'))).toEqual([
      false,
      false,
      true,
      true,
      true,
    ]);
    expect(facesOf(rows[0]!)[2]!.textContent).toBe('ブリッド（変更）');
    // 空きの枠は、絵の代わりに枠だけを出し、名前の所に「空」
    const empty = facesOf(rows[2]!)[0]!;
    expect(empty.textContent).toBe('空');
    expect(empty.querySelector('.proposal-face-empty')).not.toBeNull();
    expect(empty.querySelector('.char-visual')).toBeNull();
    expect(group.textContent).toContain('枠で囲んだ絵は、いまと違う枠です。');
    expect(group.textContent).not.toContain('下線の名前は');
    fireEvent.click(within(group).getByRole('button', { name: 'この提案を残す' }));
    const list = within(group).getByRole('group', { name: '残した提案' });
    expect(list.querySelectorAll('.proposal-face').length).toBe(rows.length * 5);
    // プレビューに入る関数を渡さない画面では、「編成の行で見る」は出ない
    expect(within(group).queryByRole('button', { name: '編成の行で見る' })).toBeNull();
  });
});

describe('提案を編成の行で見る（plan/design-optimal-party-build-preview.md 3.1 節）', () => {
  it('hands the screen what 全部を入れる・選んだ編成を入れる・a saved proposal would place', async () => {
    const onPreview = vi.fn<(preview: ProposalPreview) => void>();
    const { group, onAdoptParties } = await buildOnce({ ...BASE(), faces: true, onPreview });
    const proposal = build.getPartyBuild();
    if (proposal.kind !== 'done') throw new Error('not done');
    const rows = proposal.proposal.view.rows;
    fireEvent.click(within(group).getByRole('button', { name: '編成の行で見る' }));
    const whole = onPreview.mock.lastCall![0];
    expect(whole.source).toBe('build');
    const placed = rows.filter((row) => !row.fixed);
    expect([...whole.built]).toEqual(placed.map((row) => [row.party, row.members]));
    expect(whole.total).toEqual({
      label: '提案の合計',
      value: proposal.proposal.view.total,
      currentTotal: proposal.proposal.view.currentTotal,
    });
    expect(whole.rows.get(0)).toMatchObject({ total: rows[0]!.total, currentTotal: rows[0]!.currentTotal });
    // 見るだけでは、置かない・提案も消さない
    expect(onAdoptParties).not.toHaveBeenCalled();
    expect(build.getPartyBuild().kind).toBe('done');
    // 一部の編成だけ: 選んだ編成だけを渡し、合計は渡さない
    fireEvent.click(within(group).getByRole('checkbox', { name: '編成02を入れる' }));
    fireEvent.click(within(group).getByRole('button', { name: '編成の行で見る' }));
    const part = onPreview.mock.lastCall![0];
    expect([...part.built.keys()]).toEqual(placed.filter((row) => row.party !== 1).map((row) => row.party));
    expect(part.total).toBeNull();
    // 残した提案
    fireEvent.click(within(group).getByRole('checkbox', { name: '編成02を入れる' }));
    fireEvent.click(within(group).getByRole('button', { name: 'この提案を残す' }));
    const list = within(group).getByRole('group', { name: '残した提案' });
    fireEvent.click(within(list).getByRole('button', { name: '編成の行で見る' }));
    const kept = onPreview.mock.lastCall![0];
    expect(kept.source).toBe('saved');
    expect([...kept.built]).toEqual(placed.map((row) => [row.party, row.members]));
    expect(kept.total).toMatchObject({ label: '残した提案の合計', value: proposal.proposal.view.total });
    expect(kept.notes).toEqual([]);
    // 渡した「入れる」は、欄の「入れる」と同じ動き（残した提案は置くだけ。探索の提案は、置いた後に消す）
    kept.adopt();
    expect(onAdoptParties).toHaveBeenLastCalledWith(kept.built);
    expect(build.getPartyBuild().kind).toBe('done');
    part.adopt();
    expect(onAdoptParties).toHaveBeenLastCalledWith(part.built);
    expect(build.getPartyBuild().kind).toBe('idle');
  });
});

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
    // 間接の印は、HP を動かす notes（デルタ）と、HP を読む効果（ブリッド）が同じ編成にいる編成 01 に付く。
    // ポリの間接の notes（防御力・バリア）は、読む側がいないので数えない
    expect(rows[0]).toContain('間接あり');
    expect(rows[1]).not.toContain('間接あり');
    expect(group.textContent).toContain(
      '「間接あり」の編成には、計算に入っていない値（HP・防御力など）を読む効果があります。',
    );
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

  it('drops the proposal when the mode changes, and offers to build in the union raid too', async () => {
    const base = BASE();
    const { group, rerender } = await buildOnce(base);
    rerender({ ...base, parties: initialParties('union') });
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(within(group).getByRole('button', { name: '組む' })).toBeTruthy();
    expect(within(group).getAllByRole('checkbox', { name: /^編成/ })).toHaveLength(3);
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
    // 固定するニケは、どちらの欄でも変えられない（変えると、走っている探索が消える）
    const fixButtons = (in_: HTMLElement) =>
      within(within(in_).getByRole('group', { name: `${partyLabel(0)}の固定するニケ` })).getAllByRole('button');
    expect(fixButtons(searchGroup).every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(fixButtons(group).every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    fireEvent.click(within(searchGroup).getByRole('button', { name: '組み直す' }));
    expect(search.getPartySearch().kind).toBe('idle');
    expect(screen.getByRole('button', { name: /最適編成計算/ }).textContent).toContain('計算中');
    await finish();
    expect(screen.getByRole('button', { name: /最適編成計算/ }).textContent).toContain('提案あり');
    // 逆: この編成を組み直している間は、始められない
    fireEvent.click(within(searchGroup).getByRole('button', { name: '組み直す' }));
    expect(search.getPartySearch().kind).toBe('running');
    expect(group.textContent).toContain('「この編成を組み直す」の計算が終わるまで使えません。');
    expect(fixButtons(searchGroup).every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(fixButtons(group).every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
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

describe('結果の扱い（plan/design-optimal-party-build-stage2b.md 3 節）', () => {
  const pick = (group: HTMLElement, i: number) =>
    within(group).getByRole<HTMLInputElement>('checkbox', { name: `${partyLabel(i)}を入れる` });

  it('places only the checked parties, and tells which party gets empty seats', async () => {
    const { group, onAdoptParties } = await buildOnce(BASE());
    // 行のチェックは、組み直す編成にだけ出る。既定は、全部にチェック
    expect(pick(group, 0).checked).toBe(true);
    expect(pick(group, 1).checked).toBe(true);
    expect(within(group).queryByRole('checkbox', { name: `${partyLabel(2)}を入れる` })).toBeNull();
    fireEvent.click(pick(group, 1));
    // 編成 01 だけを入れると、編成 02 の D が編成 01 へ移る
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
    expect(group.textContent).toContain(`入れると、${partyLabel(1)}に空きが 1 つできます。`);
    expect(group.textContent).toContain('一部の編成だけを入れた後の合計は、計算していません。');
    fireEvent.click(within(group).getByRole('button', { name: '選んだ編成を入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([[0, [I, II, III3, III2, III]]]);
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('lets a checked party be placed though the sum is not larger, and nothing when no party is checked', async () => {
    // 編成 02 の提案（ポリだけ）は、いまより小さい。編成 02 だけでも、いまと違う枠があれば入れられる
    const { group, onAdoptParties } = await buildOnce(BASE());
    fireEvent.click(pick(group, 0));
    expect(group.textContent).not.toContain('に空きが');
    // 編成 02 から外れる D は、編成 01 を入れないので、どの編成にもいなくなる
    expect(group.textContent).toContain('入れると、どの編成からも外れるニケ: D');
    fireEvent.click(within(group).getByRole('button', { name: '選んだ編成を入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([[1, [II2, null, null, null, null]]]);
  });

  it('asks to check a party when none is checked, and checks every party again for the next proposal', async () => {
    const { group } = await buildOnce(BASE());
    fireEvent.click(pick(group, 0));
    fireEvent.click(pick(group, 1));
    expect(within(group).queryByRole('button', { name: '選んだ編成を入れる' })).toBeNull();
    expect(group.textContent).toContain('入れる編成を、1 つ以上選んでください。');
    await buildOnceMore(group);
    expect(pick(group, 0).checked).toBe(true);
    expect(within(group).getByRole('button', { name: '全部を入れる' })).toBeDefined();
  });

  it('keeps what it computed after the proposal is placed, and when members that have the roster values move', async () => {
    const c = BASE();
    const { group, rerender } = await buildOnce(c);
    const asked = () => FakeWorker.instances.reduce((sum, w) => sum + w.posted.length, 0);
    const first = asked();
    // 提案を入れた後の編成（どのニケも既定の育成）: 提案は消えるが、覚えは残る
    rerender(setOf([I, II, III3, III2, III], [II2]));
    expect(build.getPartyBuild().kind).toBe('idle');
    await buildOnceMore(group);
    const second = asked() - first;
    expect(second).toBeLessThan(first / 4);
    // 既定と違う育成のニケが編成に入ると、覚えを捨てる
    const grown = setOf([I, II, III3, III2, III], [II2]);
    rerender({
      ...grown,
      team: teamReducer(grown.team, { type: 'setGrowth', index: 0, growth: { grade: 10, core: 7 } }),
    });
    await buildOnceMore(group);
    expect(asked() - first - second).toBeGreaterThan(second * 2);
  });

  it('keeps what it computed for an enemy while another enemy is set (plan/design-optimal-party-build-stage4.md 2.5)', async () => {
    const c = BASE();
    const { group, rerender } = await buildOnce(c);
    const asked = () => FakeWorker.instances.reduce((sum, w) => sum + w.posted.length, 0);
    const first = asked();
    // 敵を替えると、提案は消え、その敵の分を計算する
    const wind = { ...c, team: teamReducer(c.team, { type: 'setEnemy', enemy: { ...c.team.enemy, element: 'Wind' } }) };
    rerender(wind);
    expect(build.getPartyBuild().kind).toBe('idle');
    await buildOnceMore(group);
    const second = asked() - first;
    expect(second).toBeGreaterThan(first / 2);
    // 前の敵に戻すと、前の覚えを使う
    rerender(c);
    expect(build.getPartyBuild().kind).toBe('idle');
    await buildOnceMore(group);
    expect(asked() - first - second).toBeLessThan(first / 4);
  });

  it('goes on with さらに探す twice, counting only the runs that were not stopped', async () => {
    const { group } = await buildOnce(BASE());
    const before = rowMembers(group);
    const extend = () => within(group).getByRole('button', { name: 'さらに探す' });
    await waitFor(() => expect(extend().getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    fireEvent.click(extend());
    const running = build.getPartyBuild();
    expect(running.kind).toBe('running');
    // 走りの間も、前の提案を出す
    expect(rowMembers(group)).toEqual(before);
    // 途中で止めた走りは、数えない
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
    expect(group.textContent).not.toContain('「さらに探す」で足した探索');
    expect(rowMembers(group)).toEqual(before);
    for (const count of [1, 2]) {
      fireEvent.click(extend());
      await waitFor(
        () => {
          act(() => answerAll());
          expect(within(group).getByRole('status').textContent).toContain('並び順を試す入れ替え');
        },
        { timeout: 20_000, interval: 2 },
      );
      await finish();
      expect(build.getPartyBuild().kind).toBe('done');
      expect(group.textContent).toContain(`「さらに探す」で足した探索: ${count} 回`);
    }
    expect(within(group).queryByRole('button', { name: 'さらに探す' })).toBeNull();
    expect(group.textContent).toContain('これ以上の探索はありません。');
    // 提案より小さくはならない
    expect(rowMembers(group)[0]!.slice().sort()).toEqual(before[0]!.slice().sort());
  });

  it('does not offer さらに探す or the checks for a proposal with no teams', async () => {
    const { group } = renderScreen(BASE());
    fixEmptyParties(group);
    await start(group);
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
    expect(within(group).queryByRole('button', { name: 'さらに探す' })).toBeNull();
    expect(within(group).queryByRole('checkbox', { name: `${partyLabel(0)}を入れる` })).toBeNull();
  });
});

describe('残した提案（plan/design-optimal-party-build-stage2b.md 4 節）', () => {
  const saveButton = (group: HTMLElement) => within(group).getByRole('button', { name: 'この提案を残す' });
  /** 「残した提案」の一覧の、開いた行 */
  const savedItems = (group: HTMLElement) => {
    const list = within(group).queryByRole('group', { name: '残した提案' });
    const items = list === null ? [] : [...list.querySelectorAll<HTMLDetailsElement>('details')];
    for (const item of items) item.open = true;
    return items;
  };

  it('keeps the proposal in the list when it is dropped, and places its parties on 入れる', async () => {
    const base = BASE();
    const { group, onAdoptParties, rerender } = await buildOnce(base);
    expect(savedItems(group)).toHaveLength(0);
    fireEvent.click(saveButton(group));
    // 同じ提案は、2 度残せない
    expect(saveButton(group).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(saveButton(group));
    expect(savedItems(group)).toHaveLength(1);
    // 編成を変えると、提案は消えるが、残した提案は消えない。値の条件は同じなので、いまの合計との差が出る
    const edited = { ...base, team: teamReducer(base.team, { type: 'clearSlot', index: 0 }) };
    rerender(edited);
    expect(build.getPartyBuild().kind).toBe('idle');
    const [item] = savedItems(group);
    expect(item!.textContent).toContain('合計 175');
    expect(item!.textContent).toContain('いまとの差 +94.4%');
    expect(item!.textContent).toContain(`固定した編成: ${partyLabel(2)}・${partyLabel(3)}・${partyLabel(4)}`);
    expect(item!.textContent).not.toContain('値は、残した時のものです');
    fireEvent.click(within(item!).getByRole('button', { name: '入れる' }));
    expect([...onAdoptParties.mock.calls[0]![0]]).toEqual([
      [0, [I, II, III3, III2, III]],
      [1, [II2, null, null, null, null]],
    ]);
    // 入れても、一覧に残る。「消す」で消える
    expect(savedItems(group)).toHaveLength(1);
    fireEvent.click(within(item!).getByRole('button', { name: '消す' }));
    expect(savedItems(group)).toHaveLength(0);
    expect(localStorage.getItem('nikke-calc.optimalParty.savedProposals')).toContain('"proposals":[]');
  });

  it('says that the values are old when a setting changes, and does not compare them with the current sum', async () => {
    const base = BASE();
    const { group, rerender } = await buildOnce(base);
    fireEvent.click(saveButton(group));
    rerender({ ...base, team: teamReducer(base.team, { type: 'setDuration', durationSeconds: 60 }) });
    const [item] = savedItems(group);
    expect(item!.textContent).toContain('残した後に、育成・敵・設定のどれかが変わりました。値は、残した時のものです。');
    expect(item!.textContent).not.toContain('いまとの差');
    expect(item!.textContent).not.toContain('いまの合計');
    // 古い提案も、入れられる
    expect(within(item!).getByRole('button', { name: '入れる' }).getAttribute('aria-disabled')).toBe('false');
  });

  it('says that the values are old when a party that was fixed changes, and tells the seats that get empty', async () => {
    // 編成 02（D）を固定して組む。残した後に、編成 02 をブリッドに変える（残した提案の編成 01 に、ブリッドがいる）
    const base = BASE();
    const { group, onAdoptParties, rerender } = renderScreen(base);
    fixEmptyParties(group);
    toggle(group, 1);
    await start(group);
    await finish();
    fireEvent.click(saveButton(group));
    rerender(setOf([I, II, III], [III3]));
    const [item] = savedItems(group);
    expect(item!.textContent).toContain('値は、残した時のものです');
    expect(item!.textContent).toContain(`入れると、${partyLabel(1)}に空きが 1 つできます。`);
    fireEvent.click(within(item!).getByRole('button', { name: '入れる' }));
    const built = onAdoptParties.mock.calls[0]![0];
    expect([...built.keys()]).toEqual([0]);
    expect(built.get(0)).toContain(III3);
  });

  it('places an empty seat for a character that is not in the list any more, and not while a search runs', async () => {
    const base = BASE();
    const { group, onAdoptParties, rerender } = await buildOnce(base);
    fireEvent.click(saveButton(group));
    const all = index;
    try {
      index = all.filter((c) => c.resourceId !== III3);
      rerender(base);
      const [item] = savedItems(group);
      expect(item!.textContent).toContain('いまの一覧に無いニケの枠は、空きにして入れます。');
      fireEvent.click(within(item!).getByRole('button', { name: '入れる' }));
      expect(onAdoptParties.mock.calls[0]![0].get(0)).toEqual([I, II, null, III2, III]);
    } finally {
      index = all;
    }
    rerender(base);
    await start(group);
    const [item] = savedItems(group);
    expect(within(item!).getByRole('button', { name: '入れる' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
  });

  it('does not offer to keep a proposal with no teams', async () => {
    const { group } = renderScreen(BASE());
    fixEmptyParties(group);
    await start(group);
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
    expect(within(group).queryByRole('button', { name: 'この提案を残す' })).toBeNull();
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
    expect(group.textContent).toContain('指定を守った組なので、いまの合計よりダメージが下がります。');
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

describe('指定（固定するニケ・必ず入れるニケ。plan/design-optimal-party-build-stage2b.md 2 節）', () => {
  /** 編成 i の、名前が name のニケの「固定する」ボタン */
  const fixButton = (group: HTMLElement, i: number, name: string) =>
    within(within(group).getByRole('group', { name: `${partyLabel(i)}の固定するニケ` })).getByRole('button', { name });
  const requireNikke = (group: HTMLElement, id: number) =>
    fireEvent.change(within(group).getByRole('combobox', { name: /必ず入れるニケ/ }), {
      target: { value: String(id) },
    });

  it('keeps a fixed member in its party, and drops the proposal when the directive changes', async () => {
    // 編成 02 の D を固定する（固定しなければ、D は編成 01 に入る）
    const { group, onAdoptParties } = renderScreen(BASE());
    fixEmptyParties(group);
    const button = fixButton(group, 1, 'D');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await start(group);
    // 探索の間は、指定を変えられない
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    await finish();
    const rows = rowMembers(group);
    expect(rows[1]).toContain('D');
    expect(rows[0]).not.toContain('D');
    expect(
      rows
        .slice(0, 2)
        .flat()
        .filter((name) => name !== '空'),
    ).toHaveLength(6);
    expect(rowTexts(group)[1]).not.toContain('固定');
    expect(group.textContent).toContain('指定: 固定するニケ 1 人・必ず入れるニケ 0 人');
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    expect(onAdoptParties.mock.calls[0]![0].get(1)).toContain(III2);
    // 指定を変えると、提案は消える
    await buildOnceMore(group);
    fireEvent.click(fixButton(group, 1, 'D'));
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('puts a required member in the proposal, though it is not a candidate by the skill levels', async () => {
    // ブリッドは、スキルレベルの合計が届かない（候補にならない）
    const high = [10, 10, 10] as const;
    const roster = rosterOf({ [I]: high, [II]: high, [II2]: high, [III]: high, [III2]: high, [III3]: [1, 1, 1] });
    const first = await buildOnce({ ...BASE(), roster });
    expect(rowMembers(first.group).flat()).not.toContain('ブリッド');
    requireNikke(first.group, III3);
    expect(build.getPartyBuild().kind).toBe('idle');
    const list = within(first.group).getByRole('list', { name: '必ず入れるニケ' });
    expect(list.textContent).toContain('ブリッド');
    await buildOnceMore(first.group);
    expect(rowMembers(first.group).flat()).toContain('ブリッド');
    expect(first.group.textContent).toContain('指定: 固定するニケ 0 人・必ず入れるニケ 1 人');
    // 外すと、提案は消える
    fireEvent.click(within(list).getByRole('button', { name: 'ブリッドを、必ず入れるニケから外す' }));
    expect(build.getPartyBuild().kind).toBe('idle');
    expect(directives.getDirectives('solo').required.size).toBe(0);
  });

  it('lets a smaller proposal be placed when a required member is in no party', async () => {
    // 編成 01 だけを組み直す。値の大きい 5 人がいて、必ず入れるポリ（5）は、だれかと替わる
    const { group, onAdoptParties } = renderScreen(setOf([I, II, III, III2, III3], []));
    for (const i of [1, 2, 3, 4]) toggle(group, i);
    requireNikke(group, II2);
    await start(group);
    await finish();
    // 偽の Worker の値はニケの値の合計なので、いちばん弱いネオンと替わる
    expect(rowMembers(group)[0]).toEqual(expect.arrayContaining(['ポリ', 'デルタ', 'ラピ', 'D', 'ブリッド']));
    expect(group.textContent).toContain('指定を守った組なので、いまの合計よりダメージが下がります。');
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    expect(onAdoptParties.mock.calls[0]![0].get(0)).toContain(II2);
  });

  it('does not let a smaller proposal be placed for a fixed member that is excluded', async () => {
    // 6 人ともいる（合計はもう増えない）。編成 01 のブリッドは、候補から除くニケ
    const full = () => setOf([I, II, III, III2, III3], [II2]);
    act(() => backgroundStore.setOptimalExcluded([III3]));
    const { group } = renderScreen(full());
    fixEmptyParties(group);
    // ブリッドを固定すると、除かない（合計が下がる提案を入れられる扱いにしない）
    fireEvent.click(fixButton(group, 0, 'ブリッド'));
    await start(group);
    await finish();
    expect(rowMembers(group)[0]).toContain('ブリッド');
    expect(group.textContent).toContain('いまの編成より良い組は見つかりませんでした。');
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
    // 固定を外すと、ブリッドを除いた組（合計が下がる）を入れられる
    fireEvent.click(fixButton(group, 0, 'ブリッド'));
    await buildOnceMore(group);
    expect(rowMembers(group).flat()).not.toContain('ブリッド');
    expect(group.textContent).toContain('指定を守った組なので、いまの合計よりダメージが下がります。');
    expect(within(group).getByRole('button', { name: '全部を入れる' })).toBeDefined();
  });

  it('does not start with more required members than the seats that are not fixed', async () => {
    // 編成 01 の 5 人を固定し、編成 01 だけを組み直す（空いている枠は無い）
    const { group } = renderScreen(setOf([I, II, III, III2, II2], []));
    for (const i of [1, 2, 3, 4]) toggle(group, i);
    for (const name of ['ネオン', 'デルタ', 'ラピ', 'D', 'ポリ']) fireEvent.click(fixButton(group, 0, name));
    const button = within(group).getByRole('button', { name: '組む' });
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    requireNikke(group, III3);
    expect(group.textContent).toContain('必ず入れるニケが、組み直す編成の、固定していない枠より多いです。');
    fireEvent.click(button);
    expect(build.getPartyBuild().kind).toBe('idle');
    // 固定を 1 人外すと、始められる
    fireEvent.click(fixButton(group, 0, 'ポリ'));
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'), { timeout: 5000 });
    // 固定する編成にいるニケ・固定したニケは、もう満たしている（枠を使わない）
    fireEvent.click(fixButton(group, 0, 'ポリ'));
    fireEvent.click(within(group).getByRole('button', { name: 'ブリッドを、必ず入れるニケから外す' }));
    requireNikke(group, I);
    expect(group.textContent).not.toContain('固定していない枠より多いです。');
  });

  it('does not start with a required member whose skill definition cannot be read', async () => {
    const baseUrl = '/party-build-unreadable-test/';
    const brokenFetch = coreDataFetch(baseUrl);
    vi.stubGlobal('fetch', (url: string | URL | Request) =>
      String(url).includes(`skills/${III3}.json`)
        ? Promise.resolve(new Response('', { status: 404 }))
        : brokenFetch(url),
    );
    const { group } = renderScreen({ ...BASE(), baseUrl });
    fixEmptyParties(group);
    requireNikke(group, III3);
    await waitFor(
      () => expect(group.textContent).toContain('スキル定義を読めないニケは、必ず入れるニケにできません: ブリッド'),
      { timeout: 5000 },
    );
    fireEvent.click(within(group).getByRole('button', { name: '組む' }));
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('drops the directives that stop fitting, and keeps the directives of each raid mode apart', async () => {
    const base = setOf([I, II, III], [III2]);
    const { group, rerender } = renderScreen(base);
    fireEvent.click(fixButton(group, 0, 'ラピ'));
    fireEvent.click(fixButton(group, 1, 'D'));
    requireNikke(group, III3);
    // ユニオンレイドに切り替えても、ソロレイドの指定は消えず、ユニオンレイドの指定にもならない
    rerender({ ...base, parties: initialParties('union') });
    expect([...directives.getDirectives('solo').fixedNikkes.keys()]).toEqual([0, 1]);
    expect(directives.getDirectives('solo').required.size).toBe(1);
    expect(directives.getDirectives('union').fixedNikkes.size).toBe(0);
    expect(directives.getDirectives('union').required.size).toBe(0);
    rerender(base);
    expect(fixButton(group, 0, 'ラピ').getAttribute('aria-pressed')).toBe('true');
    // ラピが編成 01 からいなくなると、その指定は消える
    rerender({ ...base, team: teamReducer(base.team, { type: 'clearSlot', index: 2 }) });
    await waitFor(() => expect([...directives.getDirectives('solo').fixedNikkes.keys()]).toEqual([1]));
    // 候補から除くニケにすると、必ず入れるニケから外れる
    act(() => backgroundStore.setOptimalExcluded([III3]));
    await waitFor(() => expect(directives.getDirectives('solo').required.size).toBe(0));
  });

  it('keeps a fixed member in この編成を組み直す, and drops its result when the fixed members change', async () => {
    // ブリッド（70）が控えにいる。いちばん弱いポリ（5）を固定すると、次に得な入れ替え（デルタ → ブリッド）になる
    const { dialog, group } = renderScreen(setOf([I, II, III, III2, II2], []));
    const searchGroup = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    fireEvent.click(fixButton(searchGroup, 0, 'ポリ'));
    // 同じ指定が、「全部の編成を組む」の欄にも出る
    expect(fixButton(group, 0, 'ポリ').getAttribute('aria-pressed')).toBe('true');
    const run = async () => {
      const button = within(searchGroup).getByRole('button', { name: '組み直す' });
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
      return state.kind === 'done' ? [...state.proposal.members].sort((a, b) => a! - b!) : null;
    };
    expect(await run()).toEqual([II2, III, I, III2, III3].sort((a, b) => a - b));
    // 必ず入れるニケ・組み直す編成のチェックを変えても、この結果は消えない
    requireNikke(group, III3);
    toggle(group, 4);
    expect(search.getPartySearch().kind).toBe('done');
    fireEvent.click(fixButton(searchGroup, 0, 'ポリ'));
    expect(search.getPartySearch().kind).toBe('idle');
    // 固定しなければ、ポリが替わる
    expect(await run()).toEqual([I, II, III, III2, III3].sort((a, b) => a - b));
    // ほかの編成の固定するニケを変えても、この結果は消えない
    act(() => directives.setNikkeFixed('solo', 1, III3, true));
    expect(search.getPartySearch().kind).toBe('done');
    act(() => directives.setNikkeFixed('solo', 0, I, true));
    expect(search.getPartySearch().kind).toBe('idle');
  });

  it('keeps the proposal when the directives of another raid mode change, and drops it when its own change', async () => {
    await buildOnce(BASE());
    act(() => directives.setOwnOnly('union', true));
    act(() => directives.setNikkeRequired('union', III3, true));
    expect(build.getPartyBuild().kind).toBe('done');
    act(() => directives.setNikkeRequired('solo', III3, true));
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('offers to fix members in この編成を組み直す in the union raid, apart from the solo raid', async () => {
    const base = BASE();
    const { dialog, rerender } = renderScreen({ ...base, parties: initialParties('union') });
    const searchGroup = within(dialog).getByRole('group', { name: 'この編成を組み直す' });
    const fixButtons = () =>
      within(within(searchGroup).getByRole('group', { name: /固定するニケ/ })).getAllByRole('button');
    fireEvent.click(fixButtons()[0]!);
    expect(fixButtons()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(directives.getDirectives('union').fixedNikkes.get(0)?.size).toBe(1);
    // ソロレイドの指定には、入らない
    expect(directives.getDirectives('solo').fixedNikkes.size).toBe(0);
    rerender(base);
    expect(fixButtons()[0]!.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('いまの編成のニケだけで組む・残した提案を材料に足す（plan/design-optimal-party-build-stage3.md 3・4 節）', () => {
  const ownOnlyCheck = (group: HTMLElement) =>
    within(group).getByRole('checkbox', { name: 'いまの編成のニケだけで組む' });

  it('builds with only the members of the parties to rebuild, and drops the proposal when the check changes', async () => {
    const { group } = renderScreen(BASE());
    fixEmptyParties(group);
    fireEvent.click(ownOnlyCheck(group));
    await start(group);
    // 探索の間は、変えられない
    expect(ownOnlyCheck(group).getAttribute('aria-disabled')).toBe('true');
    await finish();
    expect(build.getPartyBuild().kind).toBe('done');
    const names = rowMembers(group).flat();
    expect(names).not.toContain('ブリッド');
    expect(names).not.toContain('ポリ');
    expect(names.filter((name) => name !== '空').sort()).toEqual(['D', 'デルタ', 'ネオン', 'ラピ'].sort());
    expect(group.textContent).toContain('指定: いまの編成のニケだけで組む');
    // 残した提案の指定の要約にも出る
    fireEvent.click(within(group).getByRole('button', { name: 'この提案を残す' }));
    expect(saved.getSavedProposals()[0]!.directives.ownOnly).toBe(true);
    expect(within(group).getByRole('group', { name: '残した提案' }).textContent).toContain('いまの編成のニケだけ');
    fireEvent.click(ownOnlyCheck(group));
    expect(build.getPartyBuild().kind).toBe('idle');
  });

  it('does not start with ownOnly when the parties to rebuild are empty and no member is required', async () => {
    const { group } = renderScreen(setOf([], [III2]));
    fixEmptyParties(group);
    toggle(group, 1);
    fireEvent.click(ownOnlyCheck(group));
    await waitFor(() => expect(group.textContent).toContain('組み直す編成に、ニケがいません。'), { timeout: 5000 });
    expect(within(group).getByRole('button', { name: '組む' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('computes the teams of the saved proposals when it starts, as material to select again from', async () => {
    // 探索が通らない並び（ポリのいる 5 人の、逆の順）
    const kept = [III3, III2, III, II2, I];
    const posted = () =>
      FakeWorker.instances
        .flatMap((w) => w.posted)
        .filter((request) => selectRequestOf(request) === null)
        .map((request) => request.input.slots.map((s) => (s === null ? null : s.character.resourceId)).join(','));
    const { group } = await buildOnce(BASE());
    expect(posted()).not.toContain(kept.join(','));
    const shown = (build.getPartyBuild() as { proposal: BuildStore.BuildProposal }).proposal;
    const rows = shown.view.rows.map((row, party) => (party === 0 ? { ...row, members: kept } : row));
    saved.saveProposal({ ...shown, view: { ...shown.view, rows } }, 'stamp');
    // 残しても、いまの提案は消えない。もう一度組むと、残した提案の編成を計算する
    expect(build.getPartyBuild().kind).toBe('done');
    await buildOnceMore(group);
    expect(posted()).toContain(kept.join(','));
  });
});

describe('ユニオンレイド（plan/design-optimal-party-build-stage4.md 2・6 節）', () => {
  const withElement = (team: TeamState, element: Element) =>
    teamReducer(team, { type: 'setEnemy', enemy: { ...team.enemy, element } });
  /** 編成 01（選んでいる編成）に first、編成 02 に second を置いた、ユニオンレイドの組 */
  function unionOf(first: TeamState, second: TeamState): Conditions {
    const parties = initialParties('union');
    return {
      team: first,
      parties: { ...parties, parties: parties.parties.map((_, i) => (i === 1 ? partyOf(second, 'union') : null)) },
    };
  }
  /** 編成 01 は灼熱の敵にネオン・デルタ・ラピ・D・ブリッド、編成 02 は水冷の敵にポリ */
  const BASE_UNION = () =>
    unionOf(withElement(withCharacters([I, II, III, III2, III3]), 'Fire'), withElement(withCharacters([II2]), 'Water'));
  const proposalOf = () => {
    const state = build.getPartyBuild();
    if (state.kind !== 'done') throw new Error('not done');
    return state.proposal;
  };
  /** 編成 01・02 を組み直す（編成 03 は空なので、固定する） */
  async function buildUnion(c: Conditions) {
    const rendered = renderScreen(c);
    toggle(rendered.group, 2);
    await start(rendered.group);
    await finish();
    return rendered;
  }

  it('builds each party against its own enemy, and shows the enemy on the rows', async () => {
    // 水冷の敵には、ブリッドが +200
    enemyBonus = (ids, element) => (element === 'Water' && ids.includes(III3) ? 200 : 0);
    const { group } = await buildUnion(BASE_UNION());
    const proposal = proposalOf();
    // ブリッドは、水冷の敵の編成 02 へ
    expect(proposal.view.rows[0]!.members).not.toContain(III3);
    expect(proposal.view.rows[1]!.members).toContain(III3);
    expect(proposal.view.total).toBe(weightOf([I, II, II2, III, III2, III3]) + 200);
    expect(proposal.view.rows.map((row) => row.enemy?.element)).toEqual(['Fire', 'Water', expect.anything()]);
    expect(group.querySelectorAll('.party-build-row .party-enemy-tag')).toHaveLength(3);
    expect(group.querySelectorAll('.party-build-target-row .party-enemy-tag')).toHaveLength(3);
    expect(group.textContent).toContain(
      '編成ごとに設定した敵に対して組んでいます。どのボスに当てるかは、探していません。',
    );
    expect(group.textContent).toContain('ボスの残り HP を超える分は、考えていません。');
    // 射撃場の敵だけなら、射撃条件とボスの仕掛けの文は出さない
    expect(group.textContent).not.toContain('射撃条件を既定');
    expect(group.textContent).not.toContain('ボスの行動');
  });

  it('keeps the totals of each enemy apart, and uses them again when two parties swap their enemies', async () => {
    enemyBonus = (ids, element) => (element === 'Water' && ids.includes(III3) ? 200 : 0);
    const base = BASE_UNION();
    const { group, rerender } = await buildUnion(base);
    const count = () => FakeWorker.instances.flatMap((w) => w.posted).filter((r) => selectRequestOf(r) === null).length;
    const first = count();
    // 2 つの編成の敵を入れ替える: 提案は消えるが、どちらの敵の覚えも残る（新しく計算するのは、前より少ない）
    const second = allPartyTeams(base.parties, base.team)[1]!;
    rerender(unionOf(withElement(base.team, 'Water'), withElement(second, 'Fire')));
    expect(build.getPartyBuild().kind).toBe('idle');
    await buildOnceMore(group);
    expect(count() - first).toBeLessThan(first / 2);
    expect(proposalOf().view.rows[0]!.members).toContain(III3);
  });

  it('adds the notes of the bosses when a party to build has a boss', async () => {
    const boss = enemyMaster.enemies.find((e) => e.content === 'unionRaid')!;
    const base = BASE_UNION();
    const { group } = await buildUnion({ ...base, team: withBoss(base.team, enemyMaster, boss.id) });
    expect(proposalOf().notes).toMatchObject({ manualCondition: true, bossEnemy: true, mode: 'union' });
    expect(group.textContent).toContain('ボスとカスタムの敵では、射撃条件を既定');
    expect(group.textContent).toContain('ボスの行動・パーツ・バリア・気絶・撃てない間は、計算に入っていません。');
  });

  it('keeps the enemy of each row in a saved proposal, and tells when the enemy is not the same any more', async () => {
    const base = BASE_UNION();
    const { group, rerender } = await buildUnion(base);
    fireEvent.click(within(group).getByRole('button', { name: 'この提案を残す' }));
    const [kept] = saved.getSavedProposals();
    expect(kept!.mode).toBe('union');
    expect(kept!.rows.map((row) => row.enemy?.element)).toEqual(['Fire', 'Water', expect.anything()]);
    const list = within(group).getByRole('group', { name: '残した提案' });
    expect(list.querySelectorAll('.party-enemy-tag')).toHaveLength(3);
    expect(list.textContent).not.toContain('敵が違う');
    // 編成 01 の敵を替える
    rerender({ ...base, team: withElement(base.team, 'Wind') });
    expect(list.textContent).toContain('値は残した時のもの');
    expect([...list.querySelectorAll('.party-build-row')].map((row) => row.textContent!.includes('敵が違う'))).toEqual([
      true,
      false,
      false,
    ]);
    // 敵のデータを読み込む前は、敵の鍵が定まらないので、比べない
    rerender({ ...base, team: withElement(base.team, 'Wind'), enemyUnloaded: true });
    expect(list.textContent).not.toContain('敵が違う');
  });

  it('adds a row of a saved proposal to the material of the group of its enemy only', async () => {
    const base = BASE_UNION();
    const { group } = await buildUnion(base);
    // 探索が通らない並び（ポリのいる 5 人）を、行の敵が灼熱（編成 01 の敵）・水冷（編成 02 の敵）・どの編成の敵でもない提案
    const [fire, water, none] = [
      [III3, III2, III, II2, I],
      [III2, III3, III, II2, I],
      [III, III3, III2, II2, I],
    ];
    const shown = proposalOf();
    const keep = (members: number[], enemyKey: string) => {
      const rows = shown.view.rows.map((row, party) => (party === 0 ? { ...row, members, enemyKey } : row));
      saved.saveProposal({ ...shown, view: { ...shown.view, rows } }, 'stamp');
    };
    keep(fire, shown.view.rows[0]!.enemyKey);
    keep(water, shown.view.rows[1]!.enemyKey);
    keep(none, 'another enemy');
    const posted = () =>
      FakeWorker.instances
        .flatMap((w) => w.posted)
        .filter((request) => selectRequestOf(request) === null)
        .map((r) => [r.input.enemy.element, ...r.input.slots.map((s) => s?.character.resourceId ?? null)].join(','));
    await buildOnceMore(group);
    const askedWith = (members: number[]) =>
      posted().flatMap((text) => (text.endsWith(`,${members.join(',')}`) ? [text.split(',')[0]] : []));
    expect(askedWith(fire)).toEqual(['Fire']);
    expect(askedWith(water)).toEqual(['Water']);
    expect(askedWith(none)).toEqual([]);
  });
});

describe('別解（plan/design-optimal-party-build-stage3.md 2 節）', () => {
  /** 編成 01 だけを組み直す。いまは、ネオン・ポリ・ラピ・D・ブリッド（155）。デルタがポリと替わると 170 */
  async function buildOne() {
    const rendered = renderScreen(setOf([I, II2, III, III2, III3], []));
    for (const i of [1, 2, 3, 4]) toggle(rendered.group, i);
    await start(rendered.group);
    await finish();
    expect(build.getPartyBuild().kind).toBe('done');
    return rendered;
  }
  const lookButtons = (group: HTMLElement) => [
    ...group.querySelectorAll<HTMLButtonElement>('.party-build-alternative-pick'),
  ];

  it('lists the next sets under the proposal, and shows the one that is picked in place of the proposal', async () => {
    const { group, onAdoptParties } = await buildOne();
    const state = build.getPartyBuild();
    if (state.kind !== 'done') throw new Error('not done');
    const { proposal } = state;
    expect(proposal.view.total).toBe(170);
    expect(proposal.alternatives.length).toBeGreaterThan(0);
    // 顔ぶれごとに 1 つで、合計の大きい順
    const totals = proposal.alternatives.map((a) => a.view.total);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    expect(totals[0]).toBeLessThan(170);
    expect(group.querySelector('.party-build-alternatives > summary')!.textContent).toMatch(
      new RegExp(`^別解: ${proposal.alternatives.length} 組（1 位との差 `),
    );
    const rows = [...group.querySelectorAll('.party-build-alternative')];
    expect(rows).toHaveLength(proposal.alternatives.length + 1);
    expect(rows[0]!.getAttribute('aria-current')).toBe('true');
    expect(lookButtons(group)[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(within(group).getByRole('button', { name: '全部を入れる' })).toBeDefined();

    // 2 位は、いまの編成と同じ顔ぶれ（155。デルタが外れて、ポリが入る）: 表示が替わり、「全部を入れる」は出ない
    expect(totals[0]).toBe(155);
    expect(rows[1]!.textContent).toContain('入る: ポリ');
    expect(rows[1]!.textContent).toContain('外れる: デルタ');
    fireEvent.click(lookButtons(group)[1]!);
    expect(within(group).getByText('別解 2 位を表示中です。')).toBeDefined();
    expect(rowMembers(group)[0]!.slice().sort()).toEqual(['D', 'ネオン', 'ブリッド', 'ポリ', 'ラピ'].sort());
    expect(within(group).queryByRole('button', { name: '全部を入れる' })).toBeNull();
    expect(group.querySelectorAll('.party-build-alternative')[1]!.getAttribute('aria-current')).toBe('true');

    // 1 位に戻すと、入れられる
    fireEvent.click(lookButtons(group)[0]!);
    expect(within(group).queryByText(/別解 \d+ 位を表示中です。/)).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: '全部を入れる' }));
    const placed = [...onAdoptParties.mock.calls[0]![0]];
    expect(placed).toHaveLength(1);
    expect(placed[0]![1]).toContain(II);
  });

  it('saves the set that is shown, apart from the proposal', async () => {
    const { group } = await buildOne();
    const save = () => within(group).getByRole('button', { name: 'この提案を残す' });
    fireEvent.click(save());
    expect(save().getAttribute('aria-disabled')).toBe('true');
    expect(saved.getSavedProposals()).toHaveLength(1);
    fireEvent.click(lookButtons(group)[1]!);
    expect(save().getAttribute('aria-disabled')).toBe('false');
    fireEvent.click(save());
    expect(saved.getSavedProposals().map((p) => p.total)).toEqual([155, 170]);
  });

  it('has no list for a proposal that was stopped', async () => {
    const { group } = renderScreen(setOf([I, II2, III, III2, III3], []));
    for (const i of [1, 2, 3, 4]) toggle(group, i);
    await start(group);
    await waitFor(
      () => {
        act(() => answerAll());
        expect(group.querySelectorAll('.party-build-row').length).toBe(5);
      },
      { timeout: 20_000, interval: 2 },
    );
    fireEvent.click(within(group).getByRole('button', { name: '止める' }));
    await finish();
    expect(build.getPartyBuild().kind).toBe('done');
    expect(group.querySelector('.party-build-alternatives')).toBeNull();
  });
});
