// 1 つの編成を組み直す探索（search.ts）: 表から値を返す偽の評価器で、出発点（空きの埋め方・足りない段の補い）・座標降下・席の並び・
// フルバーストでの絞りと絞らない場合・同じ値では替えないこと・計算できない編成・打ち切り・止めたとき・いまの編成からの 2 回目の探索・
// 候補から除くニケの枠を空きにした出発点・足切り（improveTeam）・固定するニケ（locked）を見る
import { describe, expect, it } from 'vitest';
import { canFullBurst, fakeEvaluator, stepOf, sumOf } from '../__tests__/partySearch.ts';
import {
  compensatedMembers,
  filledMembers,
  improveTeam,
  Measurer,
  membersKey,
  membersOfKey,
  searchParty,
  seatings,
  UNCOMPUTABLE,
  type Members,
  type SearchProgress,
  type SearchSetup,
} from './search.ts';

/** 値の関数から、探索の入力を作る。asked: 評価器に渡った並び（渡った順） */
function setupOf(
  current: Members,
  pool: readonly number[],
  value: (members: Members) => number,
  extra: Partial<SearchSetup> = {},
) {
  const asked: string[] = [];
  const setup: SearchSetup = {
    current,
    pool,
    controlledSlot: 2,
    stepOf,
    canFullBurst,
    evaluate: (batch, settled) => {
      batch.forEach((members) => {
        asked.push(membersKey(members));
        settled();
      });
      return Promise.resolve(batch.map(value));
    },
    ...extra,
  };
  return { setup, asked };
}

describe('membersKey', () => {
  it('goes back to the members', () => {
    const members = [101, null, 301, null, 202];
    expect(membersKey(members)).toBe('101,,301,,202');
    expect(membersOfKey(membersKey(members))).toEqual(members);
  });
});

describe('seatings', () => {
  it('lists every seating of five members once', () => {
    const all = seatings([1, 2, 3, 4, 5]);
    expect(all).toHaveLength(120);
    expect(new Set(all.map(membersKey)).size).toBe(120);
  });

  it('treats the empty seats as one kind (the same seating is listed once)', () => {
    // 5 席に 3 人: 5 × 4 × 3
    expect(seatings([1, null, 2, null, 3])).toHaveLength(60);
    expect(seatings([null, null, null, null, null])).toEqual([[null, null, null, null, null]]);
  });
});

describe('filledMembers', () => {
  const solo = (id: number) => id % 100;

  it('fills the missing steps first, then burst III by value, then any step', () => {
    const pool = [101, 105, 201, 301, 305, 309, 950];
    // I と II が無い: I の 105、II の 201 を先に入れ、残りは III の大きい順
    expect(filledMembers([null, null, 301, null, null], pool, stepOf, solo)).toEqual([105, 201, 301, 309, 305]);
    // III が尽きたら段を問わず大きい順（全段階のニケは使わない）
    expect(filledMembers([null, null, null, null, null], [101, 105, 201, 301, 950], stepOf, solo)).toEqual([
      105,
      201,
      301,
      101,
      null,
    ]);
  });

  it('keeps the members of the team where they are', () => {
    expect(filledMembers([301, null, 201, 101, null], [101, 201, 301, 302, 303], stepOf, solo)).toEqual([
      301, 303, 201, 101, 302,
    ]);
  });
});

