// 解除（removeState）のきっかけ { applied }（plan/design-shiratsuru-proof-clear.md 2.1 節）
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf, isStateOrigin } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { appliedFrames } from '../sim/effects/timeline.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const enemy: EnemyInput = fixedEnemy({ element: 'Fire' });
const team = (slots: TeamSlotInput[]): TeamInput => fixedTeam(slots, 0, { enemy, burst: false });

const TORB = 192;

const empty = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
const defOf = (effects: Record<string, unknown>[]) =>
  parseSkillDefinition({
    formatVersion: 1,
    resourceId: TORB,
    checkedAt: '2026-12-17',
    skills: { skill1: { effects }, skill2: empty, burst: empty },
  });

/** 自分の通常攻撃 every 回ごとに付く、10 秒のカモフラージュ */
const grant = (every: number) => ({
  kind: 'timed',
  state: 'camouflage',
  trigger: { count: 'normalShot', every },
  target: 'self',
  buffType: 'buff',
  durationSeconds: 10,
});
const removal = (extra: Record<string, unknown> = {}) => ({
  kind: 'removeState',
  state: 'camouflage',
  trigger: { applied: 'camouflage' },
  target: 'self',
  ...extra,
});

describe('解除の { applied } の読み込み', () => {
  it('parses a removal on an applied trigger of the own state', () => {
    const def = defOf([grant(5), removal({ condition: { selfState: { state: 'camouflage', stacks: 'full' } } })]);
    expect(def.skills.skill1.effects[1]).toMatchObject({ kind: 'removeState', trigger: { applied: 'camouflage' } });
  });

  it('rejects all allies for a state kept by self, and conditions other than selfState', () => {
    expect(() => defOf([grant(5), removal({ target: 'allies' })])).toThrow(/on all allies in the definition/);
    expect(() => defOf([grant(5), removal({ condition: { inFullBurst: false } })])).toThrow(/inFullBurst/);
  });

  it('rejects a removal on a state granted on an applied trigger (applied triggers do not chain)', () => {
    const chained = {
      kind: 'timed',
      state: 'batonPass',
      trigger: { applied: 'camouflage' },
      target: 'self',
      buffType: 'buff',
      durationUntil: 'battleEnd',
    };
    const onChained = { ...removal(), trigger: { applied: 'batonPass' } };
    expect(() => defOf([grant(5), chained, onChained])).toThrow(/applied triggers do not chain/);
  });
});

describe('解除の { applied } の件の一覧', () => {
  it('closes the state on the frame after it is applied', () => {
    const plan = planTeamRun(team([fixedSlot(TORB, { parsed: defOf([grant(5), removal()]) })]));
    const applied = appliedFrames(plan.history, 'camouflage', 0);
    expect(applied.length).toBeGreaterThan(2);
    const items = itemsOf(plan.history, { holder: 0 }).filter((i) => isStateOrigin(i.origin, 'camouflage'));
    // 付いたフレーム f の件は f + 1 で閉じる（f と f + 1 に付いている）。解除の無い 10 秒の維持より短い
    expect(items.map((i) => [i.start, i.end])).toEqual(applied.map((f) => [f, f + 2]));
  });

  it('skips the removal while the condition does not hold', () => {
    const def = defOf([grant(5), removal({ condition: { selfState: { state: 'batonPass', present: true } } })]);
    const plan = planTeamRun(team([fixedSlot(TORB, { parsed: def })]));
    const items = itemsOf(plan.history, { holder: 0 }).filter((i) => isStateOrigin(i.origin, 'camouflage'));
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.end - i.start > 2)).toBe(true);
  });
});
