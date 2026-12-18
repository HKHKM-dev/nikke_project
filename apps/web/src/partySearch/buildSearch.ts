// 全部の編成を組む探索（最適編成計算の「全部の編成を組む」。plan/design-optimal-party-build-stage2.md 2.3〜2.5 節）。
// 組み直す k 個の編成を、候補のニケでまとめて組む。手順:
// 1. 候補の 1 人だけの編成の値を求め、値の大きい順に段ごとに取って、出発点を並べる（seedTeams）
// 2. 合計で入れ替える（控えとの入れ替え = 1 つの編成の探索 improveTeam と、編成の間の交換を、合計が増えなくなるまで繰り返す）
// 3. 組み直す編成にニケがいれば、いまの編成からも 2. を回す
// 4. 1 編成ずつ組む（候補の全員から 1 編成目を探索し、その 5 人を引いて次を探索する）
// 5. 2.〜4. の終わりごとに、計算した編成の全部から、重ならない k 個を選び直す（select.ts）。最後に、選んだ編成の席の並びを試す
// その時点のいちばん良い組（合計のいちばん大きいもの）を、いつでも進み具合に出す。編成の値は、呼ぶ側が、基準の編成で付ける
// （設計書 2.1 節）。ここは React も Worker も知らない。
// 指定（plan/design-optimal-party-build-stage2b.md 2.4 節）: 固定するニケ（locked）は、自分の編成から出さない。必ず入れるニケ（required）は、
// どれかの編成にいつもいる（編成の間は動ける）。探索が持つ組は、出発点から終わりまで、指定を守る。組は、いつも current の順に持つ
// （固定するニケのいる編成は、その番号に結び付く）。
// 「さらに探す」（同 3.3 節。setup.extend）: 提案の組を初めの答えにして、並び順を試す入れ替え（ニケを枠に置くときに、同じ段のニケの
// 中での位置を変えた並びも計算する）を 1 本回し、選び直しと席の並びをする。
// 材料に足す組（plan/design-optimal-party-build-stage3.md 4 節。setup.material）: 出発点を並べた後に、その編成の値を求めて、選び直しの
// 材料にする。組み直す編成の分が、そのまま指定を守る組になっていれば、いちばん良い組とも比べる。
// 敵の組（plan/design-optimal-party-build-stage4.md 2.3・2.4 節。setup.groups）: 編成ごとに敵が違うとき、値は「敵の組 × 並び」に付く
// （同じ並びでも、置く編成の敵で値が違う）。編成は、自分の敵の組の値で比べ、選んだ編成は、その敵の組の編成に置く。敵の組が 2 つ以上
// なら、4. を、敵の組の順の全部で回す。敵の組が 1 つなら、編成の値は、どの編成に置いても同じ
import { assignBurstSteps, BURST_STEP_KEYS, type BurstStep } from '@nikke/core';
import {
  NO_NIKKES,
  byValueDesc,
  filledMembers,
  crewKey,
  improveTeam,
  isEmptyTeam,
  Measurer,
  membersKey,
  reorderedMembers,
  seatings,
  soloMembers,
  UNCOMPUTABLE,
  type Evaluate,
  type Members,
  type Scored,
  type SearchEnd,
} from './search.ts';
import type { SelectAnswer, SelectRequest, SelectTopAnswer, SelectTopRequest } from './select.ts';

/** 値を求める編成の数の上限（設計書 3.3 節） */
export const BUILD_LIMIT = 60_000;
/** 1 つの編成の探索で、2 周目から残す、枠ごとの上位の人数（設計書 2.4 節の足切り） */
export const BUILD_PRUNE = 20;
/** 合計で入れ替える周の上限 */
export const EXCHANGE_MAX_PASSES = 30;
/** 選び直しでたどる数の上限（設計書 3.3 節） */
export const SELECT_NODE_LIMIT = 3_000_000;

/**
 * どこまで進んだか。solo: 1 人だけの編成の値。exchange: 合計で入れ替える（from: 並べた出発点からか、いまの編成からか、提案の組からか。
 * pass: 何周目か。reorder: 並び順を試す入れ替え）。
 * single: 1 編成ずつ組む（index: 何編成目か。0 から。order: 敵の組の順の、何通り目か（at は 0 から）。順が 1 通りなら無い）。
 * select: 選び直し。seats: 選んだ編成の席の並び。
 * alternatives: 別解を調べる（done / total: 席の並びを試した編成の数。上位の組を集めている間は、どちらも 0）
 */
export type BuildPhase =
  | { kind: 'solo' }
  | { kind: 'exchange'; from: ExchangeFrom; pass: number; reorder?: true }
  | { kind: 'single'; index: number; order?: { at: number; total: number } }
  | { kind: 'select' }
  | { kind: 'seats' }
  | { kind: 'alternatives'; done: number; total: number };

export type ExchangeFrom = 'seeds' | 'current' | 'proposal';

/** 「さらに探す」の 1 本の走り。proposal: 提案の組と値（current の順）。from: 提案の組からか、出発点（seeds）からか */
export type BuildExtend = { proposal: readonly Scored[]; from: 'proposal' | 'seeds' };

export type BuildProgress = {
  /** 段が変わるまでは、同じもの（===）を渡す */
  phase: BuildPhase;
  /** 値を求めた編成の数 */
  evaluated: number;
  /** その時点のいちばん良い組（まだ無ければ空。組み直す編成への割り当ては、終わってから） */
  teams: readonly Scored[];
};

