// 選び直し（select.ts）: 小さい例で総当たりと同じ答えになること・初めの答え（floor）より大きい組だけを返すこと・
// たどる数の上限に届いたとき・k 個そろわない材料・敵の組
import { describe, expect, it } from 'vitest';
import { selectBest, type SelectRequest } from './select.ts';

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

describe('with enemy groups (plan/design-optimal-party-build-stage4.md 2.4 節)', () => {
  type GroupTeam = Team & { group: number };

  /** 敵の組の順・値の大きい順に並べた入力 */
  function groupRequestOf(teams: readonly GroupTeam[], counts: readonly number[]) {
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
    });
    return { request, sorted };
  }

  /** 敵の組ごとに counts 個ずつ、重ならない組の合計の最大（総当たり） */
  function bruteForceGroups(teams: readonly GroupTeam[], counts: readonly number[]): number {
    const walk = (from: number, left: readonly number[], used: ReadonlySet<number>): number => {
      if (left.every((n) => n === 0)) return 0;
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
      const { request, sorted } = groupRequestOf(teams, counts);
      const answer = selectBest(request);
      const expected = bruteForceGroups(teams, counts);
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
    }
  });

  it('answers nothing when a group has fewer teams than it needs', () => {
    const teams = [
      { ids: [1, 2], total: 10, group: 0 },
      { ids: [3, 4], total: 8, group: 0 },
    ];
    expect(selectBest(groupRequestOf(teams, [1, 1]).request).chosen).toBeNull();
  });
});
