// 指標 shotGaugeAllPellets（V-1020）: SG の発のペレットが全部当たったときのゲージが、ペレット数▲・固定と使用武器変更の発のペレットの数で出るか
import { describe, expect, it } from 'vitest';
import { fixedSlot, fixedTeam } from '../../__tests__/teamHelpers.ts';
import { runSimulation } from '../../sim/engine.ts';
import { METRICS } from '../observations/metrics/index.ts';

const DOROTHY_S = 234;
const DRAKE_GV = 104;

/** 4 枠目（操作）の発ごとの、使用武器変更の発か・当たりの記録から出した基礎の武器のペレットの数・指標の値 */
function shotsOf(ids: readonly number[]) {
  const input = fixedTeam(
    ids.map((id) => fixedSlot(id)),
    3,
  );
  const r = runSimulation(input);
  const log = r.shots[3]!;
  return log.frames.map((f, k) => ({
    changed: log.weaponChangeShotFrames?.includes(f) ?? false,
    // 手入力の条件（弾丸命中率 1）では、ペレットの 75% が当たる（SG_PELLET_GAUGE_HIT_RATE）
    pellets: Math.round(log.pelletHits![k]! / 0.75),
    gauge: METRICS.shotGaugeAllPellets!.sim(r, { args: { slot: 4, n: k + 1 }, input }),
  }));
}

describe('shotGaugeAllPellets', () => {
  it('counts the pellet count increase and the single pellet (0.4% per pellet)', () => {
    const shots = shotsOf([82, 330, 231, DOROTHY_S]);
    // ▲なし 10・固定 1・バーストのペレット数▲ 15
    expect(new Set(shots.map((s) => s.pellets))).toEqual(new Set([10, 1, 15]));
    for (const s of shots) expect(s.gauge).toBe({ 10: 4, 1: 0.4, 15: 6 }[s.pellets]);
  });

  it('counts Over Overdrive shots by 15 pellets, or 20 with the pellet count increase of Leona (1% per pellet)', () => {
    const plain = shotsOf([82, 330, 231, DRAKE_GV]).filter((s) => s.changed);
    const up = shotsOf([82, 382, 231, DRAKE_GV]).filter((s) => s.changed);
    expect(new Set(plain.map((s) => s.gauge))).toEqual(new Set([15]));
    expect(new Set(up.map((s) => s.gauge))).toEqual(new Set([20]));
  });
});
