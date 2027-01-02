// 1 パス目（../firstPass.ts の runFirstPassOnce）で、撃った発の値を 2 パス目の区間と同じ関数で出す口。蓄積爆破（accumulate.ts）と
// 吸収回復（lifesteal.ts）が使う。
import { ZERO_BUFFS, isNoRangeUp } from '../../effects/buffs.ts';
import { type ShotEvent, shotsOf } from '../../effects/triggers.ts';
import type { FirstPassBase } from './base.ts';

/** 撃った発の値と、発ごとの進み・命中の倍率を出す */
export function createShotValues({
  lists,
  logs,
  options,
  passive,
  windowsOf,
}: Pick<FirstPassBase, 'lists' | 'logs' | 'options' | 'passive' | 'windowsOf'>) {
  /** 枠 i がフレーム frame に撃った発の値と最終攻撃力、そのフレームの件の合計（frame より後のフレームに呼ぶ） */
  const shotAt = (i: number, frame: number, progress: number | undefined) => {
    let buffs = lists.damageBuffsAt(i, frame, passive[i]?.buffs ?? ZERO_BUFFS);
    // 持続の命中率▲を区間に足すとき（2 パス目の区間と同じ。sim/frame/plan.ts の planTeamRun が hitRateWith を渡す時）
    if (options.hitRateWith !== undefined && lists.hasHitTracks) {
      const timed = lists.hitRateAt(i, frame);
      buffs = { ...buffs, hitRate: buffs.hitRate + timed.n, hitRateUp: buffs.hitRateUp + timed.up };
    }
    // 時間で変わる適正射程距離の▲も、2 パス目の区間と同じに足す（距離ボーナスの出し直し）
    const range = lists.rangeUpAt(i, frame);
    if (!isNoRangeUp(range))
      buffs = {
        ...buffs,
        minEffectiveRange: buffs.minEffectiveRange + range.min,
        maxEffectiveRange: buffs.maxEffectiveRange + range.max,
      };
    const fullBurst = windowsOf().some((w) => w.start <= frame && frame < w.end);
    return { ...options.shotValueAt!(i, frame, buffs, fullBurst, progress), buffs };
  };
  /** 枠 i がいま（フレーム f）撃った発 shot の、部分チャージの進みと、発の命中の倍率（同じフレームの発は 1 つの発とみて、その平均） */
  const shotPartsOf = (i: number, f: number, shot: ShotEvent): { progress: number | undefined; weight: number } => {
    const log = logs[i]!;
    const last = log.partialShots?.at(-1);
    // 発の命中の倍率（撃ち始めの外れ。2 パス目の発の値と同じ。同じフレームの発は 1 つの発として溜めるので、その平均）
    let weight = 1;
    const weights = log.hitWeights;
    if (weights !== undefined) {
      const n = shotsOf(shot);
      let sum = 0;
      for (let k = weights.length - n; k < weights.length; k++) sum += weights[k]!;
      weight = sum / n;
    }
    return { progress: last?.frame === f ? last.progress : undefined, weight };
  };
  return { shotAt, shotPartsOf };
}
