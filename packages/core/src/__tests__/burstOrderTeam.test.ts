// バーストの撃つ順（TeamInput.burstOrder。plan/design-burst-order.md 2 節の試算の編成。スペック固定・射撃場）
import { describe, expect, it } from 'vitest';
import { runSimulation } from '../sim/engine.ts';
import type { TeamInput } from '../team.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from './teamHelpers.ts';

const MAST_RM = 354;
const CROWN = 330;
const slots = [MAST_RM, CROWN, 513, 870, 871].map((id) =>
  fixedSlot(id, {
    conditionMode: 'auto',
    condition: { coreHitRate: 1, distanceBonus: true, hitRate: 1 },
    hp: true,
    defence: true,
  }),
);
const run = (extra: Partial<TeamInput> = {}, order = slots) => {
  const sim = runSimulation(fixedTeam(order, 2, { enemy: rangeEnemyWithEvents(), ...extra }));
  return { total: sim.totalDamage, fullBursts: sim.schedule!.fullBurstWindows.length };
};

describe('burstOrder in a team', () => {
  it('beats both autos with Crown, Crown, Mast, and loses full bursts by waiting for the stun with Mast, Crown, Crown', () => {
    const mastLeft = run();
    const crownLeft = run({}, [slots[1]!, slots[0]!, ...slots.slice(2)]);
    const best = run({ burstOrder: { Step2: [1, 1, 0] } });
    const waiting = run({ burstOrder: { Step2: [0, 1, 1] } });
    expect(best.total).toBeGreaterThan(mastLeft.total);
    expect(best.total).toBeGreaterThan(crownLeft.total);
    expect(best.fullBursts).toBe(mastLeft.fullBursts);
    expect(waiting.fullBursts).toBeLessThan(best.fullBursts);
    expect(waiting.total).toBeLessThan(crownLeft.total);
  });

  it('gives the auto result for an empty order, and needs the dynamic burst model', () => {
    expect(run({ burstOrder: {} })).toEqual(run());
    expect(() => run({ burstOrder: {}, burst: false })).toThrow(/burstOrder needs burst/);
    expect(() => run({ burstOrder: {}, burstModel: 'fixed' })).toThrow(/burstOrder needs the dynamic/);
  });
});