describe('compensatedMembers', () => {
  const solo = (id: number) => id % 100;

  it('puts a member of each missing step in the seat of the weakest member of a crowded step', () => {
    const pool = [101, 109, 201, 301, 302, 303, 304, 305];
    // 5 人とも III: I の 109 を、いちばん値の小さい 301 の枠に、II の 201 を、次に小さい 302 の枠に入れる
    expect(compensatedMembers([303, 301, 305, 302, 304], pool, stepOf, solo, canFullBurst)).toEqual([
      303, 109, 305, 201, 304,
    ]);
  });

  it('stops as soon as the full burst happens (a member of every step covers the rest)', () => {
    expect(compensatedMembers([950, 301, 302, 303, 304], [101, 201], stepOf, solo, canFullBurst)).toEqual([
      950, 101, 302, 303, 304,
    ]);
  });

  it('does not put a member in the seat of a locked member', () => {
    // 301 は、同じ段の中でいちばん弱いが、固定してある。次に弱い 302 の枠に入れる
    const solo = (id: number) => id % 100;
    const team = [301, 302, 303, 304, 201];
    expect(compensatedMembers(team, [101], stepOf, solo, canFullBurst)).toEqual([101, 302, 303, 304, 201]);
    expect(compensatedMembers(team, [101], stepOf, solo, canFullBurst, new Set([301]))).toEqual([
      301, 101, 303, 304, 201,
    ]);
    // 同じ段のニケが、固定したニケだけなら、補わない
    expect(compensatedMembers(team, [101], stepOf, solo, canFullBurst, new Set([301, 302, 303, 304]))).toEqual(team);
  });

  it('leaves the team as it is when it has an empty seat, already makes a full burst, or no candidate fills the step', () => {
    const pool = [101, 201];
    expect(compensatedMembers([301, null, 302, 303, 304], pool, stepOf, solo, canFullBurst)).toEqual([
      301,
      null,
      302,
      303,
      304,
    ]);
    const full = [101, 201, 301, 302, 303];
    expect(compensatedMembers(full, pool, stepOf, solo, canFullBurst)).toBe(full);
    expect(compensatedMembers([301, 302, 303, 304, 305], [306], stepOf, solo, canFullBurst)).toEqual([
      301, 302, 303, 304, 305,
    ]);
  });
});

