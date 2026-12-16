// 1 つの編成を組み直す探索（最適編成計算の「この編成を組み直す」。plan/design-optimal-party-build-stage1.md 2.3・2.4 節）。
// いまの編成から出発点を作り（空きの枠を埋め、フルバーストが起きなければ足りない段を補う）、枠を 1 つずつ候補の全員に入れ替えて
// いちばん大きい値を採る（座標降下）。どの枠も替わらなくなったら、その 5 人の並べ方を全部試し、良くなれば座標降下に戻る。
// 替えるのは値が今より大きいときだけ。フルバーストが起きる編成だけを計算する（その時点のいちばん良い編成でも、試す編成のどれでも
// 起きないときは絞らない）。
// 値を求めるのは評価器（evaluate）で、ここは React も Worker も知らない。同じ並びは 1 回だけ求め、求めた並びの数が上限に届いたら、
// そこまでのいちばん良い編成を返す（数は評価器の覚えの有無に依らない）
import type { BurstStep } from '@nikke/core';

/** 枠の順のニケ（空きは null） */
export type Members = readonly (number | null)[];

/** 計算できない編成の値（どの編成よりも小さい） */
export const UNCOMPUTABLE = -Infinity;

/** 値を求める編成の数の上限 */
export const SEARCH_LIMIT = 8000;
/** 1 回の座標降下の周の上限 */
export const DESCENT_MAX_ROUNDS = 8;
/** 席の並びから座標降下に戻る回数の上限 */
export const SEAT_MAX_RETURNS = 3;

const STEPS = ['Step1', 'Step2', 'Step3'] as const satisfies readonly BurstStep[];

export function membersKey(members: Members): string {
  return members.map((id) => id ?? '').join(',');
}

/** membersKey の逆 */
export function membersOfKey(key: string): Members {
  return key.split(',').map((id) => (id === '' ? null : Number(id)));
}

/**
 * batch の編成の値（batch の順）。計算できない編成は UNCOMPUTABLE。1 件の値が決まるたびに settled を呼ぶ。
 * 止められたら null（それまでに決まった値は捨てる）
 */
export type Evaluate = (batch: readonly Members[], settled: () => void) => Promise<readonly number[] | null>;

/** どこまで進んだか。pass: 何回目の座標降下か（席の並びから戻るたびに増える）。round: その中の何周目か。slot: 入れ替えている枠 */
export type SearchPhase =
  { kind: 'start' } | { kind: 'descent'; pass: number; round: number; slot: number } | { kind: 'seats'; pass: number };

export type SearchProgress = {
  phase: SearchPhase;
  /** 値を求めた編成の数 */
  evaluated: number;
  /** その時点のいちばん良い編成の値（出発点の値を求める前は null） */
  bestTotal: number | null;
  /** いまの編成の値（求める前は null） */
  currentTotal: number | null;
};

/** settled: 良くなる入れ替えも並べ方も無くなった。limit: 値を求めた編成の数が上限に届いた。stopped: 止められた */
export type SearchEnd = 'settled' | 'limit' | 'stopped';

export type SearchResult = {
  /** 探索が着いた編成と、その値 */
  members: Members;
  total: number;
  /** いまの編成の値 */
  currentTotal: number;
  evaluated: number;
  end: SearchEnd;
};

export type SearchSetup = {
  /** いまの編成 */
  current: Members;
  /** 候補のニケ（いまの編成のニケを含む。この順に試し、同じ値なら先のものを採る） */
  pool: readonly number[];
  /** 操作キャラの枠（1 人だけの編成で、ニケを置く枠） */
  controlledSlot: number;
  /** キャラの基本の段 */
  stepOf: (id: number) => BurstStep;
  /** フルバーストが起きるか（計算と同じ判定） */
  canFullBurst: (members: Members) => boolean;
  evaluate: Evaluate;
  limit?: number;
  onProgress?: (progress: SearchProgress) => void;
};

/** a が b より前に来るか（値の大きい順。同じ値は元の順のまま） */
function byValueDesc(value: (id: number) => number): (a: number, b: number) => number {
  return (a, b) => (value(b) > value(a) ? 1 : value(b) < value(a) ? -1 : 0);
}

