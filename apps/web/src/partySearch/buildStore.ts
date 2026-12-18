// 「全部の編成を組む」の探索を走らせる所（plan/design-optimal-party-build-stage2.md 4 節）。ページに 1 つで、画面の描画と別に持つ
// （最適編成計算のポップアップを閉じても続く）。始める（startPartyBuild）・止める（stopPartyBuild）・いまの状態を読む（usePartyBuild）。
// 指定（固定する編成・固定するニケ・必ず入れるニケ）は、directives.ts が持つ。変わったら、探索を止めて提案を消す。
// 編成の値は、基準の編成（parties.ts の referenceTeam）で付ける。「この編成を組み直す」（store.ts）とは値の土台が違うので、
// 状態・覚え・条件は別に持つ（土台は同じ session.ts）。片方が走っている間、もう片方は始められない。
// 敵の組（plan/design-optimal-party-build-stage4.md 2.3 節）: 組み直す編成を、計算に使う敵（team.ts の enemyKeyOf）が同じものどうしで
// まとめる。値は、敵の組ごとに求めて、敵の鍵で区分した覚えに持つ。どのボスに当てるかは、探さない（編成ごとに設定した敵のまま）。
// 選び直し（select.ts）は、専用の Worker で回す（選び直しのたびに作って捨てる。作れない・落ちたときは、選び直しを飛ばす）。
// 探索が終わったら（止めた・打ち切ったときも）、提案の編成を内訳のある計算でもう一度計算し、未対応の効果を持つニケがいる編成と、
// 読む側のいる間接の notes がある編成に印を付ける。
// 別解（plan/design-optimal-party-build-stage3.md 2 節）: 探索の終わりに、提案の次に合計の大きい組を集めて、提案と一緒に持つ
// （途中で止めた探索には無い）。印は、別解の編成にも付ける。
// 残した提案（savedProposals.ts）: 探索を始めた時の一覧の編成を、選び直しの材料に足す（同 4 節。「さらに探す」では足さない）。
// 行が敵を持つ提案（編成が敵を持つモード）は、行の敵が、組み直す編成のどれかの敵と同じ行だけを、その敵の組の材料にする。
// 「さらに探す」（extendPartyBuild。plan/design-optimal-party-build-stage2b.md 3.3 節）: 終わった提案を初めの答えにして、並び順を試す
// 入れ替えの走りを 1 つ足す（1 回目は提案の組から、2 回目は出発点から）。
// 条件（partyBuildConditions の値を、App の PartySearchWatch が知らせる）: 値の鍵が変わったら覚えを捨て、探索の鍵が変わったら、
// 探索を止めて提案を消す
import type { BuildMasters, BuildSnapshot, BurstStep, CharacterData, EnemyPresetMaster, TeamInput } from '@nikke/core';
import { errorMessage } from '../compute.ts';
import { buildCalcView, notesSummarySlots, slotResultFor } from '../calcView.ts';
import { canFullBurst } from '../optimalParty.ts';
import {
  allPartyTeams,
  nikkeFieldsOf,
  partyEnemyLabels,
  referenceTeam,
  settingsWithoutEnemyOf,
  type PartiesState,
  type RaidMode,
} from '../parties.ts';
import { slotMarks, teamReadsOf } from '../slotNotes.ts';
import {
  DEFAULT_CONTROLLED_SLOT,
  enemyKeyOf,
  enemyPartOf,
  resolveEnemy,
  type EnemyLabel,
  type TeamState,
} from '../team.ts';
import { burstMemberOf, calcDepsOf } from '../useOptimalParty.ts';
import type { SkillDefinitionCache } from '../useSkillDefinitions.ts';
import { buildParties, type BuildExtend, type BuildPhase, type BuildProgress } from './buildSearch.ts';
import { getDirectives, subscribeDirectives, type BuildDirectives, type Directives } from './directives.ts';
import type { PartyMemo } from './evaluator.ts';
import type { CandidateNotes } from './notes.ts';
import {
  finiteTotal,
  isEmptyTeam,
  membersKey,
  UNCOMPUTABLE,
  type Members,
  type Scored,
  type SearchEnd,
} from './search.ts';
import type { SelectRequest, SelectTopRequest } from './select.ts';
import { readSavedProposals } from './savedProposals.ts';
import { createSearchSession, type SearchConditions } from './session.ts';

/** 覚えの件数の上限（設計書 3.3 節） */
export const BUILD_MEMO_LIMIT = 100_000;
/** 「さらに探す」の走り（足した回数の順） */
const EXTEND_RUNS: readonly BuildExtend['from'][] = ['proposal', 'seeds'];
/** 「さらに探す」で足せる走りの数 */
export const EXTEND_LIMIT = EXTEND_RUNS.length;

