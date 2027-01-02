// 全部の編成を組む探索（buildSearch.ts）: 表から値を返す偽の評価器で、組める編成の数・出発点の並べ方・編成の間の交換・
// いまの編成からの入れ替え・候補でないニケを使わないこと・空きの残る組・選び直し（材料と、するとき）・編成への割り当て・
// 打ち切り・止めたとき・途中の結果が悪くならないことを見る
import { describe, expect, it, vi } from 'vitest';
import { canFullBurst, fakeEvaluator, stepOf, sumOf as valueOf } from '../__tests__/partySearch.ts';
import {
  assignedTeams,
  buildParties,
  groupOrders,
  seedTeams,
  sumOf,
  type BuildProgress,
  type BuildSetup,
} from './buildSearch.ts';
import { membersKey, UNCOMPUTABLE, type Members, type Scored } from './search.ts';
import { selectBest, type SelectRequest } from './select.ts';

const EMPTY: Members = [null, null, null, null, null];
/** I が 2 人、II が 2 人、III が 6 人（2 編成ぶん） */
const POOL = [101, 102, 201, 202, 301, 302, 303, 304, 305, 306];

function setupOf(
  current: readonly Members[],
  pool: readonly number[],
  value: (members: Members, group: number) => number,
  extra: Partial<BuildSetup> = {},
) {
  const fake = fakeEvaluator(value);
  const requests: SelectRequest[] = [];
  const setup: BuildSetup = {
    current,
    pool,
    sure: new Set(pool),
    groups: current.map(() => 0),
    controlledSlot: 2,
    stepOf,
    canFullBurst,
    evaluate: fake.evaluate,
    ahead: null,
    known: fake.knownOf,
    select: (request) => {
      requests.push(request);
      return Promise.resolve(selectBest(request));
    },
    ...extra,
  };
  return { setup, requests, ...fake };
}

const crews = (teams: readonly Scored[]) => teams.map((t) => [...t.members].sort());

describe('seedTeams', () => {
  const solo = (id: number) => id % 100;

  it('takes a member of each step by value, leaving a burst III for each later team', () => {
    expect(seedTeams(POOL, stepOf, solo, 2, 5)).toEqual([
      [102, 202, 306, 305, 304],
      [101, 201, 303, 302, 301],
    ]);
  });

  it('makes as many full burst teams as the steps allow even when the burst III members are few', () => {
    // III が 3 人で 2 編成: 1 編成目が III を取り切らない
    const teams = seedTeams([101, 102, 201, 202, 301, 302, 303], stepOf, solo, 2, 5);
    expect(teams).toEqual([
      [102, 202, 303, 302, null],
      [101, 201, 301, null, null],
    ]);
    expect(teams.every(canFullBurst)).toBe(true);
  });

  it('puts a member of every step where the step has run out, and the rest by value in the teams left', () => {
    // フルバーストが起きるのは 2 編成（I は 101 と、全段階の 901）。3 編成目には、残りを値の大きい順に置く
    const pool = [101, 201, 202, 203, 301, 302, 303, 304, 305, 306, 901];
    expect(seedTeams(pool, stepOf, solo, 3, 5)).toEqual([
      [101, 203, 306, 305, 304],
      [901, 202, 303, 302, 301],
      [201, null, null, null, null],
    ]);
  });

  it('leaves the teams empty when the candidates run out', () => {
    expect(seedTeams([301, 302], stepOf, solo, 2, 5)).toEqual([[302, 301, null, null, null], EMPTY]);
    expect(seedTeams([], stepOf, solo, 2, 5)).toEqual([EMPTY, EMPTY]);
  });
});

describe('assignedTeams', () => {
  it('puts a team on the party that has the same members, and the rest by value from the first party', () => {
    const [a, b, c] = [
      { members: [5, 4, 3, 2, 1], total: 3, group: 0 },
      { members: [10, 9, 8, 7, 6], total: 5, group: 0 },
      { members: [11, 12, 13, 14, 15], total: 9, group: 0 },
    ];
    const current = [EMPTY, [1, 2, 3, 4, 5], [20, 21, 22, 23, 24]];
    expect(assignedTeams([a, b, c], current, [0, 0, 0])).toEqual([c, a, b]);
    // 空の編成どうしは、顔ぶれが同じとは見ない
    const empty = { members: EMPTY, total: UNCOMPUTABLE, group: 0 };
    expect(assignedTeams([empty, b], [EMPTY, EMPTY], [0, 0])).toEqual([b, empty]);
  });
});