/**
 * 空きの枠を埋めた編成（設計書 2.3 節の 2）。編成に無い段（I・II・III の順）を、その段で 1 人だけの値（solo）がいちばん大きい候補で
 * 先に埋め、残りは III の値の大きい順、III が尽きたら段を問わず値の大きい順。全段階のニケは使わない。候補が尽きたら空きのまま
 */
export function filledMembers(
  members: Members,
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number) => number,
): Members {
  const out = [...members];
  const ranked = pool.filter((id) => !out.includes(id) && stepOf(id) !== 'AllStep').sort(byValueDesc(solo));
  /** match に合ういちばん値の大きい候補を、先頭の空きに置く。置けたか */
  const place = (match: (id: number) => boolean): boolean => {
    const slot = out.indexOf(null);
    const at = ranked.findIndex(match);
    if (slot < 0 || at < 0) return false;
    out[slot] = ranked.splice(at, 1)[0]!;
    return true;
  };
  for (const step of STEPS) {
    if (!out.some((id) => id !== null && stepOf(id) === step)) place((id) => stepOf(id) === step);
  }
  while (place((id) => stepOf(id) === 'Step3'));
  while (place(() => true));
  return out;
}

/**
 * 足りない段を補った編成（設計書 2.3 節の 3）。5 人そろっていてフルバーストが起きないとき、編成に無い段ごとに、その段で 1 人だけの値が
 * いちばん大きい候補を入れる。入れる枠は、同じ段のニケが 2 人以上いる段の中で、1 人だけの値がいちばん小さいニケの枠。
 * 補う候補がいない・補っても起きないときは、そこまでの編成を返す
 */
export function compensatedMembers(
  members: Members,
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number) => number,
  canFullBurst: (members: Members) => boolean,
): Members {
  if (members.includes(null) || canFullBurst(members)) return members;
  let result = members.filter((id) => id !== null);
  for (const step of STEPS) {
    if (result.some((id) => stepOf(id) === step)) continue;
    const add = pool.filter((id) => !result.includes(id) && stepOf(id) === step).sort(byValueDesc(solo))[0];
    if (add === undefined) continue;
    const crowded = result.filter((id) => result.filter((o) => stepOf(o) === stepOf(id)).length >= 2);
    if (crowded.length === 0) continue;
    const weakest = crowded.reduce((low, id) => (solo(id) < solo(low) ? id : low));
    result = result.map((id) => (id === weakest ? add : id));
    if (canFullBurst(result)) break;
  }
  return result;
}

/** members の並べ方の全部（同じ並びは 1 つ。members 自身を含む） */
export function seatings(members: Members): Members[] {
  const seen = new Set<string>();
  const out: Members[] = [];
  const walk = (placed: (number | null)[], rest: (number | null)[]) => {
    if (rest.length === 0) {
      const key = membersKey(placed);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(placed.slice());
      }
      return;
    }
    rest.forEach((id, i) => {
      // 空きどうしは入れ替えても同じ並びなので、先頭の空きだけを置く
      if (id === null && rest.indexOf(null) !== i) return;
      walk([...placed, id], [...rest.slice(0, i), ...rest.slice(i + 1)]);
    });
  };
  walk([], [...members]);
  return out;
}

/** 探索を途中で終える合図（上限・止められた）。searchParty の中だけで投げて受ける */
const HALT = Symbol('halt');