/** 提案に添える文の材料（画面が、始めた時のものを出す） */
export type PartyBuildNotes = CandidateNotes & {
  /** どの編成にもいないニケを、既定の育成で計算した（育成状況が無く、スペック固定でもない） */
  defaultGrowth: boolean;
  /** 組み直す編成に、既定に戻る値（射撃条件の手入力・バーストしない・操作キャラ）がある */
  resets: boolean;
  /** 組み直す編成に、手入力の射撃条件を使う敵（カスタムの敵か、ボスのプリセット）がある（射撃条件が既定になる） */
  manualCondition: boolean;
  /** 組み直す編成に、ボスのプリセットの敵がある（ボスの仕掛けは、計算に入っていない） */
  bossEnemy: boolean;
  /** レイドのモード */
  mode: RaidMode;
  /** 効いている指定の数（固定するニケ・必ず入れるニケ） */
  lockedCount: number;
  requiredCount: number;
};

/** 提案の 1 編成 */
export type BuildRow = {
  /** 編成の番号（0 から） */
  party: number;
  /** その編成の、計算に使う敵の鍵（team.ts の enemyKeyOf） */
  enemyKey: string;
  /** その編成の敵（編成が敵を持つモードだけ。画面に添える） */
  enemy: EnemyLabel | null;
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
  /** 読む側が編成にいる、間接の notes があるか（plan/design-optimal-party-build-stage2b.md 3.2 節。調べる前などは null） */
  indirect: boolean | null;
};

/** 提案の 1 編成の印 */
type RowMarks = Pick<BuildRow, 'unsupported' | 'indirect'>;
const NO_MARKS: RowMarks = { unsupported: false, indirect: false };
const UNKNOWN_MARKS: RowMarks = { unsupported: null, indirect: null };

/**
 * 提案（全部の編成。番号の順）と、その合計（固定した編成のいまの値を含む）と、いまの合計（どの編成にも値が無ければ null）。
 * moved: いまと違う枠があるか
 */
export type BuildView = { rows: BuildRow[]; total: number; currentTotal: number | null; moved: boolean };

/** 1 つの組（提案か別解）と、入れられるか */
export type BuildChoice = {
  view: BuildView;
  /**
   * 「全部を入れる」を出すか（いまの合計より大きい。いまの編成が指定を守っていないとき（組み直す編成に、固定していない、候補から
   * 除くニケがいる・必ず入れるニケがどの編成にもいない）は、小さくても出す）
   */
  adoptable: boolean;
  /** 組の合計が、いまの合計より大きいか */
  better: boolean;
};

/** 提案を作った探索のこと（提案にも、別解にも同じ） */
export type BuildRun = {
  /** 組み直す編成に、ニケを置いた提案か（出発点を置く前に止めた探索は、空の編成を返す。入れられず、「さらに探す」も無い） */
  placed: boolean;
  /** 「さらに探す」で足した走りの数（途中で止めた走りは数えない） */
  extended: number;
  /** 値を求めた編成の数（「さらに探す」の走りの分を足したもの。途中で止めた走りの分は足さない） */
  evaluated: number;
  /** 「さらに探す」の走りが失敗した訳（提案は、その前のまま） */
  extendError?: string;
  end: SearchEnd;
  notes: PartyBuildNotes;
};

/** 画面に出す 1 つの組（提案か、選んだ別解）と、それを作った探索のこと */
export type ShownBuild = BuildChoice & BuildRun;

/** 提案（合計のいちばん大きい組）と、別解 */
export type BuildProposal = ShownBuild & {
  /** 別解（提案の次に合計の大きい組。合計の大きい順。途中で止めた探索・空の提案には無い） */
  alternatives: BuildChoice[];
  /** 別解を集める走りが、たどる数の上限に届かずに終わったか */
  alternativesComplete: boolean;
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
  /** いまの編成に当てた指定（directives.ts の buildDirectivesOf） */
  directives: BuildDirectives;
  /** 全部の編成の、いまの値（画面の合計。空・計算できない編成は null） */
  currentTotals: readonly (number | null)[];
  /** 添える文の材料（指定の数は directives から数え、モードは parties から入れる） */
  notes: Omit<PartyBuildNotes, 'lockedCount' | 'requiredCount' | 'mode' | 'manualCondition' | 'bossEnemy'>;
};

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

/** いまの探索（か提案）を始めた時の、モードと、そのモードの指定 */
let watched: { mode: RaidMode; directives: Directives } | null = null;

