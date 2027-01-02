// 2 段目の段 17 の PR 4（plan/design-skill-stage17.md 2.2・3.4 節。V-0601、C-0823〜C-0825）: ジル（841）。リロード完了時の付与（{ reloadEnd } の
// timed・状態の付与）、硫酸弾（状態 acidRound と、付くフレームの条件 selfState を持つ持続ダメージ）、バースト使用時の残弾数減少。1 回分が 0 フレームの
// リロード（リロード速度 99.96%▲）も、最終弾の発の中で込め終えた込め終わりとして書く
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../../sim/damage.ts';
import { planTeamRun } from '../../sim/frame/plan.ts';
import type { TeamInput } from '../../team.ts';
import { itemsOf } from '../../sim/effects/holders.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { rawDefinition } from '../../__tests__/data.ts';
import { fixedEnemy, fixedSlot, type FixedSlotOptions, fixedTeam } from '../../__tests__/teamHelpers.ts';

const JILL = 841;
const LITER = 82;
const DELTA = 20;
/** このテストの枠の、既定と違う所 */
const SLOT_OPTIONS: FixedSlotOptions = { condition: { coreHitRate: 1, distanceBonus: false, hitRate: 1 }, hp: true };

const enemy: EnemyInput = fixedEnemy({ element: 'Fire' });
const plan = (rids: number[]) => {
  const input: TeamInput = fixedTeam(
    rids.map((id) => fixedSlot(id, SLOT_OPTIONS)),
    rids.length - 1,
    { enemy },
  );
  return planTeamRun(input);
};

describe('硫酸弾の刻みのゲージ（C-1802）', () => {
  // 維持 1 秒なら、付き直し 1 回ごとに刻みの列が変わるので、1 パス目と 2 パス目の条件（acidRound）の見え方のずれが出る
  const shortDot = () => {
    const raw = structuredClone(rawDefinition(JILL)) as {
      skills: { skill2: { effects: { kind: string; durationRef?: number; durationSeconds?: number }[] } };
    };
    const dot = raw.skills.skill2.effects.find((e) => e.kind === 'dot')!;
    delete dot.durationRef;
    dot.durationSeconds = 1;
    return parseSkillDefinition(raw as never);
  };
  it.each([
    [[JILL], undefined],
    [[LITER, DELTA, JILL], undefined],
    [[JILL], shortDot()],
    [[LITER, DELTA, JILL], shortDot()],
  ])('reserves one hit of gauge on every tick of the damage over time: %j', (rids, parsed) => {
    const p = planTeamRun(
      fixedTeam(
        rids.map((id) => fixedSlot(id, id === JILL && parsed ? { ...SLOT_OPTIONS, parsed } : SLOT_OPTIONS)),
        rids.length - 1,
        { enemy },
      ),
    );
    const slotIndex = rids.length - 1;
    const ticks = p.skillHits.filter((h) => h.slotIndex === slotIndex && h.effect.dot !== undefined);
    const gauges = p.dotGauges.filter((g) => g.slotIndex === slotIndex);
    expect(gauges.length).toBeGreaterThan(parsed ? 30 : 100);
    expect(gauges.map((g) => [g.kind, g.frame])).toEqual(ticks.map((h) => ['tick', h.frame]));
    for (const g of gauges) expect(g.energy).toBe(22_000);
  });

  it('rejects a condition state that lasts until another state ends', () => {
    const raw = structuredClone(rawDefinition(JILL)) as {
      skills: { skill2: { effects: { kind: string; state?: string; durationUntil?: unknown }[] } };
    };
    const grants = raw.skills.skill2.effects.filter((e) => e.kind === 'timed' && e.state !== undefined);
    for (const grant of grants) grant.durationUntil = { stateEnd: 'prediction' };
    raw.skills.skill2.effects.push({ ...grants[0]!, state: 'prediction', durationUntil: 'battleEnd' } as never);
    expect(() => parseSkillDefinition(raw as never)).toThrow(/cannot last until another state ends/);
  });

  it('charges only while the condition holds', () => {
    const raw = structuredClone(rawDefinition(JILL)) as {
      skills: { skill2: { effects: { kind: string; state?: string }[] } };
    };
    raw.skills.skill2.effects = raw.skills.skill2.effects.filter((e) => e.kind !== 'timed' || e.state === undefined);
    const p = planTeamRun(
      fixedTeam([fixedSlot(JILL, { ...SLOT_OPTIONS, parsed: parseSkillDefinition(raw as never) })], 0, { enemy }),
    );
    expect(p.dotGauges).toEqual([]);
  });
});

