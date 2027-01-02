// 全部の編成を組む探索（最適編成計算の「全部の編成を組む」。plan/design-optimal-party-build-stage2.md 2.3〜2.5 節）。
// 組み直す k 個の編成を、候補のニケでまとめて組む。手順:
// 1. 候補の 1 人だけの編成の値を求める。必ず残す候補（setup.sure）のほかにも候補がいれば、候補の全員から 1 編成を組み、必ず残す候補と、
//    枠ごとの上位と、その編成にいたニケに絞る（screen。plan/design-optimal-candidate-rating.md 3 節の案 5）。
//    そのうえで、値の大きい順に段ごとに取って、出発点を並べる（seedTeams）
// 2. 合計で入れ替える（控えとの入れ替え = 1 つの編成の探索 improveTeam と、編成の間の交換を、合計が増えなくなるまで繰り返す）。
//    足切りの候補は、編成ごとに持ち越す（plan/design-optimal-party-build-speed.md 6 節）
// 3. 組み直す編成にニケがいれば、いまの編成からも 2. を回す
// 4. 1 編成ずつ組む（候補の全員から 1 編成目を探索し、その 5 人を引いて次を探索する）
//    1 人だけの値にしか依らないので、2.・3. の間に、手の空いた Worker で先に進める（setup.ahead。plan/design-optimal-party-build-idle.md 6.1 節）
// 5. 選んだ編成の席の並びを試してから、出発点を替えて 2. をまた回す（1 編成ずつ組んだ組・編成を 1 つ除いて選び直した組・
//    いちばん良い組の順。plan/design-optimal-party-build-quality.md 6.1 節）。試すのは、1 つの編成の探索が返した編成にいたニケだけ
// 6. 2.〜5. の終わりごとに、計算した編成の全部から、重ならない k 個を選び直す（select.ts）。最後に、選んだ編成の席の並びを試す
// その時点のいちばん良い組（合計のいちばん大きいもの）を、いつでも進み具合に出す。編成の値は、呼ぶ側が、基準の編成で付ける
// （設計書 2.1 節）。ここは React も Worker も知らない。
// 組は、いつも current の順に持つ。
// 敵の組（plan/design-optimal-party-build-stage4.md 2.3・2.4 節。setup.groups）: 編成ごとに敵が違うとき、値は「敵の組 × 並び」に付く
// （同じ並びでも、置く編成の敵で値が違う）。編成は、自分の敵の組の値で比べ、選んだ編成は、その敵の組の編成に置く。敵の組が 2 つ以上
// なら、4. を、敵の組の順の全部で回す。敵の組が 1 つなら、編成の値は、どの編成に置いても同じ
import { BURST_STEP_KEYS, type BurstStep } from '@nikke/core';
import {
  filledMembers,
  crewKey,
  distinctOrders,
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
 * どこまで進んだか。solo: 1 人だけの編成の値。screen: 候補を絞る。exchange: 合計で入れ替える（from: 並べた出発点からか、いまの編成からか、
 * 仕上げ（手順の 5.）か。pass: 何周目か）。
 * single: 1 編成ずつ組む（index: 何編成目か。0 から。order: 敵の組の順の、何通り目か（at は 0 から）。順が 1 通りなら無い）。
 * select: 選び直し。seats: 選んだ編成の席の並び
 */
export type BuildPhase =
  | { kind: 'solo' }
  | { kind: 'screen' }
  | { kind: 'exchange'; from: ExchangeFrom; pass: number }
  | { kind: 'single'; index: number; order?: { at: number; total: number } }
  | { kind: 'select' }
  | { kind: 'seats' };

export type ExchangeFrom = 'seeds' | 'current' | 'refine';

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
  /** 1 つの編成に同じニケを 2 体以上入れるか（編成の間では、入れられるモードでも重ねない） */
  allowSame?: boolean;
  /** 必ず残す候補。ほかの候補は、1 編成を組んでみて、上位に入ったものだけ残す */
  sure: ReadonlySet<number>;
  /** 編成ごとの、敵の組の番号（current の順。0 から詰めた番号） */
  groups: readonly number[];
  /** 操作キャラの枠（1 人だけの編成で、ニケを置く枠） */
  controlledSlot: number;
  /** キャラの基本の段 */
  stepOf: (id: number) => BurstStep;
  /** フルバーストが起きるか（計算と同じ判定） */
  canFullBurst: (members: Members) => boolean;
  /** 値を求める（3 つ目の引数は、敵の組の番号） */
  evaluate: Evaluate;
  /**
   * 値を先回りで求める口（evaluator.ts の PartyEvaluator の ahead）。null なら、先回りしない。結果・件数・進み具合は、有無に依らない。
   * drop: 先回りをやめる
   */
  ahead: { evaluate: Evaluate; drop: () => void } | null;
  /** 敵の組 group の、覚えにある編成（選び直しの材料。前の探索で求めたものを含む） */
  known: (group: number) => readonly Scored[];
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
  /** 値を求めた編成の数 */
  evaluated: number;
  end: SearchEnd;
};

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