// 探索のモードの指定が変わったら、探索を止めて、提案を消す（ほかのモードの指定は、この探索に効かない）
const unsubscribeDirectives = subscribeDirectives(() => {
  // 探索も提案も無ければ、消すものが無い
  if (session.get().kind === 'idle') return;
  if (watched !== null && getDirectives(watched.mode) === watched.directives) return;
  session.discard();
});

/** 探索を止め、提案・覚え・条件を捨てる（テストの間に残さない） */
export const resetPartyBuild = session.reset;

/**
 * 探索の条件。値の鍵は、計算の入力（startPartyBuild の inputOf）が読むもの: 育成状況と違う値を持つ編成のニケ（custom。parties.ts の
 * customNikkeFieldsKey）・共通の設定のうち敵のほか（文字列にして比べる）・育成状況・育成のデータ・敵のプリセット。全部の編成の中身は、探索の鍵にだけ
 * 入れる（入れた後・手で入れ替えた後も、覚えは残る。plan/design-optimal-party-build-stage2b.md 3.1 節）。選んでいる編成の番号は見ない。
 * 敵は、値の鍵に入れず、覚えの区分にする（敵を替えても、前の敵の覚えは残る。plan/design-optimal-party-build-stage4.md 2.5 節）。
 * 編成ごとの敵（team.ts の enemyKeyOf）は、探索の鍵に入れる。
 * teams: 全部の編成の中身。candidates: 候補のニケの集合の鍵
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
      ...c.teams.flatMap((t) => [t.slots, t.controlledSlot, enemyKeyOf(t, c.enemyMaster)]),
      c.candidates,
      c.excluded,
    ],
  };
}

/** 選び直し（top のある入力は、上位の組を集める走り）を、専用の Worker で回す。作れない・落ちた・止められたときは null */
function selectWith<Answer>(request: SelectRequest | SelectTopRequest): Promise<Answer | null> {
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

/** 探索を始める。どちらかの探索が走っている間は何もしない。前の提案は消す */
export function startPartyBuild(start: PartyBuildStart) {
  launch(start, null);
}

/**
 * いまの提案に、「さらに探す」の走りを 1 つ足す。提案が無い・空の提案・もう足せない・どちらかの探索が走っている間は、何もしない。
 * start は、提案を作ったときと同じ条件のもの（条件か指定が変わると、提案は消えている）
 */
export function extendPartyBuild(start: PartyBuildStart) {
  const state = session.get();
  if (state.kind !== 'done' || !state.proposal.placed || state.proposal.extended >= EXTEND_LIMIT) return;
  launch(start, state.proposal);
}

/** previous: 「さらに探す」で続ける提案（初めの探索は null） */
function launch(start: PartyBuildStart, previous: BuildProposal | null) {
  const { parties, team, roster, masters, enemyMaster, characters, currentTotals } = start;
  const teams = allPartyTeams(parties, team);
  const currents = teams.map((t): Members => t.slots.map((s) => s.resourceId));
  const { rebuild, locked, required } = start.directives;
  const rebuildCurrents = rebuild.map((i) => currents[i]!);
  // いまの編成が指定を守っていない（固定していない、候補から除くニケがいる・必ず入れるニケが、どの編成にもいない）
  const forced =
    rebuildCurrents.some((members, at) =>
      members.some((id) => id !== null && start.excluded.has(id) && !locked[at]!.has(id)),
    ) || required.some((id) => !rebuildCurrents.some((members) => members.includes(id)));
  // 候補は ID の順にして、一覧の並べ替えで結果が変わらないようにする
  const pool = [...new Set(start.candidates)].sort((a, b) => a - b);
  const stepOf = (id: number): BurstStep => characters.get(id)?.burstStep ?? 'AllStep';
  const fields = nikkeFieldsOf(parties, team);
  // 編成ごとの敵と、敵の組（組み直す編成を、計算に使う敵の鍵でまとめる。番号は、出てきた順）
  const enemies = teams.map((t) => resolveEnemy(t, enemyMaster));
  const enemyKeys = teams.map((t) => enemyKeyOf(t, enemyMaster));
  const labels = partyEnemyLabels(parties, team, enemyMaster);
  // 組み直す編成が無いとき（画面が始めさせない）も、相手を 1 つは持つ
  const groupKeys = [...new Set((rebuild.length > 0 ? rebuild : [parties.active]).map((i) => enemyKeys[i]!))];
  /** 組み直す編成ごとの、敵の組の番号（rebuild の順） */
  const groups = rebuild.map((i) => groupKeys.indexOf(enemyKeys[i]!));
  /** 敵の組ごとの、その敵を持つ編成（敵のほかの設定は、どの編成も同じ） */
  const groupTeams = groupKeys.map((key) => ({ ...team, ...enemyPartOf(teams[enemyKeys.indexOf(key)]!) }));
  /** 並びを置いた基準の編成（敵は、敵の組 group のもの）の、計算の材料 */
  const viewOf = (members: Members, group: number) => {
    const placed = referenceTeam(groupTeams[group]!, members, fields, roster);
    return buildCalcView(placed, calcDepsOf(start, placed, masters, enemyMaster));
  };
  /**
   * 値を求める相手（敵の組ごと）。覚えの区分は、敵の鍵（敵を替えても、前の敵の覚えは残る）。計算の入力は、並びを置いた基準の編成の
   * もの（「全部を入れる」と同じ処理で編成を作る）。空の編成は計算しない
   */
  const targets = groupKeys.map((scope, group) => ({
    scope,
    inputOf: (members: Members): TeamInput | null => (isEmptyTeam(members) ? null : viewOf(members, group).input),
  }));
  const fullBurst = (members: Members) => canFullBurst(members.map((id) => burstMemberOf(start, id)));
  const currentSum = currentTotals.reduce<number | null>((sum, t) => (t === null ? sum : (sum ?? 0) + t), null);

  /** 組（組み直す編成の順）から、全部の編成の提案を作る。marks: 組み直す編成ごとの印 */
  const buildView = (built: readonly Scored[], marks: readonly RowMarks[] | null): BuildView => {
    const rows = currents.map((current, party): BuildRow => {
      const at = rebuild.indexOf(party);
      const next = at < 0 ? null : built[at]!;
      const members = next?.members ?? current;
      const currentTotal = currentTotals[party] ?? null;
      return {
        party,
        enemyKey: enemyKeys[party]!,
        enemy: labels?.[party] ?? null,
        fixed: next === null,
        members,
        current,
        total: next === null ? currentTotal : finiteTotal(next.total),
        currentTotal,
        fullBurst: fullBurst(members),
        ...(marks?.[at] ?? UNKNOWN_MARKS),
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
  const run = session.begin(
    { kind: 'running', phase: { kind: 'solo' }, evaluated: 0, view: previous?.view ?? null },
    unready,
    targets,
  );
  if (run === null) return;
  watched = { mode: parties.mode, directives: getDirectives(parties.mode) };
  /** 「さらに探す」の走り（提案の組は、組み直す編成の順） */
  const extend: BuildExtend | null =
    previous === null
      ? null
      : {
          proposal: rebuild.map((party) => {
            const { members, total } = previous.view.rows[party]!;
            return { members, total: total ?? UNCOMPUTABLE };
          }),
          from: EXTEND_RUNS[previous.extended]!,
        };
  const before = previous?.evaluated ?? 0;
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
        shown !== null && sameTeams ? shown.view : progress.teams.length === 0 ? null : buildView(progress.teams, null);
      shown = { phase: progress.phase, teams: progress.teams, view };
      return { kind: 'running', phase: progress.phase, evaluated: before + progress.evaluated, view };
    });
  };

  /**
   * 組（提案と別解。どれも、組み直す編成の順）ごとの、編成の未対応と間接の印（設計書 2.6 節）。空の編成には付けない。
   * 同じ並びと敵の組の編成は、1 度だけ調べる。調べられなかったら、どの組も null
   */
  const marksOf = async (sets: readonly (readonly Scored[])[]): Promise<(RowMarks[] | null)[]> => {
    // 止めた探索の評価器は、もう組を返している。印を調べるために、借り直す
    if (run.stopped()) run.reborrow();
    const keyOf = (members: Members, group: number) => `${group}|${membersKey(members)}`;
    const marks = new Map<string, RowMarks>();
    for (const group of groupKeys.keys()) {
      const unique = new Map(
        sets.flatMap((set) =>
          set.flatMap((t, at) => (groups[at] === group ? [[membersKey(t.members), t.members]] : [])),
        ),
      );
      const details = await run.evaluator.inspect([...unique.values()], group);
      if (details === null) return sets.map(() => null);
      [...unique.values()].forEach((members, i) => {
        const key = keyOf(members, group);
        if (isEmptyTeam(members)) return marks.set(key, NO_MARKS);
        const view = viewOf(members, group);
        const result = details[i] ?? null;
        const shownResult = result === null ? null : { computed: { ok: true as const, result }, source: view };
        const slotResults = view.slots.map((_, slot) => slotResultFor(shownResult, view, slot));
        const slots = notesSummarySlots(view, slotResults);
        const reads = teamReadsOf(slots, view.enemy.values.element);
        const each = slots.map((slot) => (slot === null ? NO_MARKS : slotMarks(slot, reads)));
        return marks.set(key, { unsupported: each.some((m) => m.unsupported), indirect: each.some((m) => m.indirect) });
      });
    }
    return sets.map((set) => set.map((t, at) => marks.get(keyOf(t.members, groups[at]!))!));
  };

  /** 選び直しの Worker に頼む（探索が替わった・止められた後は、頼まない） */
  const selecting = <Answer>(request: SelectRequest | SelectTopRequest): Promise<Answer | null> =>
    run.alive() && !run.stopped() ? selectWith(request) : Promise.resolve(null);

  buildParties({
    current: rebuildCurrents,
    groups,
    pool,
    locked,
    required,
    controlledSlot: DEFAULT_CONTROLLED_SLOT,
    stepOf,
    canFullBurst: fullBurst,
    evaluate: run.evaluator.evaluate,
    known: (group) => run.memo.entries(groupKeys[group]),
    fullBurstKnown: fullBurstCache,
    select: selecting,
    selectTop: selecting,
    ...(previous === null
      ? {
          material: readSavedProposals()
            .filter((saved) => saved.mode === parties.mode)
            .map((saved) => {
              // 行の敵の組（敵を持たない行は、敵の組が 1 つのときだけ、その組。どの敵の組でもない行は、材料にしない）
              const groupOfRow = (row: (typeof saved.rows)[number]) =>
                row.enemy === undefined ? (groupKeys.length === 1 ? 0 : -1) : groupKeys.indexOf(row.enemy.key);

              // 組をそのまま比べるのは、組み直す編成のどの行の敵も、いまのその編成の敵と同じときだけ
              const own = rebuild.flatMap((party) => {
                const row = saved.rows[party];
                return row !== undefined && (row.enemy === undefined || row.enemy.key === enemyKeys[party])
                  ? [row]
                  : [];
              });
              return {
                teams: saved.rows.map((row) => ({ members: row.members, group: groupOfRow(row) })),
                set: own.length === rebuild.length ? own.map((row) => row.members) : [],
              };
            }),
        }
      : {}),
    stopped: run.stopped,
    onProgress: progressed,
    ...(extend === null ? {} : { extend }),
  })
    .then(async (result) => {
      if (!run.alive()) return;
      // 途中で止めた「さらに探す」は、数えない（もう一度押すと、同じ走りをやり直す）
      const counted = previous === null || result.end !== 'stopped';
      const evaluated = counted ? before + result.evaluated : before;
      // 印を調べている間も、進み具合として出す（間隔を空けずに出す）
      run.progress(true, () => ({
        kind: 'running',
        phase: { kind: 'notes' },
        evaluated,
        view: buildView(result.teams, null),
      }));
      const groups = [result.teams, ...result.alternatives];
      const marks = await marksOf(groups).catch(() => groups.map(() => null));
      // 出発点を置く前に止めた探索は、空の編成を返す。組み直す編成を全部空にする提案は、入れられるようにしない
      const placed = result.teams.some((t) => !isEmptyTeam(t.members));
      const [top, ...alternatives] = groups.map((group, i): BuildChoice => {
        const view = buildView(group, marks[i]!);
        const better = view.moved && view.total > (view.currentTotal ?? 0);
        return { view, adoptable: better || (forced && view.moved && placed), better };
      });
      run.finish({
        kind: 'done',
        proposal: {
          ...top!,
          alternatives,
          alternativesComplete: result.alternativesComplete,
          placed,
          extended: previous === null ? 0 : previous.extended + (counted ? 1 : 0),
          evaluated,
          // 初めの探索を止めた・打ち切ったことは、走りを足しても残す
          end: previous !== null && result.end === 'settled' ? previous.end : result.end,
          notes: {
            ...start.notes,
            mode: parties.mode,
            manualCondition: rebuild.some((i) => enemies[i]!.manualCondition !== null),
            bossEnemy: rebuild.some((i) => enemies[i]!.kind === 'boss'),
            lockedCount: locked.reduce((sum, ids) => sum + ids.size, 0),
            requiredCount: required.length,
          },
        },
      });
    })
    .catch((error: unknown) => {
      // 「さらに探す」の失敗では、前の提案を残す
      if (previous === null) run.fail(error);
      else run.finish({ kind: 'done', proposal: { ...previous, extendError: errorMessage(error) } });
    });
}

import.meta.hot?.dispose(() => {
  unsubscribeDirectives();
  resetPartyBuild();
});
