// 「全部の編成を組む」の探索を走らせる所（plan/design-optimal-party-build-stage2.md 4 節）。ページに 1 つで、画面の描画と別に持つ
// （UI を切り替えても続く）。始める（startPartyBuild）・止める（stopPartyBuild）・いまの状態を読む（usePartyBuild）。
// 結果は、「最適編成計算」のボタン（components/OptimalPartyButton.tsx）が置く組だけ（plan/design-optimal-party-build-modern.md の経過）。
// 編成の値は、基準の編成（parties.ts の referenceTeam）で付ける。状態・覚え・条件は session.ts が持つ。
// 全部の編成を組み直す。
// 敵の組（plan/design-optimal-party-build-stage4.md 2.3 節）: 編成を、計算に使う敵（team.ts の enemyKeyOf）が同じものどうしで
// まとめる。値は、敵の組ごとに求めて、敵の鍵で区分した覚えに持つ。どのボスに当てるかは、探さない（編成ごとに設定した敵のまま）。
// 選び直し（select.ts）は、専用の Worker で回す（選び直しのたびに作って捨てる。作れない・落ちたときは、選び直しを飛ばす）。
// 条件（partyBuildConditions の値を、App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚えを捨て、探索の鍵が変わったら、
// 探索を止めて結果を消す
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { buildInputView } from '../inputView.ts';
import { canFullBurst } from '../optimalParty.ts';
import {
  RAID_MODE_DEFS,
  allPartyTeams,
  nikkeFieldsOf,
  referenceTeam,
  settingsWithoutEnemyOf,
  type PartiesState,
} from '../parties.ts';
import { DEFAULT_CONTROLLED_SLOT, enemyKeyOf, enemyPartOf, type TeamState } from '../team.ts';
import { burstMemberOf, inputDepsOf } from '../useOptimalParty.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { buildParties, sumOf, type BuildPhase, type BuildProgress } from './buildSearch.ts';
import type { PartyMemo } from './evaluator.ts';
import { isEmptyTeam, type Members, type Scored, type SearchEnd } from './search.ts';
import type { SelectRequest } from './select.ts';
import { createSearchSession, type SearchConditions } from './session.ts';

/** 覚えの件数の上限（設計書 3.3 節） */
export const BUILD_MEMO_LIMIT = 100_000;

/**
 * 置く組（編成の番号 → 枠の順のニケ）。置かないときは null: 編成にニケを置いていない（出発点を置く前に止めた）・
 * いまと同じ・合計がいまの合計より大きくない（いまの編成に、候補から除くニケがいるときは、小さくても置く）
 */
export type BuildAdoption = ReadonlyMap<number, Members> | null;

/** 手順の数（印に「手順の番号/BUILD_STEPS」で出す。plan/design-optimal-party-build-progress.md 2 節） */
export const BUILD_STEPS = 4;

/**
 * 段の、手順の番号。選び直し（select）は段の間に何度も挟まるので、前の番号（previous）のまま。仕上げの入れ替え（refine）は、
 * 席の並びの後に回るので、番号が戻らないように席の並びと同じ番号にする
 */
export function buildStepOf(phase: BuildPhase, previous: number): number {
  switch (phase.kind) {
    case 'solo':
    case 'screen':
      return 1;
    case 'exchange':
      return phase.from === 'refine' ? 4 : 2;
    case 'single':
      return 3;
    case 'seats':
      return 4;
    case 'select':
      return previous;
  }
}

/** running の印の材料（plan/design-optimal-party-build-progress.md 2 節） */
export type BuildRunning = {
  kind: 'running';
  /** その時点のいちばん良い組で置くもの */
  adopt: BuildAdoption;
  /** 手順の番号（1〜BUILD_STEPS） */
  step: number;
  /** 値を求めた編成の数（BuildProgress の evaluated） */
  evaluated: number;
};

export type PartyBuildState =
  | { kind: 'idle' }
  | BuildRunning
  | { kind: 'done'; adopt: BuildAdoption; end: SearchEnd }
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
  /** 候補のニケ（スキル定義を読めたもの。編成にいる候補のニケを含む。候補から除くニケは含まない） */
  candidates: readonly number[];
  /** 候補のうち、必ず残すニケ（optimalParty.ts の buildCandidatePool） */
  sure: ReadonlySet<number>;
  /** 設定の「候補から除くニケ」 */
  excluded: ReadonlySet<number>;
  /** 全部の編成の、いまの値（画面の合計。空・計算できない編成は null） */
  currentTotals: readonly (number | null)[];
};

