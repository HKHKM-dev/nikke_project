// 2 段目の段 10 の PR 3（plan/design-skill-stage10.md 3.3 節）: トーブ（192・宝物の段階 3）のバースト（その場しのぎの奇跡）。
// 自分の状態のスタック数を付与のスタック数にする stacksFrom: { state }（応急改造スタックコピー）。録画 0676〜0678（V-0523）
import { describe, expect, it } from 'vitest';
import { effectFrameOf } from '../sim/burst/schedule.ts';
import type { EnemyInput } from '../sim/damage.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { SkillDefinition } from '../skills/types.ts';
import { gameSecondsToFrames } from '../time.ts';
import type { TeamInput } from '../team.ts';
import { rawDefinition } from './data.ts';
import { fixedEnemy, fixedSlot, type FixedSlotOptions } from './teamHelpers.ts';

const TOOB = 192;
const definitionOf = (id: number) => parseSkillDefinition(rawDefinition(id));
/** このテストの枠の、既定と違う所 */
const SLOT_OPTIONS: FixedSlotOptions = { hp: true, defence: true };

const enemy: EnemyInput = fixedEnemy({ element: 'Fire' });

/** 録画 0676・0677 と同じ編成（1 枠目トーブ・2 枠目ソルジャーF.A.（SG）・3 枠目 I-DOLL・サン（操作）） */
function run(toob: SkillDefinition = definitionOf(TOOB)) {
  const input: TeamInput = {
    slots: [
      fixedSlot(TOOB, { ...SLOT_OPTIONS, parsed: toob, treasurePhase: 3 }),
      fixedSlot(301, { ...SLOT_OPTIONS, parsed: definitionOf(301) }),
      fixedSlot(308, { ...SLOT_OPTIONS, parsed: definitionOf(308) }),
    ],
    enemy,
    durationSeconds: 180,
    burst: true,
    controlledSlot: 2,
  };
  const plan = planTeamRun(input);
  const bursts = plan.schedule!.activations.filter((a) => a.slotIndex === 0).map(effectFrameOf);
  return { plan, bursts };
}

const stacksAt = (items: { start: number; end: number; stack?: number }[], frame: number) =>
  Math.max(0, ...items.filter((i) => i.start <= frame && frame < i.end).map((i) => i.stack ?? 1));

