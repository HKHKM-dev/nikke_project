// 「全部の編成を組む」の探索を走らせる所（plan/design-optimal-party-build-stage2.md 4 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartyBuild）・止める（stopPartyBuild）・いまの状態を読む（usePartyBuild）。
// 編成ごとの「組み直す」のチェック（固定する編成）も、ここに持つ（ページを開いている間だけ）。
// 編成の値は、基準の編成（parties.ts の referenceTeam）で付ける。「この編成を組み直す」（store.ts）とは値の土台が違うので、
// 状態・覚え・条件は別に持つ（土台は同じ session.ts）。片方が走っている間、もう片方は始められない。
// 選び直し（select.ts）は、専用の Worker で回す（選び直しのたびに作って捨てる。作れない・落ちたときは、選び直しを飛ばす）。
// 探索が終わったら（止めた・打ち切ったときも）、提案の編成を内訳のある計算でもう一度計算し、未対応の効果を持つニケがいる編成に印を付ける。
// 条件（partyBuildConditions の値を、App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚えを捨て、探索の鍵が変わったら、
// 探索を止めて提案を消す（「組み直す」のチェックは、変えた所で直に効かせる）
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { useSyncExternalStore } from 'react';
import { buildCalcView, notesSummarySlots, slotResultFor } from '../calcView.ts';
import { canFullBurst } from '../optimalParty.ts';
import { allPartyTeams, nikkeFieldsOf, referenceTeam, sharedSettingsOf, type PartiesState } from '../parties.ts';
import { slotHasUnsupported } from '../slotNotes.ts';
import { DEFAULT_CONTROLLED_SLOT, type TeamState } from '../team.ts';
import type { UiMode } from '../uiMode.ts';
import { burstMemberOf, calcDepsOf } from '../useOptimalParty.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { assignedTeams, buildParties, type BuildPhase, type BuildProgress } from './buildSearch.ts';
import type { PartyMemo } from './evaluator.ts';
import type { CandidateNotes } from './notes.ts';
import { finiteTotal, isEmptyTeam, type Members, type Scored, type SearchEnd } from './search.ts';
import type { SelectAnswer, SelectRequest } from './select.ts';
import { createSearchSession, type SearchConditions } from './session.ts';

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

/**
 * 提案（全部の編成。番号の順）と、その合計（固定した編成のいまの値を含む）と、いまの合計（どの編成にも値が無ければ null）。
 * moved: いまと違う枠があるか
 */
export type BuildView = { rows: BuildRow[]; total: number; currentTotal: number | null; moved: boolean };