describe('searchParty', () => {
  it('swaps each slot for the best candidate until no swap makes the total larger', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    const { setup } = setupOf([101, 201, 301, 302, 303], pool, sumOf());
    const result = await searchParty(setup);
    // I は 102、II は 202、III は 309・303・302 が残る
    expect([...result.members].sort()).toEqual([102, 202, 302, 303, 309]);
    expect(result.total).toBe(2 + 2 + 2 + 3 + 9);
    expect(result.currentTotal).toBe(1 + 1 + 1 + 2 + 3);
    expect(result.end).toBe('settled');
  });

  it('does not swap for the same total, and asks for each arrangement once', async () => {
    const current = [101, 201, 301, 302, 303];
    const { setup, asked } = setupOf(current, [101, 102, 201, 202, 301, 302, 303, 304], () => 7);
    const result = await searchParty(setup);
    expect(result.members).toBe(current);
    expect(result.total).toBe(7);
    expect(new Set(asked).size).toBe(asked.length);
    expect(result.evaluated).toBe(asked.length);
  });

  it('computes only the teams that make a full burst, and skips a slot where no candidate makes one', async () => {
    // 309 は値がいちばん大きいが、I・II の枠に入れるとフルバーストが起きない（その枠は、ほかに候補がいないので何も計算しない）
    const { setup, asked } = setupOf([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 309], sumOf());
    const result = await searchParty(setup);
    expect(result.members).toEqual([101, 201, 309, 302, 303]);
    expect(asked.map(membersOfKey).every(canFullBurst)).toBe(true);
  });

  it('does not narrow by the full burst while neither the team nor any candidate makes one (a slot, and the seatings)', async () => {
    // II がいないので、どの入れ替えでも、どの並べ方でもフルバーストは起きない。値だけで比べる
    const bonus = (members: Members) => sumOf()(members) + (members[0] === 309 ? 100 : 0);
    const { setup } = setupOf([101, 301, 302, 303, null], [101, 102, 301, 302, 303, 309], bonus, {
      canFullBurst: () => false,
    });
    const result = await searchParty(setup);
    expect(result.members[0]).toBe(309);
    expect([...result.members].sort()).toEqual([102, 301, 302, 303, 309]);
  });

  it('tries every seating of the settled team, and goes back to swapping when one is better', async () => {
    // 301 は枠 0 にいると大きい。枠 0 に 301 が着いた後は、枠 4 の 305 が大きい（並べ直した後の入れ替えでだけ見つかる）
    const value = (members: Members) =>
      sumOf({ 101: 1, 201: 1, 301: 1, 302: 1, 303: 1, 305: 0 })(members) +
      (members[0] === 301 ? 10 : 0) +
      (members[0] === 301 && members[4] === 305 ? 5 : 0);
    const phases: SearchProgress['phase'][] = [];
    const { setup } = setupOf([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 305], value, {
      onProgress: (p) => phases.push(p.phase),
    });
    const result = await searchParty(setup);
    expect(result.members[0]).toBe(301);
    expect(result.members[4]).toBe(305);
    expect(result.total).toBe(4 + 10 + 5);
    expect(phases).toContainEqual({ kind: 'seats', pass: 1 });
    expect(phases).toContainEqual({ kind: 'descent', pass: 2, round: 1, slot: 4 });
  });

  it('builds a team from an empty one: fills the seats by the totals of the teams of one, then swaps', async () => {
    const pool = [101, 105, 201, 301, 305, 309, 950];
    const { setup, asked } = setupOf([null, null, null, null, null], pool, sumOf());
    const result = await searchParty(setup);
    // 1 人だけの編成は、操作キャラの枠（3 番目）に置く
    expect(asked.slice(0, pool.length)).toEqual(pool.map((id) => `,,${id},,`));
    // 出発点は 105・201・309・305・301。全段階の 950 は、入れ替えで入る（枠 0 に入り、I の 105 が II の 201 の枠へ入る）
    expect(asked).toContain('105,201,309,305,301');
    expect(result.members).toEqual([950, 105, 309, 305, 301]);
    expect(result.currentTotal).toBe(0);
  });

  it('gets out of a team that lacks two burst steps by putting members of the missing steps in first', async () => {
    const current = [301, 302, 303, 304, 305];
    const pool = [101, 201, 301, 302, 303, 304, 305];
    // フルバーストが起きる編成は、値が 1000 大きい（どの 1 人を替えても、フルバーストは起きない）
    const value = (members: Members) => sumOf()(members) + (canFullBurst(members) ? 1000 : 0);
    const result = await searchParty(setupOf(current, pool, value).setup);
    expect(canFullBurst(result.members)).toBe(true);
    expect([...result.members].sort()).toEqual([101, 201, 303, 304, 305]);
    expect(result.currentTotal).toBe(15);
  });

  it('leaves the empty seats when the candidates run out', async () => {
    const result = await searchParty(setupOf([null, null, null, null, null], [101, 201, 301], sumOf()).setup);
    expect(result.members.filter((id) => id !== null).sort()).toEqual([101, 201, 301]);
    expect(result.members.filter((id) => id === null)).toHaveLength(2);
    expect(result.end).toBe('settled');
  });

  it('treats a team that cannot be computed as smaller than any other, and moves on from such a start', async () => {
    // 301 のいる編成は計算できない
    const value = (members: Members) => (members.includes(301) ? UNCOMPUTABLE : sumOf()(members));
    const result = await searchParty(setupOf([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 304], value).setup);
    expect(result.currentTotal).toBe(UNCOMPUTABLE);
    expect(result.members).toEqual([101, 201, 304, 302, 303]);
    expect(result.total).toBe(1 + 1 + 4 + 2 + 3);
  });

  it('stops at the limit of the arrangements, with the best team so far', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    const { setup, asked } = setupOf([101, 201, 301, 302, 303], pool, sumOf(), { limit: 3 });
    const result = await searchParty(setup);
    // いまの編成（出発点と同じ）・枠 0 を 102 にした編成・枠 1 を 202 にした編成の 3 つで上限に届く
    // （フルバーストが起きない入れ替えは計算しないので、数えない）
    expect(asked).toEqual(['101,201,301,302,303', '102,201,301,302,303', '102,202,301,302,303']);
    expect(result.evaluated).toBe(3);
    expect(result.end).toBe('limit');
    expect(result.members).toEqual([102, 202, 301, 302, 303]);
  });

  it('returns the best team so far when stopped, dropping the batch that was being computed', async () => {
    const pool = [101, 102, 201, 202, 301, 302, 303, 309];
    let calls = 0;
    const { setup } = setupOf([101, 201, 301, 302, 303], pool, sumOf());
    const evaluate = setup.evaluate;
    const result = await searchParty({
      ...setup,
      // 3 回目（枠 1 の入れ替え）で止める
      evaluate: (batch, settled) => (++calls === 3 ? Promise.resolve(null) : evaluate(batch, settled)),
    });
    expect(result.end).toBe('stopped');
    expect(result.members).toEqual([102, 201, 301, 302, 303]);
  });

  it('reports the phase, the number of arrangements and the totals as it goes', async () => {
    const reports: SearchProgress[] = [];
    const { setup, asked } = setupOf([101, 201, 301, 302, 303], [101, 102, 201, 301, 302, 303], sumOf(), {
      onProgress: (p) => reports.push(p),
    });
    const result = await searchParty(setup);
    expect(reports[0]).toEqual({
      phase: { kind: 'start' },
      evaluated: 0,
      bestTotal: UNCOMPUTABLE,
      currentTotal: UNCOMPUTABLE,
    });
    expect(reports.at(-1)).toMatchObject({ evaluated: asked.length, bestTotal: result.total, currentTotal: 8 });
    // 数は減らない
    expect(reports.every((r, i) => i === 0 || r.evaluated >= reports[i - 1]!.evaluated)).toBe(true);
  });

  describe('from the current team too (plan/design-optimal-party-build-stage2.md 2.7 節)', () => {
    // フルバーストが起きない編成のほうが値が大きい（+1000）。いまの編成は III が 5 人で、出発点は、段を補うので値が下がる
    const value = (members: Members) => sumOf()(members) + (canFullBurst(members) ? 0 : 1000);
    const current = [301, 302, 303, 304, 305];
    const pool = [101, 201, 301, 302, 303, 304, 305, 309];

    it('searches from the current team as well when the start is worse than it, and takes the better one', async () => {
      const phases: SearchProgress['phase'][] = [];
      const { setup } = setupOf(current, pool, value, { onProgress: (p) => phases.push(p.phase) });
      const result = await searchParty(setup);
      expect(result.currentTotal).toBe(1015);
      // 出発点からは、フルバーストが起きる編成だけを進む。いまの編成からは、301 を 309 に替えた編成に着く
      expect([...result.members].sort()).toEqual([302, 303, 304, 305, 309]);
      expect(result.total).toBe(1023);
      expect(result.end).toBe('settled');
      expect(phases.some((p) => p.kind !== 'start' && p.second)).toBe(true);
    });

    it('does not search from the current team when the first search was cut off or stopped', async () => {
      for (const limit of [12, 20]) {
        const phases: SearchProgress['phase'][] = [];
        const { setup } = setupOf(current, pool, value, { limit, onProgress: (p) => phases.push(p.phase) });
        const result = await searchParty(setup);
        expect(result.end).toBe('limit');
        expect(phases.some((p) => p.kind !== 'start' && p.second)).toBe(false);
      }
    });

    it('does not search again when the start is not worse than the current team', async () => {
      const phases: SearchProgress['phase'][] = [];
      const { setup } = setupOf([101, 201, 301, 302, 303], pool, sumOf(), { onProgress: (p) => phases.push(p.phase) });
      await searchParty(setup);
      expect(phases.some((p) => p.kind !== 'start' && p.second)).toBe(false);
    });

    it('never reports a best total that gets smaller', async () => {
      const totals: number[] = [];
      const { setup } = setupOf(current, pool, value, { onProgress: (p) => totals.push(p.bestTotal) });
      await searchParty(setup);
      expect(totals.every((t, i) => i === 0 || t >= totals[i - 1]!)).toBe(true);
    });
  });

  it('keeps the locked members in the team, and still tries their seatings', async () => {
    // 301 はいちばん弱いが、固定してある。先頭の席にいると +50
    const value = (members: Members) => sumOf()(members) + (members[0] === 301 ? 50 : 0);
    const current = [101, 201, 301, 302, 303];
    const pool = [...current, 397, 398, 399];
    const free = await searchParty(setupOf(current, pool, value).setup);
    expect(free.members).not.toContain(301);
    const result = await searchParty(setupOf(current, pool, value, { locked: new Set([301]) }).setup);
    expect([...result.members].sort()).toEqual([101, 201, 301, 398, 399]);
    expect(result.members[0]).toBe(301);
    expect(result.total).toBe(1 + 1 + 1 + 98 + 99 + 50);
  });

  it('keeps a locked member that is not a candidate, and one that fills a crowded step', async () => {
    // 777 は候補でない（スキル定義が無い・候補から除くニケ）。III ばかりの編成で、固定した 301 と 777 は出さない。
    // フルバーストが起きる編成は +1000
    const value = (members: Members) => sumOf()(members) + (canFullBurst(members) ? 1000 : 0);
    const current = [301, 302, 303, 304, 777];
    const pool = [301, 302, 303, 304, 101, 201];
    const result = await searchParty(setupOf(current, pool, value, { locked: new Set([301, 777]) }).setup);
    expect(result.members).toEqual(expect.arrayContaining([301, 777, 101, 201]));
    expect(canFullBurst(result.members)).toBe(true);
  });

  it('starts from the base when a member is left out, and does not go back to the current team', async () => {
    // 303 は候補から除くニケ: その枠を空きにして、値の小さい 300 で埋める
    const current = [101, 201, 301, 302, 303];
    const phases: SearchProgress['phase'][] = [];
    const { setup, asked } = setupOf(current, [101, 201, 300, 301, 302], sumOf(), {
      base: [101, 201, 301, 302, null],
      onProgress: (p) => phases.push(p.phase),
    });
    const result = await searchParty(setup);
    expect(result.members).toEqual([101, 201, 301, 302, 300]);
    expect(result.total).toBe(5);
    expect(result.currentTotal).toBe(8);
    expect(phases.some((p) => p.kind !== 'start' && p.second)).toBe(false);
    // いまの編成の値のほかに、303 のいる並びは計算しない
    expect(asked.filter((key) => key.split(',').includes('303'))).toEqual([membersKey(current)]);
  });

  it('lets an error of the evaluator through', async () => {
    const { setup } = setupOf([101, 201, 301, 302, 303], [101, 201, 301, 302, 303, 304], sumOf());
    await expect(searchParty({ ...setup, evaluate: () => Promise.reject(new Error('止まった')) })).rejects.toThrow(
      '止まった',
    );
  });
});

