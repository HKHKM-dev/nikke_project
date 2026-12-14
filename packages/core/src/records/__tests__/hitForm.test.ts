import { describe, expect, it } from 'vitest';
import { computeBurstHit, type BurstHitInput, type ResolvedSkillDamage } from '../../skills/burstDamage.ts';
import { DISPLAYED_HIT_FORM, decimalHitValue, hitFormHit, type HitFactors } from '../../hitValue.ts';
import {
  HIT_FORM_C1688,
  HIT_FORM_C1688_DECIMAL,
  HIT_FORM_CANDIDATES,
  HIT_FORM_H,
  hitFormGroupsText,
  isPartialChargeShot,
  skillHitFactorsOf,
} from '../hitForm.ts';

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
const roundD = (x: HitFactors) => Math.round(decimalHitValue(x));

describe('1 ヒットの計算の形の候補（V-0946）', () => {
  it('候補は R 16 × G 3 × C 3', () => {
    expect(HIT_FORM_CANDIDATES).toHaveLength(144);
  });

  it('C-1688 の形は、モデルが通常攻撃の 1 ヒットに使う形と同じもの', () => {
    expect(HIT_FORM_C1688).toEqual(DISPLAYED_HIT_FORM);
  });

  // V-0945: 丸めの境のセル。実測は観測値の値
  it('D で 1 ずれ、H で合うセル（1512-02・0118-09・1271-19）', () => {
    const cells: [HitFactors, number][] = [
      [factors(414553, 6904, [25000, 0], [10000, 0, 3000, 0], [0, 0, 0]), 1645693],
      [factors(99825, 873, [10000, 0], [0, 5000, 3000, 0], [0, 0, 0]), 15686],
      [factors(644401, 6100, [25000, 0], [10000, 0, 3000, 5000], [0, 0, 1000]), 3026752],
    ];
    for (const [x, measured] of cells) {
      expect(roundD(x)).not.toBe(measured);
      expect(hitFormHit(x, HIT_FORM_H)).toBe(measured);
    }
  });

  it('H が壊すチャージダメージ▲のセル（0776-05・0287-05）は、D と R-ETA/G2/C1 で合う', () => {
    const cells: [HitFactors, number][] = [
      [factors(363406, 6904, [25000, 52800], [10000, 0, 0, 5000], [8448, 420, 1000]), 10318633],
      [factors(170540, 10560, [30000, 4181], [10000, 0, 0, 0], [11470, 390, 0]), 2746329],
    ];
    for (const [x, measured] of cells) {
      expect(roundD(x)).toBe(measured);
      expect(hitFormHit(x, HIT_FORM_H)).not.toBe(measured);
      expect(hitFormHit(x, { range: 'ETA', group: 'G2', charge: 'C1', taken: 'single' })).toBe(measured);
    }
  });

  // V-0946 の予測ファイルの指標の note の値
  it('予測の指標 m02: 属性が範囲に入るかで分かれる', () => {
    const x = factors(161339, 6904, [25000, 0], [10000, 0, 3000, 0], [4099, 0, 1000]);
    expect(hitFormGroupsText(x)).toBe(
      '993319 = R-E R-AE R-EA R-TE R-ET R-ATE R-AET R-TAE R-TEA R-EAT R-ETA ／ 993320 = R0 R-A R-T R-AT R-TA',
    );
  });

  it('予測の指標 s21: 範囲と C で分かれる', () => {
    const x = factors(296322, 6904, [25000, 52800], [0, 5000, 3000, 5000], [10448, 420, 1000]);
    expect(hitFormGroupsText(x)).toBe(
      '8579921 = R0 R-E R-AE R-EA R-TE R-ET R-AET R-TEA R-EAT R-ETA ×（G1C1 G1C2 G2C1 G2C2 G3C1 G3C2） ／ ' +
        '8579922 = 範囲はどれでも ×（G1C3 G2C3 G3C3）、R-A R-T R-AT R-TA R-ATE R-TAE ×（G1C1 G1C2 G2C1 G2C2 G3C1 G3C2）',
    );
  });

  it('G の軸で分かれるセル（コアダメージ▲で項が半端な値）', () => {
    const x = factors(183311, 6904, [25000, 4000], [14007, 0, 3000, 0], [2045, 0, 1000]);
    const hits = new Set(HIT_FORM_CANDIDATES.filter((c) => c.range === '').map((c) => hitFormHit(x, c)));
    expect(hits.size).toBeGreaterThan(1);
  });

  it('部分チャージの発は、発のフレームで見分ける（進みが 0 でも）', () => {
    const result = { shots: [{ partialShots: [{ frame: 120, progress: 0 }] }, {}] } as unknown as Parameters<
      typeof isPartialChargeShot
    >[0];
    expect(isPartialChargeShot(result, 0, 120)).toBe(true);
    expect(isPartialChargeShot(result, 0, 121)).toBe(false);
    expect(isPartialChargeShot(result, 1, 120)).toBe(false);
  });

  // V-0946: H と C-1688 の形で整数が分かれるセル（1515-16・1515-17）。実測は C-1688 の形と合う
  it('C-1688 の形は、H から受けるダメージ▲の乗数だけを単精度に丸めない', () => {
    const cells: [HitFactors, number][] = [
      [factors(266344, 6904, [25000, 52800], [10000, 0, 0, 5000], [10448, 420, 1000]), 8382518],
      [factors(296322, 6904, [25000, 52800], [10000, 0, 0, 5000], [10448, 420, 1000]), 9326001],
    ];
    for (const [x, measured] of cells) {
      expect(hitFormHit(x, HIT_FORM_H)).toBe(measured + 1);
      expect(hitFormHit(x, HIT_FORM_C1688)).toBe(measured);
      expect(hitFormHit(x, HIT_FORM_C1688_DECIMAL)).toBe(measured);
    }
    // 受けるダメージ▲が無ければ H と同じ
    const plain = factors(414553, 6904, [25000, 0], [10000, 0, 3000, 0], [0, 0, 0]);
    expect(hitFormHit(plain, HIT_FORM_C1688)).toBe(hitFormHit(plain, HIT_FORM_H));
  });

  // V-0959: 倍率ダメージのセルのうち、H と C-1688 の形で整数が分かれる 2 セル（0740-25・0830-12）
  it('倍率ダメージのセルで、H と C-1688 の形が分かれる', () => {
    const cells: [HitFactors, number, number][] = [
      [factors(215218, 134640, [10000, 0], [0, 0, 0, 0], [7814, 505, 0]), 5422632, 5422633],
      [factors(96735, 34873, [10000, 0], [0, 5000, 0, 0], [0, 1718, 0]), 592949, 592949],
    ];
    for (const [x, measured, d] of cells) {
      expect(roundD(x)).toBe(d);
      expect(hitFormHit(x, HIT_FORM_H)).toBe(measured + 1);
      expect(hitFormHit(x, HIT_FORM_C1688)).toBe(measured);
    }
  });
});

