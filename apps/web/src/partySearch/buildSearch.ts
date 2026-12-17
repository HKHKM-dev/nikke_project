// 全部の編成を組む探索（最適編成計算の「全部の編成を組む」。plan/design-optimal-party-build-stage2.md 2.3〜2.5 節）。
// 組み直す k 個の編成を、候補のニケでまとめて組む。手順:
// 1. 候補の 1 人だけの編成の値を求め、値の大きい順に段ごとに取って、出発点を並べる（seedTeams）
// 2. 合計で入れ替える（控えとの入れ替え = 1 つの編成の探索 improveTeam と、編成の間の交換を、合計が増えなくなるまで繰り返す）
// 3. 組み直す編成にニケがいれば、いまの編成からも 2. を回す
// 4. 1 編成ずつ組む（候補の全員から 1 編成目を探索し、その 5 人を引いて次を探索する）
// 5. 2.〜4. の終わりごとに、計算した編成の全部から、重ならない k 個を選び直す（select.ts）。最後に、選んだ編成の席の並びを試す
// その時点のいちばん良い組（合計のいちばん大きいもの）を、いつでも進み具合に出す。編成の値は、どの編成に置いても同じ
// （呼ぶ側が、基準の編成で値を付ける。設計書 2.1 節）。ここは React も Worker も知らない
import { BURST_STEP_KEYS, type BurstStep } from '@nikke/core';
import {
  byValueDesc,
  filledMembers,
  improveTeam,
  isEmptyTeam,
  Measurer,
  membersKey,
  seatings,
  soloMembers,
  UNCOMPUTABLE,
  type Evaluate,
  type Members,
  type Scored,
  type SearchEnd,
} from './search.ts';
import type { SelectAnswer, SelectRequest } from './select.ts';

/** 値を求める編成の数の上限（設計書 3.3 節） */
export const BUILD_LIMIT = 60_000;
/** 1 つの編成の探索で、2 周目から残す、枠ごとの上位の人数（設計書 2.4 節の足切り） */
export const BUILD_PRUNE = 20;
/** 合計で入れ替える周の上限 */
export const EXCHANGE_MAX_PASSES = 30;
/** 選び直しでたどる数の上限（設計書 3.3 節） */
export const SELECT_NODE_LIMIT = 3_000_000;

/**
 * どこまで進んだか。solo: 1 人だけの編成の値。exchange: 合計で入れ替える（from: 並べた出発点からか、いまの編成からか。pass: 何周目か）。
 * single: 1 編成ずつ組む（index: 何編成目か。0 から）。select: 選び直し。seats: 選んだ編成の席の並び
 */
export type BuildPhase =
  | { kind: 'solo' }
  | { kind: 'exchange'; from: 'seeds' | 'current'; pass: number }
  | { kind: 'single'; index: number }
  | { kind: 'select' }
  | { kind: 'seats' };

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
  /** 操作キャラの枠（1 人だけの編成で、ニケを置く枠） */
  controlledSlot: number;
  /** キャラの基本の段 */
  stepOf: (id: number) => BurstStep;
  /** フルバーストが起きるか（計算と同じ判定） */
  canFullBurst: (members: Members) => boolean;
  evaluate: Evaluate;
  /** 覚えにある編成（選び直しの材料。前の探索で求めたものを含む） */
  known: () => readonly Scored[];
  /**
   * 選び直しの材料の、フルバーストの判定の覚え（並びの鍵 → 起きるか）。known と同じ間だけ使えるものを渡すと、
   * 前の探索の分の判定をやり直さない。無ければ、この探索の間だけ覚える
   */
  fullBurstKnown?: Map<string, boolean>;
  /** 選び直し（select.ts の selectBest。できなかった・止められたときは null） */
  select: (request: SelectRequest) => Promise<SelectAnswer | null>;
  /** 止めるよう言われたか（選び直しの間に止められると、値を求める口には伝わらないので、選び直しの後に見る） */
  stopped?: () => boolean;
  limit?: number;
  onProgress?: (progress: BuildProgress) => void;
};