describe('improveTeam', () => {
  const start = [101, 201, 301, 302, 303];
  const pool = [101, 102, 103, 104, 105, 201, 202, 301, 302, 303, 304, 305, 306, 307, 308, 309];

  async function run(prune: number | undefined) {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, Infinity, () => {});
    const [from] = await measurer.measure([start]);
    const result = await improveTeam(from!, { measurer, pool, canFullBurst, prune });
    return { result, asked: fake.asked };
  }

  it('tries only the top candidates of each seat of the first round from the second round on', async () => {
    const all = await run(undefined);
    const pruned = await run(1);
    // 1 周目は全員を計算するので、着く編成は同じ。2 周目からは、1 周目の枠ごとの 1 位（どれも編成にいる）だけなので、計算しない
    expect(pruned.result).toEqual(all.result);
    expect([...all.result.members].sort()).toEqual([105, 202, 307, 308, 309]);
    expect(pruned.asked.length).toBeLessThan(all.asked.length);
    const second = all.asked.filter((key) => !pruned.asked.includes(key));
    expect(second.length).toBeGreaterThan(0);
  });

  it('tries the orders among the members of the same step when told to, and ranks a candidate by its best order', async () => {
    // 候補は編成のニケより小さい（替わらない）。397 は、5 番目の席にいると +3。353 は入れ替えない（その枠は総当たりしない）
    const value = (members: Members) =>
      sumOf({ 397: 10, 396: 5 })(members) + (members[4] === 397 ? 3 : 0) + (members[0] === 201 ? 50 : 0);
    const team = [101, 201, 351, 352, 353];
    const fake = fakeEvaluator(value);
    const measurer = new Measurer(fake.evaluate, Infinity, () => {});
    const [from] = await measurer.measure([team]);
    let seatsAt = -1;
    const result = await improveTeam(from!, {
      measurer,
      pool: [396, 397],
      locked: new Set([353]),
      canFullBurst,
      prune: 1,
      reorder: stepOf,
      onStep: (step) => {
        if (step.kind === 'seats' && seatsAt < 0) seatsAt = fake.asked.length;
      },
    });
    // 枠 3 に置くときに、同じ段の 3 人の中での位置を変えた並びも計算する
    const first = fake.asked.slice(0, seatsAt);
    expect(first).toContain('101,201,397,352,353');
    expect(first).toContain('101,201,352,397,353');
    expect(first).toContain('101,201,352,353,397');
    // 席の並びで編成が変わった後の周は、1 周目の上位（397。いちばん大きい並びは、置いた枠に 397 がいない）だけを試す
    const later = fake.asked.slice(seatsAt);
    expect(later.some((key) => key.split(',').includes('397'))).toBe(true);
    expect(later.some((key) => key.split(',').includes('396'))).toBe(false);
    expect(result.members[0]).toBe(201);
  });

  it('does not swap a locked member, even after the seatings moved it to another seat', async () => {
    // 301 は、先頭の席にいると +50。席の並びで先頭に動いた後の周でも、候補（397）に替えない
    const value = (members: Members) => sumOf()(members) + (members[0] === 301 ? 50 : 0);
    const start = [101, 201, 301, 302, 303];
    const measurer = new Measurer(fakeEvaluator(value).evaluate, Infinity, () => {});
    await measurer.measure([start]);
    const from = { members: start, total: measurer.valueOf(start) };
    const setup = { measurer, pool: [397, 398, 399], canFullBurst };
    const result = await improveTeam(from, { ...setup, locked: new Set([301]) });
    expect([...result.members].sort()).toEqual([101, 201, 301, 398, 399]);
    expect(result.members[0]).toBe(301);
    // 固定しなければ、301 は替わる
    expect((await improveTeam(from, setup)).members).not.toContain(301);
  });

  it('stops where the measurer ends', async () => {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, 3, () => {});
    const [from] = await measurer.measure([start]);
    const result = await improveTeam(from!, { measurer, pool, canFullBurst });
    expect(measurer.end).toBe('limit');
    expect(measurer.evaluated).toBe(3);
    // 枠 0 の候補のうち、上限までに計算した 102・103 の大きいほう
    expect(result.members).toEqual([103, 201, 301, 302, 303]);
  });
});

