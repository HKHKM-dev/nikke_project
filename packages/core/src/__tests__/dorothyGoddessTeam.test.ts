// ドロシー：ゴッデス（474）を含む編成で、バーストの拡張武装展開（10 秒）と同じ窓に S1 の味方全体の攻撃力▲が乗り、バーストの使用から
// 1 秒おきに 5 ヒットが出るか。味方全体の攻撃ダメージ▲は 15 秒、S2 の持続回復は 10 秒ごと
import { describe, expect, it } from 'vitest';
import { effectFrameOf } from '../sim/burst/schedule.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { runSimulation } from '../sim/engine.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import { characterOf, rawDefinition } from './data.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

const DOROTHY = 474;
const auto = (id: number) => fixedSlot(id, { conditionMode: 'auto' });

describe('ドロシー：ゴッデスの定義', () => {
  const def = parseSkillDefinition(rawDefinition(DOROTHY));

  // S1 は値の番号の並びと文の並びが違う（自分の攻撃力▲ 02・味方全体の攻撃力▲ 03・自分の最大HP▲ 04）
  it('points the ATK ups at the self and the all-ally values', () => {
    const values = characterOf(DOROTHY).skills.skill1.values;
    const lv10 = def.skills.skill1.effects.flatMap((e) =>
      e.kind === 'passive' && e.stat === 'attack' ? [[e.target, Number(values[e.ref! - 1]!.at(-1))]] : [],
    );
    expect(lv10).toEqual([
      ['self', 30],
      ['allies', 80],
    ]);
  });
});

const TEAMS: Record<string, TeamInput> = {
  '撮影 T（アンカー + ジル + ドロシー：ゴッデス（操作））': fixedTeam([auto(351), auto(841), auto(DOROTHY)], 2, {
    enemy: rangeEnemyWithEvents(),
  }),
  '実戦寄り（リター + ドロシー：ゴッデス + ラピ：レッドフード + アリス + ジル）': fixedTeam(
    [82, DOROTHY, 16, 191, 841],
    2,
  ),
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const d = input.slots.findIndex((x) => x?.character.resourceId === DOROTHY);
  const plan = planTeamRun(input);
  const result = runSimulation(input);
  const starts = plan
    .schedule!.activations.filter((a) => a.slotIndex === d)
    .map(effectFrameOf)
    .filter((f) => f < plan.frames);
  const armament = itemsOf(plan.history, { holder: d, state: 'expansiveArmament' });
  const span = (w: { start: number; end: number }) => [w.start, w.end];

  it('gives her Expansive Armament for 10 s from each Burst, and the ATK up to all allies on the same windows', () => {
    expect(starts.length).toBeGreaterThan(2);
    expect(armament.map((w) => w.start)).toEqual(starts);
    for (const w of armament) if (w.end < plan.frames) expect(w.end - w.start).toBe(gameSecondsToFrames(10));
    input.slots.forEach((slot, holder) => {
      if (slot === null) return;
      const ups = itemsOf(plan.history, { sourceSlotIndex: d, holder, kind: 'while', stat: 'attack' });
      expect(ups.map(span)).toEqual(armament.map(span));
    });
  });

  it('gives all allies the Attack Damage up for 15 s', () => {
    input.slots.forEach((slot, holder) => {
      if (slot === null) return;
      const ups = itemsOf(plan.history, {
        sourceSlotIndex: d,
        holder,
        kind: 'timed',
        named: false,
        stat: 'attackDamage',
      });
      expect(ups.map((w) => w.start)).toEqual(starts);
      for (const w of ups) if (w.end < plan.frames) expect(w.end - w.start).toBe(gameSecondsToFrames(15));
    });
  });

  it('heals every 10 s from the start of battle, carrying the fraction of a frame', () => {
    const heals = plan.history.heals.filter((h) => h.sourceSlotIndex === d).map((h) => h.frame);
    const expected = Array.from({ length: 17 }, (_, k) => Math.ceil(((k + 1) * 10) / 0.017));
    expect([...new Set(heals)]).toEqual(expected);
  });

  it('fires 5 hits 1 s apart from each Burst, not one set per second', () => {
    const hits = result.skillHits.filter((h) => h.slotIndex === d).map((h) => h.frame);
    const expected = starts.flatMap((f) => [98, 157, 216, 275, 334].map((x) => f + x)).filter((f) => f < plan.frames);
    expect(hits).toEqual(expected);
  });
});
