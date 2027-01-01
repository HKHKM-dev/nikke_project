// ダメージの入らない・減る時間（撃っても入らない・コードバリア・狙えない間のスキル・防御率の増加。plan/design-boss-downtime-input.md 6・11 節）
import { describe, expect, it } from 'vitest';
import type { EnemyEvent, EnemyInput } from '../damage.ts';
import { framesToGameSeconds, gameSecondsToFrame } from '../../time.ts';
import { fixedEnemy, fixedSlot, rangeEnemyWithEvents } from '../../__tests__/teamHelpers.ts';
import { runSimulation, type SimInput, type SimResult } from '../engine.ts';
import type { SimEvent } from '../traceEvents.ts';

const ANIS_STAR = 17; // 電撃
const CINDERELLA_CW = 515;
const RAPI_RED_HOOD = 16; // 灼熱。電撃コードの敵に有利コードとして扱われる（C-0723）
const DOROTHY = 233; // 味方の与えたダメージを溜めて爆発（team）
const TRONY = 501; // 自分の発を溜めて爆発（self）
const LITER = 82;
const DELTA = 20;
const WHALE = [ANIS_STAR, CINDERELLA_CW, 80, RAPI_RED_HOOD, 353];

function run(ids: readonly number[], events: readonly EnemyEvent[], enemy: Partial<EnemyInput> = {}): SimResult {
  const input: SimInput = {
    slots: ids.map((id) => fixedSlot(id)),
    enemy: fixedEnemy({ element: 'Electronic', ...enemy, events }),
    durationSeconds: 60,
    burst: true,
    trace: true,
  };
  return runSimulation(input);
}

type DamageEvent = Extract<SimEvent, { damage: number }>;
const damageEvents = (sim: SimResult): DamageEvent[] => sim.events.filter((e): e is DamageEvent => 'damage' in e);
const inside = (e: SimEvent, start: number, end: number): boolean =>
  gameSecondsToFrame(start) <= e.frame && e.frame < gameSecondsToFrame(end);

/** 合計・枠の合計・1 秒ごとの和が合う */
function expectConsistent(sim: SimResult): void {
  const { total, slots } = sim.damagePerSecond;
  expect(total.reduce((a, b) => a + b, 0) / sim.totalDamage).toBeCloseTo(1, 9);
  sim.slots.forEach((s, i) => {
    if (s !== null) expect(slots[i]!.reduce((a, b) => a + b, 0) / s.totalDamage).toBeCloseTo(1, 9);
  });
}

/** blocked のヒットだけが 0 で、ほかは出来事の無いときと同じか */
function expectOnlyBlocked(base: SimResult, sim: SimResult, blocked: (e: DamageEvent) => boolean): void {
  const events = damageEvents(sim);
  expect(events).toEqual(damageEvents(base).map((e) => (blocked(e) ? { ...e, damage: 0 } : e)));
  for (const kind of ['trigger', 'skillHit'] as const)
    expect(events.some((e) => e.kind === kind && blocked(e))).toBe(true);
  expectConsistent(sim);
}