export type BuildResult = {
  /** 組み直す編成ごとの並びと値（current の順。空の編成の値は UNCOMPUTABLE） */
  teams: Scored[];
  evaluated: number;
  end: SearchEnd;
};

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

/** 並びに依らない、顔ぶれの鍵 */
function crewKey(members: Members): string {
  return members
    .filter((id) => id !== null)
    .sort((a, b) => a - b)
    .join(',');
}

/**
 * フルバーストが起きる編成を、いくつ組めるか（設計書 2.3 節。k まで）。段はキャラの基本の段で見て、段 I・II・III のニケが
 * それぞれ 1 人以上いる編成を 1 つと数える。全段階のニケは、足りない段に充てる。人数は見ない
 */
export function fullBurstTeamCount(steps: readonly BurstStep[], k: number): number {
  const count = (step: BurstStep) => steps.filter((s) => s === step).length;
  const spare = count('AllStep');
  for (let m = k; m > 0; m--) {
    const short = BURST_STEP_KEYS.reduce((sum, step) => sum + Math.max(0, m - count(step)), 0);
    if (short <= spare) return m;
  }
  return 0;
}

/**
 * k 個の編成の出発点（設計書 2.4 節の 2）。候補を 1 人だけの値（solo）の大きい順に、段ごとに取る。フルバーストが起きる編成
 * （fullBurstTeamCount の数まで）は I・II・III・III・III で、III は、後の編成の分（1 編成に 1 人）を残して取る。
 * 専任のニケが尽きた段には、全段階のニケを充てる。埋まらない枠と残りの編成には、残ったニケを値の大きい順に置く
 */
export function seedTeams(
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number) => number,
  k: number,
  size: number,
): Members[] {
  const ranked = [...pool].sort(byValueDesc(solo));
  const of = (step: BurstStep) => ranked.filter((id) => stepOf(id) === step);
  const [first, second, third, any] = [of('Step1'), of('Step2'), of('Step3'), of('AllStep')];
  const teams: (number | null)[][] = Array.from({ length: k }, () => new Array<number | null>(size).fill(null));
  const used = new Set<number>();
  /** lists の先のものから順に、残っている先頭のニケを取る */
  const take = (...lists: number[][]): number | null => {
    const id = lists.find((list) => list.length > 0)?.shift();
    if (id === undefined) return null;
    used.add(id);
    return id;
  };
  const fullBurstTeams = fullBurstTeamCount(pool.map(stepOf), k);
  for (let t = 0; t < fullBurstTeams; t++) {
    const team = teams[t]!;
    team[0] = take(first, any);
    team[1] = take(second, any);
    team[2] = take(third, any);
    const later = fullBurstTeams - 1 - t;
    for (let i = 3; i < size && third.length > later; i++) team[i] = take(third);
  }
  const rest = ranked.filter((id) => !used.has(id));
  for (const team of teams) {
    for (let i = 0; i < size; i++) {
      if (team[i] !== null) continue;
      const id = rest.shift();
      if (id === undefined) return teams;
      team[i] = id;
    }
  }
  return teams;
}

/**
 * 選んだ組を、組み直す編成に割り当てる（設計書 2.5 節）。いまの編成と顔ぶれが同じものは、その編成に置く。
 * 残りは、値の大きい順に、番号の小さい編成から置く
 */
export function assignedTeams(teams: readonly Scored[], current: readonly Members[]): Scored[] {
  const out: (Scored | null)[] = current.map(() => null);
  const rest: Scored[] = [];
  for (const team of teams) {
    const key = crewKey(team.members);
    const at = key === '' ? -1 : current.findIndex((c, i) => out[i] === null && crewKey(c) === key);
    if (at >= 0) out[at] = team;
    else rest.push(team);
  }
  rest.sort((a, b) => worth(b.total) - worth(a.total));
  return out.map((team) => team ?? rest.shift()!);
}

