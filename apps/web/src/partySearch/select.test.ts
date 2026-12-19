// 選び直し（select.ts）: 小さい例で総当たりと同じ答えになること・初めの答え（floor）より大きい組だけを返すこと・
// たどる数の上限に届いたとき・k 個そろわない材料・必ず入れるニケ（required）のある組。上位の組を集める走り（selectTop）も、総当たりと比べる
import { describe, expect, it } from 'vitest';
import { selectBest, selectTop, type SelectRequest } from './select.ts';

type Team = { ids: number[]; total: number };

function requestOf(teams: readonly Team[], k: number, extra: Partial<SelectRequest> = {}): SelectRequest {
  const sorted = [...teams].sort((a, b) => b.total - a.total);
  return {
    ids: Int32Array.from(sorted.flatMap((t) => t.ids)),
    totals: Float64Array.from(sorted.map((t) => t.total)),
    size: sorted[0]?.ids.length ?? 0,
    k,
    floor: 0,
    nodeLimit: 1_000_000,
    ...extra,
  };
}

/** 重ならない k 個の合計の最大（総当たり。組めなければ -Infinity） */
function bruteForce(teams: readonly Team[], k: number): number {
  const walk = (from: number, left: number, used: ReadonlySet<number>): number => {
    if (left === 0) return 0;
    let best = -Infinity;
    for (let i = from; i < teams.length; i++) {
      const team = teams[i]!;
      if (team.ids.some((id) => used.has(id))) continue;
      best = Math.max(best, team.total + walk(i + 1, left - 1, new Set([...used, ...team.ids])));
    }
    return best;
  };
  return walk(0, k, new Set());
}

/** required の全員を含む、重ならない k 個の合計の最大（総当たり。組めなければ -Infinity） */
function bruteForceRequired(teams: readonly Team[], k: number, required: readonly number[]): number {
  const walk = (from: number, left: number, used: ReadonlySet<number>): number => {
    if (left === 0) return required.every((id) => used.has(id)) ? 0 : -Infinity;
    let best = -Infinity;
    for (let i = from; i < teams.length; i++) {
      const team = teams[i]!;
      if (team.ids.some((id) => used.has(id))) continue;
      best = Math.max(best, team.total + walk(i + 1, left - 1, new Set([...used, ...team.ids])));
    }
    return best;
  };
  return walk(0, k, new Set());
}

/** 種から決まる乱数（0 以上 1 未満） */
function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** people 人から size 人ずつの編成を count 個（値は 1〜1000 の整数） */
function randomTeams(random: () => number, people: number, size: number, count: number): Team[] {
  return Array.from({ length: count }, () => {
    const ids = new Set<number>();
    while (ids.size < size) ids.add(Math.floor(random() * people));
    return { ids: [...ids], total: 1 + Math.floor(random() * 1000) };
  });
}

function totalOf(request: SelectRequest, chosen: readonly number[]): number {
  return chosen.reduce((sum, i) => sum + request.totals[i]!, 0);
}

