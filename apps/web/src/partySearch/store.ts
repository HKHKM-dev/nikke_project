// 「この編成を組み直す」の探索を走らせる所（plan/design-optimal-party-build-stage1.md 3 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartySearch）・止める（stopPartySearch）・いまの状態を読む（usePartySearch）。
// Worker の組は、1 スロットの計算・裏の計算と同じ 1 つを借りる（batchWorkers.ts の optimalPartyWorkers）。借り手は 1 つだけなので、
// 探索の間（kind が running）は、1 スロットの計算の欄（OptimalPartyPanel.tsx）と裏の計算（OptimalPartyBackground.tsx）が計算の部品を外す。
// 始めるときは、running にしてから同じ処理の中で組を借り、終わるときは、組を返してから running をやめる（先にやめると、描き直した
// 1 スロットの欄や裏の計算が先に借りる）。
// 条件（watchPartySearchConditions。App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚え（evaluator.ts の PartyMemo）を捨て、
// 探索の鍵（値の鍵と、候補のニケの集合・画面の種類）が変わったら、探索を止めて結果を消す
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useSyncExternalStore } from 'react';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import { buildCalcView } from '../calcView.ts';
import { canFullBurst, type BurstMember, type SkillFilter } from '../optimalParty.ts';
import { withRosterFields } from '../roster.ts';
import { teamReducer, type TeamState } from '../team.ts';
import { slotSkillsStatus, type SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure, type PartyEvaluator } from './evaluator.ts';
import { searchParty, type Members, type SearchEnd, type SearchProgress, type SearchResult } from './search.ts';

/** 結果に添える文の材料（画面が、始めた時のものを出す） */
export type PartySearchNotes = {
  /** スキル定義が無い・読めないため除いた候補の数 */
  excluded: number;
  skillFilter: SkillFilter;
  /** 絞ったときのスキルレベルの合計の下限 */
  minSkillTotal: number;
  /** 育成状況にいないニケを、入れた枠に残っている育成の値で計算した（育成状況が無く、スペック固定でもない） */
  slotGrowth: boolean;
};

export type PartyProposal = {
  /** 探索が着いた編成と、その値（計算できた編成が無ければ null） */
  members: Members;
  total: number | null;
  /** いまの編成の値（空・計算できないときは null） */
  currentTotal: number | null;
  /** いまの編成より良いか（良くなければ「入れる」を出さない） */
  better: boolean;
  /** 着いた編成でフルバーストが起きるか */
  fullBurst: boolean;
  evaluated: number;
  end: SearchEnd;
  notes: PartySearchNotes;
};

export type PartySearchState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: SearchProgress }
  | { kind: 'done'; proposal: PartyProposal }
  | { kind: 'failed'; message: string };

export type PartySearchStart = {
  team: TeamState;
  roster: BuildSnapshot | null;
  masters: BuildMasters;
  enemyMaster: EnemyPresetMaster | null;
  /** 読み込んだキャラとスキル定義（いまの編成と候補のニケの分が入っている） */
  characters: ReadonlyMap<number, CharacterData>;
  skills: SkillDefinitionCache;
  /** 候補のニケ（スキル定義を読めたもの。いまの編成のニケは、ここに無くても候補に足す） */
  candidates: readonly number[];
  notes: PartySearchNotes;
};

/** 探索の条件。value: 編成の値を変えるもの（値の鍵）。extra: 探索の鍵に足すもの。どちらも、中身を === で比べる */
export type PartySearchConditions = { value: readonly unknown[]; extra: readonly unknown[] };

/** 進み具合を、値を求めた数だけが変わったときに知らせる間隔（ms。1 件ごとに描き直さない） */
const PROGRESS_INTERVAL_MS = 100;

let state: PartySearchState = { kind: 'idle' };
/** 走っている探索（無ければ null）。終わりの処理が、自分の探索がまだ走っているかを見る印を兼ねる */
let running: { evaluator: PartyEvaluator } | null = null;
let memo: PartyMemo | null = null;
let conditions: PartySearchConditions | null = null;
let progressAt = 0;
const listeners = new Set<() => void>();