export async function buildParties(setup: BuildSetup): Promise<BuildResult> {
  const { current, pool, controlledSlot, stepOf, canFullBurst } = setup;
  const k = current.length;
  const size = current[0]?.length ?? 0;
  const inPool = new Set(pool);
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
  /** その時点のいちばん良い組と、その合計（出発点を置くまでは無い） */
  let best: readonly Scored[] = [];
  let bestSum = -Infinity;
  const report = () => setup.onProgress?.({ phase, evaluated: measurer.evaluated, teams: best });
  const measurer = new Measurer(setup.evaluate, setup.limit ?? BUILD_LIMIT, report);
  const enter = (next: BuildPhase) => {
    phase = next;
    report();
  };
  /** teams の合計が、いちばん良い組より大きければ、替える */
  const consider = (teams: readonly Scored[]) => {
    const sum = sumOf(teams);
    if (sum <= bestSum) return;
    best = [...teams];
    bestSum = sum;
    report();
  };
  const scored = async (teams: readonly Members[]): Promise<Scored[]> => {
    await measurer.measure(teams);
    return teams.map((members) => ({ members, total: measurer.valueOf(members) }));
  };
  const improve = (team: Scored, candidates: readonly number[]) =>
    improveTeam(team, { measurer, pool: candidates, canFullBurst, prune: BUILD_PRUNE });
  /** フルバーストが起きている編成を、起きない編成に替えない（1 つの編成の探索と同じ決まり） */
  const keepsFullBurst = (before: Members, after: Members) => !canFullBurst(before) || canFullBurst(after);

  /** start から、合計で入れ替える（設計書 2.4 節の 3）。良くなった組は、そのつど consider に渡す。end が付いたら、そこで終える */
  const exchange = async (start: readonly Scored[], from: 'seeds' | 'current'): Promise<void> => {
    const teams = [...start];
    let dirty = new Set(teams.keys());
    for (let pass = 1; pass <= EXCHANGE_MAX_PASSES; pass++) {
      enter({ kind: 'exchange', from, pass });
      let improved = false;
      // 控えとの入れ替え: 前の周で動いた編成ごとに、ほかの編成にいないニケで、1 つの編成の探索を回す
      for (const i of dirty) {
        const elsewhere = new Set(teams.flatMap((t, j) => (j === i ? [] : t.members)));
        const next = await improve(
          teams[i]!,
          pool.filter((id) => !elsewhere.has(id)),
        );
        if (next.total > teams[i]!.total) {
          teams[i] = next;
          improved = true;
          consider(teams);
        }
        if (measurer.end !== null) return;
      }
      dirty = new Set();
      // 編成の間の交換: 2 つの編成の枠を 1 つずつ選んで、ニケを交換した編成（片方が空きなら、1 人を移す）
      const swaps: { i: number; j: number; a: Members; b: Members }[] = [];
      for (let i = 0; i < k; i++) {
        for (let j = i + 1; j < k; j++) {
          const [ti, tj] = [teams[i]!.members, teams[j]!.members];
          for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
              if (ti[x] === null && tj[y] === null) continue;
              const a = ti.map((id, at) => (at === x ? tj[y]! : id));
              const b = tj.map((id, at) => (at === y ? ti[x]! : id));
              if (keepsFullBurst(ti, a) && keepsFullBurst(tj, b)) swaps.push({ i, j, a, b });
            }
          }
        }
      }
      await measurer.measure(swaps.flatMap((s) => [s.a, s.b]));
      if (measurer.end !== null) return;
      // 合計の伸びの大きい順に、その周でまだ動かしていない編成どうしの交換を採る
      const gains = swaps
        .map((s) => {
          const [a, b] = [measurer.valueOf(s.a), measurer.valueOf(s.b)];
          // 2 つの和の差で見る（交換を戻したときの伸びが、ちょうど符号の逆になる）
          const gain = worth(a) + worth(b) - (worth(teams[s.i]!.total) + worth(teams[s.j]!.total));
          return { ...s, a: { members: s.a, total: a }, b: { members: s.b, total: b }, gain };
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
   * 選び直す（設計書 2.5 節）。するのは、いちばん良い組の編成が、どれも 5 人そろっていてフルバーストが起きるときだけ。
   * 材料は、覚えにある、5 人そろっていてフルバーストが起きる、候補のニケだけの編成（同じ顔ぶれは、値のいちばん大きい並び）
   */
  const reselect = async () => {
    if (best.length !== k || !best.every((t) => isFull(t.members) && canFullBurst(t.members))) return;
    enter({ kind: 'select' });
    const crews = new Map<string, Scored>();
    const add = (team: Scored) => {
      if (!Number.isFinite(team.total) || !team.members.every((id) => id !== null && inPool.has(id))) return;
      const key = crewKey(team.members);
      const seen = crews.get(key);
      if (seen === undefined || team.total > seen.total) crews.set(key, team);
    };
    for (const team of setup.known()) add(team);
    for (const team of best) add(team);
    const material = [...crews.values()].filter((t) => knownFullBurst(t.members)).sort((a, b) => b.total - a.total);
    if (material.length < k) return;
    const answer = await setup.select({
      ids: Int32Array.from(material.flatMap((t) => t.members as number[])),
      totals: Float64Array.from(material.map((t) => t.total)),
      size,
      k,
      floor: bestSum,
      nodeLimit: SELECT_NODE_LIMIT,
    });
    if (setup.stopped?.()) measurer.stop();
    else if (answer !== null && answer.chosen !== null) consider(answer.chosen.map((i) => material[i]!));
  };

  /** いちばん良い組の編成ごとに、席の並びを試す（1 つの編成の探索が試した並びは、求めてあるので計算しない） */
  const seat = async () => {
    enter({ kind: 'seats' });
    const teams = [...best];
    for (const [i, team] of teams.entries()) {
      if (isEmptyTeam(team.members)) continue;
      const options = seatings(team.members).filter((m) => keepsFullBurst(team.members, m));
      const top = (await measurer.measure(options)).reduce((a, b) => (b.total > a.total ? b : a), team);
      if (measurer.end !== null) return;
      teams[i] = top;
    }
    consider(teams);
  };

  const run = async () => {
    report();
    // 1. 1 人だけの編成の値と、出発点
    const soloOf = (id: number) => soloMembers(size, controlledSlot, id);
    await measurer.measure(pool.map(soloOf));
    if (measurer.end !== null) return;
    const solo = (id: number) => measurer.valueOf(soloOf(id));
    const seeds = await scored(seedTeams(pool, stepOf, solo, k, size));
    if (measurer.end !== null) return;
    consider(seeds);
    // 2. 合計で入れ替える
    await exchange(seeds, 'seeds');
    if (measurer.end !== null) return;
    await reselect();
    if (measurer.end !== null) return;
    // 3. いまの編成からも入れ替える（候補でないニケの枠は空きにして、1 人だけの値で埋める）
    const kept = current.map((team) => team.map((id) => (id !== null && inPool.has(id) ? id : null)));
    if (kept.some((team) => team.some((id) => id !== null))) {
      const used = new Set(kept.flat());
      const starts = kept.map((team) => {
        const filled = filledMembers(
          team,
          pool.filter((id) => !used.has(id)),
          stepOf,
          solo,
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
    // 4. 1 編成ずつ組む（k 編成がそろってから、いちばん良い組と比べる）
    const taken = new Set<number>();
    const singles: Scored[] = [];
    for (let index = 0; index < k; index++) {
      enter({ kind: 'single', index });
      const rest = pool.filter((id) => !taken.has(id));
      const [seed] = await scored(seedTeams(rest, stepOf, solo, 1, size));
      if (measurer.end !== null) return;
      const team = await improve(seed!, rest);
      if (measurer.end !== null) return;
      singles.push(team);
      for (const id of team.members) if (id !== null) taken.add(id);
    }
    consider(singles);
    await reselect();
  };

  await run();
  // 上限に届いた後も、選び直しと、選んだ編成の席の並びは回す（止めたときは回さない）。席の並びは、上限の数に入れない
  if (measurer.end !== 'stopped') {
    measurer.lift();
    if (measurer.outcome === 'limit') await reselect();
    if (best.length === k && measurer.end === null) await seat();
  }
  return {
    teams: assignedTeams(best.length === k ? best : current.map(() => empty), current),
    evaluated: measurer.evaluated,
    end: measurer.outcome,
  };
}