describe('with the same member more than once (allowSame)', () => {
  /** 同じニケを重ねた並びを求めた段（入れ替えは、どこからか）と、組んだ編成 */
  async function run(allowSame: boolean) {
    const fake = setupOf([[303, 101, 201, 302, 301]], POOL, valueOf(), { allowSame, sure: new Set() });
    const phases = new Set<string>();
    let phase: BuildProgress['phase'] = { kind: 'solo' };
    const result = await buildParties({
      ...fake.setup,
      onProgress: (p) => (phase = p.phase),
      evaluate: (batch, settled, group) => {
        const repeats = (members: Members) => {
          const ids = members.filter((id) => id !== null);
          return new Set(ids).size < ids.length;
        };
        if (batch.some(repeats)) phases.add(phase.kind === 'exchange' ? phase.from : phase.kind);
        return fake.evaluate(batch, settled, group);
      },
    });
    return { phases, crew: crews(result.teams) };
  }

  it('tries them both when it screens the candidates and when it exchanges the members', async () => {
    const { phases, crew } = await run(true);
    expect(crew).toEqual([[102, 202, 306, 306, 306]]);
    expect(phases.has('screen')).toBe(true);
    expect(phases.has('current')).toBe(true);
  });

  it('never tries them when it is not allowed', async () => {
    const { phases, crew } = await run(false);
    expect(crew).toEqual([[102, 202, 304, 305, 306]]);
    expect(phases.size).toBe(0);
  });
});

describe('with enemy groups (plan/design-optimal-party-build-stage4.md 2.4 節)', () => {
  /** 敵の組 0 では 30x の下 1 桁が小さいほど、敵の組 1 では大きいほど、値が大きい III のニケ（ほかのニケは、ID の下 2 桁） */
  const value = (members: Members, group: number) =>
    members.reduce<number>((sum, id) => {
      if (id === null) return sum;
      return sum + (stepOf(id) === 'Step3' ? (group === 0 ? 10 - (id % 100) : id % 100) * 10 : id % 100);
    }, 0);
  /** 敵の組ごとに、その値で比べた、重ならない 2 編成の合計の最大 */
  const BEST = 60 + 50 + 40 + 90 + 80 + 70 + 6;

  it('takes the members by the value against the enemy of each team when it seeds the teams', () => {
    const solo = (id: number, team: number) => (team === 0 ? 400 - id : id);
    expect(seedTeams(POOL, stepOf, solo, 2, 5)).toEqual([
      [101, 201, 301, 302, 303],
      [102, 202, 306, 305, 304],
    ]);
  });

  it('puts a team only on a party of its group', () => {
    const [a, b, c] = [
      { members: [5, 4, 3, 2, 1], total: 3, group: 1 },
      { members: [10, 9, 8, 7, 6], total: 5, group: 0 },
      { members: [11, 12, 13, 14, 15], total: 9, group: 1 },
    ];
    // 値の順なら c が先頭だが、編成 01 は敵の組 0。顔ぶれが同じ編成（編成 01 と a）も、敵の組が違えば置かない
    expect(assignedTeams([a, b, c], [[1, 2, 3, 4, 5], EMPTY, EMPTY], [0, 1, 1])).toEqual([b, c, a]);
  });

  it('lists every order of the groups once, the given order first', () => {
    expect(groupOrders([0, 0, 0])).toEqual([[0, 0, 0]]);
    expect(groupOrders([1, 0])).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(groupOrders([0, 0, 1])).toEqual([
      [0, 0, 1],
      [0, 1, 0],
      [1, 0, 0],
    ]);
    expect(groupOrders([0, 1, 2])).toHaveLength(6);
  });

  it('builds each team against its own enemy, and puts it on a party of that enemy', async () => {
    const phases: BuildProgress['phase'][] = [];
    const fake = setupOf([EMPTY, EMPTY], POOL, value, {
      groups: [0, 1],
      onProgress: (p) => phases.push(p.phase),
    });
    const result = await buildParties(fake.setup);
    expect(result.end).toBe('settled');
    expect(result.teams.flatMap((t) => t.members).sort()).toEqual(POOL);
    // 編成 01（敵の組 0）に 301〜303、編成 02（敵の組 1）に 304〜306
    expect(result.teams[0]!.members.filter((id) => stepOf(id!) === 'Step3').sort()).toEqual([301, 302, 303]);
    expect(result.teams[1]!.members.filter((id) => stepOf(id!) === 'Step3').sort()).toEqual([304, 305, 306]);
    expect(result.teams.map((t, group) => t.total === value(t.members, group))).toEqual([true, true]);
    expect(sumOf(result.teams)).toBe(BEST);
    // 1 人だけの値は、敵の組ごとに求める
    const soloKey = (id: number) => membersKey([null, null, id, null, null]);
    expect(fake.askedIn.map((keys) => keys.includes(soloKey(301)))).toEqual([true, true]);
    // 1 編成ずつ組む段は、敵の組の順の全部（2 通り）で回す
    const orders = phases.flatMap((p) => (p.kind === 'single' && p.order !== undefined ? [p.order] : []));
    expect(new Set(orders.map((o) => o.at))).toEqual(new Set([0, 1]));
    expect(orders.every((o) => o.total === 2)).toBe(true);
    // 選び直しは、敵の組ごとに 1 編成ずつ
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(fake.requests.every((r) => [...r.groups!.counts].join() === '1,1')).toBe(true);
  });

  it('runs one order when every team has the same enemy, as without groups', async () => {
    const phases: BuildProgress['phase'][] = [];
    const fake = setupOf([EMPTY, EMPTY], POOL, valueOf(), { groups: [0, 0], onProgress: (p) => phases.push(p.phase) });
    const plain = setupOf([EMPTY, EMPTY], POOL, valueOf());
    const result = await buildParties(fake.setup);
    expect(result).toEqual(await buildParties(plain.setup));
    expect(fake.asked).toEqual(plain.asked);
    expect(phases.some((p) => p.kind === 'single' && p.order !== undefined)).toBe(false);
    expect(fake.requests.every((r) => r.groups === undefined)).toBe(true);
  });
});