export async function searchParty(setup: SearchSetup): Promise<SearchResult> {
  const { current, pool, controlledSlot, stepOf, canFullBurst, evaluate } = setup;
  const limit = setup.limit ?? SEARCH_LIMIT;
  /** 求めた値（並びの鍵 → 値） */
  const values = new Map<string, number>();
  /** 求めている途中の batch で、値が決まった件の数 */
  let settling = 0;
  let phase: SearchPhase = { kind: 'start' };
  let best: Members = current;
  let bestTotal: number | null = null;
  let currentTotal: number | null = null;
  let end: SearchEnd | null = null;

  const report = () => setup.onProgress?.({ phase, evaluated: values.size + settling, bestTotal, currentTotal });

  /**
   * batch の編成のうち値のあるもの（batch の順）。まだ求めていない並びを求める。上限を超える分は求めず、end を limit にする。
   * 止められたら end を stopped にして、何も返さない
   */
  const measure = async (batch: readonly Members[]): Promise<{ members: Members; total: number }[]> => {
    const fresh = new Map<string, Members>();
    for (const members of batch) {
      const key = membersKey(members);
      if (!values.has(key) && !fresh.has(key)) fresh.set(key, members);
    }
    const asked = [...fresh].slice(0, Math.max(0, limit - values.size));
    if (asked.length > 0) {
      const totals = await evaluate(
        asked.map(([, members]) => members),
        () => {
          settling++;
          report();
        },
      );
      settling = 0;
      if (totals === null) {
        end = 'stopped';
        return [];
      }
      asked.forEach(([key], i) => values.set(key, totals[i]!));
    }
    if (asked.length < fresh.size) end = 'limit';
    return batch.flatMap((members) => {
      const total = values.get(membersKey(members));
      return total === undefined ? [] : [{ members, total }];
    });
  };

  /** 終える合図が出ていたら、探索を抜ける */
  const haltIfEnded = () => {
    report();
    if (end !== null) throw HALT;
  };

  /** batch の中のいちばん大きい値が今より大きければ、その編成に替える。替えたか */
  const improve = async (batch: readonly Members[]): Promise<boolean> => {
    let top: { members: Members; total: number } | null = null;
    for (const m of await measure(batch)) {
      if (m.total > (bestTotal ?? UNCOMPUTABLE) && (top === null || m.total > top.total)) top = m;
    }
    if (top !== null) {
      best = top.members;
      bestTotal = top.total;
    }
    haltIfEnded();
    return top !== null;
  };

  /**
   * フルバーストが起きる編成だけにする。1 つも無く、その時点のいちばん良い編成でも起きないときは、絞らない（起きない編成どうしを値で比べる）。
   * いちばん良い編成で起きているなら、起きない編成は計算しない（起きる編成を、起きない編成に替えない）
   */
  const fullBurstOnly = (batch: readonly Members[]): readonly Members[] => {
    const kept = batch.filter(canFullBurst);
    return kept.length === 0 && !canFullBurst(best) ? batch : kept;
  };

  /** 出発点（設計書 2.3 節）。空きがあるか、フルバーストが起きないときだけ、1 人だけの編成の値を求める */
  const startingMembers = async (): Promise<Members> => {
    const inTeam = current.filter((id) => id !== null);
    const outside = pool.filter((id) => !inTeam.includes(id));
    const needed = outside.length > 0 && (current.includes(null) || !canFullBurst(current));
    if (!needed) return current;
    const ids = [...inTeam, ...outside];
    const soloOf = (id: number): Members => current.map((_, i) => (i === controlledSlot ? id : null));
    const measured = await measure(ids.map(soloOf));
    haltIfEnded();
    const totals = new Map(measured.map((m) => [m.members[controlledSlot]!, m.total]));
    const solo = (id: number) => totals.get(id) ?? UNCOMPUTABLE;
    return compensatedMembers(filledMembers(current, pool, stepOf, solo), pool, stepOf, solo, canFullBurst);
  };

  try {
    report();
    const start = await startingMembers();
    const firsts = await measure([current, start]);
    currentTotal = firsts.find((m) => m.members === current)?.total ?? null;
    const startTotal = values.get(membersKey(start));
    if (startTotal !== undefined) {
      best = start;
      bestTotal = startTotal;
    }
    haltIfEnded();

    for (let pass = 1; ; pass++) {
      for (let round = 1; round <= DESCENT_MAX_ROUNDS; round++) {
        let changed = false;
        for (let slot = 0; slot < best.length; slot++) {
          phase = { kind: 'descent', pass, round, slot };
          report();
          const base = best;
          const batch = pool
            .filter((id) => !base.includes(id))
            .map((id) => base.map((member, i) => (i === slot ? id : member)));
          if (await improve(fullBurstOnly(batch))) changed = true;
        }
        if (!changed) break;
      }
      phase = { kind: 'seats', pass };
      report();
      const improved = await improve(fullBurstOnly(seatings(best)));
      if (!improved || pass > SEAT_MAX_RETURNS) break;
    }
    end = 'settled';
  } catch (e) {
    if (e !== HALT) throw e;
  }
  return {
    members: best,
    total: bestTotal ?? UNCOMPUTABLE,
    currentTotal: currentTotal ?? UNCOMPUTABLE,
    evaluated: values.size,
    end: end ?? 'settled',
  };
}
