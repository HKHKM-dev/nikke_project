// 1 つの編成を組み直す探索（最適編成計算の「この編成を組み直す」。plan/design-optimal-party-build-stage1.md 2.3・2.4 節）。
// いまの編成から出発点を作り（空きの枠を埋め、フルバーストが起きなければ足りない段を補う）、そこから良くなる所まで進める
// （improveTeam: 座標降下と、席の並び）。出発点の値がいまの編成より小さいときは、いまの編成からも進めて、大きいほうを採る。
// improveTeam と、値を求める口（Measurer）は、全部の編成を組む探索（buildSearch.ts）も使う。
// 値を求めるのは評価器（evaluate）で、ここは React も Worker も知らない。同じ並びは 1 回だけ求め、求めた並びの数が上限に届いたら、
// そこまでのいちばん良い編成を返す（数は評価器の覚えの有無に依らない）
import { BURST_STEP_KEYS, type BurstStep } from '@nikke/core';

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

export function membersKey(members: Members): string {
  return members.map((id) => id ?? '').join(',');
}

/** 並びに依らない、顔ぶれの鍵（空きは数えない） */
export function crewKey(members: Members): string {
  return members
    .filter((id) => id !== null)
    .sort((a, b) => a - b)
    .join(',');
}

/** membersKey の逆 */
export function membersOfKey(key: string): Members {
  return key.split(',').map((id) => (id === '' ? null : Number(id)));
}

/**
 * batch の編成の値（batch の順）。計算できない編成は UNCOMPUTABLE。1 件の値が決まるたびに settled を呼ぶ。
 * 止められたら null（それまでに決まった値は捨てる）。target: 値を求める相手の番号（敵の組。無ければ 0）
 */
export type Evaluate = (
  batch: readonly Members[],
  settled: () => void,
  target?: number,
) => Promise<readonly number[] | null>;

/**
 * どこまで進んだか。pass: 何回目の座標降下か（席の並びから戻るたびに増える）。round: その中の何周目か。slot: 入れ替えている枠。
 * second: いまの編成からの 2 回目の探索
 */
export type SearchPhase =
  | { kind: 'start' }
  | { kind: 'descent'; pass: number; round: number; slot: number; second?: boolean }
  | { kind: 'seats'; pass: number; second?: boolean };