describe('buildParties', () => {
  it('builds the teams from the totals of the teams of one, and uses each member once', async () => {
    const { setup } = setupOf([EMPTY, EMPTY], POOL, valueOf());
    const result = await buildParties(setup);
    expect(result.end).toBe('settled');
    expect(result.teams.flatMap((t) => t.members).sort()).toEqual(POOL);
    expect(result.teams.every((t) => canFullBurst(t.members))).toBe(true);
    expect(sumOf(result.teams)).toBe(27);
    // 値の大きい編成を、番号の小さい編成に置く
    expect(result.teams[0]!.total).toBeGreaterThan(result.teams[1]!.total);
  });

  describe('with candidates it is not sure of (plan/design-optimal-candidate-rating.md 6 節)', () => {
    // 必ず残すのは POOL。ほかに、III が 30 人（値は 11〜40）と、値の小さい I（100）がいる
    const others = Array.from({ length: 30 }, (_, i) => 311 + i);
    const wide = [...others, 100, ...POOL].sort((a, b) => a - b);
    const sure = new Set(POOL);
    const phases = (into: string[]) => ({
      onProgress: (p: BuildProgress) => {
        if (into.at(-1) !== p.phase.kind) into.push(p.phase.kind);
      },
    });

    it('builds one team from everyone, and leaves out the ones that are neither sure nor at the top of a slot', async () => {
      const seen: string[] = [];
      const fake = setupOf([EMPTY, EMPTY], wide, valueOf(), { sure, ...phases(seen) });
      const result = await buildParties(fake.setup);
      expect(seen.slice(0, 3)).toEqual(['solo', 'screen', 'exchange']);
      // 拾ったニケで組む（POOL だけなら 27）
      expect(result.teams.flatMap((t) => t.members)).toEqual(expect.arrayContaining([335, 336, 337, 338, 339, 340]));
      expect(result.teams.every((t) => canFullBurst(t.members))).toBe(true);
      // 絞った後は、上位に入らなかった 311 を試さない
      const all = setupOf([EMPTY, EMPTY], wide, valueOf());
      await buildParties(all.setup);
      const tries = (asked: readonly string[]) => asked.filter((key) => key.includes('311')).length;
      expect(tries(fake.asked)).toBeLessThan(tries(all.asked));
    });

    it('does not screen when it is sure of every candidate', async () => {
      const seen: string[] = [];
      const fake = setupOf([EMPTY, EMPTY], POOL, valueOf(), { sure, ...phases(seen) });
      const plain = setupOf([EMPTY, EMPTY], POOL, valueOf());
      expect(await buildParties(fake.setup)).toEqual(await buildParties(plain.setup));
      expect(fake.asked).toEqual(plain.asked);
      expect(seen).not.toContain('screen');
    });

    it('keeps the candidates that are at the top against the enemy of any group', async () => {
      // 敵の組 1 でだけ強い 311
      const value = (members: Members, group: number) => valueOf(group === 1 ? { 311: 500 } : { 311: 0 })(members);
      const fake = setupOf([EMPTY, EMPTY], wide, value, { sure, groups: [0, 1] });
      const result = await buildParties(fake.setup);
      expect(result.teams[1]!.members).toContain(311);
    });

    it('goes no further when it is stopped while it screens', async () => {
      let stop = false;
      const fake = setupOf([EMPTY, EMPTY], wide, valueOf(), {
        sure,
        onProgress: (p) => {
          stop ||= p.phase.kind === 'screen';
        },
      });
      const evaluate: BuildSetup['evaluate'] = (batch, settled, group) =>
        stop ? Promise.resolve(null) : fake.setup.evaluate(batch, settled, group);
      const result = await buildParties({ ...fake.setup, evaluate });
      expect(result.end).toBe('stopped');
      expect(result.teams.every((t) => t.members.every((id) => id === null))).toBe(true);
    });
  });

  it('exchanges members between the teams when the sum gets larger', async () => {
    // 306 と 303 が同じ編成にいると +100。出発点では、別の編成に分かれる
    const value = (members: Members) => valueOf()(members) + (members.includes(306) && members.includes(303) ? 100 : 0);
    const { setup } = setupOf([EMPTY, EMPTY], POOL, value);
    const result = await buildParties(setup);
    expect(sumOf(result.teams)).toBe(127);
    expect(result.teams.some((t) => t.members.includes(306) && t.members.includes(303))).toBe(true);
    expect(result.teams.every((t) => canFullBurst(t.members))).toBe(true);
  });

  it('does not compute an exchange that stops a team making a full burst', async () => {
    // I の 2 人が同じ編成にいると +100 だが、もう片方の編成でフルバーストが起きなくなる
    const value = (members: Members) => valueOf()(members) + (members.includes(101) && members.includes(102) ? 100 : 0);
    const fake = setupOf([EMPTY, EMPTY], POOL, value);
    // 入れ替えが済んだ時点（初めの選び直しの前）までに計算した並び
    let exchanged: string[] | null = null;
    await buildParties({
      ...fake.setup,
      onProgress: (p) => {
        if (p.phase.kind === 'select') exchanged ??= [...fake.asked];
      },
    });
    const full = exchanged!.map((key) => key.split(',').map(Number)).filter((ids) => !ids.includes(0));
    expect(full.length).toBeGreaterThan(2);
    expect(full.every(canFullBurst)).toBe(true);
  });

  it('builds the teams one by one too, and takes them when their sum is larger', async () => {
    // I の 2 人が同じ編成にいると +100。1 編成ずつ組むと、1 編成目に 2 人とも入る（2 編成目は、フルバーストが起きない）
    const value = (members: Members) => valueOf()(members) + (members.includes(101) && members.includes(102) ? 100 : 0);
    const { setup } = setupOf([EMPTY, EMPTY], POOL, value);
    const result = await buildParties(setup);
    expect(sumOf(result.teams)).toBe(127);
    expect(result.teams.map((t) => canFullBurst(t.members))).toEqual([true, false]);
  });

  it('also starts from the current teams, leaving out the members that are not candidates', async () => {
    const phases: string[] = [];
    // 399 は候補でない（候補から除くニケ）
    const current = [[101, 201, 301, 302, 399], EMPTY];
    const { setup } = setupOf(current, POOL, valueOf({ 399: 1000 }), {
      onProgress: (p) => phases.push(p.phase.kind === 'exchange' ? `exchange:${p.phase.from}` : p.phase.kind),
    });
    const result = await buildParties(setup);
    expect(result.teams.flatMap((t) => t.members)).not.toContain(399);
    expect(sumOf(result.teams)).toBe(27);
    expect(phases).toEqual(expect.arrayContaining(['solo', 'exchange:seeds', 'exchange:current', 'single', 'seats']));
    // 組み直す編成にニケがいなければ、いまの編成からは入れ替えない
    phases.length = 0;
    await buildParties({ ...setup, current: [EMPTY, EMPTY] });
    expect(phases).not.toContain('exchange:current');
  });

  it('leaves seats empty when the candidates are few, and does not select again', async () => {
    const pool = [101, 201, 301, 302, 303, 304];
    const { setup, requests } = setupOf([EMPTY, EMPTY], pool, valueOf());
    const result = await buildParties(setup);
    expect(result.teams.flatMap((t) => t.members.filter((id) => id !== null)).sort()).toEqual(pool);
    expect(sumOf(result.teams)).toBe(1 + 1 + 1 + 2 + 3 + 4);
    expect(canFullBurst(result.teams[0]!.members)).toBe(true);
    expect(requests).toEqual([]);
  });

  it('selects again from the teams it knows: full ones of candidates that make a full burst, one for each crew', async () => {
    const { setup, requests, known } = setupOf([EMPTY, EMPTY], POOL, valueOf());
    // 前の探索が覚えに残した編成: 重ならない 2 つ（合計 2000）と、その並び違い（値が小さい）・候補でないニケのいる編成・
    // 空きのある編成・フルバーストが起きない編成（どれも値は大きいが、材料にしない）
    const [first, second] = [
      [101, 201, 301, 302, 303],
      [102, 202, 304, 305, 306],
    ];
    known.push(
      { members: first, total: 1000 },
      { members: [...first].reverse(), total: 900 },
      { members: second, total: 1000 },
      { members: [101, 201, 301, 302, 399], total: 5000 },
      { members: [101, 201, 301, 302, null], total: 5000 },
      { members: [301, 302, 303, 304, 305], total: 5000 },
    );
    const result = await buildParties(setup);
    expect(sumOf(result.teams)).toBe(2000);
    expect(crews(result.teams)).toEqual([first, second]);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.k).toBe(2);
      const teams = Array.from({ length: request.totals.length }, (_, i) => [...request.ids.slice(i * 5, i * 5 + 5)]);
      expect(teams.every((ids) => ids.every((id) => POOL.includes(id)) && canFullBurst(ids))).toBe(true);
      const keys = teams.map((ids) => [...ids].sort().join(','));
      expect(new Set(keys).size).toBe(keys.length);
      expect(Math.max(...request.totals)).toBe(1000);
      expect([...request.totals]).toEqual([...request.totals].sort((a, b) => b - a));
    }
  });

  it('remembers which teams of the material make a full burst, and does not judge them again', async () => {
    const fullBurstKnown = new Map<string, boolean>();
    const first = setupOf([EMPTY, EMPTY], POOL, valueOf(), { fullBurstKnown });
    await buildParties(first.setup);
    expect(first.requests.length).toBeGreaterThan(0);
    expect(fullBurstKnown.size).toBeGreaterThan(0);
    expect([...fullBurstKnown.values()].every((known) => known)).toBe(true);
    // 覚えた判定を使う: 同じ探索をもう一度回すと、材料は同じ並び。覚えを「起きない」に変えておくと、材料が無くなって選び直さない
    for (const key of fullBurstKnown.keys()) fullBurstKnown.set(key, false);
    const second = setupOf([EMPTY, EMPTY], POOL, valueOf(), { fullBurstKnown });
    await buildParties(second.setup);
    expect(second.requests).toEqual([]);
  });

  it('ends as stopped when it is stopped while it selects again, and goes no further', async () => {
    let stopped = false;
    const { setup, requests, asked } = setupOf([EMPTY, EMPTY], POOL, valueOf(), { stopped: () => stopped });
    let askedAtStop = -1;
    const select = setup.select;
    setup.select = (request) => {
      stopped = true;
      askedAtStop = asked.length;
      return select(request).then(() => null);
    };
    const result = await buildParties(setup);
    // 止められた後は、選び直さず、値も求めない（選び直しの間は、値を求める口が止められたことを知らない）
    expect(requests.length).toBe(1);
    expect(asked.length).toBe(askedAtStop);
    expect(result.end).toBe('stopped');
    expect(sumOf(result.teams)).toBe(27);
  });

  it('keeps its own teams when the selection fails or finds nothing better', async () => {
    const { setup } = setupOf([EMPTY, EMPTY], POOL, valueOf(), { select: () => Promise.resolve(null) });
    expect(sumOf((await buildParties(setup)).teams)).toBe(27);
  });

  it('tries the seatings of the teams it ends with', async () => {
    // 306 が先頭の席にいると +50（探索の間は、同じ段の中の並び順を試さない）
    const value = (members: Members) => valueOf()(members) + (members[0] === 306 ? 50 : 0);
    const { setup } = setupOf([EMPTY, EMPTY], POOL, value);
    const result = await buildParties(setup);
    expect(result.teams.some((t) => t.members[0] === 306)).toBe(true);
    expect(sumOf(result.teams)).toBe(77);
  });

  it('stops at the limit with the best teams so far, and still tries their seatings', async () => {
    const value = (members: Members) => valueOf()(members) + (members[0] === 306 ? 50 : 0);
    // 1 人だけの編成（10 件）と出発点（2 件）で、上限に届く
    const { setup, asked } = setupOf([EMPTY, EMPTY], POOL, value, { limit: 12 });
    const result = await buildParties(setup);
    expect(result.end).toBe('limit');
    expect(result.teams.some((t) => t.members[0] === 306)).toBe(true);
    expect(sumOf(result.teams)).toBe(77);
    // 上限の後に計算するのは、選んだ編成の席の並びだけ
    expect(asked.length).toBeLessThanOrEqual(12 + 2 * 120);
    // 出発点を置く前に上限に届いたら、組は無い
    const early = await buildParties({ ...setupOf([EMPTY, EMPTY], POOL, value).setup, limit: 5 });
    expect(early.end).toBe('limit');
    expect(early.teams.map((t) => t.total)).toEqual([UNCOMPUTABLE, UNCOMPUTABLE]);
  });

  describe('refinement (plan/design-optimal-party-build-quality.md 6.1 節)', () => {
    /** I・II が 3 人ずつ、III が 12 人（2 編成に置くと、控えが残る） */
    const WIDE = [101, 102, 103, 201, 202, 203, ...Array.from({ length: 12 }, (_, i) => 301 + i)];
    /** 2 人の組ごとに、決まった乱数の相性が付く値（入れ替えが、いちばん良い組の手前で止まる） */
    const paired = (seed: number) => (members: Members, group: number) => {
      const ids = members.filter((id) => id !== null);
      const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [Math.min(a, b), Math.max(a, b)] as const));
      return pairs.reduce((sum, [a, b]) => sum + ((a * 7919 + b * 104729 + (seed + group) * 1299709) % 1009), 0);
    };
    /** 仕上げの前（初めの席の並びの後の、仕上げの初め）の合計と、終わりの合計 */
    async function run(seed: number, groups: readonly number[], extra: Partial<BuildSetup> = {}) {
      const reports: BuildProgress[] = [];
      const current = groups.map(() => EMPTY);
      const fake = setupOf(current, WIDE, paired(seed), { groups, onProgress: (p) => reports.push(p), ...extra });
      const result = await buildParties(fake.setup);
      const at = reports.findIndex((r) => r.phase.kind === 'exchange' && r.phase.from === 'refine');
      return { ...fake, result, reports, before: sumOf(reports[at]?.teams ?? []), after: sumOf(result.teams) };
    }

    it.each([
      ['one enemy', [0, 0]],
      ['an enemy for each team', [0, 1]],
    ])('never ends lower than before it, and ends higher for some values (%s)', async (_, groups) => {
      const runs = await Promise.all(Array.from({ length: 20 }, (_, seed) => run(seed, groups)));
      expect(runs.every((r) => r.before > 0 && r.after >= r.before)).toBe(true);
      expect(runs.some((r) => r.after > r.before)).toBe(true);
      for (const { result } of runs) {
        const ids = result.teams.flatMap((t) => t.members);
        expect(new Set(ids).size).toBe(ids.length);
      }
    });

    it('seats the teams first, then starts from the teams built one by one, without each team, and from the best', async () => {
      const { reports } = await run(0, [0, 0]);
      const phases = reports.map((r) => r.phase).filter((phase, i, all) => phase !== all[i - 1]);
      const starts = phases.flatMap((p, i) =>
        p.kind === 'exchange' && p.from === 'refine' && p.pass === 1 ? [i] : [],
      );
      // 1 編成ずつ組んだ組から 1 回、編成を除いた組から 2 回、いちばん良い組から 1 回以上
      expect(starts.length).toBeGreaterThanOrEqual(4);
      expect(phases[starts[0]! - 1]!.kind).toBe('seats');
    });

    it('tries only the members that a search has put on a team', async () => {
      // 399 は、どのニケとも相性の値が無い（どの編成にも入らない）
      const value = (members: Members, group: number) =>
        paired(0)(
          members.filter((id) => id !== 399),
          group,
        );
      let refining = false;
      const asked = { before: 0, after: 0 };
      const fake = setupOf([EMPTY, EMPTY], [...WIDE, 399], value, {
        onProgress: (p) => (refining ||= p.phase.kind === 'exchange' && p.phase.from === 'refine'),
      });
      await buildParties({
        ...fake.setup,
        evaluate: (batch, settled, group) => {
          asked[refining ? 'after' : 'before'] += batch.filter((m) => m.includes(399)).length;
          return fake.evaluate(batch, settled, group);
        },
      });
      expect(refining).toBe(true);
      expect(asked.before).toBeGreaterThan(0);
      expect(asked.after).toBe(0);
    });

    it('selects again without each team in turn', async () => {
      const { requests } = await run(0, [0, 0]);
      // 編成を除いた選び直しは、いちばん良い組の合計を下回る組も受け取る（floor が 0）
      expect(requests.filter((r) => r.floor === 0)).toHaveLength(2);
    });

    // 選び直した組を、敵の組の合う編成に割り当てずに入れ替えると、下の 2 件とも例外で落ちる
    describe('敵の組が、離れた編成で同じとき（[0, 1, 0]）', () => {
      const GROUPS = [0, 1, 0];
      const crew = (members: Members) => [...members].sort().join();
      /** ニケの強さの和。敵の組 0 では 10 倍なので、敵の組 0 の 2 編成を先に組む順（2 通り目）だけが、いちばん良い組になる */
      const weighted = (members: Members, group: number) => valueOf()(members) * (group === 0 ? 10 : 1);

      it('starts from the best of the teams built one by one', async () => {
        const phases: BuildProgress['phase'][] = [];
        const current = GROUPS.map(() => EMPTY);
        const onProgress = (p: BuildProgress) => phases.at(-1) !== p.phase && phases.push(p.phase);
        const result = await buildParties(setupOf(current, WIDE, weighted, { groups: GROUPS, onProgress }).setup);
        expect(result.end).toBe('settled');
        // いちばん良い組から始めれば、1 周目に良くなる所が無く、すぐ選び直しに移る
        const first = phases.findIndex((p) => p.kind === 'exchange' && p.from === 'refine');
        expect(phases[first]).toMatchObject({ pass: 1 });
        expect(phases[first + 1]!.kind).toBe('select');
      });

      it('leaves out a team only from the material of its own group when it selects without the team', async () => {
        let best: BuildProgress['teams'] = [];
        /** 除いた選び直しごとの、除いた顔ぶれの値が、ほかの敵の組でも求めてあるか */
        const shared: boolean[] = [];
        const fake = setupOf(
          GROUPS.map(() => EMPTY),
          WIDE,
          weighted,
          {
            groups: GROUPS,
            onProgress: (p) => (best = p.teams),
            select: (request) => {
              if (request.floor === 0) {
                const material = new Set<string>();
                const { sizes } = request.groups!;
                for (let i = 0; i < request.totals.length; i++)
                  material.add(`${i < sizes[0]! ? 0 : 1}:${crew([...request.ids.slice(i * 5, i * 5 + 5)])}`);
                const known = [0, 1].map(
                  (g) =>
                    new Set(
                      fake
                        .knownOf(g)
                        .filter((t) => !t.members.includes(null) && canFullBurst(t.members))
                        .map((t) => crew(t.members)),
                    ),
                );
                const missing = known.flatMap((crews, g) =>
                  [...crews].map((c) => `${g}:${c}`).filter((key) => !material.has(key)),
                );
                const nth = [...best].sort((a, b) => b.total - a.total)[shared.length]!;
                const group = GROUPS[best.indexOf(nth)]!;
                expect(missing).toEqual([`${group}:${crew(nth.members)}`]);
                shared.push(known[1 - group]!.has(crew(nth.members)));
              }
              return Promise.resolve(selectBest(request));
            },
          },
        );
        await buildParties(fake.setup);
        expect(shared).toHaveLength(3);
        expect(shared).toContain(true);
      });
    });

    it('goes no further when it is stopped while it selects without a team', async () => {
      let stopped = false;
      const requestsSeen: SelectRequest[] = [];
      const { result, reports, before, after } = await run(0, [0, 0], {
        stopped: () => stopped,
        select: (request) => {
          requestsSeen.push(request);
          stopped = request.floor === 0;
          return Promise.resolve(selectBest(request));
        },
      });
      expect(result.end).toBe('stopped');
      expect(after).toBeGreaterThanOrEqual(before);
      // 止めたのは最後の選び直しで、その後は値を求めない
      expect(requestsSeen.filter((r) => r.floor === 0)).toHaveLength(1);
      expect(reports.at(-1)!.phase.kind).toBe('select');
      expect(result.evaluated).toBe(reports.at(-1)!.evaluated);
    });
  });

  it('returns the best teams so far when stopped, without selecting again or trying the seatings', async () => {
    const value = (members: Members) => valueOf()(members) + (members[0] === 306 ? 50 : 0);
    const { setup, evaluate } = setupOf([EMPTY, EMPTY], POOL, value);
    const select = vi.fn(setup.select);
    let calls = 0;
    const result = await buildParties({
      ...setup,
      select,
      // 3 回目（出発点の後の、1 つ目の入れ替え）で止める
      evaluate: (batch, settled, group) => (++calls === 3 ? Promise.resolve(null) : evaluate(batch, settled, group)),
    });
    expect(result.end).toBe('stopped');
    expect(crews(result.teams)).toEqual([
      [102, 202, 304, 305, 306],
      [101, 201, 301, 302, 303],
    ]);
    expect(result.teams.every((t) => t.members[0] !== 306)).toBe(true);
    expect(select).not.toHaveBeenCalled();
  });

  it('reports the best teams as it goes, and their sum never gets smaller', async () => {
    const reports: BuildProgress[] = [];
    const value = (members: Members) => valueOf()(members) + (members.includes(306) && members.includes(303) ? 100 : 0);
    const { setup, asked } = setupOf([EMPTY, EMPTY], POOL, value, { onProgress: (p) => reports.push({ ...p }) });
    const result = await buildParties(setup);
    expect(reports[0]).toEqual({ phase: { kind: 'solo' }, evaluated: 0, teams: [] });
    const sums = reports.map((r) => sumOf(r.teams));
    expect(sums.every((sum, i) => i === 0 || sum >= sums[i - 1]!)).toBe(true);
    expect(sums.at(-1)).toBe(sumOf(result.teams));
    expect(reports.every((r, i) => i === 0 || r.evaluated >= reports[i - 1]!.evaluated)).toBe(true);
    expect(result.evaluated).toBe(new Set(asked).size);
    // 同じ並びは 1 回だけ計算する
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).toContain(membersKey([null, null, 306, null, null]));
  });

  it('lets an error of the evaluator through', async () => {
    const { setup } = setupOf([EMPTY, EMPTY], POOL, valueOf());
    await expect(buildParties({ ...setup, evaluate: () => Promise.reject(new Error('止まった')) })).rejects.toThrow(
      '止まった',
    );
  });
});
