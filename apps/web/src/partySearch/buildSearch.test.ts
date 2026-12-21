// 全部の編成を組む探索（buildSearch.ts）: 表から値を返す偽の評価器で、組める編成の数・出発点の並べ方・編成の間の交換・
// いまの編成からの入れ替え・候補でないニケを使わないこと・空きの残る組・選び直し（材料と、するとき）・編成への割り当て・
// 打ち切り・止めたとき・途中の結果が悪くならないこと・指定（固定するニケ・必ず入れるニケ）を守ることを見る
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
    groups: current.map(() => 0),
    controlledSlot: 2,
    stepOf,
    canFullBurst,
    evaluate: fake.evaluate,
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

describe('seedTeams with members placed first (plan/design-optimal-party-build-stage2b.md 2.4 節)', () => {
  const solo = (id: number) => id % 100;

  it('fills the steps a team is short of, counting the members placed first', () => {
    // 編成 01 に III（399）、編成 02 に I（199）が置いてある
    const placed = [
      [null, null, 399, null, null],
      [199, null, null, null, null],
    ];
    expect(seedTeams(POOL, stepOf, solo, 2, 5, placed)).toEqual([
      [102, 202, 399, 306, 305],
      [199, 201, 304, 303, 302],
    ]);
  });

  it('skips a team that is full, and spends no burst I or II on a team that cannot make a full burst', () => {
    // 編成 01 は 5 人とも置いてある。編成 02 は III が 4 人で、空きが 1 つ（I と II の両方は入らない）
    const placed = [
      [391, 392, 393, 394, 395],
      [396, 397, 398, 399, null],
      [null, null, null, null, null],
    ];
    const teams = seedTeams(POOL, stepOf, solo, 3, 5, placed);
    expect(teams[0]).toEqual(placed[0]);
    // 編成 02 の空きは、残ったニケ（値の大きい順）。I・II は編成 03 が先に取る
    expect(teams[2]).toEqual([102, 202, 306, 305, 304]);
    expect(teams[1]).toEqual([396, 397, 398, 399, 303]);
  });

  it('counts a member of every step placed first as a step the team is short of', () => {
    const placed = [[901, null, null, null, null]];
    // 全段階のニケを I に充てる: II と III を取る
    expect(seedTeams(POOL, stepOf, solo, 1, 5, placed)).toEqual([[901, 202, 306, 305, 304]]);
  });
});

