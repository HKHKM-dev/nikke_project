import { describe, expect, it } from 'vitest';
import { computeTriggerDamage, type TriggerDamageInput } from '../damage.ts';
import {
  DISPLAYED_HIT_FORM,
  decimalHitValue,
  displayedHit,
  hitFactorsOf,
  hitFormHit,
  type HitFactors,
  type HitForm,
} from '../hitValue.ts';
import { makeCharacter } from '../../__tests__/fixtures.ts';
import { fixedEnemy } from '../../__tests__/teamHelpers.ts';

const factors = (
  base: number,
  weapon: number,
  charge: [number, number],
  group: [number, number, number, number],
  ate: [number, number, number],
): HitFactors => ({
  base,
  weapon,
  pellets: 1,
  chargeScaled: charge[0],
  chargeAdd: charge[1],
  group: { core: group[0], crit: group[1], distance: group[2], fullBurst: group[3] },
  attackDamage: ate[0],
  damageTaken: ate[1],
  element: ate[2],
});

describe('通常攻撃の 1 ヒットの表示の整数（C-1688）', () => {
  // 実測は観測値の値（1515-16・1515-17・1541-03・1542-03・1542-05）。十進の倍精度の四捨五入は、初めの 3 つで実測と違う
  const cells: [HitFactors, number][] = [
    [factors(266344, 6904, [25000, 52800], [10000, 0, 0, 5000], [10448, 420, 1000]), 8382518],
    [factors(296322, 6904, [25000, 52800], [10000, 0, 0, 5000], [10448, 420, 1000]), 9326001],
    [factors(195213, 81342, [30000, 0], [10000, 0, 0, 5000], [0, 2820, 1000]), 16794442],
    [factors(171471, 81342, [30000, 0], [10000, 0, 0, 5000], [0, 3223, 1000]), 15215614],
    [factors(171471, 81342, [30000, 0], [10000, 5000, 3000, 5000], [0, 3223, 1000]), 20084610],
  ];

  it('実測の整数と合う', () => {
    for (const [x, measured] of cells) expect(displayedHit(x)).toBe(measured);
    for (const [x, measured] of cells.slice(0, 3)) expect(Math.round(decimalHitValue(x))).not.toBe(measured);
  });

  it('置いただけの作り方（G と、受けるダメージ▲の倍精度の和・十進の値）は、これらのセルの整数を変えない', () => {
    const forms: HitForm[] = (['G1', 'G2', 'G3'] as const).flatMap((group) =>
      (['sum', 'decimal'] as const).map((taken) => ({ ...DISPLAYED_HIT_FORM, group, taken })),
    );
    for (const [x, measured] of cells) for (const form of forms) expect(hitFormHit(x, form)).toBe(measured);
  });

  it('受けるダメージ▲の乗数を単精度に丸める形（C-1675 の候補 H）とは整数が分かれる', () => {
    const [x, measured] = cells[0]!;
    expect(hitFormHit(x, { ...DISPLAYED_HIT_FORM, taken: 'single' })).toBe(measured + 1);
  });

  it('SG は 1 トリガーの値をペレットの数で割ってから四捨五入する', () => {
    const x = { ...factors(99900, 20140, [10000, 0], [0, 0, 0, 0], [0, 0, 0]), pellets: 10 };
    expect(displayedHit(x)).toBe(Math.round(decimalHitValue(x)));
    expect(displayedHit(x)).toBe(20120);
  });
});

describe('通常攻撃の 1 トリガーの値からの因子の取り出し', () => {
  const input = (overrides: Partial<TriggerDamageInput> = {}): TriggerDamageInput => ({
    character: makeCharacter(),
    growth: { level: 1, grade: 0, core: 0 },
    enemy: fixedEnemy({ defence: 100, element: 'Wind' }),
    condition: { coreHitRate: 0.4, distanceBonus: true },
    ...overrides,
  });

  it('パターンの項だけを差し替えた因子になり、十進の値は期待値から組み直した値と合う', () => {
    const { character, enemy } = input();
    const t = computeTriggerDamage(input());
    const x = hitFactorsOf(t, character, enemy.hasCore, { core: true, crit: false, distance: true })!;
    expect(x.base).toBe(900);
    expect(x.weapon).toBe(1365);
    expect(x.group).toEqual({ core: 10000, crit: 0, distance: 3000, fullBurst: 0 });
    expect(x.element).toBe(1000);
    const rebuilt = (t.normal / t.boost.total) * 2.3;
    expect(decimalHitValue(x)).toBeCloseTo(rebuilt, 6);
    expect(Math.abs(displayedHit(x) - rebuilt)).toBeLessThan(1);
  });

  it("距離ボーナスが 1e-4 単位の整数に乗らない区間（'model' の平均）は undefined", () => {
    const { character, enemy } = input();
    const t = computeTriggerDamage(input());
    const averaged = { ...t, boost: { ...t.boost, distance: 0.3 / 7 } };
    expect(hitFactorsOf(averaged, character, enemy.hasCore, { core: false, crit: false, distance: 'model' })).toBe(
      undefined,
    );
    expect(hitFactorsOf(t, character, enemy.hasCore, { core: false, crit: false, distance: 'model' })).toBeDefined();
  });
});