describe('ジル単騎（バーストなし）', () => {
  const p = plan([JILL]);
  const log = p.shots[0]!;
  const magnum = itemsOf(p.history, { holder: 0, named: false, stat: 'normalAttackDamage' });

  it('reapplies Magnum Round on the frame after every reload completes, covering the 9 rounds of each magazine', () => {
    expect(log.reloadEnds!.length).toBeGreaterThan(10);
    expect(magnum.map((i) => i.start)).toEqual([0, ...log.reloadEnds!]);
    for (const item of magnum.slice(0, -1)) {
      expect(log.frames.filter((f) => item.start <= f && f < item.end)).toHaveLength(9);
    }
  });

  it('applies the acid damage over time once and ticks every second from one interval after the first shot (C-0129・C-0130)', () => {
    const ticks = p.skillHits.filter((h) => h.slotIndex === 0 && h.effect.dot !== undefined).map((h) => h.frame);
    expect(ticks[0]! - log.frames[0]!).toBeGreaterThanOrEqual(58);
    expect(ticks[0]! - log.frames[0]!).toBeLessThanOrEqual(60);
    for (let k = 1; k < ticks.length; k++) expect(ticks[k]! - ticks[k - 1]!).toBeGreaterThanOrEqual(58);
    // 付き直しで重ならない（1 秒に 1 tick）
    expect(ticks.length).toBeLessThanOrEqual(180);
    // 硫酸弾の状態は、付けた発の次のフレームに外れ、込め終わりで付き直す
    const acid = itemsOf(p.history, { holder: 0, named: true, state: 'acidRound' });
    const shots = new Set(log.frames);
    const starts = new Set([0, ...log.reloadEnds!]);
    for (const item of acid.filter((i) => i.end < p.frames)) {
      expect(starts.has(item.start)).toBe(true);
      // 射撃の回数のきっかけの解除で、付けた発の 2 フレーム後に閉じる（発のフレームでは状態を見る）
      expect(shots.has(item.end - 2)).toBe(true);
    }
  });
});

describe('リター（I）・デルタ（II）・ジル（III）のバースト', () => {
  const p = plan([LITER, DELTA, JILL]);
  const log = p.shots[2]!;
  const burst = p.schedule!.activations.find((a) => a.slotIndex === 2)!;

  it('drains the ammo on burst use and reloads in the window at the firing interval', () => {
    const drain = p.instants.find((x) => x.sourceSlotIndex === 2 && x.effect.kind === 'ammoDecrease')!;
    expect(drain.frame).toBeGreaterThanOrEqual(burst.frame);
    const inWindow = log.lastShotFrames!.filter((f) => f > drain.frame && f < drain.frame + 588);
    expect(inWindow.length).toBeGreaterThan(0);
    for (const last of inWindow) {
      const next = log.frames.find((f) => f > last)!;
      expect(next - last).toBeLessThanOrEqual(25);
    }
  });

  it('writes the reload end of a zero-frame reload and reapplies Magnum Round in the window', () => {
    const drain = p.instants.find((x) => x.sourceSlotIndex === 2 && x.effect.kind === 'ammoDecrease')!;
    const lastInWindow = log.lastShotFrames!.find((f) => f > drain.frame && f < drain.frame + 588)!;
    expect(log.reloadEnds).toContain(lastInWindow + 1);
    const starts = itemsOf(p.history, { holder: 2, named: false, stat: 'normalAttackDamage' }).map((i) => i.start);
    expect(starts).toContain(lastInWindow + 1);
  });
});

describe('読み込み', () => {
  const none = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
  const def = (effects: unknown[]) => ({
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-11-01',
    skills: { skill1: { effects }, skill2: none, burst: none },
  });

  it('accepts { reloadEnd } in timed and state grants, and burstUse in ammoDecrease', () => {
    expect(() =>
      parseSkillDefinition(
        def([
          {
            kind: 'timed',
            trigger: { reloadEnd: true },
            target: 'self',
            buffType: 'buff',
            stat: 'attack',
            ref: 1,
            durationRef: 2,
          },
        ]),
      ),
    ).not.toThrow();
    expect(() =>
      parseSkillDefinition(
        def([
          {
            kind: 'timed',
            state: 'acidRound',
            trigger: { reloadEnd: true },
            target: 'self',
            buffType: 'buff',
            durationUntil: 'battleEnd',
          },
        ]),
      ),
    ).not.toThrow();
    expect(() =>
      parseSkillDefinition(def([{ kind: 'ammoDecrease', trigger: 'burstUse', target: 'self', ref: 1 }])),
    ).not.toThrow();
    expect(() =>
      parseSkillDefinition(def([{ kind: 'ammoDecrease', trigger: 'battleStart', target: 'self', ref: 1 }])),
    ).toThrow(/weaponChangeEnd: true \}, \{ ended \}, \{ applied \} or "burstUse"/);
  });

  it('allows only selfState as a dot condition, and only the tick gauge with a plain selfState on a shot count', () => {
    const dot = { kind: 'dot', trigger: { count: 'normalShot' }, ref: 1, intervalSeconds: 1, durationRef: 2 };
    const cond = { selfState: { state: 'acidRound', present: true } };
    expect(() => parseSkillDefinition(def([{ ...dot, condition: cond }]))).not.toThrow();
    expect(() => parseSkillDefinition(def([{ ...dot, condition: { inFullBurst: true } }]))).toThrow();
    const ticking = { ...dot, condition: cond, firstTick: 'afterInterval', gaugeOnTick: true };
    expect(() => parseSkillDefinition(def([ticking]))).not.toThrow();
    expect(() => parseSkillDefinition(def([{ ...ticking, gaugeOnApply: true }]))).toThrow(/cannot charge the gauge/);
    expect(() => parseSkillDefinition(def([{ ...ticking, trigger: 'burstUse' }]))).toThrow(/plain selfState/);
    for (const selfState of [
      { state: 'acidRound', present: false },
      { state: 'acidRound', present: true, stacks: 2 },
    ])
      expect(() => parseSkillDefinition(def([{ ...ticking, condition: { selfState } }]))).toThrow(/plain selfState/);
    expect(() => parseSkillDefinition(def([{ ...dot, condition: cond, state: 'acidRound' }]))).toThrow(
      /cannot apply a state/,
    );
  });
});