export type BuildProposal = {
  view: BuildView;
  /** 「全部を入れる」を出すか（いまの合計より大きい。組み直す編成に、候補から除くニケがいたときは、小さくても出す） */
  adoptable: boolean;
  /** 提案の合計が、いまの合計より大きいか */
  better: boolean;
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

/** 固定する編成（「組み直す」のチェックを外した編成の番号） */
let fixed: ReadonlySet<number> = new Set();
/** 回っている選び直しを止める（無ければ null） */
let cancelSelect: (() => void) | null = null;
/** 選び直しの材料の、フルバーストの判定の覚え（覚えごと。値の鍵が変わると、覚えと一緒に替わる） */
const fullBurstKnown = new WeakMap<PartyMemo, Map<string, boolean>>();

const session = createSearchSession<PartyBuildState>({
  kind: 'build',
  idle: { kind: 'idle' },
  failed: (message) => ({ kind: 'failed', message }),
  memoLimit: BUILD_MEMO_LIMIT,
  onStop: () => cancelSelect?.(),
});

export const getPartyBuild = session.get;
export const usePartyBuild = session.use;
/** いまの条件を知らせる。値の鍵が変わったら覚えを捨て、探索の鍵が変わったら探索を止めて提案を消す */
export const watchPartyBuildConditions = session.watch;
/** 探索を止める（そこまでのいちばん良い組が提案になる。印を調べている間なら、印なしで終える） */
export const stopPartyBuild = session.stop;
/** 提案を消す（「全部を入れる」の後など） */
export const clearPartyBuild = session.clear;

/** 固定する編成（番号は 0 から。変えるまで、同じ Set） */
export function usePartyBuildFixed(): ReadonlySet<number> {
  return useSyncExternalStore(session.subscribe, () => fixed);
}

/** 編成を固定するか（「組み直す」のチェックの逆）を変える。探索を止めて、提案を消す */
export function setPartyBuildFixed(party: number, isFixed: boolean) {
  if (fixed.has(party) === isFixed) return;
  const next = new Set(fixed);
  if (isFixed) next.add(party);
  else next.delete(party);
  fixed = next;
  session.discard();
  session.notify();
}

/** 探索を止め、提案・覚え・条件・固定する編成を捨てる（テストの間に残さない） */
export function resetPartyBuild() {
  session.reset();
  if (fixed.size > 0) {
    fixed = new Set();
    session.notify();
  }
}

/**
 * 探索の条件。値の鍵は、計算の入力（startPartyBuild の inputOf）が読むもの: 全部の編成の中身（番号の順。ニケに付く値を引く）・
 * 共通の設定（文字列にして比べる）・育成状況・育成のデータ・敵のプリセット。選んでいる編成の番号は見ない（切り替えても変わらない）。
 * teams: 全部の編成の中身。candidates: 候補のニケの集合の鍵
 */
export function partyBuildConditions(c: {
  teams: readonly TeamState[];
  team: TeamState;
  parties: PartiesState;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  candidates: string;
  excluded: ReadonlySet<number>;
  uiMode: UiMode;
}): SearchConditions {
  const { mode } = c.parties;
  return {
    value: [
      ...c.teams.flatMap((t) => [t.slots, t.controlledSlot]),
      JSON.stringify(sharedSettingsOf(c.team, mode)),
      mode,
      c.roster,
      c.masters,
      c.enemyMaster,
    ],
    extra: [c.candidates, c.excluded, c.uiMode],
  };
}

/** 選び直しを、専用の Worker で回す。作れない・落ちた・止められたときは null */
function selectWith(request: SelectRequest): Promise<SelectAnswer | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./selectWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const done = (answer: SelectAnswer | null) => {
      worker.terminate();
      if (cancelSelect === cancel) cancelSelect = null;
      resolve(answer);
    };
    const cancel = () => done(null);
    cancelSelect = cancel;
    worker.addEventListener('message', (e: MessageEvent<SelectAnswer>) => done(e.data));
    worker.addEventListener('error', () => done(null));
    worker.addEventListener('messageerror', () => done(null));
    try {
      worker.postMessage(request);
    } catch {
      done(null);
    }
  });
}

