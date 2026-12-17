// 「全部の編成を組む」の探索を走らせる所（plan/design-optimal-party-build-stage2.md 4 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartyBuild）・止める（stopPartyBuild）・いまの状態を読む（usePartyBuild）。
// 編成ごとの「組み直す」のチェック（固定する編成）も、ここに持つ（ページを開いている間だけ）。
// 編成の値は、基準の編成（parties.ts の referenceTeam）で付ける。「この編成を組み直す」（store.ts）とは値の土台が違うので、覚えも別に持つ。
// Worker の組は「この編成を組み直す」と同じ 1 つを借り、片方が走っている間、もう片方は始められない（running.ts）。
// 選び直し（select.ts）は、専用の Worker で回す（選び直しのたびに作って捨てる。作れない・落ちたときは、選び直しを飛ばす）。
// 探索が終わったら（止めた・打ち切ったときも）、提案の編成を内訳のある計算でもう一度計算し、未対応の効果を持つニケがいる編成に印を付ける。
// 条件（watchPartyBuildConditions。App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚えを捨て、探索の鍵（値の鍵と、候補のニケの集合・
// 画面の種類。「組み直す」のチェックは、変えた所で直に効かせる）が変わったら、探索を止めて提案を消す
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useSyncExternalStore } from 'react';
import { optimalPartyWorkers } from '../batchWorkers.ts';
import { buildCalcView, notesSummarySlots } from '../calcView.ts';
import { slotHasUnsupported } from '../components/NotesSummary.tsx';
import type { ScreenResult } from '../compute.ts';
import { canFullBurst } from '../optimalParty.ts';
import { allPartyTeams, nikkeFieldsOf, referenceTeam, type PartiesState } from '../parties.ts';
import { sameValues } from '../sameValues.ts';
import { DEFAULT_CONTROLLED_SLOT, type TeamState } from '../team.ts';
import { burstMemberOf, calcDepsOf } from '../useOptimalParty.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { assignedTeams, buildParties, type BuildPhase, type BuildProgress } from './buildSearch.ts';
import { createPartyEvaluator, PartyMemo, PartySearchFailure, type PartyEvaluator } from './evaluator.ts';
import type { CandidateNotes } from './notes.ts';
import { beginSearch, endSearch } from './running.ts';
import type { Members, Scored, SearchEnd } from './search.ts';
import type { SelectAnswer, SelectRequest } from './select.ts';
import type { PartySearchConditions } from './store.ts';

/** 覚えの件数の上限（設計書 3.3 節） */
export const BUILD_MEMO_LIMIT = 100_000;

/** 提案に添える文の材料（画面が、始めた時のものを出す） */
export type PartyBuildNotes = CandidateNotes & {
  /** どの編成にもいないニケを、既定の育成で計算した（育成状況が無く、スペック固定でもない） */
  defaultGrowth: boolean;
  /** 組み直す編成に、既定に戻る値（射撃条件の手入力・バーストしない・操作キャラ）がある */
  resets: boolean;
  /** カスタムの敵（射撃条件が既定になる） */
  customEnemy: boolean;
};

/** 提案の 1 編成 */
export type BuildRow = {
  /** 編成の番号（0 から） */
  party: number;
  /** 固定した編成（動かさない。members と total は、いまのもの） */
  fixed: boolean;
  /** 提案の並び */
  members: Members;
  /** いまの並び */
  current: Members;
  /** 提案の編成の値（空・計算できないときは null） */
  total: number | null;
  /** いまの編成の値（画面の合計。空・計算できないときは null） */
  currentTotal: number | null;
  /** 提案の編成でフルバーストが起きるか */
  fullBurst: boolean;
  /** 未対応の効果を持つニケがいるか（調べる前・調べられなかったときは null） */
  unsupported: boolean | null;
};

/** 提案（全部の編成。番号の順）と、その合計（固定した編成のいまの値を含む）と、いまの合計（どの編成にも値が無ければ null） */
export type BuildView = { rows: BuildRow[]; total: number; currentTotal: number | null };