/** 回っている選び直しを止める（無ければ null） */
let cancelSelect: (() => void) | null = null;
/** 選び直しの材料の、フルバーストの判定の覚え（覚えごと。値の鍵が変わると、覚えと一緒に替わる） */
const fullBurstKnown = new WeakMap<PartyMemo, Map<string, boolean>>();

const session = createSearchSession<PartyBuildState>({
  idle: { kind: 'idle' },
  failed: (message) => ({ kind: 'failed', message }),
  memoLimit: BUILD_MEMO_LIMIT,
  onStop: () => cancelSelect?.(),
});

export const getPartyBuild = session.get;
export const usePartyBuild = session.use;
/** いまの条件を知らせる。値の鍵が変わったら覚えを捨て、探索の鍵が変わったら探索を止めて結果を消す */
export const watchPartyBuildConditions = session.watch;
/** 探索を止める（そこまでのいちばん良い組が結果になる） */
export const stopPartyBuild = session.stop;
/** 結果を消す（置いた後など） */
export const clearPartyBuild = session.clear;

/** 探索を止め、結果・覚え・条件を捨てる（テストの間に残さない） */
export const resetPartyBuild = session.reset;

/**
 * 探索の条件。値の鍵は、計算の入力（startPartyBuild の inputOf）が読むもの: 育成状況と違う値を持つ編成のニケ（custom。parties.ts の
 * customNikkeFieldsKey）・共通の設定のうち敵のほか（文字列にして比べる）・育成状況・育成のデータ・敵のプリセット。全部の編成の中身は、探索の鍵にだけ
 * 入れる（入れた後・手で入れ替えた後も、覚えは残る。plan/design-optimal-party-build-stage2b.md 3.1 節）。選んでいる編成の番号は見ない。
 * 敵は、値の鍵に入れず、覚えの区分にする（敵を替えても、前の敵の覚えは残る。plan/design-optimal-party-build-stage4.md 2.5 節）。
 * 編成ごとの敵（team.ts の enemyKeyOf）は、探索の鍵に入れる。
 * teams: 全部の編成の中身。candidates: 候補と、そのうち必ず残すニケの、集合の鍵
 */
export function partyBuildConditions(c: {
  teams: readonly TeamState[];
  custom: string;
  team: TeamState;
  parties: PartiesState;
  roster: BuildSnapshot | null;
  masters: BuildMasters | null;
  enemyMaster: EnemyPresetMaster | null;
  candidates: string;
  excluded: ReadonlySet<number>;
}): SearchConditions {
  const { mode } = c.parties;
  return {
    value: [c.custom, JSON.stringify(settingsWithoutEnemyOf(c.team)), mode, c.roster, c.masters, c.enemyMaster],
    extra: [
      ...c.teams.flatMap((t) => [t.slots, t.controlledSlot, t.burstOrder, enemyKeyOf(t, c.enemyMaster)]),
      c.candidates,
      c.excluded,
    ],
  };
}

/** 選び直しを、専用の Worker で回す。作れない・落ちた・止められたときは null */
function selectWith<Answer>(request: SelectRequest): Promise<Answer | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./selectWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const done = (answer: Answer | null) => {
      worker.terminate();
      if (cancelSelect === cancel) cancelSelect = null;
      resolve(answer);
    };
    const cancel = () => done(null);
    cancelSelect = cancel;
    worker.addEventListener('message', (e: MessageEvent<Answer>) => done(e.data));
    worker.addEventListener('error', () => done(null));
    worker.addEventListener('messageerror', () => done(null));
    try {
      worker.postMessage(request);
    } catch {
      done(null);
    }
  });
}