export type BuildSetup = {
  /** 組み直す編成の、いまの並び（k 個。候補でないニケも入ったまま） */
  current: readonly Members[];
  /** 候補のニケ（組み直す編成にいる候補のニケを含む。この順に試し、同じ値なら先のものを採る） */
  pool: readonly number[];
  /** 編成ごとの、敵の組の番号（current の順。0 から詰めた番号）。無ければ、どの編成も 0 */
  groups?: readonly number[];
  /** 編成ごとの、固定するニケ（current の順。その編成にいる。候補に無くてもよい）。無ければ、どの編成にも無い */
  locked?: readonly ReadonlySet<number>[];
  /** 必ず入れるニケ（候補にいるもの。固定するニケと、候補に無いニケは、数えない） */
  required?: readonly number[];
  /** 操作キャラの枠（1 人だけの編成で、ニケを置く枠） */
  controlledSlot: number;
  /** キャラの基本の段 */
  stepOf: (id: number) => BurstStep;
  /** フルバーストが起きるか（計算と同じ判定） */
  canFullBurst: (members: Members) => boolean;
  /** 値を求める（3 つ目の引数は、敵の組の番号） */
  evaluate: Evaluate;
  /** 敵の組 group の、覚えにある編成（選び直しの材料。前の探索で求めたものを含む） */
  known: (group: number) => readonly Scored[];
  /**
   * 選び直しの材料の、フルバーストの判定の覚え（並びの鍵 → 起きるか）。known と同じ間だけ使えるものを渡すと、
   * 前の探索の分の判定をやり直さない。無ければ、この探索の間だけ覚える
   */
  fullBurstKnown?: Map<string, boolean>;
  /** 選び直し（select.ts の selectBest。できなかった・止められたときは null） */
  select: (request: SelectRequest) => Promise<SelectAnswer | null>;
  /** 上位の組を集める走り（select.ts の selectTop。無ければ、別解を調べない。できなかった・止められたときは null） */
  selectTop?: (request: SelectTopRequest) => Promise<SelectTopAnswer | null>;
  /**
   * 選び直しの材料に足す組（残した提案）。teams: その組の編成のうち、材料にするもの。groups: その敵の組の番号（teams の順。無ければ 0）。
   * 材料の条件（5 人そろっていて、候補のニケと、その編成に固定するニケだけ）に合うものの値を求める（上限の数に入る）。
   * set: 組み直す編成の分（current の順。その編成の敵の組の値で比べる。比べない組は、空）。どれも材料の条件に合い、
   * ニケが重ならず、固定するニケと必ず入れるニケの全員がいれば、いちばん良い組と比べる。「さらに探す」の走りでは、求めない
   */
  material?: readonly { teams: readonly Members[]; groups?: readonly number[]; set: readonly Members[] }[];
  /** 「さらに探す」の走り（無ければ、初めの探索） */
  extend?: BuildExtend;
  /** 止めるよう言われたか（選び直しの間に止められると、値を求める口には伝わらないので、選び直しの後に見る） */
  stopped?: () => boolean;
  limit?: number;
  onProgress?: (progress: BuildProgress) => void;
};

export type BuildResult = {
  /** 組み直す編成ごとの並びと値（current の順。空の編成の値は UNCOMPUTABLE） */
  teams: Scored[];
  /** 値を求めた編成の数（別解を調べる段の分は入れない） */
  evaluated: number;
  /** 探索の終わり方（別解を調べる段を止めても、stopped にしない） */
  end: SearchEnd;
  /**
   * 別解（plan/design-optimal-party-build-stage3.md 2 節）: 提案の次に合計の大きい組（合計の大きい順。ALTERNATIVE_COUNT 個まで。
   * 組み直す編成に割り当ててある）。途中で止めた探索・選び直しをしない組・別解を調べる段を止めたときは、空
   */
  alternatives: Scored[][];
  /** 上位の組を集める走りが、たどる数の上限に届かずに終わったか */
  alternativesComplete: boolean;
};

/** 提案のほかに出す別解の数 */
export const ALTERNATIVE_COUNT = 9;

/** 編成と、その値を求めた敵の組の番号 */
type Grouped = Scored & { group: number };

/** 合計に入れる値（空の編成・計算できない編成は 0） */
function worth(total: number): number {
  return Number.isFinite(total) ? total : 0;
}

export function sumOf(teams: readonly Scored[]): number {
  return teams.reduce((sum, t) => sum + worth(t.total), 0);
}

function isFull(members: Members): boolean {
  return members.every((id) => id !== null);
}

type Step123 = (typeof BURST_STEP_KEYS)[number];

/**
 * 編成に足りない段（段はキャラの基本の段で見る。設計書 2.3 節）。編成にいる全段階のニケは、計算と同じ決まり（assignBurstSteps）で、
 * 足りない段に充てる
 */
function missingSteps(team: Members, stepOf: (id: number) => BurstStep): Step123[] {
  const assigned = assignBurstSteps(team.map((id) => (id === null ? null : { burstStep: stepOf(id) })));
  return BURST_STEP_KEYS.filter((step) => assigned[step] === null);
}

/** 先頭の空きに置く（空きが無ければ置かない） */
function put(team: (number | null)[], id: number | null) {
  const at = team.indexOf(null);
  if (at >= 0 && id !== null) team[at] = id;
}

