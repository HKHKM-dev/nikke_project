// ソロレイドのボスのプリセット（data/enemies.json。plan/design-solo-raid-presets.md 5 節）
import { describe, expect, it } from 'vitest';
import { computeTriggerDamage } from '../damage.ts';
import { ELEMENT_LABEL } from '../element.ts';
import { enemyInputOf, enemyPresetById, parseEnemyPresets, targetProfileOf } from '../enemies.ts';
import { makeCharacter } from './fixtures.ts';
import { ENEMY_PRESETS } from './teamHelpers.ts';

const bosses = ENEMY_PRESETS.enemies.filter((p) => p.content === 'soloRaid');

/** ココア（SR・灼熱）のフルチャージの 1 ヒット。武器倍率 69.04%・フルチャージ 250%。各ヒットは四捨五入 */
function cocoaHit(presetId: string, attack: number, boost: number): number {
  const r = computeTriggerDamage({
    character: makeCharacter({}, { element: 'Fire' }),
    growth: { level: 1, grade: 0, core: 0 },
    attackOverride: attack,
    enemy: enemyInputOf(enemyPresetById(ENEMY_PRESETS.enemies, presetId)!),
    condition: { coreHitRate: 1, distanceBonus: false },
  });
  return Math.round(r.baseHit * 0.6904 * 2.5 * r.elementMultiplier * boost);
}

describe('solo raid boss presets', () => {
  it('has a fixed level, the element in the name, and no target table or events, for every boss', () => {
    expect(bosses.length).toBeGreaterThanOrEqual(2);
    for (const p of bosses) {
      expect(p.fixedLevel, p.id).toBeGreaterThan(0);
      expect(p.element, p.id).not.toBeNull();
      expect(p.name.ja, p.id).toMatch(new RegExp(`（${ELEMENT_LABEL[p.element!].ja}）$`));
      expect(p.eventSets, p.id).toEqual([]);
      expect(targetProfileOf(ENEMY_PRESETS, p), p.id).toBeUndefined();
      expect(p.notes?.length, p.id).toBeGreaterThan(0);
    }
  });

  it('reproduces the measured single hits (V-0802, V-0957)', () => {
    // 勝利の女神: 灼熱に有利コード 1.1。コア＋距離ボーナス（2.3）とそのコア会心（2.8）（1245-02）
    expect(cocoaHit('solo-challenge-goddess-of-victory', 90261, 2.3)).toBe(259107);
    expect(cocoaHit('solo-challenge-goddess-of-victory', 90261, 2.8)).toBe(315435);
    // ノスタルジア: 灼熱に有利コードなし（1529-02）
    expect([2.3, 2.8, 2, 2.5].map((boost) => cocoaHit('solo-challenge-nostalgia', 90336, boost))).toEqual([
      235850, 287121, 205087, 256358,
    ]);
  });

  it('reproduces the measured single hits of the raid rush bosses (V-1036)', () => {
    const hit = (
      presetId: string,
      element: 'Water' | 'Iron' | 'Electronic',
      attack: number,
      ratio: number,
      boost: number,
    ) => {
      const r = computeTriggerDamage({
        character: makeCharacter({}, { element }),
        growth: { level: 1, grade: 0, core: 0 },
        attackOverride: attack,
        enemy: enemyInputOf(enemyPresetById(ENEMY_PRESETS.enemies, presetId)!),
        condition: { coreHitRate: 1, distanceBonus: false },
      });
      return Math.round(r.baseHit * ratio * r.elementMultiplier * boost);
    };
    // 有利コード 1.1 が乗る組。コア 2・コア会心 2.5・距離ボーナス +0.3（1633-01・1627-01・1629-01・1636-01）
    expect(hit('solo-challenge-egovista', 'Electronic', 77502, 0.1401, 2)).toBe(14356);
    expect(hit('solo-challenge-ultra', 'Water', 86311, 0.6595 * 2.5, 1.3)).toBe(130584);
    expect(hit('solo-challenge-island-eater', 'Iron', 74198, 0.6904 * 2.5, 2.3)).toBe(188964);
    expect(hit('solo-challenge-liberalio-body', 'Water', 86311, 0.6595 * 2.5, 2.5)).toBe(251124);
    // 有利コードが乗らない組のコア（1637-01）
    expect(hit('solo-challenge-ultra', 'Electronic', 77502, 0.1401, 2)).toBe(13051);
  });

  it('rejects a malformed fixed level', () => {
    const withLevel = (fixedLevel: unknown) => ({
      formatVersion: 1,
      source: 'test',
      enemies: [{ ...bosses[0]!, fixedLevel }],
    });
    expect(() => parseEnemyPresets(withLevel(400))).not.toThrow();
    for (const bad of [0, 1.5, '400', null]) expect(() => parseEnemyPresets(withLevel(bad))).toThrow(/fixedLevel/);
  });
});