export type SearchProgress = {
  /** 段が変わるまでは、同じもの（===）を渡す */
  phase: SearchPhase;
  /** 値を求めた編成の数 */
  evaluated: number;
  /** その時点のいちばん良い編成の値（出発点の値を求める前と、計算できないときは UNCOMPUTABLE） */
  bestTotal: number;
  /** いまの編成の値（求める前と、計算できないときは UNCOMPUTABLE） */
  currentTotal: number;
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
  /** 出発点の土台（いまの編成の、候補から除くニケの枠を空きにしたもの）。無ければ、いまの編成 */
  base?: Members;
  /** 候補のニケ（いまの編成のニケを含む。この順に試し、同じ値なら先のものを採る） */
  pool: readonly number[];
  /** 固定するニケ（いまの編成にいる。編成から出さない。席の並びには入る。候補に無くてもよい） */
  locked?: ReadonlySet<number>;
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

/** 空の編成か */
export function isEmptyTeam(members: Members): boolean {
  return members.every((id) => id === null);
}

/** ニケ 1 人だけの編成（size 枠の、枠 slot に置く） */
export function soloMembers(size: number, slot: number, id: number): Members {
  return Array.from({ length: size }, (_, i) => (i === slot ? id : null));
}

/** 画面に出す値（空・計算できない編成は null） */
export function finiteTotal(total: number): number | null {
  return Number.isFinite(total) ? total : null;
}

/** ニケのいない集合 */
export const NO_NIKKES: ReadonlySet<number> = new Set();

/** a が b より前に来るか（値の大きい順。同じ値は元の順のまま） */
export function byValueDesc(value: (id: number) => number): (a: number, b: number) => number {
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
  for (const step of BURST_STEP_KEYS) {
    if (!out.some((id) => id !== null && stepOf(id) === step)) place((id) => stepOf(id) === step);
  }
  while (place((id) => stepOf(id) === 'Step3'));
  while (place(() => true));
  return out;
}

/**
 * 足りない段を補った編成（設計書 2.3 節の 3）。5 人そろっていてフルバーストが起きないとき、編成に無い段ごとに、その段で 1 人だけの値が
 * いちばん大きい候補を入れる。入れる枠は、同じ段のニケが 2 人以上いる段の中で、1 人だけの値がいちばん小さいニケの枠
 * （locked のニケの枠には入れない）。補う候補がいない・補っても起きないときは、そこまでの編成を返す
 */
export function compensatedMembers(
  members: Members,
  pool: readonly number[],
  stepOf: (id: number) => BurstStep,
  solo: (id: number) => number,
  canFullBurst: (members: Members) => boolean,
  locked: ReadonlySet<number> = NO_NIKKES,
): Members {
  if (members.includes(null) || canFullBurst(members)) return members;
  let result = members.filter((id) => id !== null);
  for (const step of BURST_STEP_KEYS) {
    if (result.some((id) => stepOf(id) === step)) continue;
    const add = pool.filter((id) => !result.includes(id) && stepOf(id) === step).sort(byValueDesc(solo))[0];
    if (add === undefined) continue;
    const crowded = result.filter(
      (id) => !locked.has(id) && result.filter((o) => stepOf(o) === stepOf(id)).length >= 2,
    );
    if (crowded.length === 0) continue;
    const weakest = crowded.reduce((low, id) => (solo(id) < solo(low) ? id : low));
    result = result.map((id) => (id === weakest ? add : id));
    if (canFullBurst(result)) break;
  }
  return result;
}

/** items の並べ方の全部（同じ並びは 1 つ。初めは、items のまま） */
export function distinctOrders<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  const walk = (placed: T[], rest: T[]) => {
    if (rest.length === 0) {
      out.push(placed);
      return;
    }
    rest.forEach((item, i) => {
      // 同じものどうしは入れ替えても同じ並びなので、先頭のものだけを置く（同じ並びを 2 回作らない）
      if (rest.indexOf(item) !== i) return;
      walk([...placed, item], [...rest.slice(0, i), ...rest.slice(i + 1)]);
    });
  };
  walk([], [...items]);
  return out;
}

/** members の並べ方の全部（同じ並びは 1 つ。members 自身を含む）。members のニケは重ならない */
export function seatings(members: Members): Members[] {
  return distinctOrders(members);
}

/**
 * 枠 slot に id を置いた並びと、同じ段（stepOf）のニケの中で id の位置を変えた並び（並び順を試す入れ替え。
 * plan/design-optimal-party-build-stage2b.md 3.3 節）。先頭は、そのまま置いた並び以外のこともある。
 * stepOf が無い・id が空きなら、そのまま置いた並びだけ
 */
export function reorderedMembers(
  base: Members,
  slot: number,
  id: number | null,
  stepOf?: (id: number) => BurstStep,
): Members[] {
  const placed = base.map((member, i) => (i === slot ? id : member));
  if (id === null || stepOf === undefined) return [placed];
  const step = stepOf(id);
  const same = placed.flatMap((member, i) => (member !== null && stepOf(member) === step ? [i] : []));
  if (same.length <= 1) return [placed];
  const others = same.filter((i) => i !== slot).map((i) => placed[i]!);
  return same.map((_, at) => {
    const order = [...others.slice(0, at), id, ...others.slice(at)];
    const out = [...placed];
    same.forEach((i, n) => (out[i] = order[n]!));
    return out;
  });
}

/** 並びと、その値 */
export type Scored = { members: Members; total: number };