/**
 * k 個の編成の出発点（設計書 2.4 節の 2）。候補を 1 人だけの値（solo）の大きい順に、段ごとに取る。フルバーストが起きる編成は、
 * 足りない段（I・II・III の順）を先に埋め、残りの空きに III を、後の編成の分（III が足りない編成に 1 人）を残して取る。
 * 専任のニケが尽きた段には、全段階のニケを充てる。埋まらない枠と残りの編成には、残ったニケを値の大きい順に置く。
 * solo の 2 つ目の引数は、編成の番号（編成ごとに、その編成での値の順に取る。同じ値なら、pool の先のもの）。
 * placed: 先に置いてあるニケ（指定のニケ。無ければ、どの編成も空）。フルバーストが起きる編成に数えるのは、番号の順に、足りない段を
 * 埋めるニケが残っていて、空きの数が足りない段の数以上の編成（空きの足りない編成には、I・II のニケを使わない。
 * plan/design-optimal-party-build-stage2b.md 2.4 節）
 */
export function seedTeams(
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number, team: number) => number,
  k: number,
  size: number,
  placed?: readonly Members[],
): Members[] {
  const teams: (number | null)[][] = Array.from({ length: k }, (_, t) =>
    Array.from({ length: size }, (_, i) => placed?.[t]?.[i] ?? null),
  );
  const used = new Set<number | null>(teams.flat());
  const open = pool.filter((id) => !used.has(id));
  const of = (step: BurstStep) => open.filter((id) => stepOf(id) === step);
  const lists = { Step1: of('Step1'), Step2: of('Step2'), Step3: of('Step3') };
  const any = of('AllStep');
  const third = lists.Step3;
  /** list から、編成 t での値がいちばん大きいニケを取る（無ければ null） */
  const best = (list: number[], t: number): number | null => {
    if (list.length === 0) return null;
    let at = 0;
    for (let i = 1; i < list.length; i++) if (solo(list[i]!, t) > solo(list[at]!, t)) at = i;
    return list.splice(at, 1)[0]!;
  };
  /** from の先のものから順に、残っているニケのうち、編成 t での値がいちばん大きいものを取る */
  const take = (t: number, ...from: number[][]): number | null => {
    const id = best(from.find((list) => list.length > 0) ?? [], t);
    if (id !== null) used.add(id);
    return id;
  };
  // フルバーストが起きる編成を、番号の順に決める（足りない段のニケを、取る前に数える）
  const supply = { Step1: lists.Step1.length, Step2: lists.Step2.length, Step3: third.length };
  let spare = any.length;
  /** 編成ごとの、埋める段（フルバーストが起きる編成に数えない編成は null） */
  const fills = teams.map((team) => {
    const missing = missingSteps(team, stepOf);
    if (missing.length > team.filter((id) => id === null).length) return null;
    if (missing.filter((step) => supply[step] === 0).length > spare) return null;
    for (const step of missing) {
      if (supply[step] > 0) supply[step]--;
      else spare--;
    }
    return missing;
  });
  teams.forEach((team, t) => {
    const missing = fills[t];
    if (missing == null) return;
    for (const step of missing) put(team, take(t, lists[step], any));
    const later = fills.filter((o, at) => at > t && o?.includes('Step3')).length;
    while (team.includes(null) && third.length > later) put(team, take(t, third));
  });
  const rest = open.filter((id) => !used.has(id));
  for (const [t, team] of teams.entries()) {
    for (let i = 0; i < size; i++) {
      if (team[i] !== null) continue;
      const id = best(rest, t);
      if (id === null) return teams;
      team[i] = id;
    }
  }
  return teams;
}

/**
 * 必ず入れるニケ ids を、teams の空きに置く（plan/design-optimal-party-build-stage2b.md 2.4 節）。1 人だけの値（solo。2 つ目の引数は、
 * 編成の番号。置く順は、編成ごとの値のいちばん大きいもので比べる）の大きい順に、その段が足りない、空きのある編成（番号の小さい順）へ。
 * どの編成も足りていれば、空きの多い編成へ。空きがどこにも無ければ、pinned（固定するニケと、必ず入れるニケ）でないニケのうち、
 * 1 人だけの値（その編成での値）がいちばん小さいニケと替える
 */
function placeRequired(
  teams: (number | null)[][],
  ids: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number, team: number) => number,
  pinned: ReadonlySet<number>,
) {
  const top = (id: number) => teams.reduce((high, _, t) => Math.max(high, solo(id, t)), UNCOMPUTABLE);
  for (const id of [...ids].sort(byValueDesc(top))) {
    const open = teams.filter((team) => team.includes(null));
    if (open.length > 0) {
      const step = stepOf(id);
      const lacks = (team: Members) => {
        const missing = missingSteps(team, stepOf);
        return step === 'AllStep' ? missing.length > 0 : missing.includes(step);
      };
      const spaces = (team: Members) => team.filter((o) => o === null).length;
      put(open.find(lacks) ?? open.reduce((most, team) => (spaces(team) > spaces(most) ? team : most)), id);
      continue;
    }
    let low: { team: (number | null)[]; at: number; value: number } | null = null;
    for (const [t, team] of teams.entries()) {
      for (const [at, other] of team.entries()) {
        if (other === null || pinned.has(other)) continue;
        const value = solo(other, t);
        if (low === null || value < low.value) low = { team, at, value };
      }
    }
    if (low !== null) low.team[low.at] = id;
  }
}