describe('assignedTeams', () => {
  it('puts a team with a locked member on the party of that member first', () => {
    const [a, b, c] = [
      { members: [5, 4, 3, 2, 1], total: 3, group: 0 },
      { members: [10, 9, 8, 7, 6], total: 5, group: 0 },
      { members: [11, 12, 13, 14, 15], total: 9, group: 0 },
    ];
    // 編成 01 は a と顔ぶれが同じだが、7 を固定してある（7 のいる b を置く）。a は、残りの編成に値の順で置く
    const current = [[1, 2, 3, 4, 7], EMPTY, EMPTY];
    const locked = [new Set([7]), new Set<number>(), new Set<number>()];
    const none = current.map(() => new Set<number>());
    const groups = [0, 0, 0];
    expect(assignedTeams([a, b, c], current, locked, groups)).toEqual([b, c, a]);
    expect(assignedTeams([a, b, c], current, none, groups)).toEqual([c, b, a]);
  });

  it('puts a team on the party that has the same members, and the rest by value from the first party', () => {
    const [a, b, c] = [
      { members: [5, 4, 3, 2, 1], total: 3, group: 0 },
      { members: [10, 9, 8, 7, 6], total: 5, group: 0 },
      { members: [11, 12, 13, 14, 15], total: 9, group: 0 },
    ];
    const current = [EMPTY, [1, 2, 3, 4, 5], [20, 21, 22, 23, 24]];
    const none = current.map(() => new Set<number>());
    expect(assignedTeams([a, b, c], current, none, [0, 0, 0])).toEqual([c, a, b]);
    // 空の編成どうしは、顔ぶれが同じとは見ない
    const empty = { members: EMPTY, total: UNCOMPUTABLE, group: 0 };
    expect(assignedTeams([empty, b], [EMPTY, EMPTY], none.slice(0, 2), [0, 0])).toEqual([b, empty]);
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
    expect(
      assignedTeams(
        [a, b, c],
        [[1, 2, 3, 4, 5], EMPTY, EMPTY],
        [0, 1, 2].map(() => new Set<number>()),
        [0, 1, 1],
      ),
    ).toEqual([b, c, a]);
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

  it('keeps a locked member on its party, and does not move its team to another enemy', async () => {
    // 306 は、敵の組 1 でいちばん値が大きいが、編成 01（敵の組 0）に固定してある
    const current = [[306, null, null, null, null], EMPTY];
    const locked = [new Set([306]), new Set<number>()];
    const fake = setupOf(current, POOL, value, { groups: [0, 1], locked });
    const result = await buildParties(fake.setup);
    expect(result.teams[0]!.members).toContain(306);
    expect(result.teams.map((t, group) => t.total === value(t.members, group))).toEqual([true, true]);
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
    // 399 は候補でない（固定する編成のニケ・候補から除くニケ）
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

  describe('with directives (plan/design-optimal-party-build-stage2b.md 2.4 節)', () => {
    const NONE = new Set<number>();
    /** 進み具合に出た組の全部（k 個そろったもの）と、終わりの組 */
    async function teamsAlong(setup: BuildSetup) {
      const along: (readonly Scored[])[] = [];
      const result = await buildParties({
        ...setup,
        onProgress: (p) => {
          if (p.teams.length === setup.current.length) along.push(p.teams);
        },
      });
      return { result, all: [...along, result.teams] };
    }

    it('keeps a locked member in its party from the first teams to the last', async () => {
      // 301 は III でいちばん弱い。編成 02 に固定する
      const current = [EMPTY, [null, null, 301, null, null]];
      const { setup } = setupOf(current, POOL, valueOf(), { locked: [NONE, new Set([301])] });
      const { result, all } = await teamsAlong(setup);
      expect(all.length).toBeGreaterThan(1);
      for (const teams of all) {
        expect(teams[1]!.members).toContain(301);
        expect(teams[0]!.members).not.toContain(301);
      }
      expect(result.teams.flatMap((t) => t.members).sort()).toEqual(POOL);
      expect(sumOf(result.teams)).toBe(27);
    });

    it('does not exchange a locked member, even when the sum would get larger', async () => {
      // 306 と 303 が同じ編成にいると +100。306 を編成 01、303 を編成 02 に固定すると、起きない
      const value = (members: Members) =>
        valueOf()(members) + (members.includes(306) && members.includes(303) ? 100 : 0);
      const current = [
        [306, null, null, null, null],
        [303, null, null, null, null],
      ];
      const { setup } = setupOf(current, POOL, value, { locked: [new Set([306]), new Set([303])] });
      const { result, all } = await teamsAlong(setup);
      for (const teams of all) {
        expect(teams[0]!.members).toContain(306);
        expect(teams[1]!.members).toContain(303);
      }
      expect(sumOf(result.teams)).toBe(27);
    });

    it('keeps a locked member that is not a candidate, in the material to select again and in the start from the current teams', async () => {
      // 777 は候補でない（候補から除くニケ・スキル定義が無い）。編成 01 に固定する
      const current = [[101, 201, 301, 302, 777], EMPTY];
      const { setup, requests } = setupOf(current, POOL, valueOf(), { locked: [new Set([777]), NONE] });
      const { result, all } = await teamsAlong(setup);
      for (const teams of all) expect(teams[0]!.members).toContain(777);
      expect(result.teams[1]!.members).not.toContain(777);
      // 選び直しの材料に、777 のいる編成が入る。組には、777 が必ずいる
      expect(requests.length).toBeGreaterThan(0);
      for (const request of requests) {
        expect([...request.ids]).toContain(777);
        expect([...request.required!]).toEqual([777]);
      }
    });

    it('selects again only from the teams that keep the locked members of one party together', async () => {
      const current = [
        [101, 201, 301, null, null],
        [102, 202, null, null, null],
      ];
      const locked = [new Set([101, 301]), new Set([202])];
      const { setup, requests, known } = setupOf(current, POOL, valueOf(), { locked });
      // 値は大きいが、指定を守らない編成: 101 だけ（301 がいない）・101 と 202（2 つの編成の固定するニケ）
      known.push(
        { members: [101, 201, 302, 303, 304], total: 5000 },
        { members: [101, 202, 301, 303, 304], total: 5000 },
      );
      const result = await buildParties(setup);
      expect(result.teams[0]!.members).toEqual(expect.arrayContaining([101, 301]));
      expect(result.teams[1]!.members).toContain(202);
      expect(sumOf(result.teams)).toBe(27);
      for (const request of requests) {
        const teams = Array.from({ length: request.totals.length }, (_, i) => [...request.ids.slice(i * 5, i * 5 + 5)]);
        for (const ids of teams) {
          expect(ids.includes(101)).toBe(ids.includes(301));
          expect(ids.includes(101) && ids.includes(202)).toBe(false);
        }
        expect(Math.max(...request.totals)).toBeLessThan(5000);
      }
    });

    it('has a required member in the teams from the first to the last, in any party', async () => {
      // 151 は I で、値が飛び抜けて小さい（入れると合計が下がる）
      const pool = [...POOL, 151];
      const value = valueOf({ 151: -500 });
      const free = await buildParties(setupOf([EMPTY, EMPTY], pool, value).setup);
      expect(free.teams.flatMap((t) => t.members)).not.toContain(151);
      const { setup, requests } = setupOf([EMPTY, EMPTY], pool, value, { required: [151] });
      const { result, all } = await teamsAlong(setup);
      for (const teams of all) expect(teams.flatMap((t) => t.members)).toContain(151);
      expect(sumOf(result.teams)).toBe(27 - 1 - 500);
      expect(requests.every((request) => [...request.required!].includes(151))).toBe(true);
    });

    it('puts a required member in the start from the current teams: in an empty seat, or for the weakest member', async () => {
      const pool = [...POOL, 151];
      // 1 人だけの値は、301 がいちばん小さく、次が 302
      const value = valueOf({ 151: -500, 301: -3, 302: -2 });
      // いまの編成に空きが無い: いちばん弱い 301 と替える
      const full = [
        [101, 201, 302, 303, 304],
        [102, 202, 301, 305, 306],
      ];
      const swapped = setupOf(full, pool, value, { required: [151] });
      await buildParties(swapped.setup);
      expect(swapped.asked).toContain(membersKey([102, 202, 151, 305, 306]));
      // 301 を固定してあれば、次に弱い 302 と替える
      const locked = setupOf(full, pool, value, { required: [151], locked: [NONE, new Set([301])] });
      await buildParties(locked.setup);
      expect(locked.asked).toContain(membersKey([101, 201, 151, 303, 304]));
      // 空きがあれば、空きに置く（I が足りない編成 02 へ）
      const open = [
        [101, 201, 302, 303, 304],
        [null, 202, 301, 305, null],
      ];
      const placed = setupOf(open, pool, value, { required: [151] });
      await buildParties(placed.setup);
      expect(placed.asked.some((key) => key.startsWith('151,202,301,305,'))).toBe(true);
    });

    it('keeps the directives when stopped or cut at the limit', async () => {
      const pool = [...POOL, 151];
      const value = valueOf({ 151: -500 });
      const current = [EMPTY, [null, null, 301, null, null]];
      const extra = { required: [151], locked: [NONE, new Set([301])] };
      // 1 人だけの編成（10 件。固定した 301 は求めない）と出発点（2 件）で、上限に届く
      const limited = await buildParties(setupOf(current, pool, value, { ...extra, limit: 12 }).setup);
      expect(limited.end).toBe('limit');
      expect(limited.teams[1]!.members).toContain(301);
      expect(limited.teams.flatMap((t) => t.members)).toContain(151);
      const { setup, evaluate } = setupOf(current, pool, value, extra);
      let calls = 0;
      const stopped = await buildParties({
        ...setup,
        evaluate: (batch, settled, group) => (++calls === 3 ? Promise.resolve(null) : evaluate(batch, settled, group)),
      });
      expect(stopped.end).toBe('stopped');
      expect(stopped.teams[1]!.members).toContain(301);
      expect(stopped.teams.flatMap((t) => t.members)).toContain(151);
    });

    it('builds the teams one by one with the members of the directives placed first', async () => {
      // I の 2 人が同じ編成にいると +100（1 編成ずつ組むと、1 つの編成に入る）。102 を編成 02 に固定すると、101 は編成 02 に入る
      const value = (members: Members) =>
        valueOf()(members) + (members.includes(101) && members.includes(102) ? 100 : 0);
      const current = [EMPTY, [102, null, null, null, null]];
      const { setup } = setupOf(current, POOL, value, { locked: [NONE, new Set([102])] });
      const result = await buildParties(setup);
      expect(result.teams[1]!.members).toEqual(expect.arrayContaining([101, 102]));
      expect(sumOf(result.teams)).toBe(127);
    });
  });

  it('lets an error of the evaluator through', async () => {
    const { setup } = setupOf([EMPTY, EMPTY], POOL, valueOf());
    await expect(buildParties({ ...setup, evaluate: () => Promise.reject(new Error('止まった')) })).rejects.toThrow(
      '止まった',
    );
  });
});