/**
 * 値を求める口。同じ並びは 1 回だけ求め、求めた並びの数が上限に届いたら、その先は求めずに end を limit にする。
 * 止められたら end を stopped にする。end が付いた後は、呼ぶ側が探索を終える（上限の後にも求めるものがあるときは、lift で続ける）。
 * group: 値を求める相手の番号（敵の組。全部の編成を組む探索が使う）。値は、相手ごとに持ち、数は、相手の全部を合わせて数える
 */
export class Measurer {
  /** 値を求める並びの数の上限 */
  #limit: number;
  #end: Exclude<SearchEnd, 'settled'> | null = null;
  /** lift の前に、上限に届いていた */
  #limited = false;
  readonly #evaluate: Evaluate;
  readonly #onSettled: () => void;
  /** 求めた値（相手と並びの鍵 → 値） */
  readonly #values = new Map<string, number>();
  /** 求めている途中の batch で、値が決まった件の数 */
  #settling = 0;

  /** onSettled: 1 件の値が決まるたびに呼ぶ */
  constructor(evaluate: Evaluate, limit: number, onSettled: () => void) {
    this.#evaluate = evaluate;
    this.#limit = limit;
    this.#onSettled = onSettled;
  }

  /** limit: 上限に届いた。stopped: 止められた。どちらでもなければ null */
  get end(): Exclude<SearchEnd, 'settled'> | null {
    return this.#end;
  }

  /** 探索の終わり方（lift の前に上限に届いていたら、その後に全部求められても limit） */
  get outcome(): SearchEnd {
    return this.#end === 'stopped' ? 'stopped' : this.#limited || this.#end === 'limit' ? 'limit' : 'settled';
  }

  /** 止められたことにする（値を求めない所で止められたとき。選び直しの間など） */
  stop() {
    this.#end = 'stopped';
  }

  /** 上限を外して続ける（止められた後は続けない） */
  lift() {
    if (this.#end === 'limit') {
      this.#limited = true;
      this.#end = null;
    }
    this.#limit = Infinity;
  }

  /** 値を求めた並びの数（求めている途中の分を含む） */
  get evaluated(): number {
    return this.#values.size + this.#settling;
  }