/**
 * 選んだ組を、組み直す編成に割り当てる（設計書 2.5 節）。固定するニケ（locked。current の順）のいる編成は、その編成に置く。
 * いまの編成と顔ぶれが同じものは、その編成に置く。残りは、値の大きい順に、番号の小さい編成から置く。
 * groups: 編成ごとの、敵の組の番号（current の順）。あれば、編成は、自分の敵の組（group）の編成にだけ置く
 */
export function assignedTeams<T extends Scored & { group?: number }>(
  teams: readonly T[],
  current: readonly Members[],
  locked?: readonly ReadonlySet<number>[],
  groups?: readonly number[],
): T[] {
  const out: (T | null)[] = current.map(() => null);
  /** 編成 i に、team を置けるか（まだ置いていなくて、敵の組が同じ） */
  const takes = (i: number, team: T) => out[i] === null && (groups?.[i] ?? 0) === (team.group ?? 0);
  const loose: T[] = [];
  for (const team of teams) {
    const home =
      locked?.findIndex((ids, i) => takes(i, team) && team.members.some((id) => id !== null && ids.has(id))) ?? -1;
    if (home >= 0) out[home] = team;
    else loose.push(team);
  }
  const rest: T[] = [];
  for (const team of loose) {
    const key = crewKey(team.members);
    const at = key === '' ? -1 : current.findIndex((c, i) => takes(i, team) && crewKey(c) === key);
    if (at >= 0) out[at] = team;
    else rest.push(team);
  }
  rest.sort((a, b) => worth(b.total) - worth(a.total));
  return out.map((team, i) => {
    if (team !== null) return team;
    const at = rest.findIndex((o) => takes(i, o));
    return (at < 0 ? [] : rest.splice(at, 1))[0]!;
  });
}

/** 敵の組の並べ方の全部（groups の並べ替えのうち、違うもの。初めは、groups のまま） */
export function groupOrders(groups: readonly number[]): number[][] {
  const out: number[][] = [];
  const walk = (placed: number[], rest: number[]) => {
    if (rest.length === 0) {
      out.push(placed);
      return;
    }
    for (const [i, group] of rest.entries()) {
      // 同じ敵の組は、先頭のものだけを置く（同じ並べ方を 2 回作らない）
      if (rest.indexOf(group) !== i) continue;
      walk([...placed, group], [...rest.slice(0, i), ...rest.slice(i + 1)]);
    }
  };
  walk([], [...groups]);
  return out;
}

