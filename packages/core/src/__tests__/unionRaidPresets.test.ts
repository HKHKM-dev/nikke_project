// ユニオンレイドのボスのプリセット（data/enemies.json。plan/design-union-raid-presets.md 2 節）。
// プリセットの防御力と属性で、単騎の通常攻撃の 1 ヒットの実測（V-0934）が出ることを見る。
import { describe, expect, it } from 'vitest';
import { computeTriggerDamage } from '../damage.ts';
import { enemyInputOf, enemyPresetById, parseEnemyPresets, targetProfileOf } from '../enemies.ts';
import { makeCharacter } from './fixtures.ts';
import { ENEMY_PRESETS } from './teamHelpers.ts';

const bosses = ENEMY_PRESETS.enemies.filter((p) => p.content === 'unionRaid');

/** ココア（SR・灼熱）のフルチャージの 1 ヒット。武器倍率 69.04%・フルチャージ 250%（V-0934 の表）。各ヒットは四捨五入 */
function cocoaHit(presetId: string, attack: number, boost: number): number {
  const preset = enemyPresetById(ENEMY_PRESETS.enemies, presetId);
  if (preset === undefined) throw new Error(`no preset ${presetId}`);
  const r = computeTriggerDamage({
    character: makeCharacter({}, { element: 'Fire' }),
    growth: { level: 1, grade: 0, core: 0 },
    attackOverride: attack,
    enemy: enemyInputOf(preset),
    condition: { coreHitRate: 1, distanceBonus: false },
  });
  return Math.round(r.baseHit * 0.6904 * 2.5 * r.elementMultiplier * boost);
}

describe('union raid boss presets', () => {
  it('lists the measured bosses after the shooting range presets, without target tables or events', () => {
    expect(bosses.map((p) => p.id)).toEqual([
      'union-hard-sinister',
      'union-hard-rebuild-spooky',
      'union-hard-modernia',
    ]);
    const firstBoss = ENEMY_PRESETS.enemies.findIndex((p) => p.content === 'unionRaid');
    expect(ENEMY_PRESETS.enemies.slice(0, firstBoss).every((p) => p.content === 'range')).toBe(true);
    for (const p of bosses) {
      expect(p.level).toBeNull();
      expect(p.eventSets).toEqual([]);
      expect(targetProfileOf(ENEMY_PRESETS, p)).toBeUndefined();
      expect(p.notes?.length).toBeGreaterThan(0);
    }
  });

  it('reproduces the measured single hits (V-0934)', () => {
    // シニスター: 有利コードなし。胴体（1493-02）
    expect(cocoaHit('union-hard-sinister', 401374, 1)).toBe(672738);
    // リビルドスプーキー: 有利コードなし。コア（2）とコア会心（2.5）（1504-01）
    expect(cocoaHit('union-hard-rebuild-spooky', 426734, 2)).toBe(1433018);
    expect(cocoaHit('union-hard-rebuild-spooky', 426734, 2.5)).toBe(1791273);
    // モダニア: 灼熱に有利コード 1.1。胴体とコア（1505-01）
    expect(cocoaHit('union-hard-modernia', 426734, 1)).toBe(787070);
    expect(cocoaHit('union-hard-modernia', 426734, 2)).toBe(1574141);
  });

  it('rejects malformed notes', () => {
    const withNotes = (notes: unknown) => ({
      formatVersion: 1,
      source: 'test',
      enemies: [{ ...bosses[0]!, notes }],
    });
    expect(() => parseEnemyPresets(withNotes([{ level: 'outOfScope', ja: 'x' }]))).not.toThrow();
    expect(() => parseEnemyPresets(withNotes([]))).toThrow(/notes/);
    expect(() => parseEnemyPresets(withNotes([{ level: 'unsupported', ja: 'x' }]))).toThrow(/level/);
    expect(() => parseEnemyPresets(withNotes([{ level: 'assumed', ja: '' }]))).toThrow(/ja/);
  });
});