  static #key(members: Members, group: number): string {
    return `${group}|${membersKey(members)}`;
  }

  has(members: Members, group = 0): boolean {
    return this.#values.has(Measurer.#key(members, group));
  }

  /** 求めた値（求めていない・計算できない並びは UNCOMPUTABLE） */
  valueOf(members: Members, group = 0): number {
    return this.#values.get(Measurer.#key(members, group)) ?? UNCOMPUTABLE;
  }

  /** batch の並びのうち値のあるもの（batch の順）。まだ求めていない並びを求める。上限を超える分は求めない */
  async measure(batch: readonly Members[], group = 0): Promise<Scored[]> {
    const fresh = new Map<string, Members>();
    for (const members of batch) {
      const key = Measurer.#key(members, group);
      if (!this.#values.has(key) && !fresh.has(key)) fresh.set(key, members);
    }
    const asked = [...fresh].slice(0, Math.max(0, this.#limit - this.#values.size));
    if (asked.length > 0) {
      const totals = await this.#evaluate(
        asked.map(([, members]) => members),
        () => {
          this.#settling++;
          this.#onSettled();
        },
        group,
      );
      this.#settling = 0;
      if (totals === null) {
        this.#end = 'stopped';
        return [];
      }
      asked.forEach(([key], i) => this.#values.set(key, totals[i]!));
    }
    if (asked.length < fresh.size) this.#end = 'limit';
    return batch.flatMap((members) => {
      const total = this.#values.get(Measurer.#key(members, group));
      return total === undefined ? [] : [{ members, total }];
    });
  }
}

export type ImproveSetup = {
  measurer: Measurer;
  /** 値を求める相手の番号（敵の組。無ければ 0） */
  group?: number;
  /** 候補のニケ（この順に試し、同じ値なら先のものを採る。編成にいるニケは飛ばす） */
  pool: readonly number[];
  /**
   * 入れ替えないニケ（その枠は候補に替えない。席の並びには入る）。席の並びで枠が動くので、枠の番号でなく、ニケで持つ
   * （plan/design-optimal-party-build-stage2b.md 2.4 節）
   */
  locked?: ReadonlySet<number>;
  canFullBurst: (members: Members) => boolean;
  /**
   * 足切り: 2 周目からは、1 周目の枠ごとの上位 prune 人を合わせた候補だけを試す（席の並びの後の周も同じ候補。
   * plan/design-optimal-party-build-stage2.md 2.4 節）。無ければ絞らない
   */
  prune?: number;
  /**
   * 並び順を試す: 候補を枠に置くときに、同じ段（この関数が返す段）のニケの中での位置を変えた並びも計算し、値のいちばん大きい並びを採る
   * （reorderedMembers）。無ければ試さない
   */
  reorder?: (id: number) => BurstStep;
  /** 段が変わるたびに呼ぶ（その時点の編成を添える） */
  onStep?: (phase: Exclude<SearchPhase, { kind: 'start' }>, best: Scored) => void;
};

/**
 * start から、良くなる所まで進めた編成。枠を 1 つずつ候補に入れ替えていちばん大きい値を採り（座標降下）、どの枠も替わらなくなったら、
 * その 5 人の並べ方を全部試し、良くなれば座標降下に戻る。替えるのは値が今より大きいときだけ。フルバーストが起きる編成だけを計算する
 * （その時点の編成でも、試す編成のどれでも起きないときは絞らない）。measurer に end が付いたら、そこまでの編成を返す
 */
export async function improveTeam(start: Scored, setup: ImproveSetup): Promise<Scored> {
  const { measurer, pool, canFullBurst, prune, reorder } = setup;
  const locked = setup.locked ?? NO_NIKKES;
  let best = start;
  /** 足切りで残した候補（1 周目が済むまでは null） */
  let kept: ReadonlySet<number> | null = null;
  const tops: number[] = [];

  /**
   * フルバーストが起きる編成だけにする。1 つも無く、その時点の編成でも起きないときは、絞らない（起きない編成どうしを値で比べる）。
   * その時点の編成で起きているなら、起きない編成は計算しない（起きる編成を、起きない編成に替えない）
   */
  const fullBurstOnly = (batch: readonly Members[]): readonly Members[] => {
    const fb = batch.filter(canFullBurst);
    return fb.length === 0 && !canFullBurst(best.members) ? batch : fb;
  };

  /** batch を求めて、いちばん大きい値が今より大きければ、その編成に替える。求めた値と、替えたかを返す */
  const improve = async (batch: readonly Members[]): Promise<{ measured: Scored[]; improved: boolean }> => {
    const measured = await measurer.measure(fullBurstOnly(batch), setup.group);
    let top: Scored | null = null;
    for (const m of measured) {
      if (m.total > best.total && (top === null || m.total > top.total)) top = m;
    }
    if (top !== null) best = top;
    return { measured, improved: top !== null };
  };

  for (let pass = 1; ; pass++) {
    for (let round = 1; round <= DESCENT_MAX_ROUNDS; round++) {
      let changed = false;
      for (let slot = 0; slot < best.members.length; slot++) {
        const base = best.members;
        const seated = base[slot] ?? null;
        if (seated !== null && locked.has(seated)) continue;
        setup.onStep?.({ kind: 'descent', pass, round, slot }, best);
        const allowed = kept;
        const batch = pool
          .filter((id) => !base.includes(id) && (allowed === null || allowed.has(id)))
          .flatMap((id) => reorderedMembers(base, slot, id, reorder));
        const { measured, improved } = await improve(batch);
        if (improved) changed = true;
        if (measurer.end !== null) return best;
        if (prune !== undefined && kept === null) {
          // 候補ごとの、試した並びのいちばん大きい値で、順位を付ける（置いた候補は、並びのうち、元の編成にいないニケ）
          const top = new Map<number, number>();
          for (const m of measured) {
            const id = m.members.find((member) => member !== null && !base.includes(member))!;
            if (m.total > (top.get(id) ?? -Infinity)) top.set(id, m.total);
          }
          const ranked = [...top].sort((a, b) => b[1] - a[1]).slice(0, prune);
          for (const [id] of ranked) tops.push(id);
        }
      }
      if (prune !== undefined && kept === null) kept = new Set(tops);
      if (!changed) break;
    }
    setup.onStep?.({ kind: 'seats', pass }, best);
    const { improved } = await improve(seatings(best.members));
    if (measurer.end !== null || !improved || pass > SEAT_MAX_RETURNS) return best;
  }
}

export async function searchParty(setup: SearchSetup): Promise<SearchResult> {
  const { current, pool, controlledSlot, stepOf, canFullBurst, locked } = setup;
  const base = setup.base ?? current;
  /** いまの編成の枠を空きにして始める（いまの編成に、候補でないニケがいる） */
  const vacated = base.some((id, i) => id !== current[i]);
  let phase: SearchPhase = { kind: 'start' };
  /** その時点のいちばん良い編成（進み具合に出す。走りごとの「いまの位置」は improveTeam が持つ） */
  let best: Scored = { members: current, total: UNCOMPUTABLE };
  let currentTotal = UNCOMPUTABLE;
  const report = () =>
    setup.onProgress?.({ phase, evaluated: measurer.evaluated, bestTotal: best.total, currentTotal });
  const measurer = new Measurer(setup.evaluate, setup.limit ?? SEARCH_LIMIT, report);

  /** from から良くなる所まで進める。second: いまの編成からの 2 回目の探索 */
  const improveFrom = async (from: Scored, second: boolean): Promise<void> => {
    const result = await improveTeam(from, {
      measurer,
      pool,
      locked,
      canFullBurst,
      onStep: (step, at) => {
        phase = second ? { ...step, second } : step;
        if (at.total > best.total) best = at;
        report();
      },
    });
    if (result.total > best.total) best = result;
    report();
  };

  /** 出発点（設計書 2.3 節）。空きがあるか、フルバーストが起きないときだけ、1 人だけの編成の値を求める */
  const startingMembers = async (): Promise<Members> => {
    const inTeam = base.filter((id) => id !== null);
    const outside = pool.filter((id) => !inTeam.includes(id));
    const needed = outside.length > 0 && (base.includes(null) || !canFullBurst(base));
    if (!needed) return base;
    const soloOf = (id: number) => soloMembers(base.length, controlledSlot, id);
    await measurer.measure([...inTeam, ...outside].map(soloOf));
    if (measurer.end !== null) return base;
    const solo = (id: number) => measurer.valueOf(soloOf(id));
    return compensatedMembers(filledMembers(base, pool, stepOf, solo), pool, stepOf, solo, canFullBurst, locked);
  };

  report();
  const start = await startingMembers();
  await measurer.measure([current, start]);
  currentTotal = measurer.valueOf(current);
  // 止められて出発点の値が無いときは、いまの編成のまま終える
  if (measurer.has(start)) best = { members: start, total: measurer.valueOf(start) };
  report();
  if (measurer.end === null) {
    const startTotal = best.total;
    await improveFrom(best, false);
    // 出発点の値がいまの編成より小さいときは、いまの編成からも探す（plan/design-optimal-party-build-stage2.md 2.7 節）。
    // いまの編成に候補でないニケがいて、その枠を空きにして始めたときは、探さない
    if (measurer.end === null && !vacated && startTotal < currentTotal) {
      await improveFrom({ members: current, total: currentTotal }, true);
    }
  }
  return {
    members: best.members,
    total: best.total,
    currentTotal,
    evaluated: measurer.evaluated,
    end: measurer.outcome,
  };
}