/** 先頭の空きに置く（空きが無ければ置かない） */
function put(team: (number | null)[], id: number | null) {
  const at = team.indexOf(null);
  if (at >= 0 && id !== null) team[at] = id;
}

/**
 * k 個の編成の出発点（設計書 2.4 節の 2）。候補を 1 人だけの値（solo）の大きい順に、段ごとに取る。フルバーストが起きる編成は、
 * I・II・III の順に 1 人ずつ先に埋め、残りの空きに III を、後の編成の分（III が足りない編成に 1 人）を残して取る。
 * 専任のニケが尽きた段には、全段階のニケを充てる。埋まらない枠と残りの編成には、残ったニケを値の大きい順に置く。
 * solo の 2 つ目の引数は、編成の番号（編成ごとに、その編成での値の順に取る。同じ値なら、pool の先のもの）。
 * フルバーストが起きる編成に数えるのは、番号の順に、I・II・III を埋めるニケが残っている編成
 */
export function seedTeams(
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number, team: number) => number,
  k: number,
  size: number,
): Members[] {
  const teams: (number | null)[][] = Array.from({ length: k }, () => new Array<number | null>(size).fill(null));
  const used = new Set<number>();
  const of = (step: BurstStep) => pool.filter((id) => stepOf(id) === step);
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
  /** フルバーストが起きる編成の数（専任のニケが足りない段の分を、全段階のニケで足りるまで） */
  let full = 0;
  const shortage = (n: number) => BURST_STEP_KEYS.reduce((sum, step) => sum + Math.max(0, n - lists[step].length), 0);
  while (full < k && shortage(full + 1) <= any.length) full++;
  teams.slice(0, full).forEach((team, t) => {
    for (const step of BURST_STEP_KEYS) put(team, take(t, lists[step], any));
    const later = full - t - 1;
    while (team.includes(null) && third.length > later) put(team, take(t, third));
  });
  const rest = pool.filter((id) => !used.has(id));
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
 * 選んだ組を、組み直す編成に割り当てる（設計書 2.5 節）。いまの編成と顔ぶれが同じものは、その編成に置く。残りは、値の大きい順に、番号の小さい編成から置く。
 * groups: 編成ごとの、敵の組の番号（current の順）。編成は、自分の敵の組（group）の編成にだけ置く
 */
export function assignedTeams<T extends Scored & { group: number }>(
  teams: readonly T[],
  current: readonly Members[],
  groups: readonly number[],
): T[] {
  const out: (T | null)[] = current.map(() => null);
  /** 編成 i に、team を置けるか（まだ置いていなくて、敵の組が同じ） */
  const takes = (i: number, team: T) => out[i] === null && groups[i] === team.group;
  const rest: T[] = [];
  for (const team of teams) {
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
export const groupOrders: (groups: readonly number[]) => number[][] = distinctOrders;

export async function buildParties(setup: BuildSetup): Promise<BuildResult> {
  const { current, controlledSlot, stepOf, canFullBurst, sure, allowSame = false } = setup;
  /** 候補（screen が絞る） */
  let pool = setup.pool;
  const k = current.length;
  const size = current[0]?.length ?? 0;
  let inPool = new Set(pool);
  /** 編成ごとの、敵の組の番号と、敵の組の数 */
  const groupOf = setup.groups;
  const groupCount = Math.max(0, ...groupOf) + 1;
  /** 敵の組ごとの、組み直す編成の数 */
  const groupSizes = Array.from({ length: groupCount }, (_, g) => groupOf.filter((o) => o === g).length);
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
  const report = () => setup.onProgress?.({ phase, evaluated: measurer.evaluated, teams: best });
  const measurer = new Measurer(setup.evaluate, setup.limit ?? BUILD_LIMIT, report);
  const enter = (next: BuildPhase) => {
    phase = next;
    report();
  };
  /** teams の合計が、いちばん良い組より大きければ、替える（組み直す編成に割り当てて持つ） */
  const consider = (teams: readonly Grouped[]) => {
    const sum = sumOf(teams);
    if (sum <= bestSum) return;
    best = assignedTeams(teams, current, groupOf);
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
  /** 1 つの編成の探索が返した編成にいたニケ（持ち越す足切りの候補に足す） */
  const placed = new Set<number>();
  /**
   * 1 つの編成の探索。carried: 足切りの候補を持ち越す先（編成の番号 → 候補）。その番号の最初の探索で残した候補を、
   * 2 回目からの探索に、placed を足して渡す（plan/design-optimal-party-build-speed.md 6 節）
   */
  const improve = async (
    team: Grouped,
    candidates: readonly number[],
    carried: { kept: Map<number, ReadonlySet<number>>; at: number },
  ): Promise<Grouped> => {
    const { group } = team;
    const prior = carried.kept.get(carried.at);
    const next = await improveTeam(team, {
      measurer,
      group,
      pool: candidates,
      allowSame,
      canFullBurst,
      prune: BUILD_PRUNE,
      ...(prior === undefined ? {} : { kept: new Set([...prior, ...placed]) }),
      onKept: (kept) => carried.kept.set(carried.at, kept),
    });
    for (const id of next.members) if (id !== null) placed.add(id);
    return { ...next, group };
  };
  /** フルバーストが起きている編成を、起きない編成に替えない（1 つの編成の探索と同じ決まり） */
  const keepsFullBurst = (before: Members, after: Members) => !canFullBurst(before) || canFullBurst(after);

  /**
   * start から、合計で入れ替える（設計書 2.4 節の 3）。良くなった組は、そのつど consider に渡す。end が付いたら、そこで終える。
   * 仕上げ（from が refine）では、最初の探索から、placed のニケだけを試す
   */
  const exchange = async (start: readonly Grouped[], from: ExchangeFrom): Promise<void> => {
    const teams = [...start];
    /** 編成ごとの、足切りで残した候補（この入れ替えの間、持ち越す） */
    const kept = new Map<number, ReadonlySet<number>>(from === 'refine' ? teams.map((_, i) => [i, placed]) : []);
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
          { kept, at: i },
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
      /** to の枠 at に、id を置いた並び（フルバーストが起きなくなるなら、無し） */
      const placedIn = (to: Members, at: number, id: number | null): Members[] =>
        [to.map((member, i) => (i === at ? id : member))].filter((members) => keepsFullBurst(to, members));
      const swaps: { i: number; j: number; a: Members[]; b: Members[] }[] = [];
      for (let i = 0; i < k; i++) {
        for (let j = i + 1; j < k; j++) {
          const [ti, tj] = [teams[i]!.members, teams[j]!.members];
          for (let x = 0; x < size; x++) {
            for (let y = 0; y < size; y++) {
              if (ti[x] === null && tj[y] === null) continue;
              const a = placedIn(ti, x, tj[y]!);
              const b = placedIn(tj, y, ti[x]!);
              if (a.length > 0 && b.length > 0) swaps.push({ i, j, a, b });
            }
          }
        }
      }
      // 交換した編成は、それぞれの敵の組の値で比べる
      await scored(
        swaps.flatMap((s) => [...s.a, ...s.b]),
        swaps.flatMap((s) => [...s.a.map(() => groupOf[s.i]!), ...s.b.map(() => groupOf[s.j]!)]),
      );
      if (measurer.end !== null) return;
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
   * 選び直す（設計書 2.5 節）。するのは、いちばん良い組の編成が、どれも 5 人そろっていてフルバーストが起きるときだけ。
   * 材料は、覚えにある、5 人そろっていてフルバーストが起きる、候補のニケだけの編成（敵の組ごと。同じ顔ぶれは、
   * 値のいちばん大きい並び）。選ぶ組は、敵の組ごとに、その組の編成の数だけ選ぶ
   */
  /** 選び直せる組か（どの編成も 5 人そろっていて、フルバーストが起きる） */
  const selectable = () => best.length === k && best.every((t) => isFull(t.members) && canFullBurst(t.members));
  /** 選び直しの材料にできる顔ぶれか（5 人そろっていて、候補のニケだけ） */
  const usable = (members: Members) => members.every((id) => id !== null && inPool.has(id));
  /**
   * 選び直しの材料（敵の組の順。組の中は、値の大きい順）と、選び直しの入力（floor は、いちばん良い組の合計）。
   * 材料が、どれかの敵の組で、編成の数に足りなければ null。顔ぶれごとに値の最大の並びを取ってからフルバーストの判定で落とすのは、
   * 判定が顔ぶれで決まる（並びに依らない）から。段の変更（burstStepChange）に付けられる条件は、枠の位置を見ないものだけ
   * （packages/core の parse/gauge.ts の parseBurstStepChangeEffect）。without: 材料から除く編成（その敵の組の、同じ顔ぶれ）
   */
  const materialOf = (without?: Grouped): { material: Grouped[]; request: SelectRequest } | null => {
    // 敵の組ごとの、顔ぶれ → 値のいちばん大きい並び
    const crews = groupSizes.map(() => new Map<string, Scored>());
    const add = (team: Scored, group: number) => {
      if (!Number.isFinite(team.total) || !usable(team.members)) return;
      const key = crewKey(team.members);
      const seen = crews[group]!.get(key);
      if (seen === undefined || team.total > seen.total) crews[group]!.set(key, team);
    };
    for (let group = 0; group < groupCount; group++) {
      for (const team of setup.known(group)) add(team, group);
    }
    for (const team of best) add(team, team.group);
    if (without !== undefined) crews[without.group]!.delete(crewKey(without.members));
    const byGroup = crews.map((teams, group) =>
      [...teams.values()]
        .filter((t) => knownFullBurst(t.members))
        .sort((a, b) => b.total - a.total)
        .map((t): Grouped => ({ members: t.members, total: t.total, group })),
    );
    const sizes = byGroup.map((teams) => teams.length);
    if (sizes.some((n, g) => n < groupSizes[g]!)) return null;
    const material = byGroup.flat();
    return {
      material,
      request: {
        ids: Int32Array.from(material.flatMap((t) => t.members as number[])),
        totals: Float64Array.from(material.map((t) => t.total)),
        size,
        k,
        floor: without === undefined ? bestSum : 0,
        nodeLimit: SELECT_NODE_LIMIT,
        ...(groupCount > 1 ? { groups: { sizes: Int32Array.from(sizes), counts: Int32Array.from(groupSizes) } } : {}),
      },
    };
  };
  /** 選び直した組（無い・選べない・止められたときは null）。without: 材料から除く編成 */
  const selected = async (without?: Grouped): Promise<Grouped[] | null> => {
    if (!selectable()) return null;
    enter({ kind: 'select' });
    const input = materialOf(without);
    if (input === null) return null;
    const answer = await setup.select(input.request);
    if (setup.stopped?.()) {
      measurer.stop();
      return null;
    }
    return answer?.chosen?.map((i) => input.material[i]!) ?? null;
  };
  const reselect = async () => {
    const teams = await selected();
    if (teams !== null) consider(teams);
  };

  /** team の席の並びのうち、値（その敵の組での値）のいちばん大きいもの（同じ値なら team。フルバーストが起きる編成は、起きる並びだけ） */
  const seatedOf = async (team: Grouped): Promise<Grouped> => {
    const options = seatings(team.members).filter((m) => keepsFullBurst(team.members, m));
    const top = (await measurer.measure(options, team.group)).reduce<Scored>(
      (a, b) => (b.total > a.total ? b : a),
      team,
    );
    return { ...top, group: team.group };
  };

  /** いちばん良い組の編成ごとに、席の並びを試す（1 つの編成の探索が試した並びは、求めてあるので計算しない） */
  const seat = async () => {
    enter({ kind: 'seats' });
    const teams = [...best];
    for (const [i, team] of teams.entries()) {
      if (isEmptyTeam(team.members)) continue;
      const top = await seatedOf(team);
      if (measurer.end !== null) return;
      teams[i] = top;
    }
    consider(teams);
  };

  /** start から入れ替えて、選び直す（手順の 5.） */
  const refine = async (start: readonly Grouped[]) => {
    await exchange(start, 'refine');
    if (measurer.end === null) await reselect();
  };

  const soloOf = (id: number) => soloMembers(size, controlledSlot, id);
  /** 1 人だけの値（編成 team の敵の組での値） */
  const solo = (id: number, team: number) => measurer.valueOf(soloOf(id), groupOf[team]!);
  /** 1 編成ずつ組む順（敵の組の順の全部。先に組む編成が、どの敵にも強いニケを取る。同じ敵の組の中の順は、順の間で変えない） */
  const orders = groupOrders(groupOf);
  /**
   * 候補 from から組んだ 1 編成（1 人だけの値で並べた出発点と、そこから探索した編成）。at: 置く編成の番号。by に end が付いたら null。
   * onKept: 枠ごとの上位のニケを受け取る
   */
  const single = async (
    from: readonly number[],
    at: number,
    by: Measurer,
    onKept?: (kept: ReadonlySet<number>) => void,
  ): Promise<{ seed: Members; team: Scored } | null> => {
    const group = groupOf[at]!;
    const seed = seedTeams(from, stepOf, (id) => solo(id, at), 1, size)[0]!;
    await by.measure([seed], group);
    if (by.end !== null) return null;
    const start: Scored = { members: seed, total: by.valueOf(seed, group) };
    const team = await improveTeam(start, {
      measurer: by,
      group,
      pool: from,
      allowSame,
      canFullBurst,
      prune: BUILD_PRUNE,
      ...(onKept === undefined ? {} : { onKept }),
    });
    return by.end === null ? { seed, team } : null;
  };
  /** 候補を絞る（手順の 1.）。敵の組ごとに 1 編成を組み、残すニケを合わせる */
  const screen = async () => {
    if (pool.every((id) => sure.has(id))) return;
    enter({ kind: 'screen' });
    const keep = new Set<number | null>(sure);
    for (let g = 0; g < groupCount; g++) {
      const built = await single(pool, groupOf.indexOf(g), measurer, (kept) => kept.forEach((id) => keep.add(id)));
      if (built === null) return;
      for (const id of [...built.seed, ...built.team.members]) keep.add(id);
    }
    pool = pool.filter((id) => keep.has(id));
    inPool = new Set(pool);
  };
  /**
   * 1 編成ずつ組んだ組（手順の 4.）。敵の組の順 groups で、敵の組ごとに番号の順で編成を取り、by で値を求める。by に end が付いたら null。
   * enterTeam: index 番目の編成を組み始めるときに呼ぶ
   */
  const singlesOf = async (
    groups: readonly number[],
    by: Measurer,
    enterTeam?: (index: number) => void,
  ): Promise<Grouped[] | null> => {
    const queues = groupSizes.map((_, g) => groupOf.flatMap((o, at) => (o === g ? [at] : [])));
    // ほかの編成に置いたニケは、候補から引く
    const taken = new Set<number | null>();
    const singles: Grouped[] = current.map((_, i) => ({ ...empty, group: groupOf[i]! }));
    for (const [index, group] of groups.entries()) {
      const at = queues[group]!.shift()!;
      enterTeam?.(index);
      const built = await single(
        pool.filter((id) => !taken.has(id)),
        at,
        by,
      );
      if (built === null) return null;
      singles[at] = { ...built.team, group };
      for (const id of built.team.members) taken.add(id);
    }
    return singles;
  };
  /** 1 編成ずつ組む段の値を、順の全部について先に求める（求めた値は、その段が頼むまで、ここの外に出ない） */
  const singlesAhead = () => {
    if (setup.ahead === null) return;
    const by = new Measurer(setup.ahead.evaluate, setup.limit ?? BUILD_LIMIT, () => {});
    const run = async () => {
      for (const groups of orders) if ((await singlesOf(groups, by)) === null) return;
    };
    // 先回りの失敗は捨てる（同じ失敗に、本来の段が当たって知らせる）
    run().catch(() => {});
  };
  /** 1 人だけの編成の値を（敵の組ごとに）求めて、候補を絞り、出発点を並べる（end が付いたら null） */
  const seedsOf = async (): Promise<Grouped[] | null> => {
    for (let g = 0; g < groupCount; g++) {
      await measurer.measure(pool.map(soloOf), g);
      if (measurer.end !== null) return null;
    }
    await screen();
    if (measurer.end !== null) return null;
    singlesAhead();
    const seeds = await scored(seedTeams(pool, stepOf, solo, k, size));
    return measurer.end !== null ? null : seeds;
  };

  const run = async () => {
    report();
    // 1. 1 人だけの編成の値と、候補の絞りと、出発点
    const seeds = await seedsOf();
    if (seeds === null) return;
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
      const starts = kept.map((team, i) => {
        const filled = filledMembers(
          team,
          pool.filter((id) => !used.has(id)),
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
    // 4. 1 編成ずつ組む（k 編成がそろってから、いちばん良い組と比べる）
    /** 1 編成ずつ組んだ組のうち、合計のいちばん大きいもの */
    let bestSingles: Grouped[] = [];
    for (const [nth, groups] of orders.entries()) {
      const order = orders.length > 1 ? { order: { at: nth, total: orders.length } } : {};
      const singles = await singlesOf(groups, measurer, (index) => enter({ kind: 'single', index, ...order }));
      if (singles === null) return;
      for (const team of singles) for (const id of team.members) if (id !== null) placed.add(id);
      consider(singles);
      if (nth === 0 || sumOf(singles) > sumOf(bestSingles)) bestSingles = singles;
    }
    await reselect();
    if (measurer.end !== null) return;
    // 5. 仕上げ。席の並びを先に試すのは、ここまでの組で取れる伸びを、仕上げが別の組に替えて逃さないため
    await seat();
    if (measurer.end !== null) return;
    await refine(bestSingles);
    if (measurer.end !== null) return;
    for (let n = 0; n < k; n++) {
      // n 番目に値の大きい編成を除いて、選び直した組から
      const without = [...best].sort((a, b) => worth(b.total) - worth(a.total))[n]!;
      const start = await selected(without);
      if (start !== null) await refine(assignedTeams(start, current, groupOf));
      if (measurer.end !== null) return;
    }
    for (let before = -Infinity; bestSum > before && measurer.end === null;) {
      before = bestSum;
      await refine(best);
    }
  };

  await run();
  // 上限に届いたときは、先回りの件が残っている
  setup.ahead?.drop();
  // 上限に届いた後も、選び直しと、選んだ編成の席の並びは回す（止めたときは回さない）。席の並びは、上限の数に入れない
  if (measurer.end !== 'stopped') {
    measurer.lift();
    if (measurer.outcome === 'limit') await reselect();
    if (best.length === k && measurer.end === null) await seat();
  }
  return {
    teams: best.length === k ? [...best] : current.map(() => empty),
    evaluated: measurer.evaluated,
    end: measurer.outcome,
  };
}