describe('selectBest', () => {
  it('picks the disjoint teams with the largest sum (the same as trying every set)', () => {
    const random = randomOf(7);
    for (let round = 0; round < 60; round++) {
      const k = 2 + (round % 3);
      const teams = randomTeams(random, 12 + (round % 5), 3, 14);
      const request = requestOf(teams, k);
      const answer = selectBest(request);
      const expected = bruteForce(teams, k);
      expect(answer.complete).toBe(true);
      if (expected === -Infinity) {
        expect(answer.chosen).toBeNull();
        continue;
      }
      const chosen = answer.chosen!;
      expect(chosen).toHaveLength(k);
      expect(totalOf(request, chosen)).toBe(expected);
      // 選んだ編成は重ならない
      const ids = chosen.flatMap((i) => [...request.ids.slice(i * request.size, (i + 1) * request.size)]);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('answers only a set larger than the floor', () => {
    const teams = [
      { ids: [1, 2], total: 10 },
      { ids: [3, 4], total: 8 },
      { ids: [1, 3], total: 9 },
    ];
    expect(selectBest(requestOf(teams, 2, { floor: 17 })).chosen).toEqual([0, 2]);
    // 同じ合計では替えない
    expect(selectBest(requestOf(teams, 2, { floor: 18 })).chosen).toBeNull();
    expect(selectBest(requestOf(teams, 2, { floor: 30 })).chosen).toBeNull();
  });

  it('returns the best set so far when it reaches the limit of the nodes', () => {
    const teams = randomTeams(randomOf(3), 40, 5, 200);
    const full = selectBest(requestOf(teams, 4));
    expect(full.complete).toBe(true);
    expect(full.nodes).toBeGreaterThan(4);
    const cut = selectBest(requestOf(teams, 4, { nodeLimit: full.nodes - 1 }));
    expect(cut.complete).toBe(false);
    expect(cut.nodes).toBe(full.nodes);
    const request = requestOf(teams, 4);
    if (cut.chosen !== null) expect(totalOf(request, cut.chosen)).toBeLessThanOrEqual(totalOf(request, full.chosen!));
    // 初めの答えより大きい組が見つかる前に上限に届いたら、何も返さない（呼ぶ側は、初めの答えを使う）
    expect(selectBest(requestOf(teams, 4, { nodeLimit: 1 })).chosen).toBeNull();
  });

  describe('with required members (plan/design-optimal-party-build-stage2b.md 2.4 節)', () => {
    it('picks the best set that has every required member (the same as trying every set)', () => {
      const random = randomOf(11);
      for (let round = 0; round < 400; round++) {
        const k = 2 + (round % 3);
        const people = 12 + (round % 5);
        const teams = randomTeams(random, people, 3, 14);
        // 1〜4 人（同じ編成にいることも、どの編成にもいないこともある）
        const required = Array.from({ length: 1 + (round % 4) }, () => Math.floor(random() * people));
        const request = requestOf(teams, k, { required: Int32Array.from(required) });
        const answer = selectBest(request);
        const expected = bruteForceRequired(teams, k, required);
        expect(answer.complete).toBe(true);
        if (expected === -Infinity) {
          expect(answer.chosen).toBeNull();
          continue;
        }
        const chosen = answer.chosen!;
        expect(chosen).toHaveLength(k);
        expect(totalOf(request, chosen)).toBe(expected);
        const ids = chosen.flatMap((i) => [...request.ids.slice(i * request.size, (i + 1) * request.size)]);
        expect(new Set(ids).size).toBe(ids.length);
        expect(required.every((id) => ids.includes(id))).toBe(true);
      }
    });

    it('takes the team of a required member though its total is small', () => {
      // 9 を含む編成は値がいちばん小さい。残りの 1 つは、それより前の編成から選ぶ
      const teams = [
        { ids: [1, 2], total: 100 },
        { ids: [3, 4], total: 90 },
        { ids: [9, 5], total: 10 },
      ];
      const answer = selectBest(requestOf(teams, 2, { required: Int32Array.from([9]) }));
      expect([...answer.chosen!].sort()).toEqual([0, 2]);
      // 必ず入れるニケが無ければ、値の大きい 2 つ
      expect(selectBest(requestOf(teams, 2)).chosen).toEqual([0, 1]);
    });

    it('answers nothing when no set has every required member', () => {
      const teams = [
        { ids: [1, 2], total: 10 },
        { ids: [3, 4], total: 9 },
        { ids: [1, 5], total: 8 },
        { ids: [2, 6], total: 7 },
      ];
      // 7 は、どの編成にもいない
      expect(selectBest(requestOf(teams, 2, { required: Int32Array.from([7]) }))).toMatchObject({ chosen: null });
      // 5 と 6 の編成は 2 つで組めるが、3 つ目の枠が無い（k = 2 で、3 も要る）
      expect(selectBest(requestOf(teams, 2, { required: Int32Array.from([5, 6, 3]) })).chosen).toBeNull();
      expect([...selectBest(requestOf(teams, 2, { required: Int32Array.from([5, 6]) })).chosen!].sort()).toEqual([
        2, 3,
      ]);
      // 初めの答えより大きい組だけを返す
      expect(selectBest(requestOf(teams, 2, { required: Int32Array.from([5, 6]), floor: 15 })).chosen).toBeNull();
    });

    it('stops at the limit of the nodes', () => {
      const teams = randomTeams(randomOf(5), 40, 5, 200);
      const required = Int32Array.from([teams[150]!.ids[0]!]);
      const full = selectBest(requestOf(teams, 4, { required }));
      expect(full.complete).toBe(true);
      const cut = selectBest(requestOf(teams, 4, { required, nodeLimit: 1 }));
      expect(cut).toMatchObject({ chosen: null, complete: false });
    });

    it('does not walk the sets that cannot have the required members', () => {
      // 値の大きい編成はどれも重ならないが、必ず入れる 2 人（別の編成にいる）は、値の小さい編成にしかいない
      const teams = [
        ...Array.from({ length: 40 }, (_, i) => ({ ids: [100 + 2 * i, 101 + 2 * i], total: 1000 - i })),
        { ids: [1, 2], total: 10 },
        { ids: [3, 4], total: 9 },
      ];
      const answer = selectBest(requestOf(teams, 4, { required: Int32Array.from([1, 3]) }));
      expect(answer.complete).toBe(true);
      expect(answer.chosen).toEqual([0, 1, 40, 41]);
      // 指定を見ない選び方では、値の大きい 4 つの組み合わせ（9 万通りほど）をたどる
      expect(answer.nodes).toBeLessThan(100);
    });
  });

  it('answers nothing when the teams cannot make k disjoint ones', () => {
    const teams = [
      { ids: [1, 2], total: 10 },
      { ids: [2, 3], total: 9 },
    ];
    expect(selectBest(requestOf(teams, 2))).toMatchObject({ chosen: null, complete: true });
    expect(selectBest(requestOf(teams, 3)).chosen).toBeNull();
    expect(selectBest(requestOf([], 2)).chosen).toBeNull();
  });
});

/** 重ならない k 個の組の全部（編成の番号。sorted の順）と、その合計・顔ぶれ。required の全員を含む組だけ */
function everySet(request: SelectRequest, required: readonly number[] = []) {
  const { size, k } = request;
  const n = request.totals.length;
  const idsOf = (i: number) => [...request.ids.slice(i * size, (i + 1) * size)];
  const out: { chosen: number[]; sum: number; crew: string }[] = [];
  const walk = (from: number, chosen: number[], used: ReadonlySet<number>) => {
    if (chosen.length === k) {
      if (!required.every((id) => used.has(id))) return;
      out.push({ chosen, sum: totalOf(request, chosen), crew: [...used].sort((a, b) => a - b).join(',') });
      return;
    }
    for (let i = from; i < n; i++) {
      const ids = idsOf(i);
      if (ids.some((id) => used.has(id))) continue;
      walk(i + 1, [...chosen, i], new Set([...used, ...ids]));
    }
  };
  walk(0, [], new Set());
  return out.sort((a, b) => b.sum - a.sum);
}

describe('selectTop（plan/design-optimal-party-build-stage3.md 2.2 節）', () => {
  it('collects the sets with the largest sums (the same as trying every set)', () => {
    const random = randomOf(11);
    for (let round = 0; round < 40; round++) {
      const k = 2 + (round % 2);
      const teams = randomTeams(random, 11 + (round % 4), 3, 14);
      const required = round % 3 === 0 ? [teams[0]!.ids[0]!] : [];
      const base = requestOf(teams, k, { floor: 1e9, required: Int32Array.from(required) });
      const all = everySet(base, required);
      const count = 1 + (round % 6);
      const answer = selectTop({ ...base, top: { count, byCrew: false } });
      expect(answer.complete).toBe(true);
      // 合計の大きい順に、count 個まで（同じ合計の組の、どれを取るかは決めない）
      expect(answer.found.map((chosen) => totalOf(base, chosen))).toEqual(all.slice(0, count).map((s) => s.sum));
      // 顔ぶれごとに、合計のいちばん大きい 1 つ
      const crews = new Map<string, number>();
      for (const s of all) if (!crews.has(s.crew)) crews.set(s.crew, s.sum);
      const byCrew = selectTop({ ...base, top: { count, byCrew: true } });
      expect(byCrew.found.map((chosen) => totalOf(base, chosen))).toEqual([...crews.values()].slice(0, count));
      const keys = byCrew.found.map((chosen) =>
        chosen
          .flatMap((i) => [...base.ids.slice(i * base.size, (i + 1) * base.size)])
          .sort((a, b) => a - b)
          .join(','),
      );
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('returns what it found when it reaches the limit of the nodes', () => {
    const teams = randomTeams(randomOf(5), 30, 3, 60);
    const answer = selectTop({ ...requestOf(teams, 4, { nodeLimit: 5 }), top: { count: 5, byCrew: false } });
    expect(answer.complete).toBe(false);
    expect(answer.found.length).toBeLessThanOrEqual(5);
  });
});

describe('with enemy groups (plan/design-optimal-party-build-stage4.md 2.4 節)', () => {
  type GroupTeam = Team & { group: number };

  /** 敵の組の順・値の大きい順に並べた入力 */
  function groupRequestOf(teams: readonly GroupTeam[], counts: readonly number[], extra: Partial<SelectRequest> = {}) {
    const sorted = [...teams].sort((a, b) => a.group - b.group || b.total - a.total);
    const request = requestOf([], 0, {
      ids: Int32Array.from(sorted.flatMap((t) => t.ids)),
      totals: Float64Array.from(sorted.map((t) => t.total)),
      size: sorted[0]?.ids.length ?? 0,
      k: counts.reduce((sum, n) => sum + n, 0),
      groups: {
        sizes: Int32Array.from(counts.map((_, g) => sorted.filter((t) => t.group === g).length)),
        counts: Int32Array.from(counts),
      },
      ...extra,
    });
    return { request, sorted };
  }

  /** 敵の組ごとに counts 個ずつ、required の全員を含む、重ならない組の合計の最大（総当たり） */
  function bruteForceGroups(
    teams: readonly GroupTeam[],
    counts: readonly number[],
    required: readonly number[],
  ): number {
    const walk = (from: number, left: readonly number[], used: ReadonlySet<number>): number => {
      if (left.every((n) => n === 0)) return required.every((id) => used.has(id)) ? 0 : -Infinity;
      let best = -Infinity;
      for (let i = from; i < teams.length; i++) {
        const team = teams[i]!;
        if (left[team.group]! === 0 || team.ids.some((id) => used.has(id))) continue;
        const next = left.map((n, g) => (g === team.group ? n - 1 : n));
        best = Math.max(best, team.total + walk(i + 1, next, new Set([...used, ...team.ids])));
      }
      return best;
    };
    return walk(0, counts, new Set());
  }

  const COUNTS = [
    [1, 1],
    [1, 1, 1],
    [2, 1],
    [1, 2],
    [1, 0, 2],
  ];

  it('picks the given number of teams of each group with the largest sum (the same as trying every set)', () => {
    const random = randomOf(23);
    for (let round = 0; round < 400; round++) {
      const counts = COUNTS[round % COUNTS.length]!;
      const people = 10 + (round % 5);
      const teams = randomTeams(random, people, 3, 15).map((t) => ({
        ...t,
        group: Math.floor(random() * counts.length),
      }));
      // 半分の回は、必ず入れるニケを 1〜3 人
      const required =
        round % 2 === 0 ? [] : Array.from({ length: 1 + (round % 3) }, () => Math.floor(random() * people));
      const { request, sorted } = groupRequestOf(teams, counts, { required: Int32Array.from(required) });
      const answer = selectBest(request);
      const expected = bruteForceGroups(teams, counts, required);
      expect(answer.complete).toBe(true);
      if (expected === -Infinity) {
        expect(answer.chosen).toBeNull();
        continue;
      }
      const chosen = answer.chosen!.map((i) => sorted[i]!);
      expect(chosen.reduce((sum, t) => sum + t.total, 0)).toBe(expected);
      expect(counts.map((_, g) => chosen.filter((t) => t.group === g).length)).toEqual(counts);
      const ids = chosen.flatMap((t) => t.ids);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of new Set(required)) expect(ids).toContain(id);
    }
  });

  it('answers nothing when a group has fewer teams than it needs', () => {
    const teams = [
      { ids: [1, 2], total: 10, group: 0 },
      { ids: [3, 4], total: 8, group: 0 },
    ];
    expect(selectBest(groupRequestOf(teams, [1, 1]).request).chosen).toBeNull();
  });

  it('collects the top sets of the groups in the order of the sum', () => {
    const random = randomOf(5);
    const teams = randomTeams(random, 12, 3, 16).map((t, i) => ({ ...t, group: i % 2 }));
    const { request, sorted } = groupRequestOf(teams, [1, 1]);
    const { found, complete } = selectTop({ ...request, top: { count: 5, byCrew: false } });
    expect(complete).toBe(true);
    const sums = found.map((chosen) => chosen.reduce((sum, i) => sum + sorted[i]!.total, 0));
    expect(sums[0]).toBe(bruteForceGroups(teams, [1, 1], []));
    expect(sums).toEqual([...sums].sort((a, b) => b - a));
    for (const chosen of found) expect(chosen.map((i) => sorted[i]!.group).sort()).toEqual([0, 1]);
  });
});
