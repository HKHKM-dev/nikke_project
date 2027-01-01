// 出来事の列（SimResult.events）。trace のときだけ作る。
import type { BurstStepKey, BurstActivation, BurstSchedule } from './burst/schedule.ts';
import type { ItemEffect } from '../skills/resolve.ts';
import { valuePiecesOf } from './effects/holders.ts';
import { type InstantKind, isStateStat } from '../skills/types.ts';
import type { BuffTimeline } from './effects/timeline.ts';
import type { SkillHitEvent } from './skillHits.ts';
import type { TeamPlan } from './frame/plan.ts';
import type { InstantApplication } from './frame/firstPass.ts';
import { type Runner, shotParts } from './shotParts.ts';

export type SimEvent =
  | { frame: number; kind: 'trigger'; slot: number; fullBurst: boolean; damage: number }
  | { frame: number; kind: 'burst'; slot: number; step: BurstStepKey; damage: number }
  | { frame: number; kind: 'fullBurstStart' | 'fullBurstEnd' | 'gaugeFull' | 'chainTimeout' }
  | { frame: number; kind: 'buffStart' | 'buffEnd'; slot: number; effect: ItemEffect }
  | {
      frame: number;
      kind: 'skillHit';
      slot: number;
      effect: SkillHitEvent['effect'];
      damage: number;
      /** 確率のきっかけの持続ダメージの tick が出る確率（damage はこれを掛けた期待値。plan/design-chance-dot-damage.md 3.4 節） */
      chance?: number;
    }
  | {
      frame: number;
      kind: InstantKind;
      slot: number;
      source: number;
      amount: number;
    };

export type BurstHitAt = { activation: BurstActivation; frame: number; share: number };

/**
 * trace のときだけ回すフレームループ。出来事の列を作るだけで、値（区間の発数・ダメージ・1 秒ごとのダメージ）は
 * runSimulation の集計が作る。同じフレームの中の順は、状態の出来事 → バーストのヒット（時刻表の順 = I → II → III）→ 倍率ダメージ →
 * 即時効果 → 通常射撃（枠順）
 */
export function traceEvents(
  frames: number,
  schedule: BurstSchedule | null,
  timeline: BuffTimeline,
  history: TeamPlan['history'],
  burstHits: readonly BurstHitAt[],
  burstHitDamages: readonly (number | null)[],
  skillHits: readonly SkillHitEvent[],
  instants: readonly InstantApplication[],
  runners: readonly (Runner | null)[],
): SimEvent[] {
  const events: SimEvent[] = [];
  const segmentEnds = timeline.segments.map((s) => s.end);
  const fullBurstWindows = schedule?.fullBurstWindows ?? [];
  const gaugeFull = new Set(schedule?.gaugeFullFrames ?? []);
  const chainTimeouts = new Set(schedule?.chainTimeouts ?? []);
  // 記録の出来事は、区間に足す値の小片の始まりと終わり
  // （状態だけの stat は区間の効果に入らないので出さない。plan/design-holder-effects.md 段 D の 4）
  const pieces = valuePiecesOf(history).filter((p) => !isStateStat(p.effect.stat));
  const nextShot = runners.map(() => 0);
  let nextBurstHit = 0;
  let nextSkillHit = 0;
  let nextInstant = 0;
  let windowIndex = 0;
  let inFullBurst = false;
  let segIndex = 0;

  for (let f = 0; f < frames; f++) {
    while (segIndex + 1 < timeline.segments.length && timeline.segments[segIndex]!.end <= f) segIndex += 1;
    while (windowIndex < fullBurstWindows.length && fullBurstWindows[windowIndex]!.end <= f) windowIndex += 1;
    const window = fullBurstWindows[windowIndex];
    const fb = window !== undefined && window.start <= f;
    if (inFullBurst && !fb) events.push({ frame: f, kind: 'fullBurstEnd' });
    if (gaugeFull.has(f)) events.push({ frame: f, kind: 'gaugeFull' });
    if (chainTimeouts.has(f)) events.push({ frame: f, kind: 'chainTimeout' });
    for (const w of pieces) {
      if (w.start === f) events.push({ frame: f, kind: 'buffStart', slot: w.slotIndex, effect: w.effect });
      if (w.end === f) events.push({ frame: f, kind: 'buffEnd', slot: w.slotIndex, effect: w.effect });
    }
    if (fb && !inFullBurst) events.push({ frame: f, kind: 'fullBurstStart' });
    while (burstHits[nextBurstHit]?.frame === f) {
      const { activation } = burstHits[nextBurstHit]!;
      const damage = burstHitDamages[nextBurstHit] ?? null;
      nextBurstHit += 1;
      if (damage === null) continue;
      events.push({ frame: f, kind: 'burst', slot: activation.slotIndex, step: activation.step, damage });
    }
    while (skillHits[nextSkillHit]?.frame === f) {
      const h = skillHits[nextSkillHit]!;
      nextSkillHit += 1;
      if (!runners[h.slotIndex]) continue;
      events.push({
        frame: f,
        kind: 'skillHit',
        slot: h.slotIndex,
        effect: h.effect,
        damage: h.hit.perActivation,
        ...(h.hit.chance === undefined ? {} : { chance: h.hit.chance }),
      });
    }
    while (instants[nextInstant]?.frame === f) {
      const x = instants[nextInstant]!;
      nextInstant += 1;
      events.push({ frame: f, kind: x.effect.kind, slot: x.slotIndex, source: x.sourceSlotIndex, amount: x.amount });
    }
    inFullBurst = fb;
    // 通常射撃（枠順）。射撃は 1 パス目の射撃の列どおり（同じフレームの発は発ごとに出す）
    for (const runner of runners) {
      if (runner === null) continue;
      while (runner.shots[nextShot[runner.index]!] === f) {
        const shotIndex = nextShot[runner.index]!;
        nextShot[runner.index]! += 1;
        const segment = runner.result.segments[segIndex]!;
        const { fired, late } = shotParts(runner, segmentEnds, segment, shotIndex, frames);
        const damage = fired + (late?.damage ?? 0);
        events.push({ frame: f, kind: 'trigger', slot: runner.index, fullBurst: fb, damage });
      }
    }
  }
  return events;
}
