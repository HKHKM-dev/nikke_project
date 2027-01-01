// 固定バーストサイクルの時刻表（純関数）。比較・退化テスト用（TeamInput.burstModel: 'fixed'。CLI の --fixed-cycle）。
// サイクル k は [cycleFrames × k, cycleFrames × (k + 1))。前半 normalFrames が通常区間、後半 fullBurstFrames がフルバースト区間。
// 各サイクルの通常区間の終わり（= フルバースト区間の始まり）にバースト I → II → III が同一フレームで発動する
// （III の遅れが負のニケでは、3 つとも窓の始まりよりその分だけ前）。
// バースト CT・ゲージは見ず、毎サイクル必ず発動する（CT・ゲージで決めるのは dynamic.ts）。
import { withBurstDelays } from './landing.ts';
import type { BurstDelays } from '../../burstDelays.ts';
import type { BurstStep } from '../../types.ts';
import { gameSecondsToFrames } from '../../time.ts';
import {
  BURST_STEP_KEYS,
  type BurstActivation,
  type BurstSchedule,
  type BurstStepKey,
  type FullBurstWindow,
} from './schedule.ts';

export type BurstCycleFrames = {
  cycleFrames: number;
  normalFrames: number;
  fullBurstFrames: number;
};

/** 20 秒サイクル: 通常 10 秒 + フルバースト 10 秒（それぞれを切り捨てたフレームの和を 1 サイクルにする） */
const HALF_CYCLE_FRAMES = gameSecondsToFrames(10);
export const FIXED_BURST_CYCLE: Readonly<BurstCycleFrames> = Object.freeze({
  cycleFrames: 2 * HALF_CYCLE_FRAMES,
  normalFrames: HALF_CYCLE_FRAMES,
  fullBurstFrames: HALF_CYCLE_FRAMES,
});

/** 枠のバースト段階。null は空枠 */
/** delays は burstDelays.ts の遅れ（省略は 0） */
export type BurstCandidate = { burstStep: BurstStep; delays?: Readonly<BurstDelays> } | null;

/** 段階ごとに発動する枠番号。null = その段階のニケがいない（発動なし。フルバースト自体は起きると仮定） */
export type BurstAssignment = Record<(typeof BURST_STEP_KEYS)[number], number | null>;

function validateCycle(cycle: BurstCycleFrames): void {
  const { cycleFrames, normalFrames, fullBurstFrames } = cycle;
  if (!Number.isInteger(cycleFrames) || cycleFrames < 1) throw new RangeError('cycleFrames must be a positive integer');
  if (!Number.isInteger(normalFrames) || normalFrames < 0) throw new RangeError('normalFrames must be >= 0');
  if (!Number.isInteger(fullBurstFrames) || fullBurstFrames < 0) throw new RangeError('fullBurstFrames must be >= 0');
  if (normalFrames + fullBurstFrames !== cycleFrames) {
    throw new RangeError('normalFrames + fullBurstFrames must equal cycleFrames');
  }
}

/**
 * 段階 I / II / III ごとに発動する枠を決める（決定的。枠の順序にだけ依存する）。
 * その段階の専任（burstStep が一致）のうち最小の枠番号。埋まらない段階には AllStep の枠を若い順に、低い段階から充てる。
 */
export function assignBurstSteps(candidates: readonly BurstCandidate[]): BurstAssignment {
  const assignment: BurstAssignment = { Step1: null, Step2: null, Step3: null };
  for (const step of BURST_STEP_KEYS) {
    const index = candidates.findIndex((c) => c !== null && c.burstStep === step);
    if (index >= 0) assignment[step] = index;
  }
  const used = new Set(Object.values(assignment).filter((i): i is number => i !== null));
  for (const step of BURST_STEP_KEYS) {
    if (assignment[step] !== null) continue;
    const index = candidates.findIndex((c, i) => c !== null && c.burstStep === 'AllStep' && !used.has(i));
    if (index >= 0) {
      assignment[step] = index;
      used.add(index);
    }
  }
  return assignment;
}

/** 固定サイクルの段階の進み方（段階突入トリガー用）。III でフルバーストに入る */
const FIXED_ENTERED_STEP: Record<BurstStepKey, BurstStepKey | null> = { Step1: 'Step2', Step2: 'Step3', Step3: null };

/**
 * 固定サイクルの時刻表。各サイクルの発動フレーム（180 秒なら 588, 1764, …, 9996 の 9 個）に、
 * 割り当てのある段階を I → II → III の順で同じフレームに並べる。段階が欠けてもフルバーストは起きると仮定する。
 * III の遅れが負のニケでは、ヒットと効果の発火が発動より前に出ないように、発動をその分だけ前に置く（窓は動かさない）。
 */
export function planFixedCycle(
  candidates: readonly BurstCandidate[],
  durationFrames: number,
  cycle: BurstCycleFrames = FIXED_BURST_CYCLE,
): BurstSchedule {
  validateCycle(cycle);
  if (!Number.isInteger(durationFrames) || durationFrames < 0) {
    throw new RangeError(`durationFrames must be a non-negative integer, got ${durationFrames}`);
  }
  const assignment = assignBurstSteps(candidates);
  const step3Delays = assignment.Step3 === null ? undefined : candidates[assignment.Step3]?.delays;
  const lead = -Math.min(0, step3Delays?.hitFrames ?? 0, step3Delays?.effectFrames ?? 0);
  const activations: BurstActivation[] = [];
  const fullBurstWindows: FullBurstWindow[] = [];
  let fullBurstFramesTotal = 0;
  for (let k = 0; ; k++) {
    const start = k * cycle.cycleFrames + cycle.normalFrames;
    if (start >= durationFrames) break;
    const end = Math.min(start + cycle.fullBurstFrames, durationFrames);
    const burstUsers: number[] = [];
    for (const step of BURST_STEP_KEYS) {
      const slotIndex = assignment[step];
      if (slotIndex === null) continue;
      burstUsers.push(slotIndex);
      const activation: BurstActivation = {
        frame: start - lead,
        step,
        slotIndex,
        startsFullBurst: step === 'Step3',
        enteredStep: FIXED_ENTERED_STEP[step],
        // III のタイマーの 00.00 は窓の始まり（遅れが負でなければ発動と同じフレーム）
        ...(step === 'Step3' ? { fullBurstStart: start } : {}),
      };
      const delays = candidates[slotIndex]?.delays;
      activations.push(delays === undefined ? activation : withBurstDelays(activation, delays));
    }
    fullBurstWindows.push({ start, end, burstUsers });
    fullBurstFramesTotal += end - start;
  }
  return {
    model: 'fixed',
    activations,
    fullBurstWindows,
    fullBurstFramesTotal,
    gaugeFullFrames: [],
    chainTimeouts: [],
    cooldownReductions: [],
  };
}

/** フレーム frame がフルバースト区間か（サイクル内の位置だけで決まる） */
export function isFullBurstFrame(frame: number, cycle: BurstCycleFrames = FIXED_BURST_CYCLE): boolean {
  return frame % cycle.cycleFrames >= cycle.normalFrames;
}