describe('トーブ（宝物版）のバースト（その場しのぎの奇跡）', () => {
  it('grants all allies (and the SG ally twice) the Temporary Modification stack count for 15 s from the Burst', () => {
    const { plan, bursts } = run();
    expect(bursts.length).toBeGreaterThanOrEqual(8);
    const length = gameSecondsToFrames(15);
    for (const holder of [0, 1, 2]) {
      const items = itemsOf(plan.history, { holder, state: 'miracleOfMakeshifts' });
      for (const b of bursts.slice(0, 8)) {
        expect(stacksAt(items, b)).toBe(3);
        expect(stacksAt(items, b + length - 1)).toBe(3);
        expect(stacksAt(items, b + length)).toBe(0);
      }
      // ショットガンの味方（ソルジャーF.A.）にだけ、2 つ目の効果が重なる
      const sg = itemsOf(plan.history, { holder, state: 'miracleOfMakeshiftsShotgun' });
      expect(sg.length > 0).toBe(holder === 1);
    }
  });

  it('keeps the copied count after Temporary Modification ends, and grants nothing at 0 stacks', () => {
    // 応急改造を戦闘開始時に 3 スタック・12 秒だけ付ける形にする（1 回目のバーストの窓の途中で切れ、2 回目は 0 スタック）
    const def = rawDefinition<{ treasureSkills: Record<string, { effects: Record<string, unknown>[] }> }>(192);
    const copy = structuredClone(def);
    copy.treasureSkills.skill1!.effects = [
      {
        kind: 'timed',
        state: 'temporaryModification',
        trigger: 'battleStart',
        target: 'self',
        buffType: 'buff',
        maxStacks: 3,
        durationSeconds: 12,
        contents: [{ stat: 'maxAmmo', scaling: 'flat', ref: 3 }],
      },
      { kind: 'stackChange', state: 'temporaryModification', trigger: 'battleStart', target: 'self', amount: 2 },
    ];
    const { plan, bursts } = run(parseSkillDefinition(copy));
    const tm = itemsOf(plan.history, { holder: 0, state: 'temporaryModification' });
    const end = gameSecondsToFrames(12);
    expect(stacksAt(tm, end - 1)).toBe(3);
    expect(stacksAt(tm, end)).toBe(0);
    const [first, second] = bursts as [number, number];
    expect(first).toBeLessThan(end);
    const length = gameSecondsToFrames(15);
    expect(first + length).toBeGreaterThan(end);
    const items = itemsOf(plan.history, { holder: 2, state: 'miracleOfMakeshifts' });
    expect(stacksAt(items, end + 10)).toBe(3);
    expect(stacksAt(items, second + 10)).toBe(0);
  });

  describe('ミカ：スノーバディの S2（スタック可能バフ効果のスタック量▲）と一緒の時（C-1879・C-1880）', () => {
    /**
     * トーブのバーストだけを bursts のフレームに使う部隊。grant を渡すと、応急改造を、戦闘開始時に 90 秒付ける 1 つの付与に差し替える。
     * holdFrom からは、トーブは撃たない
     */
    const withMica = (grant: Record<string, unknown> | null, bursts: number[], holdFrom?: number) => {
      const raw = structuredClone(
        rawDefinition<{ treasureSkills: Record<string, { effects: Record<string, unknown>[] }> }>(TOOB),
      );
      if (grant !== null)
        raw.treasureSkills.skill1!.effects = [
          {
            kind: 'timed',
            state: 'temporaryModification',
            trigger: 'battleStart',
            target: 'self',
            buffType: 'buff',
            maxStacks: 3,
            durationSeconds: 90,
            contents: [{ stat: 'maxAmmo', scaling: 'flat', ref: 3 }],
            ...grant,
          },
        ];
      const plan = planTeamRun({
        slots: [
          fixedSlot(62, SLOT_OPTIONS),
          fixedSlot(TOOB, { ...SLOT_OPTIONS, parsed: parseSkillDefinition(raw), treasurePhase: 3 }),
        ],
        enemy,
        durationSeconds: 90,
        burst: true,
        controlledSlot: 1,
        manualBursts: bursts,
        noBurstSlots: [0],
        ...(holdFrom === undefined ? {} : { holdFire: [{ slotIndex: 1, ranges: [{ start: holdFrom, end: 5400 }] }] }),
      });
      return {
        at: (state: 'miracleOfMakeshifts' | 'temporaryModification', frame: number) =>
          stacksAt(itemsOf(plan.history, { holder: 1, state }), frame),
        bursts: plan.schedule!.activations.map(effectFrameOf),
        // 整理整頓ではなく奇跡に▲が当たったフレーム
        increases: plan.history.applications
          .filter((a) => a.state === 'miracleOfMakeshifts' && a.slotIndex === 1 && a.sourceSlotIndex === 0)
          .map((a) => a.frame),
      };
    };

    it('re-copies the count Temporary Modification had before the same increase', () => {
      const { at, increases } = withMica({}, [1200]);
      expect(increases.length).toBeGreaterThan(3);
      for (const f of increases) {
        expect(at('miracleOfMakeshifts', f)).toBe(at('temporaryModification', f - 1));
      }
      expect(at('miracleOfMakeshifts', increases.at(-1)!)).toBe(3);
    });

    it('drops to one stack when Temporary Modification is gone, and restarts the duration', () => {
      const { at, bursts, increases } = withMica(null, [1200], 1300);
      const gone = increases.find((f) => at('temporaryModification', f - 1) === 0)!;
      expect(at('miracleOfMakeshifts', gone - 1)).toBe(3);
      expect(at('miracleOfMakeshifts', gone)).toBe(1);
      expect(gone + 1).toBeLessThan(bursts[0]! + 2 * gameSecondsToFrames(15));
      expect(at('miracleOfMakeshifts', gone + gameSecondsToFrames(15) - 1)).toBe(1);
    });

    it('replaces the stacks when the Burst is used again, also on the frame of an increase', () => {
      const grant = { stackImmutable: true };
      const { increases } = withMica(grant, [1200]);
      const target = increases.find((f) => f > 1200 + gameSecondsToFrames(20))!;
      for (const second of [target - 1, target, target + 1]) {
        const { at, bursts } = withMica(grant, [1200, second]);
        expect(bursts).toHaveLength(2);
        for (let f = bursts[0]!; f < bursts[1]! + 300; f++) expect(at('miracleOfMakeshifts', f)).toBe(1);
      }
    });
  });

  it('a stackable-buff increase re-copies the base version by chance without raising the chance of being applied', () => {
    const input: TeamInput = {
      slots: [fixedSlot(62, SLOT_OPTIONS), fixedSlot(TOOB, SLOT_OPTIONS), fixedSlot(308, SLOT_OPTIONS)],
      enemy,
      durationSeconds: 180,
      burst: true,
      controlledSlot: 2,
      manualBursts: [1200],
      noBurstSlots: [0],
    };
    const plan = planTeamRun(input);
    const items = itemsOf(plan.history, { holder: 2, state: 'miracleOfMakeshifts' });
    const burst = effectFrameOf(plan.schedule!.activations.find((a) => a.slotIndex === 1)!);
    const scaleAt = (frame: number, level: number) =>
      items.find((i) => i.start <= frame && frame < i.end && (i.stack ?? 1) === level)?.scale ?? 0;
    const first = scaleAt(burst, 1);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    // 元の 15 秒を過ぎても▲で続き、付いている確率は上がらない
    const later = burst + gameSecondsToFrames(15) + 60;
    expect(scaleAt(later, 1)).toBeCloseTo(first, 10);
    expect(scaleAt(later, 3)).toBeGreaterThan(0);
    expect(scaleAt(later, 3)).toBeLessThan(first);
  });

  it('rejects malformed stacksFrom', () => {
    const def = rawDefinition<{ treasureSkills: Record<string, { effects: Record<string, unknown>[] }> }>(192);
    const withEffect = (patch: Record<string, unknown>) => {
      const copy = structuredClone(def);
      copy.treasureSkills.burst!.effects[0] = { ...copy.treasureSkills.burst!.effects[0], ...patch };
      return () => parseSkillDefinition(copy);
    };
    expect(withEffect({})).not.toThrow();
    expect(withEffect({ maxStacks: undefined })).toThrow(/stacksFrom \{ state \} needs maxStacks/);
    expect(withEffect({ stacksFrom: { state: 'miracleOfMakeshifts' } })).toThrow(/cannot count its own stacks/);
    expect(withEffect({ stacksFrom: { state: 'temporaryModification', counter: 'firepowerGauge' } })).toThrow(
      /expected \{ counter \}, \{ state \} or \{ allies \}/,
    );
    expect(withEffect({ stacksFrom: { state: 'hacked' } })).toThrow(/state/);
  });
});