describe('Measurer', () => {
  const teams = [[101], [102], [103]];

  it('goes on past the limit after lift, and still ends as limit', async () => {
    const fake = fakeEvaluator(sumOf());
    const measurer = new Measurer(fake.evaluate, 2, () => {});
    expect((await measurer.measure(teams)).map((t) => t.total)).toEqual([1, 2]);
    expect([measurer.end, measurer.outcome]).toEqual(['limit', 'limit']);
    measurer.lift();
    expect(measurer.end).toBeNull();
    expect((await measurer.measure(teams)).map((t) => t.total)).toEqual([1, 2, 3]);
    expect([measurer.end, measurer.outcome, measurer.evaluated]).toEqual([null, 'limit', 3]);
  });

  it('ends as settled when the limit was not reached, and as stopped when the evaluator stops', async () => {
    const settled = new Measurer(fakeEvaluator(sumOf()).evaluate, 3, () => {});
    await settled.measure(teams);
    settled.lift();
    expect([settled.end, settled.outcome]).toEqual([null, 'settled']);

    const stopped = new Measurer(
      () => Promise.resolve(null),
      3,
      () => {},
    );
    expect(await stopped.measure(teams)).toEqual([]);
    stopped.lift();
    expect([stopped.end, stopped.outcome]).toEqual(['stopped', 'stopped']);
  });
});