export type BuildProposal = {
  view: BuildView;
  /** 「全部を入れる」を出すか（いまの合計より大きい。forced のときは、小さくても出す） */
  adoptable: boolean;
  /** 提案の合計が、いまの合計より大きいか */
  better: boolean;
  /** 組み直す編成に、候補から除くニケがいた（その枠を空きにして組んだ） */
  forced: boolean;
  evaluated: number;
  end: SearchEnd;
  notes: PartyBuildNotes;
};

export type PartyBuildState =
  | { kind: 'idle' }
  /** phase が notes の間は、探索が終わって、未対応の印を調べている。view: その時点のいちばん良い組（出発点を置くまでは null） */
  | { kind: 'running'; phase: BuildPhase | { kind: 'notes' }; evaluated: number; view: BuildView | null }
  | { kind: 'done'; proposal: BuildProposal }
  | { kind: 'failed'; message: string };

export type PartyBuildStart = {
  parties: PartiesState;
  /** 選んでいる編成の中身 */
  team: TeamState;
  roster: BuildSnapshot | null;
  masters: BuildMasters;
  enemyMaster: EnemyPresetMaster | null;
  /** 読み込んだキャラとスキル定義（全部の編成と候補のニケの分が入っている） */
  characters: ReadonlyMap<number, CharacterData>;
  skills: SkillDefinitionCache;
  /** 候補のニケ（スキル定義を読めたもの。組み直す編成にいる候補のニケを含む。固定する編成のニケと、候補から除くニケは含まない） */
  candidates: readonly number[];
  /** 設定の「候補から除くニケ」 */
  excluded: ReadonlySet<number>;
  /** 全部の編成の、いまの値（画面の合計。空・計算できない編成は null） */
  currentTotals: readonly (number | null)[];
  notes: PartyBuildNotes;
};

/** 進み具合を、値を求めた数だけが変わったときに知らせる間隔（ms。1 件ごとに描き直さない） */
const PROGRESS_INTERVAL_MS = 100;

/** 走っている探索。evaluator: いまの評価器（止めた後に印を調べるときは、借り直したもの）。cancelSelect: 回っている選び直しを止める */
type Run = { evaluator: PartyEvaluator; cancelSelect: (() => void) | null; stopped: boolean };

let state: PartyBuildState = { kind: 'idle' };
/** 固定する編成（「組み直す」のチェックを外した編成の番号） */
let fixed: ReadonlySet<number> = new Set();
let running: Run | null = null;
let memo: PartyMemo | null = null;
/** 覚えの値を求めたときの、スキル定義を読めていない編成のニケ（定義を読めたかで、そのニケのいる並びの値が変わる） */
let memoUnready = '';
let conditions: PartySearchConditions | null = null;
let progressAt = 0;
/** 進み具合の、前に知らせた組（同じ組なら、提案を作り直さない） */
let progressTeams: readonly Scored[] | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function setState(next: PartyBuildState) {
  state = next;
  notify();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPartyBuild(): PartyBuildState {
  return state;
}

export function usePartyBuild(): PartyBuildState {
  return useSyncExternalStore(subscribe, getPartyBuild);
}

/** 固定する編成（番号は 0 から。変えるまで、同じ Set） */
export function usePartyBuildFixed(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, () => fixed);
}

/** 探索を止めて、提案を消す */
function discard() {
  const run = running;
  running = null;
  run?.cancelSelect?.();
  run?.evaluator.stop();
  endSearch('build');
  if (state.kind !== 'idle') setState({ kind: 'idle' });
}

/** 編成を固定するか（「組み直す」のチェックの逆）を変える。探索を止めて、提案を消す */
export function setPartyBuildFixed(party: number, isFixed: boolean) {
  if (fixed.has(party) === isFixed) return;
  const next = new Set(fixed);
  if (isFixed) next.add(party);
  else next.delete(party);
  fixed = next;
  discard();
  notify();
}

/** いまの条件を知らせる。値の鍵が変わったら覚えを捨て、探索の鍵が変わったら探索を止めて提案を消す */
export function watchPartyBuildConditions(next: PartySearchConditions) {
  const previous = conditions;
  conditions = next;
  if (previous === null) return;
  const sameValue = sameValues(previous.value, next.value);
  if (!sameValue) memo = null;
  if (!sameValue || !sameValues(previous.extra, next.extra)) discard();
}