function setState(next: PartySearchState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPartySearch(): PartySearchState {
  return state;
}

export function usePartySearch(): PartySearchState {
  return useSyncExternalStore(subscribe, getPartySearch);
}

function sameValues(a: readonly unknown[], b: readonly unknown[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** 探索を止めて、結果を消す */
function discard() {
  const run = running;
  running = null;
  run?.evaluator.stop();
  if (state.kind !== 'idle') setState({ kind: 'idle' });
}

/** いまの条件を知らせる。値の鍵が変わったら覚えを捨て、探索の鍵が変わったら探索を止めて結果を消す */
export function watchPartySearchConditions(next: PartySearchConditions) {
  const previous = conditions;
  conditions = next;
  if (previous === null) return;
  const sameValue = sameValues(previous.value, next.value);
  if (!sameValue) memo = null;
  if (!sameValue || !sameValues(previous.extra, next.extra)) discard();
}

/** 探索を止め、結果・覚え・条件を捨てる（テストの間に残さない） */
export function resetPartySearch() {
  discard();
  memo = null;
  conditions = null;
}

function progressed(progress: SearchProgress) {
  if (state.kind !== 'running') return;
  const before = state.progress;
  const now = performance.now();
  const countOnly =
    JSON.stringify(before.phase) === JSON.stringify(progress.phase) &&
    before.bestTotal === progress.bestTotal &&
    before.currentTotal === progress.currentTotal;
  if (countOnly && now - progressAt < PROGRESS_INTERVAL_MS) return;
  progressAt = now;
  setState({ kind: 'running', progress });
}

function proposalOf(
  result: SearchResult,
  current: Members,
  fullBurst: boolean,
  notes: PartySearchNotes,
): PartyProposal {
  const total = Number.isFinite(result.total) ? result.total : null;
  const currentTotal = Number.isFinite(result.currentTotal) ? result.currentTotal : null;
  const moved = result.members.some((id, i) => id !== current[i]);
  return {
    members: result.members,
    total,
    currentTotal,
    better: moved && total !== null && (currentTotal === null || total > currentTotal),
    fullBurst,
    evaluated: result.evaluated,
    end: result.end,
    notes,
  };
}

/** 探索を始める。走っている間は何もしない。前の結果は消す */
export function startPartySearch(start: PartySearchStart) {
  if (running !== null) return;
  const { team, roster, masters, enemyMaster, characters, skills } = start;
  const current = team.slots.map((s) => s.resourceId);
  const definitionOf = (id: number) => {
    const status = slotSkillsStatus(skills, id);
    return status.kind === 'ready' ? status.definition : null;
  };
  const memberOf = (id: number | null): BurstMember | null => {
    const character = id === null ? undefined : characters.get(id);
    return character === undefined ? null : { character, definition: definitionOf(id!) };
  };
  // いまの編成のニケも候補にする（スキル定義を読めたものだけ）。候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const teamCandidates = current.flatMap((id) =>
    id !== null && characters.has(id) && definitionOf(id) !== null ? [id] : [],
  );
  const pool = [...new Set([...teamCandidates, ...start.candidates])].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  /** 並びを置いた編成の計算の入力（「入れる」と同じ処理で編成を作る）。空の編成は計算しない */
  const inputOf = (members: Members): TeamInput | null => {
    if (members.every((id) => id === null)) return null;
    const placed = teamReducer(team, withRosterFields({ type: 'setMembers', members }, roster));
    return buildCalcView(placed, {
      characters,
      skillsStatuses: placed.slots.map((s) => (s.resourceId === null ? null : slotSkillsStatus(skills, s.resourceId))),
      masters,
      enemyMaster,
    }).input;
  };
  const fullBurst = (members: Members) => canFullBurst(members.map(memberOf));

  progressAt = performance.now();
  setState({
    kind: 'running',
    progress: { phase: { kind: 'start' }, evaluated: 0, bestTotal: null, currentTotal: null },
  });
  memo ??= new PartyMemo();
  const run = { evaluator: createPartyEvaluator(optimalPartyWorkers(), memo, inputOf) };
  running = run;
  /** 組を返してから、結果を出す。条件が変わって捨てた探索（discard）なら何もしない */
  const finish = (next: PartySearchState) => {
    if (running !== run) return;
    run.evaluator.stop();
    running = null;
    setState(next);
  };
  searchParty({
    current,
    pool,
    controlledSlot: team.controlledSlot,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluator.evaluate,
    onProgress: (progress) => {
      if (running === run) progressed(progress);
    },
  }).then(
    (result) => finish({ kind: 'done', proposal: proposalOf(result, current, fullBurst(result.members), start.notes) }),
    (error: unknown) =>
      finish({
        kind: 'failed',
        message: error instanceof PartySearchFailure ? error.message : `探索が止まりました: ${String(error)}`,
      }),
  );
}

/** 探索を止める（そこまでのいちばん良い編成が結果になる） */
export function stopPartySearch() {
  running?.evaluator.stop();
}

/** 結果を消す（「入れる」の後など） */
export function clearPartySearch() {
  if (running === null && state.kind !== 'idle') setState({ kind: 'idle' });
}

import.meta.hot?.dispose(() => resetPartySearch());