/** 探索を始める。探索が走っている間は何もしない。前の結果は消す */
export function startPartyBuild(start: PartyBuildStart) {
  const { parties, team, roster, masters, enemyMaster, characters, currentTotals } = start;
  const modeLevel = RAID_MODE_DEFS[parties.mode].fixedLevel;
  const teams = allPartyTeams(parties, team);
  const currents = teams.map((t): Members => t.slots.map((s) => s.resourceId));
  // 探索は、1 つの部隊に同じニケを 2 体入れない。いまの部隊から始めるときは、2 体目からを空きにして埋める
  const starts = currents.map((ids): Members => ids.map((id, i) => (ids.indexOf(id) === i ? id : null)));
  // いまの編成に、候補から除くニケがいる
  const forced = currents.some((members) => members.some((id) => id !== null && start.excluded.has(id)));
  // 候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const pool = [...new Set(start.candidates)].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  const fields = nikkeFieldsOf(parties, team);
  // 敵の組（編成を、計算に使う敵の鍵でまとめる。番号は、出てきた順）
  const enemyKeys = teams.map((t) => enemyKeyOf(t, enemyMaster));
  const groupKeys = [...new Set(enemyKeys)];
  /** 編成ごとの、敵の組の番号 */
  const groups = enemyKeys.map((key) => groupKeys.indexOf(key));
  /** 敵の組ごとの、その敵を持つ編成（敵のほかの設定は、どの編成も同じ） */
  const groupTeams = groupKeys.map((key) => ({ ...team, ...enemyPartOf(teams[enemyKeys.indexOf(key)]!) }));
  /**
   * 値を求める相手（敵の組ごと）。覚えの区分は、敵の鍵（敵を替えても、前の敵の覚えは残る）。計算の入力は、並びを置いた基準の編成の
   * もの（置くときと同じ処理で編成を作る）。空の編成は計算しない
   */
  const targets = groupKeys.map((scope, group) => ({
    scope,
    inputOf: (members: Members): TeamInput | null => {
      if (isEmptyTeam(members)) return null;
      const placed = referenceTeam(groupTeams[group]!, members, fields, roster);
      return buildInputView(placed, inputDepsOf(start, placed, masters, enemyMaster, modeLevel)).input;
    },
  }));
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));
  const currentSum = currentTotals.reduce<number | null>((sum, t) => (t === null ? sum : (sum ?? 0) + t), null);

  /** 組（編成の番号の順）で置くもの（BuildAdoption） */
  const adoptOf = (built: readonly Scored[]): BuildAdoption => {
    if (!built.some((t) => !isEmptyTeam(t.members))) return null;
    if (!built.some((t, party) => t.members.some((id, i) => id !== currents[party]![i]))) return null;
    if (!forced && sumOf(built) <= (currentSum ?? 0)) return null;
    return new Map(built.map((t, party) => [party, t.members]));
  };

  // スキル定義を読めていない編成のニケは、定義なしで計算する
  const unready = currents
    .flat()
    .filter((id) => id !== null && burstMemberOf(start, id)?.definition == null)
    .join(',');
  const run = session.begin({ kind: 'running', adopt: null, step: 1, evaluated: 0 }, unready, targets);
  if (run === null) return;
  let fullBurstCache = fullBurstKnown.get(run.memo);
  if (fullBurstCache === undefined) {
    fullBurstCache = new Map();
    fullBurstKnown.set(run.memo, fullBurstCache);
  }

  /** 結果に出している組と、手順の番号。どちらかが変わったらすぐ、件数だけが変わったら間隔を空けて、状態を替える */
  let shown: readonly Scored[] | null = null;
  let adopt: BuildAdoption = null;
  let step = 1;
  const progressed = ({ phase, evaluated, teams: best }: BuildProgress) => {
    const next = buildStepOf(phase, step);
    const changed = best !== shown || next !== step;
    if (best !== shown) adopt = adoptOf(best);
    shown = best;
    step = next;
    run.progress(changed, () => ({ kind: 'running', adopt, step, evaluated }));
  };

  /** 選び直しの Worker に頼む（探索が替わった・止められた後は、頼まない） */
  const selecting = <Answer>(request: SelectRequest): Promise<Answer | null> =>
    run.alive() && !run.stopped() ? selectWith(request) : Promise.resolve(null);

  buildParties({
    current: starts,
    groups,
    pool,
    sure: start.sure,
    controlledSlot: DEFAULT_CONTROLLED_SLOT,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluator.evaluate,
    ahead: run.evaluator.ahead,
    known: (group) => run.memo.entries(groupKeys[group]),
    fullBurstKnown: fullBurstCache,
    select: selecting,
    stopped: run.stopped,
    onProgress: progressed,
  })
    .then((result) => run.finish({ kind: 'done', adopt: adoptOf(result.teams), end: result.end }))
    .catch((error: unknown) => run.fail(error));
}

import.meta.hot?.dispose(() => resetPartyBuild());
