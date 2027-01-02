// 1 パス目（../firstPass.ts の runFirstPassOnce）のフレームの出来事（plan/design-split-first-pass.md 3.4 節・9.4 節）:
// 発動・効果の発火・ヒット・段階・フルバーストの窓・ゲージの満タン・回復・フルスタック・撃ち切り・リロード・溜め・遮蔽物の
// 出来事を集め（手順 3 の頭）、回復と遮蔽物 HP 回復を件の登録の前に当てる。
import {
  effectFrameOf,
  hitFramesOf,
  stageEnterFrameOf,
  type BurstActivation,
  type BurstStepKey,
} from '../../burst/schedule.ts';
import type { ResolvedInstantEffect } from '../../../skills/resolve.ts';
import { healFrameOf } from '../../effects/heals.ts';
import {
  emptyFrameEvents,
  fireContextOf,
  fireCount,
  type ChargeTickEvent,
  type FrameEvents,
} from '../../effects/triggers.ts';
import type { FirstPassBase } from './base.ts';
import type { InstantSources } from './instants.ts';
import type { BurstScheduleLayer } from './burst.ts';
import type { ShotPauses } from './shotPauses.ts';
import type { GaugeEffects } from './gaugeEffects.ts';

/** フレームの出来事を集める手順と、回復を当てる手順を作る */
export function createFrameEvents({
  quiet,
  activationsOf,
  burstModel,
  burstPauseAim,
  burstUsePause,
  coverHeals,
  skillFiredBefore,
  frames,
  gaugeFullOf,
  heals,
  instants,
  lists,
  logs,
  pauseLeft,
  shotEvents,
  slots,
  targetsAt,
  windowsOf,
}: FirstPassBase & InstantSources & BurstScheduleLayer & ShotPauses & Pick<GaugeEffects, 'skillFiredBefore'>) {
  /** 先のフレームに効果が発火するバーストの発動（フレーム → 発動） */
  const pendingBurstEffects = new Map<number, BurstActivation[]>();
  /** 先のフレームのバーストのヒット（トリガー burstHit。分かれたヒットはそれぞれ。plan/design-elegg.md 8.9 節） */
  const pendingBurstHits = new Map<number, BurstActivation[]>();
  /** 先のフレームの段階のきっかけ（stageEnterFrameOf。段階 3 は替わり目） */
  const pendingStageEntries = new Map<number, BurstStepKey[]>();
  let nextActivation = 0;
  let nextWindowStart = 0;
  let nextWindowEnd = 0;
  let gaugeFullSeen = 0;
  /** 次のフレーム以降に起きる回復（射撃の回数起点）。フレーム → 受ける枠 */
  const pendingHeals = new Map<
    number,
    { sourceSlotIndex: number; slotIndex: number; effect: ResolvedInstantEffect }[]
  >();
  /** このフレームに回復を受けた枠（FrameEvents.healed）。毎フレーム作らずに使い回す */
  const healed: boolean[] = slots.map(() => false);
  /** そのうち、ほかの枠が発動した回復を受けた枠（FrameEvents.healedByOthers）。healed と一緒に戻す */
  const healedByOthers: boolean[] = slots.map(() => false);
  let healedDirty = false;
  /** 枠 target が枠 source の回復を受けたことを、このフレームの出来事に立てる */
  const markHealed = (source: number, target: number): void => {
    healed[target] = true;
    if (source !== target) healedByOthers[target] = true;
    healedDirty = true;
  };
  /** 次のフレーム以降に遮蔽物 HP 回復を受ける枠（射撃の回数起点で、撃った枠と同じか前の枠）。フレーム → 受ける枠 */
  const pendingCoverHeals = new Map<number, number[]>();
  /** このフレームに遮蔽物 HP 回復を受けた枠（FrameEvents.coverHealed）。healed と同じく使い回す */
  const coverHealed: boolean[] = slots.map(() => false);
  let coverHealedDirty = false;
  /** このフレームの出来事を集める */
  const collectFrameEvents = (f: number): FrameEvents => {
    const activations = activationsOf();
    const now: BurstActivation[] = [];
    while (nextActivation < activations.length && activations[nextActivation]!.frame <= f) {
      if (activations[nextActivation]!.frame === f) now.push(activations[nextActivation]!);
      nextActivation += 1;
    }
    // 効果の発火は発動 + 遅れのフレーム。先のフレームなら積んでおく（遅れの無いキャラはこのフレーム）
    const burstEffects: BurstActivation[] = pendingBurstEffects.get(f) ?? [];
    if (burstEffects.length > 0) pendingBurstEffects.delete(f);
    for (const a of now) {
      const pause = burstUsePause[a.slotIndex]!;
      if (pause > 0) {
        pauseLeft[a.slotIndex] = Math.max(pauseLeft[a.slotIndex]!, pause);
        burstPauseAim[a.slotIndex] = pause;
      }
      const at = effectFrameOf(a);
      if (at === f) burstEffects.push(a);
      else if (at < frames) {
        pendingBurstEffects.set(at, [...(pendingBurstEffects.get(at) ?? []), a]);
        quiet?.stopAt(at);
      }
    }
    // ヒットのフレームも同じに積む（遅れの無いキャラは本当の発動か、III なら 00.00。分かれたヒットはそれぞれ。hitFramesOf）
    for (const a of now)
      for (const at of hitFramesOf(a))
        if (at < frames) {
          pendingBurstHits.set(at, [...(pendingBurstHits.get(at) ?? []), a]);
          quiet?.stopAt(at);
        }
    const burstHits = pendingBurstHits.get(f);
    if (burstHits !== undefined) pendingBurstHits.delete(f);
    for (const a of now) {
      if (a.enteredStep === null) continue;
      const at = stageEnterFrameOf(a, burstModel);
      if (at < frames) {
        pendingStageEntries.set(at, [...(pendingStageEntries.get(at) ?? []), a.enteredStep]);
        quiet?.stopAt(at);
      }
    }
    const stageEntries = pendingStageEntries.get(f);
    if (stageEntries !== undefined) pendingStageEntries.delete(f);
    const windows = windowsOf();
    let fullBurstStart = false;
    let fullBurstStartUsers: readonly number[] | undefined;
    while (nextWindowStart < windows.length && windows[nextWindowStart]!.start <= f) {
      if (windows[nextWindowStart]!.start === f) {
        fullBurstStart = true;
        fullBurstStartUsers = windows[nextWindowStart]!.burstUsers;
      }
      nextWindowStart += 1;
    }
    let fullBurstEnd = false;
    let fullBurstEndUsers: readonly number[] | undefined;
    while (nextWindowEnd < windows.length && windows[nextWindowEnd]!.end <= f) {
      if (windows[nextWindowEnd]!.end === f) {
        fullBurstEnd = true;
        fullBurstEndUsers = windows[nextWindowEnd]!.burstUsers;
      }
      nextWindowEnd += 1;
    }
    const gaugeFulls = gaugeFullOf();
    let gaugeFull = false;
    while (gaugeFullSeen < gaugeFulls.length) {
      if (gaugeFulls[gaugeFullSeen] === f) gaugeFull = true;
      gaugeFullSeen += 1;
    }
    // 前のフレームの射撃で起きた回復（射撃の回数起点）はこのフレームの healed になる。
    // 出来事はこのフレームの判定にしか使わないので、配列は使い回す（立てたフレームの次に戻す）
    if (healedDirty) {
      healed.fill(false);
      healedByOthers.fill(false);
      healedDirty = false;
    }
    const due = pendingHeals.size > 0 ? pendingHeals.get(f) : undefined;
    for (const h of due ?? []) {
      markHealed(h.sourceSlotIndex, h.slotIndex);
      instants.push({
        frame: f,
        sourceSlotIndex: h.sourceSlotIndex,
        slotIndex: h.slotIndex,
        effect: h.effect,
        amount: 0,
      });
    }
    if (due !== undefined) pendingHeals.delete(f);
    // このフレームにフルスタックになった状態を消費する（回復のきっかけ { fullStack }。plan/design-skill-stage3.md 1.3 節）。
    // フルスタックになる件は、射撃の回数のきっかけの付与なので前のフレームまでに登録済み
    const fullStacks = lists.consumeFullStacks(f);
    // 射撃の記録から、このフレームの出来事の枠を拾う（毎フレーム呼ぶので、拾うものがあったときだけ配列を作る）:
    // 使用武器の変更（撃ち切り）が終わった枠（plan/design-skill-stage11.md 2.2.1 節）・リロードの込め終わりの次のフレームの枠
    // （plan/design-skill-stage16.md 2.2 節）・溜めの周期と満ちた時（手順 1 の射手が射撃の記録に書いた）
    let weaponChangeEnds: number[] | undefined;
    let reloadEnds: number[] | undefined;
    let chargeTicks: ChargeTickEvent[] | undefined;
    let chargeFulls: number[] | undefined;
    let chargeHelds: number[] | undefined;
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];
      if (log == null) continue;
      if (lastIs(log.weaponChangeEnds, f)) (weaponChangeEnds ??= []).push(i);
      if (lastIs(log.reloadEnds, f)) (reloadEnds ??= []).push(i);
      if (log.chargeTicks !== undefined)
        for (const t of log.chargeTicks)
          if (lastIs(t.frames, f)) (chargeTicks ??= []).push({ slotIndex: i, everySeconds: t.everySeconds });
      if (lastIs(log.chargeFullFrames, f)) (chargeFulls ??= []).push(i);
      if (lastIs(log.chargeHeldFrames, f)) (chargeHelds ??= []).push(i);
    }
    // 前のフレームの自分のスロットの発動（クールタイムの印のある周期。1 パス目の記録。きっかけ { skillFired }。plan/design-centi.md 2.2 節）
    const skillFired = skillFiredBefore();
    // このフレームに遮蔽物 HP 回復を受けた枠（前のフレームの射撃で起きたものから。このフレームの分は下で足す）
    if (coverHealedDirty) {
      coverHealed.fill(false);
      coverHealedDirty = false;
    }
    const dueCover = pendingCoverHeals.size > 0 ? pendingCoverHeals.get(f) : undefined;
    if (dueCover !== undefined) {
      for (const i of dueCover) coverHealed[i] = true;
      coverHealedDirty = true;
      pendingCoverHeals.delete(f);
    }
    // 空の出来事（sim/effects/triggers.ts の emptyFrameEvents）に欄を代入する（形を 1 つに保つ）
    const ev = emptyFrameEvents(f, shotEvents, healed, now, burstEffects);
    ev.healedByOthers = healedByOthers;
    ev.burstHits = burstHits;
    ev.fullBurstStart = fullBurstStart;
    ev.fullBurstEnd = fullBurstEnd;
    ev.gaugeFull = gaugeFull;
    if (fullBurstStartUsers !== undefined) ev.fullBurstStartUsers = fullBurstStartUsers;
    if (fullBurstEndUsers !== undefined) ev.fullBurstEndUsers = fullBurstEndUsers;
    if (fullStacks.length > 0) ev.fullStacks = fullStacks;
    ev.weaponChangeEnds = weaponChangeEnds;
    ev.reloadEnds = reloadEnds;
    if (coverHeals.length > 0) ev.coverHealed = coverHealed;
    if (skillFired.length > 0) ev.skillFired = skillFired;
    ev.stageEntries = stageEntries;
    ev.chargeTicks = chargeTicks;
    ev.chargeFulls = chargeFulls;
    ev.chargeHelds = chargeHelds;
    return ev;
  };
  /** 回復と遮蔽物 HP 回復を、件の登録の前に当てる */
  const applyHeals = (ev: FrameEvents, f: number): void => {
    // 回復を先に当てる。射撃の回数起点は、撃った枠より後ろの枠にはこのフレーム、ほかの枠には次のフレームに送り（V-0490）、
    // それ以外はこのフレームの healed に立てる。対象の順位（topAttack）は、このフレームの件を登録する前に出す（回復を受けた時の
    // 攻撃力▲を含め、このフレームに付く窓は入れない。plan/design-heal-top-attack.md 2 節の A）
    /** 1 回の発火の回復を当てる（同じフレームに何回も発火したら、回数だけ呼ぶ。ShotEvent.shots） */
    const apply = (src: (typeof heals)[number]): void => {
      // 発火の条件（自分の状態。plan/design-mint-prika.md 2.7 節）。回復は件の登録の前に当てる（healed のきっかけが読む）ので、
      // このフレームの件の登録より前に見る（同じフレームに付いた状態は見えない。ミントのダンスはバーストで付き、条件を読むフルチャージは後の発）
      if (!lists.instantConditionHolds(src.effect, src.sourceSlotIndex, f)) return;
      const context = lists.rankContext(src.effect, src.sourceSlotIndex, fireContextOf(src.effect.trigger, ev), f);
      for (const target of targetsAt(src.effect, src.sourceSlotIndex, context)) {
        const at = healFrameOf(src.effect, f, src.sourceSlotIndex, target);
        if (at < frames && !lists.applyHeal(src.effect, src.sourceSlotIndex, target, at, f)) continue;
        if (at === f) {
          markHealed(src.sourceSlotIndex, target);
          instants.push({
            frame: f,
            sourceSlotIndex: src.sourceSlotIndex,
            slotIndex: target,
            effect: src.effect,
            amount: 0,
          });
        } else if (at < frames) {
          const list = pendingHeals.get(at) ?? [];
          list.push({ sourceSlotIndex: src.sourceSlotIndex, slotIndex: target, effect: src.effect });
          pendingHeals.set(at, list);
          quiet?.stopAt(at);
        }
      }
    };
    for (const src of heals) for (let k = fireCount(src.fires(ev)); k > 0; k--) apply(src);
    // 遮蔽物 HP 回復も回復と同じく件の登録の前に当てる（同じフレームの { coverHealed } の timed が読む）
    for (const src of coverHeals) {
      if (!src.fires(ev)) continue;
      for (const target of src.targets) {
        const at = healFrameOf(src.effect, f, src.sourceSlotIndex, target);
        if (at === f) {
          coverHealed[target] = true;
          coverHealedDirty = true;
        } else if (at < frames) {
          const list = pendingCoverHeals.get(at) ?? [];
          if (!list.includes(target)) list.push(target);
          pendingCoverHeals.set(at, list);
          quiet?.stopAt(at);
        }
      }
    }
  };
  return { applyHeals, collectFrameEvents };
}

/** 昇順の列の最後がフレーム f か（列が無い・空なら false） */
function lastIs(list: readonly number[] | undefined, f: number): boolean {
  return list !== undefined && list.length > 0 && list[list.length - 1] === f;
}