export async function buildParties(setup: BuildSetup): Promise<BuildResult> {
  const { current, pool, controlledSlot, stepOf, canFullBurst } = setup;
  const k = current.length;
  const size = current[0]?.length ?? 0;
  const inPool = new Set(pool);
  const locked = setup.locked ?? current.map(() => NO_NIKKES);
  /** 編成ごとの、敵の組の番号と、敵の組の数 */
  const groupOf = setup.groups ?? current.map(() => 0);
  const groupCount = Math.max(0, ...groupOf) + 1;
  /** 敵の組ごとの、組み直す編成の数 */
  const groupSizes = Array.from({ length: groupCount }, (_, g) => groupOf.filter((o) => o === g).length);
  /** 固定するニケ → その編成の番号 */
  const homeOf = new Map(locked.flatMap((ids, i) => [...ids].map((id) => [id, i] as const)));
  const required = (setup.required ?? []).filter((id) => inPool.has(id) && !homeOf.has(id));
  /** 控えに出さないニケ（固定するニケと、必ず入れるニケ） */
  const pinned = new Set([...homeOf.keys(), ...required]);
  /** 入れ替えの候補（固定するニケは、ほかの編成の候補にしない） */
  const free = pool.filter((id) => !homeOf.has(id));
  /** 固定するニケだけを置いた編成 */
  const lockedOnly = current.map((team, i) => team.map((id) => (id !== null && locked[i]!.has(id) ? id : null)));
  const fullBurstKnown = setup.fullBurstKnown ?? new Map<string, boolean>();
  /** 選び直しの材料のフルバーストの判定（覚えの全部に掛けるので、並びごとに覚える） */
  const knownFullBurst = (members: Members): boolean => {
    const key = membersKey(members);
    let known = fullBurstKnown.get(key);
    if (known === undefined) {
      known = canFullBurst(members);
      fullBurstKnown.set(key, known);
    }
    return known;
  };
  const empty: Scored = { members: new Array<number | null>(size).fill(null), total: UNCOMPUTABLE };
  let phase: BuildPhase = { kind: 'solo' };
  /** その時点のいちばん良い組（current の順）と、その合計（出発点を置くまでは無い） */
  let best: readonly Grouped[] = [];
  let bestSum = -Infinity;
  /** 別解を調べる段に入る前の件数（この段で求めた値は、件数に入れない。段に入るまでは null） */
  let settledCount: number | null = null;
  const report = () => setup.onProgress?.({ phase, evaluated: settledCount ?? measurer.evaluated, teams: best });
  const measurer = new Measurer(setup.evaluate, setup.limit ?? BUILD_LIMIT, report);
  const enter = (next: BuildPhase) => {
    phase = next;
    report();
  };
  /** teams の合計が、いちばん良い組より大きければ、替える（組み直す編成に割り当てて持つ） */
  const consider = (teams: readonly Grouped[]) => {
    const sum = sumOf(teams);
    if (sum <= bestSum) return;
    best = assignedTeams(teams, current, locked, groupOf);
    bestSum = sum;
    report();
  };
  /** 並び teams の値を、敵の組 groups（teams の順。無ければ、current の順の編成の敵の組）で求める */
  const scored = async (teams: readonly Members[], groups: readonly number[] = groupOf): Promise<Grouped[]> => {
    for (let g = 0; g < groupCount; g++) {
      const batch = teams.filter((_, i) => groups[i] === g);
      if (batch.length > 0) await measurer.measure(batch, g);
      if (measurer.end !== null) break;
    }
    return teams.map((members, i) => {
      const group = groups[i]!;
      return { members, total: measurer.valueOf(members, group), group };
    });
  };
  const improve = async (team: Grouped, candidates: readonly number[], reorder = false): Promise<Grouped> => {
    const { group } = team;
    const next = await improveTeam(team, {
      measurer,
      group,
      pool: candidates,
      locked: pinned,
      canFullBurst,
      prune: BUILD_PRUNE,
      ...(reorder ? { reorder: stepOf } : {}),
    });
    return { ...next, group };
  };
  /** フルバーストが起きている編成を、起きない編成に替えない（1 つの編成の探索と同じ決まり） */
  const keepsFullBurst = (before: Members, after: Members) => !canFullBurst(before) || canFullBurst(after);

  /**
   * start から、合計で入れ替える（設計書 2.4 節の 3）。良くなった組は、そのつど consider に渡す。end が付いたら、そこで終える。
   * reorder: 並び順を試す（ニケを置く編成で、同じ段の中の位置を変えた並びも計算し、値のいちばん大きい並びを採る）
   */
  const exchange = async (start: readonly Grouped[], from: ExchangeFrom, reorder = false): Promise<void> => {
    const teams = [...start];
    let dirty = new Set(teams.keys());
    for (let pass = 1; pass <= EXCHANGE_MAX_PASSES; pass++) {
      enter({ kind: 'exchange', from, pass, ...(reorder ? { reorder } : {}) });
      let improved = false;
      // 控えとの入れ替え: 前の周で動いた編成ごとに、ほかの編成にいないニケで、1 つの編成の探索を回す
      for (const i of dirty) {
        const elsewhere = new Set(teams.flatMap((t, j) => (j === i ? [] : t.members)));
        const next = await improve(
          teams[i]!,
          free.filter((id) => !elsewhere.has(id)),
          reorder,
        );
        if (next.total > teams[i]!.total) {
          teams[i] = next;
          improved = true;
          consider(teams);
        }
        if (measurer.end !== null) return;
      }
      dirty = new Set();
      // 編成の間の交換: 2 つの編成の枠を 1 つずつ選んで、ニケを交換した編成（片方が空きなら、1 人を移す）。固定するニケは交換しない
      const stays = (id: number | null | undefined) => id != null && homeOf.has(id);
      /** to の枠 at に、id を置いた並び（空きにする側は、並びを変えない） */
      const placedIn = (to: Members, at: number, id: number | null): Members[] =>
        reorderedMembers(to, at, id, reorder ? stepOf : undefined).filter((members) => keepsFullBurst(to, members));
      const swaps: { i: number; j: number; a: Members[]; b: Members[] }[] = [];
      for (let i = 0; i < k; i++) {
        for (let j = i + 1; j < k; j++) {
          const [ti, tj] = [teams[i]!.members, teams[j]!.members];
          for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
              if ((ti[x] === null && tj[y] === null) || stays(ti[x]) || stays(tj[y])) continue;
              const a = placedIn(ti, x, tj[y]!);
              const b = placedIn(tj, y, ti[x]!);
              if (a.length > 0 && b.length > 0) swaps.push({ i, j, a, b });
            }
          }
        }
      }
      // 交換した編成は、それぞれの敵の組の値で比べる
      for (let g = 0; g < groupCount; g++) {
        const batch = swaps.flatMap((s) => [...(groupOf[s.i] === g ? s.a : []), ...(groupOf[s.j] === g ? s.b : [])]);
        if (batch.length > 0) await measurer.measure(batch, g);
        if (measurer.end !== null) return;
      }
      /** 編成 i に置く並びのうち、値のいちばん大きいもの（同じ値なら、先のもの） */
      const top = (options: readonly Members[], i: number): Grouped => {
        const group = groupOf[i]!;
        return options
          .map((members) => ({ members, total: measurer.valueOf(members, group), group }))
          .reduce((high, option) => (worth(option.total) > worth(high.total) ? option : high));
      };
      // 合計の伸びの大きい順に、その周でまだ動かしていない編成どうしの交換を採る
      const gains = swaps
        .map((s) => {
          const [a, b] = [top(s.a, s.i), top(s.b, s.j)];
          // 2 つの和の差で見る（交換を戻したときの伸びが、ちょうど符号の逆になる）
          const gain = worth(a.total) + worth(b.total) - (worth(teams[s.i]!.total) + worth(teams[s.j]!.total));
          return { ...s, a, b, gain };
        })
        .filter((s) => s.gain > 0)
        .sort((p, q) => q.gain - p.gain);
      for (const s of gains) {
        if (dirty.has(s.i) || dirty.has(s.j)) continue;
        teams[s.i] = s.a;
        teams[s.j] = s.b;
        dirty.add(s.i).add(s.j);
        improved = true;
      }
      if (dirty.size > 0) consider(teams);
      if (!improved) break;
      if (dirty.size === 0) dirty = new Set(teams.keys());
    }
  };

  /**
   * 固定するニケがいないか、1 つの編成の固定するニケの全員がいて、ほかの編成の固定するニケがいない。固定するニケのいる並びは、
   * その編成の敵の組 group のものだけ（ほかの敵の組の材料に入ると、固定するニケが、別の敵の編成へ移る）
   */
  const keepsLocked = (members: Members, group: number): boolean => {
    let home = -1;
    for (const id of members) {
      const at = id === null ? undefined : homeOf.get(id);
      if (at === undefined) continue;
      if (home >= 0 && at !== home) return false;
      home = at;
    }
    return home < 0 || (groupOf[home] === group && [...locked[home]!].every((id) => members.includes(id)));
  };

  /**
   * 選び直す（設計書 2.5 節）。するのは、いちばん良い組の編成が、どれも 5 人そろっていてフルバーストが起きるときだけ。
   * 材料は、覚えにある、5 人そろっていてフルバーストが起きる、候補のニケ（と、固定するニケ）だけの編成（敵の組ごと。同じ顔ぶれは、
   * 値のいちばん大きい並び。固定するニケのいる編成は、keepsLocked のものだけ）。選ぶ組は、敵の組ごとに、その組の編成の数だけ選び、
   * 固定するニケと必ず入れるニケの全員を含む
   */
  /** 選び直せる組か（どの編成も 5 人そろっていて、フルバーストが起きる） */
  const selectable = () => best.length === k && best.every((t) => isFull(t.members) && canFullBurst(t.members));
  /** 選び直しの材料にできる顔ぶれか（5 人そろっていて、候補のニケと、その編成に固定するニケだけ） */
  const usable = (members: Members, group: number) =>
    members.every((id) => id !== null && (inPool.has(id) || homeOf.has(id))) && keepsLocked(members, group);
  /** 顔ぶれと敵の組の鍵（同じ 5 人でも、敵の組が違えば、値も、いちばん良い席の並びも違う） */
  const teamKey = (team: Grouped) => `${team.group}:${crewKey(team.members)}`;
  /**
   * 選び直しの材料（敵の組の順。組の中は、値の大きい順）と、選び直しの入力（floor は、いちばん良い組の合計）。
   * 材料が、どれかの敵の組で、編成の数に足りなければ null
   */
  const materialOf = (): { material: Grouped[]; request: SelectRequest } | null => {
    const crews = new Map<string, Grouped>();
    const add = (team: Grouped) => {
      if (!Number.isFinite(team.total) || !usable(team.members, team.group)) return;
      const key = teamKey(team);
      const seen = crews.get(key);
      if (seen === undefined || team.total > seen.total) crews.set(key, team);
    };
    for (let group = 0; group < groupCount; group++) {
      for (const team of setup.known(group)) add({ ...team, group });
    }
    for (const team of best) add(team);
    const material = [...crews.values()]
      .filter((t) => knownFullBurst(t.members))
      .sort((a, b) => a.group - b.group || b.total - a.total);
    const sizes = groupSizes.map((_, g) => material.filter((t) => t.group === g).length);
    if (sizes.some((n, g) => n < groupSizes[g]!)) return null;
    return {
      material,
      request: {
        ids: Int32Array.from(material.flatMap((t) => t.members as number[])),
        totals: Float64Array.from(material.map((t) => t.total)),
        size,
        k,
        floor: bestSum,
        nodeLimit: SELECT_NODE_LIMIT,
        required: Int32Array.from(pinned),
        ...(groupCount > 1 ? { groups: { sizes: Int32Array.from(sizes), counts: Int32Array.from(groupSizes) } } : {}),
      },
    };
  };
  const reselect = async () => {
    if (!selectable()) return;
    enter({ kind: 'select' });
    const input = materialOf();
    if (input === null) return;
    const answer = await setup.select(input.request);
    if (setup.stopped?.()) measurer.stop();
    else if (answer !== null && answer.chosen !== null) {
      consider(answer.chosen.map((i) => input.material[i]!));
    }
  };

  /** 編成の顔ぶれと敵の組の集まり（組の中身。編成の順に依らない）と、組に入るニケの全員（組の顔ぶれ） */
  const groupKey = (teams: readonly Grouped[]) => teams.map(teamKey).sort().join('|');
  const rosterKey = (teams: readonly Scored[]) => crewKey(teams.flatMap((t) => t.members));
  /**
   * 別解を調べる（plan/design-optimal-party-build-stage3.md 2.2・2.3 節）: 選び直しの材料から、顔ぶれの違う上位の組を集める
   * （足りなければ、同じ顔ぶれで分け方の違う組を足す）。いちばん良い組は、初めから入れておく。集めた組の編成に、席の並びを試して、
   * 並べ直す（いちばん良い組より大きい組があれば、それをいちばん良い組にする）。できなかった・止められたときは null
   */
  const alternativesOf = async (
    selectTop: NonNullable<BuildSetup['selectTop']>,
  ): Promise<{ groups: Grouped[][]; complete: boolean } | null> => {
    enter({ kind: 'alternatives', done: 0, total: 0 });
    const input = materialOf();
    if (input === null) return null;
    const { material, request } = input;
    const wanted = ALTERNATIVE_COUNT + 1;
    const ask = async (byCrew: boolean) => {
      const answer = await selectTop({ ...request, top: { count: wanted, byCrew } });
      if (setup.stopped?.()) measurer.stop();
      return measurer.end !== null || answer === null
        ? null
        : { complete: answer.complete, groups: answer.found.map((chosen) => chosen.map((i) => material[i]!)) };
    };
    // 材料のニケが、組にちょうど入る数しかいなければ、顔ぶれは 1 通り（顔ぶれごとの走りは、足切りが効かないので回さない）
    const single = new Set(request.ids).size <= k * size;
    const distinct = single ? { complete: true, groups: [] } : await ask(true);
    if (distinct === null) return null;
    let { complete } = distinct;
    // 顔ぶれごとに、合計のいちばん大きい組（いちばん良い組は、先に入れる。同じ合計なら、先のものを残す）
    const byRoster = new Map<string, Grouped[]>();
    for (const group of [[...best], ...distinct.groups]) {
      const key = rosterKey(group);
      const seen = byRoster.get(key);
      if (seen === undefined || sumOf(group) > sumOf(seen)) byRoster.set(key, group);
    }
    let groups = [...byRoster.values()];
    if (groups.length < wanted) {
      // 顔ぶれの違う組が足りない: 分け方の違う組を、合計の順に足す
      const plain = await ask(false);
      if (plain === null) return null;
      complete &&= plain.complete;
      const seen = new Set(groups.map(groupKey));
      for (const group of plain.groups) {
        if (groups.length >= wanted) break;
        const key = groupKey(group);
        if (seen.has(key)) continue;
        seen.add(key);
        groups.push(group);
      }
    }
    // 席の並びを試す（同じ編成と敵の組は 1 度だけ。いちばん良い組の編成は、試してある）
    const seated = new Map(best.map((t) => [teamKey(t), t]));
    const pending = new Map<string, Grouped>();
    for (const team of groups.flat()) {
      const key = teamKey(team);
      if (!seated.has(key)) pending.set(key, team);
    }
    let done = 0;
    for (const [key, team] of pending) {
      enter({ kind: 'alternatives', done, total: pending.size });
      const options = seatings(team.members).filter((m) => keepsFullBurst(team.members, m));
      const top = (await measurer.measure(options, team.group)).reduce<Scored>(
        (a, b) => (b.total > a.total ? b : a),
        team,
      );
      if (measurer.end !== null) return null;
      seated.set(key, { ...top, group: team.group });
      done++;
    }
    groups = groups.map((group) => group.map((t) => seated.get(teamKey(t))!));
    groups.sort((a, b) => sumOf(b) - sumOf(a));
    return { groups, complete };
  };

  /** いちばん良い組の編成ごとに、席の並びを試す（1 つの編成の探索が試した並びは、求めてあるので計算しない） */
  const seat = async () => {
    enter({ kind: 'seats' });
    const teams = [...best];
    for (const [i, team] of teams.entries()) {
      if (isEmptyTeam(team.members)) continue;
      const options = seatings(team.members).filter((m) => keepsFullBurst(team.members, m));
      const top = (await measurer.measure(options, team.group)).reduce<Scored>(
        (a, b) => (b.total > a.total ? b : a),
        team,
      );
      if (measurer.end !== null) return;
      teams[i] = { ...top, group: team.group };
    }
    consider(teams);
  };

  const soloOf = (id: number) => soloMembers(size, controlledSlot, id);
  /** 1 人だけの値（編成 team の敵の組での値） */
  const solo = (id: number, team: number) => measurer.valueOf(soloOf(id), groupOf[team]);
  /** 1 人だけの編成の値を（敵の組ごとに）求めて、出発点を並べる（end が付いたら null） */
  const seedsOf = async (): Promise<Grouped[] | null> => {
    for (let g = 0; g < groupCount; g++) {
      await measurer.measure(free.map(soloOf), g);
      if (measurer.end !== null) return null;
    }
    const placed = lockedOnly.map((team) => [...team]);
    placeRequired(placed, required, stepOf, solo, pinned);
    const seeds = await scored(seedTeams(free, stepOf, solo, k, size, placed));
    return measurer.end !== null ? null : seeds;
  };

  /** 「さらに探す」の走り: 提案の組を初めの答えにして、並び順を試す入れ替えを回し、選び直す */
  const extend = async ({ proposal, from }: BuildExtend) => {
    const proposed = proposal.map((team, i) => ({ ...team, group: groupOf[i]! }));
    consider(proposed);
    const start = from === 'proposal' ? proposed : await seedsOf();
    if (start === null) return;
    await exchange(start, from, true);
    if (measurer.end !== null) return;
    await reselect();
  };

  const run = async () => {
    report();
    // 1. 1 人だけの編成の値と、出発点
    const seeds = await seedsOf();
    if (seeds === null) return;
    consider(seeds);
    // 材料に足す編成の値を求める（覚えに入り、選び直しの材料になる。同じニケが 2 度いる並びは、編成にならない）
    const fits = (members: Members, group: number) => new Set(members).size === size && usable(members, group);
    const added = (setup.material ?? []).flatMap((m) =>
      m.teams.flatMap((members, i) => {
        const group = m.groups?.[i] ?? 0;
        return group < groupCount && fits(members, group) ? [{ members, group }] : [];
      }),
    );
    if (added.length > 0) {
      await scored(
        added.map((t) => t.members),
        added.map((t) => t.group),
      );
      if (measurer.end !== null) return;
      for (const { set } of setup.material ?? []) {
        const ids = set.flat();
        if (set.length !== k || !set.every((members, i) => fits(members, groupOf[i]!))) continue;
        if (new Set(ids).size !== ids.length) continue;
        if (![...pinned].every((id) => ids.includes(id))) continue;
        // 固定するニケは、自分の編成にいる（assignedTeams が、その編成に置く）
        if (!set.every((members, i) => members.every((id) => (homeOf.get(id!) ?? i) === i))) continue;
        // 組の編成は、その編成の敵の組の値で比べる（材料に無い敵の組の分は、ここで求める）
        const teams = await scored(set);
        if (measurer.end !== null) return;
        if (teams.every((t) => Number.isFinite(t.total))) consider(teams);
      }
    }
    // 2. 合計で入れ替える
    await exchange(seeds, 'seeds');
    if (measurer.end !== null) return;
    await reselect();
    if (measurer.end !== null) return;
    // 3. いまの編成からも入れ替える（候補でないニケの枠は空きにして、1 人だけの値で埋める。固定するニケは、候補でなくても残す。
    // 必ず入れるニケがいなければ、空きにした後で置く）
    const kept = current.map((team, i) =>
      team.map((id) => (id !== null && (locked[i]!.has(id) || (inPool.has(id) && !homeOf.has(id))) ? id : null)),
    );
    if (kept.some((team) => team.some((id) => id !== null))) {
      placeRequired(
        kept,
        required.filter((id) => !kept.some((team) => team.includes(id))),
        stepOf,
        solo,
        pinned,
      );
      const used = new Set(kept.flat());
      const starts = kept.map((team, i) => {
        const filled = filledMembers(
          team,
          free.filter((id) => !used.has(id)),
          stepOf,
          (id) => solo(id, i),
        );
        for (const id of filled) used.add(id);
        return filled;
      });
      const from = await scored(starts);
      if (measurer.end !== null) return;
      consider(from);
      await exchange(from, 'current');
      if (measurer.end !== null) return;
      await reselect();
      if (measurer.end !== null) return;
    }
    // 4. 1 編成ずつ組む（k 編成がそろってから、いちばん良い組と比べる）。指定のニケは、初めから置く: 固定するニケは自分の編成に、
    // 必ず入れるニケは、いちばん良い組でいる編成に。指定のニケのいる編成を、番号の順に先に組む。敵の組が 2 つ以上なら、敵の組の
    // 順の全部で回す（先に組む編成が、どの敵にも強いニケを取る。同じ敵の組の中の順と、指定のニケを置く編成は、順の間で変えない）
    const initial = lockedOnly.map((team, i) => {
      const members = [...team];
      for (const id of best[i]?.members ?? []) if (id !== null && required.includes(id)) put(members, id);
      return members;
    });
    const order = [true, false].flatMap((first) =>
      initial.flatMap((team, i) => (isEmptyTeam(team) !== first ? [i] : [])),
    );
    const orders = groupOrders(order.map((at) => groupOf[at]!));
    for (const [nth, groups] of orders.entries()) {
      // 敵の組ごとに、order の順で編成を取る
      const queues = groupSizes.map((_, g) => order.filter((at) => groupOf[at] === g));
      // ほかの編成に置くと決まっているニケは、候補から引く
      const taken = new Set<number | null>(initial.flat());
      const singles: Grouped[] = current.map((_, i) => ({ ...empty, group: groupOf[i]! }));
      for (const [index, group] of groups.entries()) {
        const at = queues[group]!.shift()!;
        enter({ kind: 'single', index, ...(orders.length > 1 ? { order: { at: nth, total: orders.length } } : {}) });
        const rest = free.filter((id) => !taken.has(id));
        const [seed] = await scored(
          seedTeams(rest, stepOf, (id) => solo(id, at), 1, size, [initial[at]!]),
          [group],
        );
        if (measurer.end !== null) return;
        const team = await improve(seed!, rest);
        if (measurer.end !== null) return;
        singles[at] = team;
        for (const id of team.members) taken.add(id);
      }
      consider(singles);
    }
    await reselect();
  };

  await (setup.extend === undefined ? run() : extend(setup.extend));
  // 上限に届いた後も、選び直しと、選んだ編成の席の並びは回す（止めたときは回さない）。席の並びは、上限の数に入れない
  if (measurer.end !== 'stopped') {
    measurer.lift();
    if (measurer.outcome === 'limit') await reselect();
    if (best.length === k && measurer.end === null) await seat();
  }
  // 別解を調べる段の前に、探索の終わり方と件数を決める（この段を止めても、探索は止めた扱いにしない）
  const { evaluated, outcome: end } = measurer;
  settledCount = evaluated;
  let alternatives: Scored[][] = [];
  let alternativesComplete = true;
  if (setup.selectTop !== undefined && measurer.end === null && selectable()) {
    // この段が失敗しても、提案は出す（別解なし）
    const found = await alternativesOf(setup.selectTop).catch(() => null);
    if (found !== null) {
      // 席の並びの後に、いちばん良い組より大きくなった組があれば、それを提案にする
      consider(found.groups[0]!);
      const top = groupKey(best);
      alternatives = found.groups
        .filter((group) => groupKey(group) !== top)
        .slice(0, ALTERNATIVE_COUNT)
        .map((group) => assignedTeams(group, current, locked, groupOf));
      alternativesComplete = found.complete;
    }
  }
  return {
    teams: best.length === k ? [...best] : current.map(() => empty),
    evaluated,
    end,
    alternatives,
    alternativesComplete,
  };
}
