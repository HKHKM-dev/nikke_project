// 「この編成を組み直す」の探索を走らせる所（plan/design-optimal-party-build-stage1.md 3 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartySearch）・止める（stopPartySearch）・いまの状態を読む（usePartySearch）。
// Worker の組は、1 スロットの計算・裏の計算と同じ 1 つを借りる（batchWorkers.ts の optimalPartyWorkers）。借り手は 1 つだけなので、
// 探索の間は、ほかの計算と、もう 1 つの探索（buildStore.ts）を動かさない（running.ts）。
// 条件（watchPartySearchConditions。App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚え（evaluator.ts の PartyMemo）を捨て、
// 探索の鍵（値の鍵と、候補のニケの集合・画面の種類）が変わったら、探索を止めて結果を消す。
// いまの編成に、設定の「候補から除くニケ」がいるときは、その枠を空きにして探し、値が下がっても入れられるようにする
// （plan/design-optimal-party-build-stage2.md 2.7 節）
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useSyncExternalStore } from 'react';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import { buildCalcView } from '../calcView.ts';
import { canFullBurst, placedTeam } from '../optimalParty.ts';
import { sameValues } from '../sameValues.ts';
import { burstMemberOf, calcDepsOf } from '../useOptimalParty.ts';
import type { TeamState } from '../team.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure, type PartyEvaluator } from './evaluator.ts';
import type { CandidateNotes } from './notes.ts';
import { beginSearch, endSearch } from './running.ts';
import {
  searchParty,
  UNCOMPUTABLE,
  type Members,
  type SearchEnd,
  type SearchProgress,
  type SearchResult,
} from './search.ts';

/** 結果に添える文の材料（画面が、始めた時のものを出す） */
export type PartySearchNotes = CandidateNotes & {
  /** 育成状況にいないニケを、入れた枠に残っている育成の値で計算した（育成状況が無く、スペック固定でもない） */
  slotGrowth: boolean;
};

export type PartyProposal = {
  /** 探索が着いた編成と、その値（計算できた編成が無ければ null） */
  members: Members;
  total: number | null;
  /** いまの編成の値（空・計算できないときは null） */
  currentTotal: number | null;
  /** 入れられるか（いまの編成より良い。forced のときは、値が下がっても入れられる） */
  better: boolean;
  /** いまの編成に、候補から除くニケがいた（その枠を空きにして探した） */
  forced: boolean;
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
  /** 設定の「候補から除くニケ」（いまの編成にいても、候補に足さない） */
  excluded: ReadonlySet<number>;
  notes: PartySearchNotes;
};

/** 探索の条件。value: 編成の値を変えるもの（値の鍵）。extra: 探索の鍵に足すもの。どちらも、中身を === で比べる */
export type PartySearchConditions = { value: readonly unknown[]; extra: readonly unknown[] };

/** 進み具合を、値を求めた数だけが変わったときに知らせる間隔（ms。1 件ごとに描き直さない） */
const PROGRESS_INTERVAL_MS = 100;

let state: PartySearchState = { kind: 'idle' };
/** 走っている探索の評価器（無ければ null）。終わりの処理が、自分の探索がまだ走っているかを見る印を兼ねる */
let running: PartyEvaluator | null = null;
let memo: PartyMemo | null = null;
/** 覚えの値を求めたときの、スキル定義を読めていない編成のニケ（定義を読めたかで、そのニケのいる並びの値が変わる） */
let memoUnready = '';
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

/** 探索を止めて、結果を消す */
function discard() {
  const run = running;
  running = null;
  run?.stop();
  endSearch('party');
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
    before.phase === progress.phase &&
    before.bestTotal === progress.bestTotal &&
    before.currentTotal === progress.currentTotal;
  if (countOnly && now - progressAt < PROGRESS_INTERVAL_MS) return;
  progressAt = now;
  setState({ kind: 'running', progress });
}

function proposalOf(
  result: SearchResult,
  current: Members,
  forced: boolean,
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
    better: moved && total !== null && (forced || currentTotal === null || total > currentTotal),
    forced,
    fullBurst,
    evaluated: result.evaluated,
    end: result.end,
    notes,
  };
}

/** 探索を始める。どちらかの探索が走っている間は何もしない。前の結果は消す */
export function startPartySearch(start: PartySearchStart) {
  if (!beginSearch('party')) return;
  const { team, roster, masters, enemyMaster, characters } = start;
  const current = team.slots.map((s) => s.resourceId);
  // 候補から除くニケの枠は、空きにして探す
  const forced = current.some((id) => id !== null && start.excluded.has(id));
  const base = forced ? current.map((id) => (id !== null && start.excluded.has(id) ? null : id)) : current;
  // いまの編成のニケも候補にする（スキル定義を読めたものだけ）。候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const teamCandidates = base.flatMap((id) =>
    id !== null && burstMemberOf(start, id)?.definition != null ? [id] : [],
  );
  const pool = [...new Set([...teamCandidates, ...start.candidates])].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  /** 並びを置いた編成の計算の入力（「入れる」と同じ処理で編成を作る）。空の編成は計算しない */
  const inputOf = (members: Members): TeamInput | null => {
    if (members.every((id) => id === null)) return null;
    const placed = placedTeam(team, roster, members);
    return buildCalcView(placed, calcDepsOf(start, placed, masters, enemyMaster)).input;
  };
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));

  // スキル定義を読めていない編成のニケは、定義なしで計算する。読めたニケが前と違えば、覚えの値は使えない
  const unready = current.filter((id) => id !== null && !teamCandidates.includes(id)).join(',');
  if (memo === null || unready !== memoUnready) memo = new PartyMemo();
  memoUnready = unready;

  progressAt = performance.now();
  setState({
    kind: 'running',
    progress: { phase: { kind: 'start' }, evaluated: 0, bestTotal: UNCOMPUTABLE, currentTotal: UNCOMPUTABLE },
  });
  let run: PartyEvaluator;
  try {
    run = createPartyEvaluator(optimalPartyWorkers(), memo, inputOf);
  } catch (error) {
    endSearch('party');
    setState({ kind: 'failed', message: `探索を始められませんでした: ${String(error)}` });
    return;
  }
  running = run;
  /** 組を返してから、結果を出す。条件が変わって捨てた探索（discard）なら何もしない */
  const finish = (next: PartySearchState) => {
    if (running !== run) return;
    run.stop();
    running = null;
    endSearch('party');
    setState(next);
  };
  searchParty({
    current,
    base,
    pool,
    controlledSlot: team.controlledSlot,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluate,
    onProgress: (progress) => {
      if (running === run) progressed(progress);
    },
  }).then(
    (result) =>
      finish({
        kind: 'done',
        proposal: proposalOf(result, current, forced, fullBurst(result.members), start.notes),
      }),
    (error: unknown) =>
      finish({
        kind: 'failed',
        message: error instanceof PartySearchFailure ? error.message : `探索が止まりました: ${String(error)}`,
      }),
  );
}

/** 探索を止める（そこまでのいちばん良い編成が結果になる） */
export function stopPartySearch() {
  running?.stop();
}

/** 結果を消す（「入れる」の後など） */
export function clearPartySearch() {
  if (running === null && state.kind !== 'idle') setState({ kind: 'idle' });
}

import.meta.hot?.dispose(() => resetPartySearch());
