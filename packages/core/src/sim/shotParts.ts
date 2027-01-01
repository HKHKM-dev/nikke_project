// 1 発のダメージを、撃ったフレームに出す分と着弾で出す分に分ける。集計（sim/engine.ts）と出来事の列（sim/traceEvents.ts）が同じ関数で出す。
import { partialChargeTriggerDamage, nonFullChargeTriggerDamage } from './damage.ts';
import { lowerBound } from './frame/shots.ts';
import type { SimSlotResult, SimSlotSegment } from './engine.ts';

export type Runner = {
  index: number;
  /** 射撃の列 */
  shots: readonly number[];
  /** 射撃の列と同じ並びの、発の命中の倍率（SimSlotSegment.hitTriggers。undefined はどの発も 1） */
  weights: readonly number[] | undefined;
  /** 同じ並びの、着弾で出す分（landAt）に掛ける倍率。ダメージの入らない・減る区間かを着弾のフレームで見る */
  landingWeights: readonly number[] | undefined;
  /** 部分チャージの発のフレーム → チャージの進み */
  partial: ReadonlyMap<number, number>;
  /** 射撃ごとの倍率ダメージを着弾で出す枠の、発のフレーム → 着弾のフレーム（ほかの枠は null） */
  landAt: ((frame: number) => number) | null;
  result: SimSlotResult;
};

/**
 * 1 発のダメージの分け: 撃ったフレームに出す分（fired）と、射撃ごとの倍率ダメージを着弾で出す枠の、着弾のフレームとその区間の
 * 射撃ごとの倍率ダメージ（late。戦闘の終わりの後に着く発は 0。ほかの枠は null）。部分チャージの発は、その発のチャージの進みで出し直し、
 * 着弾の分もフルチャージの発にだけ乗る項を外す（plan/design-full-charge-fold.md 3.3 節）。発の命中の倍率（Runner の weights・
 * landingWeights）を掛ける。shotIndex は runner.shots の添字
 */
export function shotParts(
  runner: Runner,
  segmentEnds: readonly number[],
  segment: SimSlotSegment,
  shotIndex: number,
  frames: number,
): { fired: number; late: { frame: number; damage: number } | null } {
  const frame = runner.shots[shotIndex]!;
  const weight = runner.weights?.[shotIndex] ?? 1;
  const progress = runner.partial.get(frame);
  const shot = progress === undefined ? segment.trigger : partialChargeTriggerDamage(segment.trigger, progress);
  if (runner.landAt === null) return { fired: shot.perTrigger * weight, late: null };
  const fired = (shot.perTrigger - shot.perShot) * weight;
  const at = runner.landAt(frame);
  if (at >= frames) return { fired, late: { frame: at, damage: 0 } };
  const landing = runner.result.segments[lowerBound(segmentEnds, at + 1)]!.trigger;
  const late = progress === undefined ? landing : nonFullChargeTriggerDamage(landing);
  return { fired, late: { frame: at, damage: late.perShot * (runner.landingWeights?.[shotIndex] ?? 1) } };
}