describe('ダメージの入らない時間', () => {
  const base = run(WHALE, []);

  it('撃っても入らない時間は、全員の通常攻撃・バースト・倍率ダメージを、境目のフレームどおりに 0 にする', () => {
    const sim = run(WHALE, [
      { kind: 'invulnerable', start: 10, end: 14 },
      { kind: 'invulnerable', start: 12, end: 20 },
    ]);
    expectOnlyBlocked(base, sim, (e) => inside(e, 10, 20));
    expect(damageEvents(base).some((e) => e.kind === 'burst' && inside(e, 10, 20))).toBe(true);
    // 射撃・ゲージ・時刻表・効果は変わらない
    expect(sim.shots).toEqual(base.shots);
    expect(sim.schedule).toEqual(base.schedule);
    expect(sim.history.applications).toEqual(base.history.applications);
  });

  it('コードバリアは、通る属性と、有利コードとして扱われる攻撃（C-1742）だけを通す', () => {
    const barrier: EnemyEvent = { kind: 'barrier', passes: 'Iron', start: 10, end: 20 };
    const passing = new Set(
      base.slots.flatMap((s, i) =>
        s !== null && (s.character.element === 'Iron' || s.character.resourceId === RAPI_RED_HOOD) ? [i] : [],
      ),
    );
    expect(passing.has(WHALE.indexOf(ANIS_STAR))).toBe(false);
    expect(passing.has(WHALE.indexOf(RAPI_RED_HOOD))).toBe(true);
    expectOnlyBlocked(base, run(WHALE, [barrier]), (e) => inside(e, 10, 20) && !passing.has(e.slot));
    // 有利の扱いの効かない敵（鉄甲）では、灼熱のラピ：レッドフードは通らない（C-1742）
    const iron = run(WHALE, [{ ...barrier, passes: 'Wind' }], { element: 'Iron' });
    const rapi = damageEvents(iron).filter((e) => e.slot === WHALE.indexOf(RAPI_RED_HOOD) && inside(e, 10, 20));
    expect(rapi.length).toBeGreaterThan(0);
    expect(rapi.every((e) => e.damage === 0)).toBe(true);
  });

  it('狙えない間のスキルのダメージは、blocksSkills のときだけ 0 にする（隠れるまでの発は残す）', () => {
    const jump: EnemyEvent = { kind: 'untargetable', start: 10, end: 20 };
    const jumped = run(WHALE, [jump]);
    expectConsistent(jumped);
    expect(damageEvents(jumped).some((e) => e.kind === 'skillHit' && inside(e, 10, 20) && e.damage > 0)).toBe(true);
    const sim = run(WHALE, [{ ...jump, blocksSkills: true }]);
    expect(damageEvents(sim)).toEqual(
      damageEvents(jumped).map((e) => (e.kind !== 'trigger' && inside(e, 10, 20) ? { ...e, damage: 0 } : e)),
    );
    expectConsistent(sim);
  });

  it('溜めて爆発するダメージは、入らない間の分を溜めず、入らない間の爆発も 0', () => {
    const explosions = (sim: SimResult) => sim.skillHits.filter((h) => h.accumulate !== undefined);
    const ids = [DOROTHY, 80, TRONY];
    // 全部の時間が入らなければ、どの爆発も 0
    expect(run(ids, [{ kind: 'invulnerable', start: 0, end: 60 }]).totalDamage).toBe(0);
    // 最大量で切られない爆発（ドロシー）は、溜める窓の中に入らない時間があると小さくなる
    const target = explosions(run(ids, [])).find(
      (h) => h.accumulate!.source === 'team' && h.hit.perActivation < h.accumulate!.cap,
    )!;
    const from = Math.ceil(framesToGameSeconds(target.accumulate!.start));
    const sim = run(ids, [{ kind: 'invulnerable', start: from, end: from + 2 }]);
    const same = explosions(sim).find((h) => h.frame === target.frame && h.slotIndex === target.slotIndex)!;
    expect(same.hit.perActivation).toBeGreaterThan(0);
    expect(same.hit.perActivation).toBeLessThan(target.hit.perActivation);
    expectConsistent(sim);
    // 溜めた後の、爆発のフレームだけが入らない
    const at = framesToGameSeconds(target.frame);
    const missed = explosions(run(ids, [{ kind: 'invulnerable', start: at, end: at + 0.1 }])).find(
      (h) => h.frame === target.frame && h.slotIndex === target.slotIndex,
    )!;
    expect(missed.accumulate).toEqual(target.accumulate);
    expect(missed.hit.perActivation).toBe(0);
  });

  const reduction = (start: number, end: number, percent = 60): EnemyEvent => ({
    kind: 'damageReduction',
    percent,
    start,
    end,
  });

  it('受けるダメージが減る時間は、全部のヒットに倍率を掛ける。重なりは大きいほうだけを使い、入らない攻撃は 0 のまま', () => {
    const sim = run(WHALE, [
      reduction(10, 20),
      reduction(15, 25, 30),
      { kind: 'barrier', passes: 'Iron', start: 18, end: 19 },
      { kind: 'invulnerable', start: 11, end: 12 },
    ]);
    const passes = (e: DamageEvent): boolean =>
      base.slots[e.slot]!.character.element === 'Iron' || e.slot === WHALE.indexOf(RAPI_RED_HOOD);
    const factor = (e: DamageEvent): number => {
      if (inside(e, 11, 12) || (inside(e, 18, 19) && !passes(e))) return 0;
      if (inside(e, 10, 20)) return 0.4;
      return inside(e, 20, 25) ? 0.7 : 1;
    };
    const events = damageEvents(sim);
    const plain = damageEvents(base);
    expect(events).toHaveLength(plain.length);
    events.forEach((e, i) => expect(e.damage).toBeCloseTo(plain[i]!.damage * factor(plain[i]!), 4));
    for (const kind of ['trigger', 'burst', 'skillHit'] as const)
      expect(plain.some((e) => e.kind === kind && factor(e) === 0.4)).toBe(true);
    expectConsistent(sim);
    expect(sim.shots).toEqual(base.shots);
    expect(sim.schedule).toEqual(base.schedule);
    expect(sim.history.applications).toEqual(base.history.applications);
  });

  it('全部の時間が減れば、溜めて爆発しない編成の合計は、着弾・部分チャージの発も含めて倍率どおりになる', () => {
    const { target, landings } = rangeEnemyWithEvents();
    const total = (id: number, events: EnemyEvent[]) => {
      const sim = runSimulation({
        slots: [fixedSlot(id, { conditionMode: 'auto' })],
        enemy: fixedEnemy({ target, landings, events: [{ kind: 'untargetable', start: 14, end: 20 }, ...events] }),
        durationSeconds: 60,
        burst: true,
      });
      expectConsistent(sim);
      return sim.totalDamage;
    };
    for (const id of [ANIS_STAR, 183]) expect(total(id, [reduction(0, 60)]) / total(id, [])).toBeCloseTo(0.4, 9);
  });

  it('溜めて爆発するダメージは、減った分を溜め、減る時間の爆発にも最大量で切った後に倍率を掛ける', () => {
    // トロニーの爆発が窓に混ざると二重に減るので、ドロシーの爆発だけの編成で見る
    const ids = [DOROTHY, 80];
    const explosions = (sim: SimResult) => sim.skillHits.filter((h) => h.accumulate !== undefined);
    const plain = explosions(run(ids, []));
    const target = plain.find((h) => h.accumulate!.source === 'team' && h.hit.perActivation < h.accumulate!.cap)!;
    const valueWith = (start: number, end: number): number =>
      explosions(run(ids, [reduction(start, end)])).find(
        (h) => h.frame === target.frame && h.slotIndex === target.slotIndex,
      )!.hit.perActivation;
    const at = framesToGameSeconds(target.frame);
    const from = framesToGameSeconds(target.accumulate!.start);
    expect(valueWith(at, at + 0.1) / target.hit.perActivation).toBeCloseTo(0.4, 9);
    expect(valueWith(from, at) / target.hit.perActivation).toBeCloseTo(0.4, 9);
    expect(valueWith(from, at + 0.1) / target.hit.perActivation).toBeCloseTo(0.16, 9);
  });

  it('入らない間に隠れて撃った部分チャージの発も 0 で、合計と 1 秒ごとの和が合う', () => {
    const events: EnemyEvent[] = [
      { kind: 'untargetable', start: 14, end: 20 },
      { kind: 'invulnerable', start: 12, end: 16 },
    ];
    const sim = run(WHALE, events);
    expect(sim.shots.some((s) => s?.partialShots?.some((p) => inside({ frame: p.frame } as SimEvent, 12, 16)))).toBe(
      true,
    );
    expectConsistent(sim);
  });

  it('自分の発を溜める爆発（トロニー）は、入らない発では最大量に届かない', () => {
    const condition = { coreHitRate: 1, distanceBonus: false, hitRate: 1 };
    const explosions = (events: EnemyEvent[]) =>
      runSimulation({
        slots: [LITER, DELTA, TRONY].map((id) => fixedSlot(id, { condition, hp: true })),
        enemy: fixedEnemy({ element: 'Fire', events }),
        durationSeconds: 180,
        burst: true,
        controlledSlot: 2,
      }).skillHits.filter((h) => h.accumulate?.source === 'self');
    const full = explosions([]).find((h) => h.accumulate!.capped)!;
    const { start, end } = full.accumulate!;
    // 付いた後の発が入らなければ、同じ窓が最大量に届かず、切れる時まで続く
    const blocked = explosions([
      { kind: 'invulnerable', start: framesToGameSeconds(start), end: framesToGameSeconds(end) },
    ]).find((h) => h.accumulate!.start === start)!;
    expect(blocked.accumulate!.capped).toBeUndefined();
    expect(blocked.frame).toBeGreaterThan(full.frame);
    // 受けるダメージが減る間の発も、減った値で溜めるので、最大量に届かない
    const reduced = explosions([reduction(0, 180)]);
    expect(reduced.length).toBeGreaterThan(0);
    expect(reduced.some((h) => h.accumulate!.capped)).toBe(false);
  });

  it('着弾で出す射撃ごとの倍率ダメージは、着弾のフレームで見る', () => {
    const { target, landings } = rangeEnemyWithEvents();
    const input = (events: EnemyEvent[]): SimInput => ({
      slots: [fixedSlot(ANIS_STAR, { conditionMode: 'auto' })],
      enemy: fixedEnemy({ target, landings, events }),
      durationSeconds: 60,
    });
    const plain = runSimulation(input([]));
    const sim = runSimulation(input([{ kind: 'invulnerable', start: 10, end: 20 }]));
    expect(plain.slots[0]!.segments[0]!.landedShots).toBeGreaterThan(0);
    expect(sim.damagePerSecond.total[15]).toBe(0);
    expectConsistent(sim);
    // 発射の後から次の発射までだけが入らないとき、着弾の分だけが減る
    const [fired, next] = plain.shots[0]!.frames.slice(20, 22) as [number, number];
    const late = runSimulation(
      input([{ kind: 'invulnerable', start: framesToGameSeconds(fired + 1), end: framesToGameSeconds(next) }]),
    );
    expect(late.slots[0]!.segments.map((s) => s.hitTriggers)).toEqual(plain.slots[0]!.segments.map((s) => s.triggers));
    expect(late.totalDamage).toBeLessThan(plain.totalDamage);
    expectConsistent(late);
    // 部分チャージの発の着弾も同じ（チャージ武器の 183）
    const charge = runSimulation({
      ...input([
        { kind: 'untargetable', start: 14, end: 20 },
        { kind: 'invulnerable', start: 12, end: 18 },
      ]),
      slots: [fixedSlot(183, { conditionMode: 'auto' })],
      burst: true,
    });
    expect(charge.shots[0]!.partialShots?.length).toBeGreaterThan(0);
    expectConsistent(charge);
  });
});
