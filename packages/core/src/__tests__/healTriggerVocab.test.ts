// 回復のきっかけの語彙（plan/design-heal-trigger-vocab.md）: heal の { applied }（状態が付いたフレームの次のフレームに当てる。2.1 節）と、
// きっかけ healedByOthers（自分が発動した効果でない回復を受けた時。2.2 節）。ナユタ（223）の S1 の自分の回復（C-1647）
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { appliedFrames } from '../sim/effects/timeline.ts';
import { timerFrames } from '../sim/effects/triggerFrames.ts';
import { replayEvents } from '../sim/effects/triggers.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { piecesOf } from './historyHelpers.ts';
import { fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const enemy: EnemyInput = fixedEnemy({ element: 'Fire' });
const team = (slots: TeamSlotInput[], controlledSlot = 0): TeamInput =>
  fixedTeam(slots, controlledSlot, { enemy, burst: false });

const NAYUTA = 223;
const YUKIKO = 871;
const ASUKA = 830;
const TORB = 192;
const RAPI = 10;

const empty = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
const defOf = (resourceId: number, effects: Record<string, unknown>[]) =>
  parseSkillDefinition({
    formatVersion: 1,
    resourceId,
    checkedAt: '2026-12-03',
    skills: { skill1: { effects }, skill2: empty, burst: empty },
  });

/** 自分の通常攻撃 every 回ごとに付く、維持 0 秒のカモフラージュ（付いた記録だけ） */
const marker = (every: number) => ({
  kind: 'timed',
  state: 'camouflage',
  trigger: { count: 'normalShot', every },
  target: 'self',
  buffType: 'buff',
  durationSeconds: 0,
});
const healOnApplied = (target: string) => ({ kind: 'heal', trigger: { applied: 'camouflage' }, target, ref: 1 });

describe('heal の { applied } の読み込み', () => {
  it('reads it on any target, and keeps a cooldown change on an applied trigger to self', () => {
    expect(defOf(TORB, [marker(5), healOnApplied('allies')]).skills.skill1.effects[1]).toMatchObject({
      kind: 'heal',
      trigger: { applied: 'camouflage' },
      target: 'allies',
    });
    const cooldown = { kind: 'cooldownReduction', trigger: { applied: 'camouflage' }, target: 'allies', ref: 1 };
    expect(() => defOf(TORB, [marker(5), cooldown])).toThrow(/must target "self"/);
  });

  it('rejects a heal on a state granted on an applied trigger or on being healed', () => {
    const chained = {
      kind: 'timed',
      state: 'batonPass',
      trigger: { applied: 'camouflage' },
      target: 'self',
      buffType: 'buff',
      durationSeconds: 0,
    };
    expect(() =>
      defOf(TORB, [marker(5), chained, { kind: 'heal', trigger: { applied: 'batonPass' }, target: 'self', ref: 1 }]),
    ).toThrow(/do not chain/);
    for (const trigger of ['healed', 'healedByOthers']) {
      const onHealed = {
        kind: 'timed',
        state: 'camouflage',
        trigger,
        target: 'self',
        buffType: 'buff',
        durationSeconds: 0,
      };
      expect(() => defOf(TORB, [onHealed, healOnApplied('self')])).toThrow(/retrigger every frame/);
    }
  });

  it('rejects a heal triggered by healed or healedByOthers', () => {
    for (const trigger of ['healed', 'healedByOthers']) {
      expect(() => defOf(TORB, [{ kind: 'heal', trigger, target: 'self', ref: 1 }])).toThrow(
        new RegExp(`cannot be triggered by "${trigger}"`),
      );
    }
  });
});

describe('heal の { applied } の 1 パス目', () => {
  it('heals on the frame after the state is applied, and opens the receiver effect from there', () => {
    const plan = planTeamRun(
      team([fixedSlot(TORB, { parsed: defOf(TORB, [marker(5), healOnApplied('allies')]) }), fixedSlot(ASUKA)]),
    );
    const applied = appliedFrames(plan.history, 'camouflage', 0);
    expect(applied.length).toBeGreaterThan(2);
    const toAsuka = plan.history.heals.filter((h) => h.slotIndex === 1).map((h) => h.frame);
    expect(toAsuka).toEqual(applied.map((f) => f + 1).filter((f) => f < plan.frames));
    const s1 = piecesOf(plan).filter(
      (w) => w.slotIndex === 1 && w.effect.source.resourceId === ASUKA && w.effect.source.skill === 'skill1',
    );
    expect(s1[0]!.start).toBeGreaterThanOrEqual(applied[0]! + 1);
  });
});

describe('ナユタの S1 の自分の回復（C-1647）', () => {
  it('heals itself on the frame after each Memory Absorption application, also after the 30-stack cap (59 times in 180 s)', () => {
    const plan = planTeamRun(fixedTeam([fixedSlot(NAYUTA)], 0, { enemy, burst: false, durationSeconds: 180 }));
    const heals = plan.history.heals.filter((h) => h.sourceSlotIndex === 0);
    expect(heals.every((h) => h.slotIndex === 0)).toBe(true);
    const expected = timerFrames(3, plan.frames, true).map((f) => f + 1);
    expect(heals.map((h) => h.frame)).toEqual(expected);
    expect(heals).toHaveLength(59);
  });

  it('does not heal the other allies', () => {
    const plan = planTeamRun(team([fixedSlot(NAYUTA), fixedSlot(ASUKA)]));
    expect(plan.history.heals.some((h) => h.sourceSlotIndex === 0 && h.slotIndex !== 0)).toBe(false);
  });
});

describe('きっかけ healedByOthers', () => {
  const onOthers = {
    kind: 'timed',
    state: 'camouflage',
    trigger: 'healedByOthers',
    target: 'self',
    buffType: 'buff',
    durationSeconds: 0,
  };
  const ownHeal = { kind: 'heal', trigger: { count: 'normalShot', every: 7 }, target: 'self', ref: 1 };

  it('fires on heals from another slot only, not on its own heals', () => {
    const plan = planTeamRun(team([fixedSlot(TORB, { parsed: defOf(TORB, [onOthers, ownHeal]) }), fixedSlot(YUKIKO)]));
    const toSelf = plan.history.heals.filter((h) => h.slotIndex === 0);
    const own = toSelf.filter((h) => h.sourceSlotIndex === 0).map((h) => h.frame);
    const others = toSelf.filter((h) => h.sourceSlotIndex === 1).map((h) => h.frame);
    expect(own.length).toBeGreaterThan(0);
    expect(others.length).toBeGreaterThan(0);
    expect(appliedFrames(plan.history, 'camouflage', 0)).toEqual([...new Set(others)].sort((a, b) => a - b));
  });

  it('fires on a shot-count heal from a later slot, which lands on the next frame', () => {
    const shotHeal = { kind: 'heal', trigger: { count: 'normalShot', every: 5 }, target: 'allies', ref: 1 };
    const plan = planTeamRun(
      team([
        fixedSlot(TORB, { parsed: defOf(TORB, [onOthers]) }),
        fixedSlot(RAPI, { parsed: defOf(RAPI, [shotHeal]) }),
      ]),
    );
    const fromRapi = plan.history.heals.filter((h) => h.slotIndex === 0 && h.sourceSlotIndex === 1).map((h) => h.frame);
    expect(fromRapi.length).toBeGreaterThan(0);
    const rapiShots = new Set(plan.shots[1]!.frames);
    expect(fromRapi.every((f) => rapiShots.has(f - 1))).toBe(true);
    expect(appliedFrames(plan.history, 'camouflage', 0)).toEqual(fromRapi);
  });

  it('is replayed from the heal records', () => {
    const heals = [
      { frame: 5, sourceSlotIndex: 0, slotIndex: 0 },
      { frame: 6, sourceSlotIndex: 1, slotIndex: 0 },
    ];
    const events = replayEvents(null, [null, null], 10, heals);
    const at = (f: number) => events.find((ev) => ev.frame === f)!;
    expect(at(5).healed).toEqual([true, false]);
    expect(at(5).healedByOthers).toBeUndefined();
    expect(at(6).healedByOthers).toEqual([true, false]);
  });
});

describe('シラツル（620）の誓約解除の書き方（plan/design-heal-trigger-vocab.md 2.4 節。C-1657）', () => {
  it('parses the oath shape', () => {
    const evidence = {
      kind: 'timed',
      state: 'proofOfViolation',
      trigger: 'healedByOthers',
      target: 'self',
      buffType: 'debuff',
      maxStacks: 3,
      durationUntil: 'battleEnd',
    };
    const released = {
      kind: 'timed',
      state: 'terminatedContract',
      trigger: { applied: 'proofOfViolation' },
      condition: { selfState: { state: 'proofOfViolation', stacks: 'full' } },
      target: 'self',
      buffType: 'buff',
      durationUntil: 'battleEnd',
    };
    const heal = {
      kind: 'heal',
      trigger: { count: 'fullChargeShot', every: 3 },
      target: 'allies',
      ref: 1,
      condition: { selfState: { state: 'terminatedContract', present: false } },
    };
    expect(() => defOf(TORB, [evidence, released, heal])).not.toThrow();
  });
});
