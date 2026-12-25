// ダメージの入らない時間（撃っても入らない・コードバリア・狙えない間のスキル。plan/design-boss-downtime-input.md 6 節）
import { describe, expect, it } from 'vitest';
import type { EnemyEvent, EnemyInput } from '../../damage.ts';
import { framesToGameSeconds, gameSecondsToFrame } from '../../time.ts';
import { fixedEnemy, fixedSlot, rangeEnemyWithEvents } from '../../__tests__/teamHelpers.ts';
import { runSimulation, type SimEvent, type SimInput, type SimResult } from '../engine.ts';

const ANIS_STAR = 17; // 電撃
const CINDERELLA_CW = 515;
const RAPI_RED_HOOD = 16; // 灼熱。電撃コードの敵に有利コードとして扱われる（C-0723）
const DOROTHY = 233; // 味方の与えたダメージを溜めて爆発（team）
const TRONY = 501; // 自分の発を溜めて爆発（self）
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
  });

  it('自分の発を溜める爆発（トロニー）は、入らない発では最大量に届かない', () => {
    const stored = (events: EnemyEvent[]) =>
      runSimulation({
        slots: [fixedSlot(TRONY)],
        enemy: fixedEnemy({ events }),
        durationSeconds: 60,
      }).skillHits.find((h) => h.accumulate?.source === 'self')!;
    const first = stored([]);
    const blocked = stored([{ kind: 'invulnerable', start: 2, end: 6 }]);
    expect(first.accumulate!.cap).toBeGreaterThan(0);
    expect([blocked.frame, blocked.hit.perActivation]).not.toEqual([first.frame, first.hit.perActivation]);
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
    expect(sim.totalDamage).toBeLessThan(plain.totalDamage);
    expectConsistent(sim);
  });
});
