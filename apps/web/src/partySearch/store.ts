// 「この編成を組み直す」の探索を走らせる所（plan/design-optimal-party-build-stage1.md 3 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartySearch）・止める（stopPartySearch）・いまの状態を読む（usePartySearch）。
// 状態・覚え・評価器の貸し借りは、土台（session.ts）が持つ。探索の間は、ほかの計算と、もう 1 つの探索（buildStore.ts）を動かさない。
// 条件（partySearchConditions の値を、App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚えを捨て、探索の鍵が変わったら、
// 探索を止めて結果を消す。
// いまの編成に、設定の「候補から除くニケ」がいるときは、その枠を空きにして探し、値が下がっても入れられるようにする
// （plan/design-optimal-party-build-stage2.md 2.7 節）。固定するニケ（directives.ts）は、編成から出さない（候補から除くニケでも、
// 空きにしない。plan/design-optimal-party-build-stage2b.md 2.5 節）。固定するニケが変わったら、探索を止めて結果を消す
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { buildCalcView } from '../calcView.ts';
import { canFullBurst, placedTeam } from '../optimalParty.ts';
import type { PartiesState } from '../parties.ts';
import { burstMemberOf, calcDepsOf } from '../useOptimalParty.ts';
import type { TeamState } from '../team.ts';
import type { UiMode } from '../uiMode.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { getDirectives, subscribeDirectives } from './directives.ts';
import type { CandidateNotes } from './notes.ts';
import {
  finiteTotal,
  isEmptyTeam,
  searchParty,
  UNCOMPUTABLE,
  type Members,
  type SearchEnd,
  type SearchProgress,
  type SearchResult,
} from './search.ts';
import { createSearchSession, type SearchConditions } from './session.ts';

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
  /** 「入れる」を出すか（いまの編成より値が大きい。候補から除くニケの枠を空きにして探したときは、小さくても出す） */
  adoptable: boolean;
  /** 着いた編成の値が、いまの編成より大きいか（いまの値が無ければ、大きいとみなす） */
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
  /** 設定の「候補から除くニケ」（いまの編成にいても、候補に足さない） */
  excluded: ReadonlySet<number>;
  /** 固定するニケ（いまの編成にいるもの） */
  locked: ReadonlySet<number>;
  notes: PartySearchNotes;
};

const session = createSearchSession<PartySearchState>({
  kind: 'party',
  idle: { kind: 'idle' },
  failed: (message) => ({ kind: 'failed', message }),
});

export const getPartySearch = session.get;
export const usePartySearch = session.use;
/** いまの条件を知らせる。値の鍵が変わったら覚えを捨て、探索の鍵が変わったら探索を止めて結果を消す */
export const watchPartySearchConditions = session.watch;
/** 探索を止め、結果・覚え・条件を捨てる（テストの間に残さない） */
export const resetPartySearch = session.reset;
/** 探索を止める（そこまでのいちばん良い編成が結果になる） */
export const stopPartySearch = session.stop;
/** 結果を消す（「入れる」の後など） */
export const clearPartySearch = session.clear;
// 固定するニケが変わったら、探索を止めて、結果を消す（ほかの指定は、この探索に効かない）
let watchedFixed = getDirectives().fixedNikkes;
subscribeDirectives(() => {
  const { fixedNikkes } = getDirectives();
  if (fixedNikkes === watchedFixed) return;
  watchedFixed = fixedNikkes;
  session.discard();
});

/**
 * 探索の条件。値の鍵は、計算の入力（startPartySearch の inputOf）が読むもの: 選んでいる編成の中身（共通の設定を含む）・
 * 育成状況・育成のデータ・敵のプリセット。空の編成どうしの切り替えは、編成の中身を比べても分からないので、モードと番号も見る。
 * candidates: 候補のニケの集合の鍵
 */
export function partySearchConditions(c: {
  team: TeamState;
  parties: PartiesState;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  candidates: string;
  excluded: ReadonlySet<number>;
  uiMode: UiMode;
}): SearchConditions {
  return {
    value: [c.team, c.parties.mode, c.parties.active, c.roster, c.masters, c.enemyMaster],
    extra: [c.candidates, c.excluded, c.uiMode],
  };
}

function proposalOf(
  result: SearchResult,
  current: Members,
  forced: boolean,
  fullBurst: boolean,
  notes: PartySearchNotes,
): PartyProposal {
  const total = finiteTotal(result.total);
  const currentTotal = finiteTotal(result.currentTotal);
  const moved = result.members.some((id, i) => id !== current[i]);
  const better = moved && total !== null && (currentTotal === null || total > currentTotal);
  return {
    members: result.members,
    total,
    currentTotal,
    adoptable: better || (forced && moved && total !== null),
    better,
    fullBurst,
    evaluated: result.evaluated,
    end: result.end,
    notes,
  };
}

/** 探索を始める。どちらかの探索が走っている間は何もしない。前の結果は消す */
export function startPartySearch(start: PartySearchStart) {
  const { team, roster, masters, enemyMaster, characters } = start;
  const current = team.slots.map((s) => s.resourceId);
  // 候補から除くニケの枠は、空きにして探す（固定するニケは残す）
  const base = current.map((id) => (id !== null && start.excluded.has(id) && !start.locked.has(id) ? null : id));
  const forced = base.some((id, i) => id !== current[i]);
  // いまの編成のニケも候補にする（スキル定義を読めたものだけ）。候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const teamCandidates = base.flatMap((id) =>
    id !== null && burstMemberOf(start, id)?.definition != null ? [id] : [],
  );
  const pool = [...new Set([...teamCandidates, ...start.candidates])].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  /** 並びを置いた編成の計算の入力（「入れる」と同じ処理で編成を作る）。空の編成は計算しない */
  const inputOf = (members: Members): TeamInput | null => {
    if (isEmptyTeam(members)) return null;
    const placed = placedTeam(team, roster, members);
    return buildCalcView(placed, calcDepsOf(start, placed, masters, enemyMaster)).input;
  };
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));
  // スキル定義を読めていない編成のニケは、定義なしで計算する
  const unready = current.filter((id) => id !== null && burstMemberOf(start, id)?.definition == null).join(',');

  /** 画面に出している進み具合 */
  let shown: SearchProgress = {
    phase: { kind: 'start' },
    evaluated: 0,
    bestTotal: UNCOMPUTABLE,
    currentTotal: UNCOMPUTABLE,
  };
  const run = session.begin({ kind: 'running', progress: shown }, unready, inputOf);
  if (run === null) return;
  searchParty({
    current,
    base,
    pool,
    locked: start.locked,
    controlledSlot: team.controlledSlot,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluator.evaluate,
    onProgress: (progress) => {
      const changed =
        shown.phase !== progress.phase ||
        shown.bestTotal !== progress.bestTotal ||
        shown.currentTotal !== progress.currentTotal;
      run.progress(changed, () => {
        shown = progress;
        return { kind: 'running', progress };
      });
    },
  }).then(
    (result) =>
      run.finish({
        kind: 'done',
        proposal: proposalOf(result, current, forced, fullBurst(result.members), start.notes),
      }),
    run.fail,
  );
}

import.meta.hot?.dispose(() => resetPartySearch());
