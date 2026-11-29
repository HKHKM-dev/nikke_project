// Stage 12: 育成入力（ステータス層）。スペック固定はこの入力の 1 つのプリセットで、computeFixedSpecAttack と同値（退化）
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AFFECTION_RANK_MAX,
  BUILD_CORE_APPLIES_TO,
  GEAR_PARTS,
  computeCombatAttack,
  computeCombatStat,
  emptyBuild,
  fixedSpecBuild,
  isEmptyBuild,
  overloadTotal,
  validateBuild,
  type BuildInput,
} from '../build.ts';
import {
  AFFECTION_ATTACK,
  AFFECTION_DEFENCE,
  AFFECTION_HP,
  FIXED_SPEC_GEAR_ATTACK,
  FIXED_SPEC_GEAR_DEFENCE,
  FIXED_SPEC_GEAR_HP,
  computeFixedSpecAttack,
  computeFixedSpecDefence,
  computeFixedSpecHp,
  fixedSpecGrowth,
} from '../fixedSpec.ts';
import { applyCoreRatio, computeStat } from '../stats.ts';
import type { BuildMasters, NikkeClass } from '../types.ts';
import { characterOf, readData } from './data.ts';

const masters: BuildMasters = {
  gear: readData('masters/gear.json'),
  affection: readData('masters/affection.json'),
  cubes: readData('masters/cubes.json'),
  collections: readData('masters/collections.json'),
  recycleRoom: readData('masters/recycleRoom.json'),
  overload: readData('masters/overload.json'),
};
const CLASSES: NikkeClass[] = ['Attacker', 'Defender', 'Supporter'];

