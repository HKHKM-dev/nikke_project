// 総ダメージだけの計算（simTotalDamage。plan/design-optimal-party-run-lighter.md）が、ふつうの計算の総ダメージとビット単位で同じこと。
// 集計を省く条件が効く編成（蓄積して爆発するダメージ・着弾で出す射撃ごとの倍率ダメージ・ダメージの入らない区間・空き枠）を選ぶ
import { describe, expect, it } from 'vitest';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents } from '../../__tests__/teamHelpers.ts';
import { runSimulation, simTotalDamage } from '../engine.ts';

const auto = (id: number) => fixedSlot(id, { conditionMode: 'auto', hp: true, defence: true });
const range = rangeEnemyWithEvents();
const events = [
  { kind: 'untargetable', start: 20, end: 31, blocksSkills: true },
  { kind: 'invulnerable', start: 60, end: 75 },
  { kind: 'barrier', start: 100, end: 120, passes: 'Water' },
] as const;

describe('simTotalDamage', () => {
  it.each([
    // ドロシー（233）の蓄積（窓の中の味方全員のダメージ）と、トロニー（501）の蓄積（自分の発だけ。3 つ目の編成はこちらだけ）
    ['accumulate', [16, 330, 501, 233, 101], range],
    // アニス：スター（17）の射撃ごとの倍率ダメージは着弾のフレームに出る
    ['landing', [17, 330, 834, 103, 473], range],
    ['blocked damage and an empty slot', [16, 330, null, 501, 17], { ...range, events: [...events] }],
  ] as const)('is bit-identical to the total of the full run: %s', (_, ids, enemy) => {
    const input = fixedTeam(
      ids.map((id) => (id === null ? null : auto(id))),
      0,
      { enemy },
    );
    const full = runSimulation(input);
    expect(full.totalDamage).toBeGreaterThan(0);
    // 省く対象の区間（発も着弾も無い）がある編成であること
    expect(full.slots.some((s) => s?.segments.some((x) => x.triggers === 0 && (x.landedShots ?? 0) === 0))).toBe(true);
    expect(simTotalDamage(input)).toBe(full.totalDamage);
  });
});