/** 探索を止め、提案・覚え・条件・固定する編成を捨てる（テストの間に残さない） */
export function resetPartyBuild() {
  discard();
  memo = null;
  conditions = null;
  if (fixed.size > 0) {
    fixed = new Set();
    notify();
  }
}

function finite(total: number): number | null {
  return Number.isFinite(total) ? total : null;
}

/** 選び直しを、専用の Worker で回す。作れない・落ちた・止められたときは null */
function selectWith(run: Run, request: SelectRequest): Promise<SelectAnswer | null> {
  return new Promise((resolve) => {
    if (running !== run || run.stopped) {
      resolve(null);
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL('./selectWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const done = (answer: SelectAnswer | null) => {
      worker.terminate();
      if (run.cancelSelect === cancel) run.cancelSelect = null;
      resolve(answer);
    };
    const cancel = () => done(null);
    run.cancelSelect = cancel;
    worker.addEventListener('message', (e: MessageEvent<SelectAnswer>) => done(e.data));
    worker.addEventListener('error', () => done(null));
    worker.postMessage(request);
  });
}

/** 探索を始める。どちらかの探索が走っている間は何もしない。前の提案は消す */
export function startPartyBuild(start: PartyBuildStart) {
  if (!beginSearch('build')) return;
  const { parties, team, roster, masters, enemyMaster, characters, currentTotals } = start;
  const teams = allPartyTeams(parties, team);
  const currents = teams.map((t): Members => t.slots.map((s) => s.resourceId));
  const rebuild = currents.flatMap((_, i) => (fixed.has(i) ? [] : [i]));
  const rebuildCurrents = rebuild.map((i) => currents[i]!);
  const forced = rebuildCurrents.some((members) => members.some((id) => id !== null && start.excluded.has(id)));
  // 候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const pool = [...new Set(start.candidates)].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  const fields = nikkeFieldsOf(parties, team);
  const placed = (members: Members) => referenceTeam(team, members, fields, roster);
  const viewOf = (members: Members) => {
    const t = placed(members);
    return buildCalcView(t, calcDepsOf(start, t, masters, enemyMaster));
  };
  /** 並びを置いた基準の編成の、計算の入力（「全部を入れる」と同じ処理で編成を作る）。空の編成は計算しない */
  const inputOf = (members: Members): TeamInput | null =>
    members.every((id) => id === null) ? null : viewOf(members).input;
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));
  const currentSum = currentTotals.reduce<number | null>((sum, t) => (t === null ? sum : (sum ?? 0) + t), null);

  /** 組（組み直す編成の順）から、全部の編成の提案を作る。marks: 組み直す編成ごとの、未対応の印 */
  const buildView = (built: readonly Scored[], marks: readonly (boolean | null)[] | null): BuildView => {
    const rows = currents.map((current, party): BuildRow => {
      const at = rebuild.indexOf(party);
      const currentTotal = currentTotals[party] ?? null;
      if (at < 0) {
        return {
          party,
          fixed: true,
          members: current,
          current,
          total: currentTotal,
          currentTotal,
          fullBurst: fullBurst(current),
          unsupported: null,
        };
      }
      const { members, total } = built[at]!;
      return {
        party,
        fixed: false,
        members,
        current,
        total: finite(total),
        currentTotal,
        fullBurst: fullBurst(members),
        unsupported: marks?.[at] ?? null,
      };
    });
    return { rows, total: rows.reduce((sum, row) => sum + (row.total ?? 0), 0), currentTotal: currentSum };
  };

  // スキル定義を読めていない編成のニケは、定義なしで計算する。読めたニケが前と違えば、覚えの値は使えない
  const unready = currents
    .flat()
    .filter((id) => id !== null && burstMemberOf(start, id)?.definition == null)
    .join(',');
  if (memo === null || unready !== memoUnready) memo = new PartyMemo(BUILD_MEMO_LIMIT);
  memoUnready = unready;
  const known = memo;

  progressAt = performance.now();
  progressTeams = null;
  setState({ kind: 'running', phase: { kind: 'solo' }, evaluated: 0, view: null });
  const run: Run = { evaluator: null as never, cancelSelect: null, stopped: false };
  try {
    run.evaluator = createPartyEvaluator(optimalPartyWorkers(), known, inputOf);
  } catch (error) {
    endSearch('build');
    setState({ kind: 'failed', message: `探索を始められませんでした: ${String(error)}` });
    return;
  }
  running = run;
  /** 組を返してから、結果を出す。条件が変わって捨てた探索（discard）なら何もしない */
  const finish = (next: PartyBuildState) => {
    if (running !== run) return;
    run.evaluator.stop();
    running = null;
    endSearch('build');
    setState(next);
  };
  const progressed = (progress: BuildProgress) => {
    if (running !== run || state.kind !== 'running') return;
    const now = performance.now();
    const countOnly = state.phase === progress.phase && progressTeams === progress.teams;
    if (countOnly && now - progressAt < PROGRESS_INTERVAL_MS) return;
    progressAt = now;
    const view =
      progressTeams === progress.teams
        ? state.view
        : progress.teams.length === 0
          ? null
          : buildView(assignedTeams(progress.teams, rebuildCurrents), null);
    progressTeams = progress.teams;
    setState({ kind: 'running', phase: progress.phase, evaluated: progress.evaluated, view });
  };

  /** 提案の編成の、未対応の印（設計書 2.6 節）。調べられなかったら null */
  const marksOf = async (built: readonly Scored[]): Promise<(boolean | null)[] | null> => {
    // 止めた探索の評価器は、もう組を返している。印を調べるために、借り直す
    if (run.stopped) {
      run.stopped = false;
      run.evaluator = createPartyEvaluator(optimalPartyWorkers(), known, inputOf);
    }
    const asked = built.filter((t) => t.members.some((id) => id !== null));
    const details = await run.evaluator.inspect(asked.map((t) => t.members));
    if (details === null) return null;
    const resultOf = new Map<Scored, ScreenResult | null>(asked.map((t, i) => [t, details[i] ?? null]));
    return built.map((t) => {
      if (!resultOf.has(t)) return false;
      const view = viewOf(t.members);
      const result = resultOf.get(t) ?? null;
      const slotResults = view.slots.map((_, i) => {
        const slot = result?.slots[i] ?? null;
        return slot === null ? null : { result: slot, stale: false };
      });
      return notesSummarySlots(view, slotResults).some((slot) => slot !== null && slotHasUnsupported(slot));
    });
  };

  buildParties({
    current: rebuildCurrents,
    pool,
    controlledSlot: DEFAULT_CONTROLLED_SLOT,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluator.evaluate,
    known: () => known.entries(),
    select: (request) => selectWith(run, request),
    onProgress: progressed,
  })
    .then(async (result) => {
      if (running !== run) return;
      setState({
        kind: 'running',
        phase: { kind: 'notes' },
        evaluated: result.evaluated,
        view: buildView(result.teams, null),
      });
      const marks = await marksOf(result.teams).catch(() => null);
      const view = buildView(result.teams, marks);
      const moved = view.rows.some((row) => row.members.some((id, i) => id !== row.current[i]));
      const better = moved && view.total > (view.currentTotal ?? 0);
      finish({
        kind: 'done',
        proposal: {
          view,
          adoptable: better || (forced && moved && view.total > 0),
          better,
          forced,
          evaluated: result.evaluated,
          end: result.end,
          notes: start.notes,
        },
      });
    })
    .catch((error: unknown) =>
      finish({
        kind: 'failed',
        message: error instanceof PartySearchFailure ? error.message : `探索が止まりました: ${String(error)}`,
      }),
    );
}

/** 探索を止める（そこまでのいちばん良い組が提案になる。印を調べている間なら、印なしで終える） */
export function stopPartyBuild() {
  const run = running;
  if (run === null) return;
  run.stopped = true;
  run.cancelSelect?.();
  run.evaluator.stop();
}

/** 提案を消す（「全部を入れる」の後など） */
export function clearPartyBuild() {
  if (running === null && state.kind !== 'idle') setState({ kind: 'idle' });
}

import.meta.hot?.dispose(() => resetPartyBuild());