describe('masters', () => {
  it('gear: T9 Lv5 sums per class equal the fixed-spec constants (verified in the shooting range)', () => {
    for (const cls of CLASSES) {
      const sum = GEAR_PARTS.reduce((s, part) => s + (masters.gear.tiers.T9[cls][part].attack[5] ?? NaN), 0);
      expect(sum, cls).toBe(FIXED_SPEC_GEAR_ATTACK[cls]);
      // 2 段目の段 6: スペック固定の最大HP の装備の定数
      const hp = GEAR_PARTS.reduce((s, part) => s + (masters.gear.tiers.T9[cls][part].hp[5] ?? NaN), 0);
      expect(hp, cls).toBe(FIXED_SPEC_GEAR_HP[cls]);
      // 2 段目の段 7: スペック固定の防御力の装備の定数
      const def = GEAR_PARTS.reduce((s, part) => s + (masters.gear.tiers.T9[cls][part].defence[5] ?? NaN), 0);
      expect(def, cls).toBe(FIXED_SPEC_GEAR_DEFENCE[cls]);
    }
  });

  it('gear: every tier / class / part has Lv0..5 and corporate T9 starts at T9 Lv3 attack', () => {
    for (const type of ['T9', 'T9Corp', 'OL'] as const) {
      for (const cls of CLASSES) {
        for (const part of GEAR_PARTS) {
          const stats = masters.gear.tiers[type][cls][part];
          expect(stats.attack, `${type} ${cls} ${part}`).toHaveLength(6);
          expect(stats.hp).toHaveLength(6);
          expect(stats.defence).toHaveLength(6);
        }
        // 企業装備の Lv0 は T9 Lv3 相当（参照表の丸めで ±1 ずれる行がある）
        const corp0 = masters.gear.tiers.T9Corp[cls].head.attack[0]!;
        expect(Math.abs(corp0 - masters.gear.tiers.T9[cls].head.attack[3]!)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('affection: rank 10 / 30 / 40 equal the fixed-spec table and rank 1 adds nothing', () => {
    expect(masters.affection.ranks).toHaveLength(AFFECTION_RANK_MAX);
    for (const cls of CLASSES) {
      expect(masters.affection.ranks[0]?.attack[cls]).toBe(0);
      for (const rank of [10, 30, 40] as const) {
        expect(masters.affection.ranks[rank - 1]?.attack[cls], `${cls} rank ${rank}`).toBe(AFFECTION_ATTACK[cls][rank]);
        expect(masters.affection.ranks[rank - 1]?.hp[cls], `${cls} rank ${rank} hp`).toBe(AFFECTION_HP[cls][rank]);
        expect(masters.affection.ranks[rank - 1]?.defence[cls], `${cls} rank ${rank} defence`).toBe(
          AFFECTION_DEFENCE[cls][rank],
        );
      }
    }
  });

  it('cubes / collections / recycle room have the expected shape', () => {
    expect(masters.cubes.cubes.length).toBeGreaterThanOrEqual(17);
    for (const cube of masters.cubes.cubes) {
      expect(cube.stats.attack).toHaveLength(15);
      expect(cube.skillStages).toHaveLength(cube.skills.length);
    }
    expect(masters.collections.collections).toHaveLength(12);
    for (const c of masters.collections.collections) {
      expect(c.stats.attack).toHaveLength(16);
      expect(c.stats.attack[0]).toBeGreaterThan(0);
    }
    // SR Lv15 と宝物のステータスは同じ（別プロジェクトの CDN 突合と同じ結論）
    const srAr = masters.collections.collections.find((c) => c.rarity === 'SR' && c.weaponType === 'AR');
    expect(srAr?.stats.attack[15]).toBe(masters.collections.treasureStats.attack);
    expect(masters.recycleRoom.corporation.PILGRIM?.attack).toBe(25);
    expect(masters.recycleRoom.personal.attack).toBe(0);
  });
});

describe('computeCombatAttack', () => {
  const dataDir = new URL('../../data/characters/', import.meta.url);
  const allIds = readdirSync(dataDir)
    .filter((f) => /^\d+\.json$/.test(f))
    .map((f) => Number(f.replace('.json', '')));

  it('with fixedSpecBuild equals computeFixedSpecAttack for every character (retreat)', () => {
    expect(allIds.length).toBeGreaterThan(100);
    for (const id of allIds) {
      const c = characterOf(id);
      const expected = computeFixedSpecAttack(c);
      const r = computeCombatAttack(c, fixedSpecGrowth(c), fixedSpecBuild(c), masters);
      expect(r.attack, `${id} ${c.name.ja}`).toBe(expected.attack);
      expect(r.withCore).toBe(expected.withCore);
      expect(r.gear).toBe(expected.gear);
      expect(r.affection).toBe(expected.affection);
    }
  });

  it('with fixedSpecBuild gives the HP of computeFixedSpecHp for every character (2 段目の段 6. retreat)', () => {
    for (const id of allIds) {
      const c = characterOf(id);
      const r = computeCombatStat(c, fixedSpecGrowth(c), fixedSpecBuild(c), masters, 'hp');
      expect(r.value, `${id} ${c.name.ja}`).toBe(computeFixedSpecHp(c));
    }
  });

  it('with fixedSpecBuild gives the defence of computeFixedSpecDefence for every character (2 段目の段 7. retreat)', () => {
    for (const id of allIds) {
      const c = characterOf(id);
      const r = computeCombatStat(c, fixedSpecGrowth(c), fixedSpecBuild(c), masters, 'defence');
      expect(r.value, `${id} ${c.name.ja}`).toBe(computeFixedSpecDefence(c));
    }
  });

  it('with an empty build equals the plain computeStat (nothing added)', () => {
    const emma = characterOf(90);
    const growth = { level: 200, grade: 3, core: 7 };
    const r = computeCombatAttack(emma, growth, emptyBuild(), masters);
    expect(r.attack).toBe(computeStat(emma, 'attack', growth));
    expect(isEmptyBuild(emptyBuild())).toBe(true);
    expect(isEmptyBuild(fixedSpecBuild(emma))).toBe(false);
  });

  it('adds gear / cube / collection outside the core multiplier and recycle room inside it (Stage 12 (b))', () => {
    const emma = characterOf(90); // SSR Supporter, coreAttack 200 (2% / step)
    const growth = { level: 400, grade: 3, core: 7 };
    const build: BuildInput = {
      ...emptyBuild(),
      affectionRank: 30,
      gear: {
        head: { type: 'OL', level: 5 },
        body: { type: 'T9', level: 5 },
        arm: { type: 'T9Corp', level: 2 },
        leg: null,
      },
      cube: { id: 1000301, level: 15 },
      collection: { rarity: 'SR', level: 15 },
      recycleRoom: { personal: 3, class: 2, corporation: 4 },
      extraAttack: 100,
    };
    const r = computeCombatAttack(emma, growth, build, masters);
    expect(r.gradeBase).toBe(79840);
    expect(r.affection).toBe(1367);
    expect(r.gear).toBe(
      masters.gear.tiers.OL.Supporter.head.attack[5]! +
        masters.gear.tiers.T9.Supporter.body.attack[5]! +
        masters.gear.tiers.T9Corp.Supporter.arm.attack[2]!,
    );
    expect(r.cube).toBe(2780);
    expect(r.collection).toBe(9688);
    expect(r.recycleRoom).toBe(4 * masters.recycleRoom.corporation[emma.corporation]!.attack); // 企業研究 Lv4。共通・クラスは攻撃力 0
    expect(r.extra).toBe(100);
    expect(BUILD_CORE_APPLIES_TO).toEqual({ cube: false, collection: false, recycleRoom: true, extra: false });
    const coreSide = 79840 + 1367 + 100;
    expect(r.coreSide).toBe(coreSide);
    expect(r.withCore).toBe(Math.round(coreSide * (1 + (7 * emma.statEnhance.coreAttack) / 10000)));
    expect(r.attack).toBe(r.withCore + r.gear + 2780 + 9688 + 100);
  });

  // plan/verification.md Stage 12 節: ユーザーのリター（育成は ShiftyPad から取得）のキャラ画面の攻撃力。
  // 8 通りの合成順のうち、キューブ外・コレクション外・リサイクル内だけが 406,172 に一致する
  it('matches the character screen of a real build: Liter 406,172, and +2,780 with a Lv15 cube (outside the core)', () => {
    const liter = characterOf(82); // SSR Supporter MISSILIS SMG
    const growth = { level: 705, grade: 3, core: 7 };
    const ol = { type: 'OL' as const, level: 0 };
    const build: BuildInput = {
      ...emptyBuild(),
      affectionRank: 30,
      gear: { head: ol, body: ol, arm: ol, leg: ol },
      collection: { rarity: 'SR', level: 15 },
      recycleRoom: { personal: 330, class: 191, corporation: 188 },
    };
    const before = computeCombatAttack(liter, growth, build, masters);
    expect(before.attack).toBe(406172);
    expect(before.withCore).toBe(Math.round((333733 + 1367 + 4700) * 1.14));
    const after = computeCombatAttack(liter, growth, { ...build, cube: { id: 1000303, level: 15 } }, masters);
    expect(after.attack).toBe(408952);
    // 同じ画面の HP・防御力（合成順は攻撃力と同じ）
    expect(computeCombatStat(liter, growth, build, masters, 'hp').value).toBe(12376306);
    expect(computeCombatStat(liter, growth, build, masters, 'defence').value).toBe(72202);
  });

  // C-1633: 倍精度で掛けた値を偶数へ丸める（C# の Math.Round の既定）。.5 の 3 点は plan/verification.md Stage 12 節、
  // 浮動小数で .5 を超える 2 点は V-0903（整数ではちょうど .5 だが、戦闘力は切り上げた値で合う）
  it('rounds the core multiplier half to even on the double product, as the game does', () => {
    expect(applyCoreRatio(9379875, 5, 200)).toBe(10317862); // 10,317,862.5（モダニアの HP）→ 切り捨て
    expect(applyCoreRatio(9379875, 3, 200)).toBe(9942668); // 9,942,667.5（紅蓮：ブラックシャドウの HP）→ 切り上げ
    expect(applyCoreRatio(61225, 3, 200)).toBe(64898); // 64,898.5（紅蓮：ブラックシャドウの防御力）→ 切り捨て
    expect(applyCoreRatio(78075, 5, 200)).toBe(85882); // 78,075 × 1.1 = 85,882.5 ちょうど → 切り捨て
    expect(applyCoreRatio(472615, 5, 200)).toBe(519877); // 519,876.50000000006 → 切り上げ
    expect(applyCoreRatio(86315, 5, 200)).toBe(94947); // 94,946.50000000001 → 切り上げ
    expect(applyCoreRatio(339800, 7, 200)).toBe(387372); // .5 でない値は四捨五入と同じ
    expect(applyCoreRatio(1001, 0, 200)).toBe(1001);
    expect(() => applyCoreRatio(0.1, 1, 1)).toThrow(RangeError);
  });

  it('uses the treasure stats instead of the collection when the treasure is unlocked', () => {
    const drake = characterOf(101); // 宝物あり
    const growth = { level: 200, grade: 3, core: 0 };
    const withCollection = computeCombatAttack(
      drake,
      growth,
      { ...emptyBuild(), collection: { rarity: 'SR', level: 15 } },
      masters,
    );
    const withTreasure = computeCombatAttack(drake, growth, emptyBuild(), masters, { treasurePhase: 1 });
    expect(withTreasure.collection).toBe(9688);
    expect(withTreasure.attack).toBe(withCollection.attack);
    expect(() => computeCombatAttack(characterOf(90), growth, emptyBuild(), masters, { treasurePhase: 1 })).toThrow(
      RangeError,
    );
  });

  it('rejects out-of-range or unknown inputs', () => {
    const emma = characterOf(90);
    const bad = (patch: Partial<BuildInput>) => () => validateBuild(emma, { ...emptyBuild(), ...patch }, masters);
    expect(bad({ affectionRank: 0 })).toThrow(RangeError);
    expect(bad({ affectionRank: 41 })).toThrow(RangeError);
    expect(bad({ gear: { ...emptyBuild().gear, head: { type: 'T9', level: 6 } } })).toThrow(RangeError);
    expect(bad({ cube: { id: 1, level: 1 } })).toThrow(RangeError);
    expect(bad({ cube: { id: 1000301, level: 0 } })).toThrow(RangeError);
    expect(bad({ collection: { rarity: 'SR', level: 16 } })).toThrow(RangeError);
    expect(bad({ extraAttack: -1 })).toThrow(RangeError);
    expect(bad({ recycleRoom: { personal: 1.5, class: 0, corporation: 0 } })).toThrow(RangeError);
    expect(bad({})).not.toThrow();
  });
});

describe('overloadTotal（一覧の OP 順）', () => {
  const values = (option: string) => masters.overload.options.find((o) => o.option === option)!.values;
  const build: Pick<BuildInput, 'gear'> = {
    gear: {
      head: {
        type: 'OL',
        level: 5,
        overload: [
          { option: 'attack', level: 13 },
          { option: 'elementDamage', level: 1 },
        ],
      },
      body: {
        type: 'OL',
        level: 5,
        overload: [
          { option: 'attack', level: 1 },
          { option: 'maxAmmo', level: 15 },
        ],
      },
      arm: null,
      leg: { type: 'OL', level: 5 },
    },
  };

  it('挙げたオプションの上昇値（%）を 4 部位で足す', () => {
    expect(overloadTotal(build, masters, ['attack'])).toBeCloseTo(values('attack')[12]! + values('attack')[0]!);
    expect(overloadTotal(build, masters, ['elementDamage'])).toBeCloseTo(values('elementDamage')[0]!);
    expect(overloadTotal(build, masters, ['attack', 'elementDamage'])).toBeCloseTo(
      values('attack')[12]! + values('attack')[0]! + values('elementDamage')[0]!,
    );
    expect(overloadTotal(emptyBuild(), masters, ['attack'])).toBe(0);
  });

  it('知らない Lv は投げる', () => {
    expect(() =>
      overloadTotal(
        { gear: { ...build.gear, arm: { type: 'OL', level: 5, overload: [{ option: 'attack', level: 16 }] } } },
        masters,
        ['attack'],
      ),
    ).toThrow(RangeError);
  });
});
