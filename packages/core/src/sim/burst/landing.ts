// バーストの遅れ（burstDelays.ts の表）を、発動のフレームに当てる（plan/design-burst-landing.md 2 節）。
import { type BurstActivation, hexagonFrameOf } from './schedule.ts';
import { type DelayKey, type BurstDelays, burstDelaysOf } from '../../burstDelays.ts';

/** 表にあるキャラだけ delays を持たせる（無いキャラの BurstUnit・BurstCandidate は今までと同じ形） */
export function burstDelaysFieldOf(character: DelayKey): { delays?: Readonly<BurstDelays> } {
  const delays = burstDelaysOf(character);
  return delays.hitFrames === 0 && delays.effectFrames === 0 && !isSplit(delays) && delays.origin === undefined
    ? {}
    : { delays };
}

/** 2 つ以上のヒットに分かれるか */
export function isSplit(delays: Readonly<BurstDelays>): boolean {
  return (delays.hitOffsets?.length ?? 1) > 1;
}

/**
 * 発動にヒットと効果の発火のフレームを書く。遅れは発動の印（I・II は六角形の替わり目。hexagonFrameOf）に足す。
 * 遅れ 0 の欄は書かない（hitFrameOf・effectFrameOf が本当の発動のフレームを返す）。
 * 分かれたヒットは hitOffsets を写す（1 ヒットなら書かない）。
 * 遅れは負でもよい（plan/design-compare-setup-extension.md 2.3 節）。origin が 'activation' なら本当の発動に足し、
 * 遅れ 0 の欄も書く。足した後のフレームが本当の発動より前なら RangeError
 */
export function withBurstDelays(activation: BurstActivation, delays: Readonly<BurstDelays>): BurstActivation {
  const out = { ...activation };
  const fromActivation = delays.origin === 'activation';
  const origin = fromActivation ? activation.frame : hexagonFrameOf(activation);
  const at = (d: number, what: string): number => {
    const frame = origin + d;
    if (frame < activation.frame)
      throw new RangeError(
        `burst ${what} delay ${d} puts the frame before the activation (${frame} < ${activation.frame})`,
      );
    return frame;
  };
  if (delays.hitFrames !== 0 || fromActivation) out.hitFrame = at(delays.hitFrames, 'hit');
  if (delays.effectFrames !== 0 || fromActivation) out.effectFrame = at(delays.effectFrames, 'effect');
  if (isSplit(delays)) out.hitOffsets = [...delays.hitOffsets!];
  return out;
}
