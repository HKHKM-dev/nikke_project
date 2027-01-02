// 的の表の無い敵では、ラピ：レッドフード（16）の粘着榴弾の付着に枠のコア命中率を使う（C-1884・C-1883）
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { runSimulation } from '../sim/engine.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { RANGE_BIGARMS, fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const solo = (enemy: EnemyInput) =>
  fixedTeam([fixedSlot(16, { condition: { coreHitRate: 0.7, distanceBonus: false } })], 0, { enemy });
const coreRates = (enemy: EnemyInput) => {
  const hits = planTeamRun(solo(enemy)).skillHits.filter((h) => h.effect.projectileStick === true);
  expect(hits.length).toBeGreaterThan(0);
  return [...new Set(hits.map((h) => h.hit.boost.core))];
};
const codes = (enemy: EnemyInput) => runSimulation(solo(enemy)).slots[0]!.notes.map((n) => n.code);

describe('粘着榴弾の付着のコアの割合', () => {
  it('uses the slot core hit rate on an enemy without a target table, and shows no unmeasured note', () => {
    const enemy = fixedEnemy({ hasCore: true });
    expect(coreRates(enemy)).toEqual([0.7]);
    expect(codes(enemy)).not.toContain('auto-attack-core-no-row');
  });

  it('never hits the core of an enemy without one', () => {
    expect(coreRates(fixedEnemy({ hasCore: false }))).toEqual([0]);
  });

  it('keeps reading the table row when the enemy has a target table', () => {
    const { autoAttacks: _, ...rest } = RANGE_BIGARMS.coreHitRate;
    const withoutRow = fixedEnemy({ hasCore: true, target: { ...RANGE_BIGARMS, coreHitRate: rest } });
    expect(coreRates(withoutRow)).toEqual([0]);
    expect(codes(withoutRow)).toContain('auto-attack-core-no-row');
    expect(coreRates(fixedEnemy({ hasCore: true, target: RANGE_BIGARMS }))).toEqual([1]);
  });
});
