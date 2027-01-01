// ソロレイドのボスのプリセット（data/enemies.json。plan/design-solo-raid-presets.md 5 節）
import { describe, expect, it } from 'vitest';
import { computeTriggerDamage } from '../sim/damage.ts';
import { ELEMENT_LABEL } from '../element.ts';
import { enemyInputOf, enemyPresetById, parseEnemyPresets, targetProfileOf } from '../enemies.ts';
import type { Element } from '../types.ts';
import { makeCharacter } from './fixtures.ts';
import { ENEMY_PRESETS } from './teamHelpers.ts';

const bosses = ENEMY_PRESETS.enemies.filter((p) => p.content === 'soloRaid');

/** 通常攻撃の 1 ヒット。ratio は武器倍率 × フルチャージの倍率、boost は会心・コア・距離の和。各ヒットは四捨五入 */
function hit(presetId: string, element: Element, attack: number, ratio: number, boost: number): number {
  const r = computeTriggerDamage({
    character: makeCharacter({}, { element }),
    growth: { level: 1, grade: 0, core: 0 },
    attackOverride: attack,
    enemy: enemyInputOf(enemyPresetById(ENEMY_PRESETS.enemies, presetId)!),
    condition: { coreHitRate: 1, distanceBonus: false },
  });
  return Math.round(r.baseHit * ratio * r.elementMultiplier * boost);
}

/** 武器倍率。SR（69.04%・65.95%）はフルチャージ 250% を掛ける */
const SR = 0.6904 * 2.5;
const SR_MARY = 0.6595 * 2.5;
const AR = 0.1401;

const cocoaHit = (presetId: string, attack: number, boost: number) => hit(presetId, 'Fire', attack, SR, boost);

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
    // 有利コード 1.1 が乗る組。コア 2・コア会心 2.5・距離ボーナス +0.3
    expect(hit('solo-challenge-only-one', 'Water', 86311, SR_MARY, 1.3)).toBe(130584); // 1630-01
    expect(hit('solo-challenge-altruia-electric', 'Iron', 74198, SR, 1)).toBe(82158); // 1631-01
    expect(hit('solo-challenge-crystal-chamber', 'Fire', 90411, SR, 1.5)).toBe(169410); // 1632-01
    expect(hit('solo-challenge-egovista', 'Electronic', 77502, AR, 2)).toBe(14356); // 1633-01
    expect(hit('solo-challenge-ultra', 'Water', 86311, SR_MARY, 1.3)).toBe(130584); // 1627-01
    expect(hit('solo-challenge-island-eater', 'Iron', 74198, SR, 2.3)).toBe(188964); // 1629-01
    expect(hit('solo-challenge-luxurious-spider', 'Fire', 90411, SR, 1)).toBe(112940); // 1635-01
    expect(hit('solo-challenge-liberalio-body', 'Water', 86311, SR_MARY, 2.5)).toBe(251124); // 1636-01
    expect(hit('solo-challenge-altruia-water', 'Electronic', 77502, AR, 1.3)).toBe(9331); // 1628-01
    // 有利コードが乗らない組のコア
    expect(hit('solo-challenge-ultra', 'Electronic', 77502, AR, 2)).toBe(13051); // 1637-01
    expect(hit('solo-challenge-annihilio', 'Electronic', 77502, AR, 2.3)).toBe(15009); // 1656-01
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
