// 使用武器の変更の攻撃で出る倍率ダメージのバーストゲージ（V-1064）: 量はヒットの時に持っている武器で決まる。使い手はモラン（281）とナユタ（223）の S1
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../sim/engine.ts';
import { gameSecondsToFrames } from '../../time.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { rawDefinition } from '../../__tests__/data.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from '../../__tests__/teamHelpers.ts';

const NAYUTA = 223;
type Raw = { skills: Record<'skill1' | 'burst', { effects: Record<string, unknown>[] }> };

describe('モラン（同じフレームに出る S1。gaugeHits と firesDuring）', () => {
  const r = runSimulation(fixedTeam([281, 20, 161], 2));
  const log = r.shots[0]!;
  const changed = new Set(log.weaponChangeShotFrames);
  const energies = (f: number) =>
    r.shotGauges.filter((g) => g.slotIndex === 0 && g.shotFrame === f).map((g) => g.energy);

  it('charges 2,000 per changed shot, and 2,000 more on every 5th hit of the battle', () => {
    expect(changed.size).toBeGreaterThan(0);
    log.frames.forEach((f, k) => {
      if (changed.has(f)) expect(energies(f)).toEqual((k + 1) % 5 === 0 ? [2000, 2000] : [2000]);
    });
  });

  it('charges nothing extra on a 5th hit of the base weapon', () => {
    const base = log.frames.filter((f, k) => (k + 1) % 5 === 0 && !changed.has(f));
    expect(base.length).toBeGreaterThan(0);
    for (const f of base) expect(energies(f)).toEqual([5000]);
  });
});

describe('ナユタ（37f 後に出る S1。gaugePerHit と自分の状態の条件）', () => {
  it.each([
    ['controlled', 2, 56000 * 2.5],
    ['AI', 0, 56000],
  ])('charges by the weapon held when S1 lands (%s)', (_name, controlled, attack) => {
    const r = runSimulation(fixedTeam([311, 91, 223], controlled));
    const log = r.shots[2]!;
    const uses = r.schedule!.activations.filter((a) => a.slotIndex === 2).map((a) => a.frame);
    let after = 0;
    for (const f of log.weaponChangeShotFrames!) {
      const gauges = r.shotGauges.filter((g) => g.slotIndex === 2 && g.shotFrame === f);
      const s1 = gauges.filter((g) => g.frame === f + 37);
      expect(gauges.find((g) => g.frame === f)!.energy).toBeCloseTo(attack, 6);
      expect(s1).toHaveLength(2);
      // 持ち替えは発動の 5f 後（C-1766）で、そこから 10 秒
      const held = f + 37 < uses.findLast((u) => u <= f)! + 5 + gameSecondsToFrames(10);
      if (!held) after++;
      for (const g of s1) expect(g.energy).toBeCloseTo(held ? 56000 : 2000, 6);
    }
    expect(after).toBeGreaterThan(0);
  });
});

describe('ナユタの条件と命中率', () => {
  const nayuta = (r: ReturnType<typeof runSimulation>) =>
    r.shots[2]!.weaponChangeShotFrames!.map((f) => r.shotGauges.filter((g) => g.slotIndex === 2 && g.shotFrame === f));

  it('charges nothing on S1 while self lacks the state of the condition', () => {
    // 条件を、変更後の最初の攻撃より前に切れる状態（発動から 1 秒）に替える
    const raw = structuredClone(rawDefinition<Raw>(NAYUTA));
    for (const e of raw.skills.skill1.effects) if (e.gaugePerHit === true) e.condition = { selfState: 'fervor' };
    raw.skills.burst.effects.push({
      kind: 'timed',
      state: 'fervor',
      trigger: 'burstUse',
      target: 'self',
      buffType: 'buff',
      durationSeconds: 1,
    });
    const edited = fixedSlot(NAYUTA, { parsed: parseSkillDefinition(raw) });
    const shots = nayuta(runSimulation(fixedTeam([311, 91, edited], 0)));
    expect(shots.length).toBeGreaterThan(0);
    for (const gauges of shots) expect(gauges).toHaveLength(1);
  });

  it('uses the bullet hit rate of the changed weapon (1 at every range), not that of the base SMG', () => {
    const slots = [311, 91, NAYUTA].map((id) => fixedSlot(id, { conditionMode: 'auto' }));
    const shots = nayuta(runSimulation(fixedTeam(slots, 0, { enemy: rangeEnemyWithEvents() })));
    expect(shots.length).toBeGreaterThan(0);
    for (const gauges of shots) expect(gauges[0]!.energy).toBeCloseTo(56000, 6);
  });
});

describe('語彙の検証', () => {
  const edited = (id: number, edit: (raw: Raw) => void) => {
    const raw = structuredClone(rawDefinition<Raw>(id));
    edit(raw);
    return () => parseSkillDefinition(raw);
  };

  it('accepts gaugeHits with firesDuring only for the weapon change', () => {
    const during = (firesDuring: string) =>
      edited(281, (raw) => {
        raw.skills.skill1.effects[0]!.trigger = { count: 'normalHit', everyRef: 3, firesDuring };
      });
    expect(during('weaponChange')).not.toThrow();
    expect(during('fullBurst')).toThrow(/except firesDuring weaponChange/);
  });

  it('accepts gaugePerHit only with a present selfState', () => {
    const on = (selfState: unknown) =>
      edited(223, (raw) => {
        raw.skills.skill1.effects[2]!.condition = { selfState };
      });
    expect(on('memoryIncineration')).not.toThrow();
    expect(on({ state: 'memoryIncineration', present: false })).toThrow(/gaugePerHit cannot be used with a condition/);
    expect(on({ state: 'memoryAbsorption', stacks: 2 })).toThrow(/gaugePerHit cannot be used with a condition/);
  });
});