/** 探索を始める。どちらかの探索が走っている間は何もしない。前の提案は消す */
export function startPartyBuild(start: PartyBuildStart) {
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
  const viewOf = (members: Members) => {
    const placed = referenceTeam(team, members, fields, roster);
    return buildCalcView(placed, calcDepsOf(start, placed, masters, enemyMaster));
  };
  /** 並びを置いた基準の編成の、計算の入力（「全部を入れる」と同じ処理で編成を作る）。空の編成は計算しない */
  const inputOf = (members: Members): TeamInput | null => (isEmptyTeam(members) ? null : viewOf(members).input);
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));
  const currentSum = currentTotals.reduce<number | null>((sum, t) => (t === null ? sum : (sum ?? 0) + t), null);

  /** 組（組み直す編成の順）から、全部の編成の提案を作る。marks: 組み直す編成ごとの、未対応の印 */
  const buildView = (built: readonly Scored[], marks: readonly (boolean | null)[] | null): BuildView => {
    const rows = currents.map((current, party): BuildRow => {
      const at = rebuild.indexOf(party);
      const next = at < 0 ? null : built[at]!;
      const members = next?.members ?? current;
      const currentTotal = currentTotals[party] ?? null;
      return {
        party,
        fixed: next === null,
        members,
        current,
        total: next === null ? currentTotal : finiteTotal(next.total),
        currentTotal,
        fullBurst: fullBurst(members),
        unsupported: marks?.[at] ?? null,
      };
    });
    return {
      rows,
      total: rows.reduce((sum, row) => sum + (row.total ?? 0), 0),
      currentTotal: currentSum,
      moved: rows.some((row) => row.members.some((id, i) => id !== row.current[i])),
    };
  };

  // スキル定義を読めていない編成のニケは、定義なしで計算する
  const unready = currents
    .flat()
    .filter((id) => id !== null && burstMemberOf(start, id)?.definition == null)
    .join(',');
  const run = session.begin({ kind: 'running', phase: { kind: 'solo' }, evaluated: 0, view: null }, unready, inputOf);
  if (run === null) return;
  let fullBurstCache = fullBurstKnown.get(run.memo);
  if (fullBurstCache === undefined) {
    fullBurstCache = new Map();
    fullBurstKnown.set(run.memo, fullBurstCache);
  }

  /** 画面に出している段・組と、その組から作った提案 */
  let shown: { phase: BuildPhase; teams: readonly Scored[]; view: BuildView | null } | null = null;
  const progressed = (progress: BuildProgress) => {
    const sameTeams = shown?.teams === progress.teams;
    run.progress(shown?.phase !== progress.phase || !sameTeams, () => {
      const view =
        shown !== null && sameTeams
          ? shown.view
          : progress.teams.length === 0
            ? null
            : buildView(assignedTeams(progress.teams, rebuildCurrents), null);
      shown = { phase: progress.phase, teams: progress.teams, view };
      return { kind: 'running', phase: progress.phase, evaluated: progress.evaluated, view };
    });
  };

  /** 提案の編成の、未対応の印（設計書 2.6 節）。空の編成は false。調べられなかったら null */
  const marksOf = async (built: readonly Scored[]): Promise<(boolean | null)[] | null> => {
    // 止めた探索の評価器は、もう組を返している。印を調べるために、借り直す
    if (run.stopped()) run.reborrow();
    const details = await run.evaluator.inspect(built.map((t) => t.members));
    if (details === null) return null;
    return built.map((t, i) => {
      if (isEmptyTeam(t.members)) return false;
      const view = viewOf(t.members);
      const result = details[i] ?? null;
      const shownResult = result === null ? null : { computed: { ok: true as const, result }, source: view };
      const slotResults = view.slots.map((_, slot) => slotResultFor(shownResult, view, slot));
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
    known: () => run.memo.entries(),
    fullBurstKnown: fullBurstCache,
    select: (request) => (run.alive() && !run.stopped() ? selectWith(request) : Promise.resolve(null)),
    stopped: run.stopped,
    onProgress: progressed,
  })
    .then(async (result) => {
      if (!run.alive()) return;
      // 印を調べている間も、進み具合として出す（間隔を空けずに出す）
      run.progress(true, () => ({
        kind: 'running',
        phase: { kind: 'notes' },
        evaluated: result.evaluated,
        view: buildView(result.teams, null),
      }));
      const marks = await marksOf(result.teams).catch(() => null);
      const view = buildView(result.teams, marks);
      const better = view.moved && view.total > (view.currentTotal ?? 0);
      // 出発点を置く前に止めた探索は、空の編成を返す。組み直す編成を全部空にする提案は、入れられるようにしない
      const placed = result.teams.some((t) => !isEmptyTeam(t.members));
      run.finish({
        kind: 'done',
        proposal: {
          view,
          adoptable: better || (forced && view.moved && placed),
          better,
          evaluated: result.evaluated,
          end: result.end,
          notes: start.notes,
        },
      });
    })
    .catch(run.fail);
}

import.meta.hot?.dispose(() => resetPartyBuild());