describe('倍率ダメージの 1 ヒットの因子（V-0959）', () => {
  const effect = (extra: Partial<ResolvedSkillDamage> = {}): ResolvedSkillDamage => ({
    source: { resourceId: 1, skill: 'burst', name: { ja: 'テスト', en: 'test' } },
    damageType: 'skill',
    multiplier: 13.464,
    ...extra,
  });
  const input = (extra: Partial<BurstHitInput> = {}): BurstHitInput => ({
    attack: 215318,
    enemy: { defence: 100 } as BurstHitInput['enemy'],
    crit: { rate: 0.15, damage: 1.5 },
    attackDamageMultiplier: 1.7814,
    elementMultiplier: 1,
    damageTakenMultiplier: 1.0505,
    effects: [effect()],
    ...extra,
  });
  const none = { crit: false, core: false, distance: false };

  it('内訳から因子を取り出し、D が会心なしの 1 ヒットの値と合う', () => {
    const result = skillHitFactorsOf(computeBurstHit(input()), none);
    expect(result).toEqual({ factors: factors(215218, 134640, [10000, 0], [0, 0, 0, 0], [7814, 505, 0]) });
    if ('factors' in result) expect(decimalHitValue(result.factors)).toBeCloseTo(215218 * 13.464 * 1.7814 * 1.0505, 6);
  });

  it('会心したヒットは、会心ダメージ倍率 − 1 を倍率グループの項にする', () => {
    const result = skillHitFactorsOf(computeBurstHit(input()), { ...none, crit: true });
    expect('factors' in result && result.factors.group).toEqual({ core: 0, crit: 5000, distance: 0, fullBurst: 0 });
  });

  it('順番攻撃ダメージ▲は、攻撃ダメージ▲と同じ和に入れる', () => {
    const hit = computeBurstHit(input({ effects: [effect({ sequential: true })], sequentialAttackDamage: 0.2 }));
    const result = skillHitFactorsOf(hit, none);
    expect('factors' in result && result.factors.attackDamage).toBe(9814);
  });

  it('計算しないヒットは理由を返す', () => {
    const skip = (extra: Partial<BurstHitInput>): unknown => skillHitFactorsOf(computeBurstHit(input(extra)), none);
    expect(skip({ effects: [effect(), effect()] })).toEqual({ skip: '効果が 1 つでない' });
    expect(skip({ effects: [effect({ damageType: 'distributed' })] })).toEqual({ skip: '分配か防御力無視' });
    expect(skip({ effects: [effect({ damageType: 'true' })] })).toEqual({ skip: '分配か防御力無視' });
    expect(skip({ effects: [effect({ sustained: true })] })).toEqual({ skip: '持続ダメージ▲の乗る tick' });
    expect(skip({ effects: [effect({ onSkillCrit: true })] })).toEqual({ skip: '確率のきっかけ' });
    expect(skip({ effects: [effect({ multiplier: 1.23456 })] })).toEqual({ skip: '因子が 1e-4 単位の整数に乗らない' });
  });
});
