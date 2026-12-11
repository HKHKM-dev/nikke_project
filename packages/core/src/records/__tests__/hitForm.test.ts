import { describe, expect, it } from 'vitest';
import {
  HIT_FORM_CANDIDATES,
  HIT_FORM_H,
  decimalHitValue,
  hitFormGroupsText,
  hitFormHit,
  isPartialChargeShot,
  type HitFactors,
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
      expect(hitFormHit(x, { range: 'ETA', group: 'G2', charge: 'C1' })).toBe(measured);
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
});
