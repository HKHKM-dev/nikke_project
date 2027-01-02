// 1 パス目の入口（planTeamRun）。射撃の列 → 時刻表 → バフの区間 → 倍率ダメージの発動を作り、2 パス目（sim/engine.ts）に渡す。
// 射撃の列と時刻表は sim/frame/firstPass.ts のフレームループで作る。
// バフの区間は、そのループの件の一覧の履歴（TeamPlan.history）から作る（plan/design-holder-effects.md 2.7 節）。
// 倍率ダメージの発動は、確定した射撃の列と時刻表から作る。
import { battleSecondsToFrames } from '../../time.ts';
import type { BurstSchedule } from '../burst/schedule.ts';
import { partialChargeTriggerDamage, SKILL_HIT_FULL_BURST_BONUS } from '../damage.ts';
import { type BuffTimeline, type FrameRange, resolvePassiveStates } from '../effects/timeline.ts';
import { type HolderHistory, buffTimelineOf } from '../effects/holders.ts';
import type { HitRateN, RangeUp } from '../effects/buffs.ts';
import { applyCompositionToTeam } from '../../skills/composition.ts';
import { applyTreasureToTeam } from '../../skills/treasure.ts';
import {
  type TeamInput,
  validateTeamSlots,
  validateControlledSlot,
  validateObstacleBreaks,
  validatePelletHits,
  validateObservedCoreHitRates,
} from '../../team.ts';
import { toTimelineSlots } from '../timelineSlots.ts';
import { type DamageBlocks, untargetableRanges, damageBlocksOf, damageFactorAt } from './events.ts';
import { type InstantApplication, type FirstPassResult, runFirstPass } from './firstPass.ts';
import {
  type LandingPlan,
  type LandingHitRateSpan,
  type SpanHitRates,
  planLandings,
  hitRateSpansOf,
  slotFlightsOf,
  slotWeaponChangeFirstHitsOf,
  hitRateSpanWith,
  weaponChangeHitRateWith,
  inEffectiveRangeAt,
  slotAutoAttackCoreRatesOf,
  slotDistanceRatesOf,
} from './landing.ts';
import type { ShotLog } from './shots.ts';
import { type SkillHitEvent, planSkillHits, skillHitValueOf } from '../skillHits.ts';
import { type ShotSkillDamage, slotBurstHitOf, slotTriggerDamage, shotSkillDamageOf } from '../triggerDamage.ts';

/** 1 パス目の結果 */
export type TeamPlan = {
  frames: number;
  /** 各枠の射撃の列（空枠は null） */
  shots: (ShotLog | null)[];
  schedule: BurstSchedule | null;
  timeline: BuffTimeline;
  /** 倍率ダメージ（damage）の発動（フレーム順） */
  skillHits: SkillHitEvent[];
  /** 即時効果（CT 短縮・弾丸チャージ）を当てた記録（発生順） */
  instants: InstantApplication[];
  /** 敵を狙えない窓（フレーム。出来事が無ければ空） */
  untargetable: FrameRange[];
  /** 枠ごとの、ダメージが入らない・減る区間（敵の出来事で決まる。止める・減らす出来事が無ければ null） */
  damageBlocks: (DamageBlocks | null)[] | null;
  /** 着地点の計画（条件が自動の枠が無い、または的の表の無い敵では null） */
  landing: LandingPlan | null;
  /** V-0030: 段の循環のヒットで溜めたゲージ（1 パス目の記録。sim/frame/firstPass.ts） */
  cycleGaugeHits: FirstPassResult['cycleGaugeHits'];
  /** 持続ダメージで溜めたゲージ（1 パス目。テスト用） */
  dotGauges: FirstPassResult['dotGauges'];
  /** { counterFull } のきっかけのヒットで溜めたゲージ（1 パス目。テスト用。plan/design-mihara-bc-gauge.md 3 節） */
  counterGauges: FirstPassResult['counterGauges'];
  /** 発のゲージ（着弾のフレーム。1 パス目の記録。sim/frame/firstPass.ts） */
  shotGauges: FirstPassResult['shotGauges'];
  /** 味方のゲージ（allyGaugeAdd）で足したゲージ（1 パス目の記録。照合用） */
  allyGauges: FirstPassResult['allyGauges'];
  /** 周期のゲージ（1 パス目の記録。V-0483） */
  timerGauges: FirstPassResult['timerGauges'];
  /** 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.4 節）: 蓄積爆破の爆発（1 パス目の記録。テスト用） */
  accumulateReleases: FirstPassResult['accumulateReleases'];
  /** 吸収回復に使った、枠が与えたダメージ（1 パス目の記録） */
  lifestealHits: FirstPassResult['lifestealHits'];
  /** 1 パス目の件の一覧の履歴（plan/design-holder-effects.md 2.9 節） */
  history: HolderHistory;
};

/**
 * 持続の命中率▲で出し直す区間の値（hitRateSpanWith）を、枠ごとに前の値で使い回す関数にする。値は区間と▲の和（n・up）と
 * ペレットの数の固定だけで決まり、1 パス目は発ごとに同じ区間・同じ和で読む
 */
function lastValueBySlot(
  slotCount: number,
  compute: (slotIndex: number, span: LandingHitRateSpan, timed: HitRateN) => SpanHitRates,
): (slotIndex: number, span: LandingHitRateSpan, timed: HitRateN) => SpanHitRates {
  const last = Array.from({ length: slotCount }, () => ({
    span: null as LandingHitRateSpan | null,
    n: 0,
    up: 0,
    singlePellet: undefined as true | undefined,
    value: { hitRate: 0, coreHits: 0 } as SpanHitRates,
  }));
  return (slotIndex, span, timed) => {
    const l = last[slotIndex]!;
    if (l.span !== span || l.n !== timed.n || l.up !== timed.up || l.singlePellet !== timed.singlePellet) {
      l.span = span;
      l.n = timed.n;
      l.up = timed.up;
      l.singlePellet = timed.singlePellet;
      l.value = compute(slotIndex, span, timed);
    }
    return l.value;
  };
}

/**
 * 1 パス目。射撃の列 → 時刻表（常時のゲージ速度込み）→ バフの区間（射撃の回数トリガー込み）→ 倍率ダメージの発動。
 * 射撃の列と時刻表は runFirstPass のフレームループで同時に作る（射撃に効くバフ・CT 短縮・弾丸チャージ込み）。
 * バフの区間と倍率ダメージは、確定した射撃の列と時刻表から作る。バフの区間は 1 パス目の履歴から作る。
 */
export function planTeamRun(teamInput: TeamInput): TeamPlan {
  // 直接呼ばれても宝物の段階が効くように。最上位で適用済みなら何もしない（同じオブジェクト）
  const input = applyCompositionToTeam(applyTreasureToTeam(teamInput));
  const { slots, enemy, model } = input;
  validateTeamSlots(slots);
  validateControlledSlot(slots, input.controlledSlot);
  validateObstacleBreaks(slots, input.obstacleBreaks);
  validatePelletHits(slots, input.pelletHits);
  validateObservedCoreHitRates(slots);
  const frames = battleSecondsToFrames(input.durationSeconds);
  const timelineSlots = toTimelineSlots(slots);
  const untargetable = untargetableRanges(enemy.events, frames);
  // 条件が自動の枠の着地点（敵の出来事だけで決まるので、射撃より前に決まる）
  const passive = resolvePassiveStates(timelineSlots);
  const landing = planLandings(slots, enemy, frames, passive, input.controlledSlot ?? null);
  const damageBlocks = damageBlocksOf(
    enemy.events,
    frames,
    slots.map((slot, i) =>
      slot === null
        ? null
        : {
            element: slot.character.element,
            // elementAdvantage は常時の効果にだけ書ける（skills/types/stat.ts）
            treatedAsAdvantage: (passive[i]?.buffs.elementAdvantage ?? 0) > 0,
          },
    ),
  );
  // 蓄積爆破の発の値（下の shotValueAt）: 枠ごとの着弾の区間のカーソルと、1 発の倍率ダメージの解決
  const shotSpanAt: number[] = [];
  const shotSkillsOf: ShotSkillDamage[] = [];
  const skillHitInput = {
    enemy,
    sustainedDamagePlacement: input.sustainedDamagePlacement,
    autoAttackCoreRates: slotAutoAttackCoreRatesOf(slots, enemy, frames),
    attackRounding: input.attackRounding,
    distanceRates: slotDistanceRatesOf(landing, slots, frames),
  };
  const first = runFirstPass(timelineSlots, {
    frames,
    model,
    burst: input.burst ?? false,
    burstModel: input.burstModel ?? 'dynamic',
    controlledSlot: input.controlledSlot ?? null,
    ...(input.manualBursts === undefined ? {} : { manualBursts: input.manualBursts }),
    ...(input.manualStep3Slots === undefined ? {} : { manualStep3Slots: input.manualStep3Slots }),
    ...(input.noBurstSlots === undefined ? {} : { noBurstSlots: input.noBurstSlots }),
    ...(input.burstOrder === undefined ? {} : { burstOrder: input.burstOrder }),
    untargetable,
    ...(input.holdFire === undefined ? {} : { holdFire: input.holdFire }),
    hitRates: landing === null ? undefined : hitRateSpansOf(landing, slots.length),
    enemyHasCore: enemy.hasCore,
    // plan/design-anis-star-gauge-timing.md: 飛ぶ時間（的の表）と、発が壊した障害物（録画で数えた入力）
    flights: slotFlightsOf(slots, enemy, frames),
    // plan/design-eunhwa-tu-burst-shot-timing.md: 使用武器変更の最初の発の時刻（的の表）
    weaponChangeFirstHits: slotWeaponChangeFirstHitsOf(slots, enemy, frames),
    obstacleBreaks: input.obstacleBreaks ?? [],
    pelletHits: input.pelletHits ?? [],
    // plan/design-sustained-hit-rate-gauge.md: 持続の命中率▲を 1 パス目のゲージと命中の期待値にも効かせる（2 パス目と同じ切り替え）
    ...(landing === null || input.sustainedHitRateUp === false
      ? {}
      : {
          hitRateWith: lastValueBySlot(slots.length, (slotIndex: number, span: LandingHitRateSpan, timed: HitRateN) =>
            hitRateSpanWith(landing, slots[slotIndex]!, slotIndex, span, timed),
          ),
        }),
    // plan/design-k.md 2.5 節: 使用武器の変更の発の命中・コアの命中の期待値も、2 パス目と同じ的の表の変更後の武器の行から引く
    ...(landing === null
      ? {}
      : {
          weaponChangeHitRateWith: (slotIndex: number, span: LandingHitRateSpan, rowKey: string, timed: HitRateN) =>
            weaponChangeHitRateWith(landing, enemy, slots[slotIndex]!, slotIndex, span, rowKey, timed),
        }),
    // 条件「適正射程距離内なら」（着地点の計画が無ければ手入力の距離ボーナス。plan/design-agent-bunny.md 2.2 節）
    effectiveRangeAt: (slotIndex: number, frame: number, range: RangeUp) =>
      inEffectiveRangeAt(landing, slots[slotIndex]!, slotIndex, frame, range),
    // 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.4 節）: 蓄積爆破の発の値は、2 パス目の区間と同じ関数で数える
    shotValueAt: (slotIndex, frame, buffs, fullBurst, progress) => {
      const slot = slots[slotIndex]!;
      // 溜める発のフレームは枠ごとに増えるだけなので、着弾の区間（[0, frames) を隙間なく覆う）は枠ごとのカーソルで進める
      let segmentLanding;
      if (landing !== null) {
        let at = shotSpanAt[slotIndex] ?? 0;
        while (at + 1 < landing.spans.length && landing.spans[at]!.end <= frame) at += 1;
        shotSpanAt[slotIndex] = at;
        segmentLanding = landing.spans[at]?.landing ?? null;
      }
      const trigger = slotTriggerDamage(
        slot,
        slotIndex,
        enemy,
        landing,
        segmentLanding,
        buffs,
        fullBurst,
        (shotSkillsOf[slotIndex] ??= shotSkillDamageOf(slot)),
        input.attackRounding,
      );
      const value =
        progress === undefined ? trigger.perTrigger : partialChargeTriggerDamage(trigger, progress).perTrigger;
      return { value: value * damageFactorAt(damageBlocks?.[slotIndex]?.shot, frame), attack: trigger.attack };
    },
    skillHitValueAt: (slotIndex, frame, effect, buffs, fullBurst) => {
      const slot = slots[slotIndex]!;
      const hit =
        effect === null
          ? slotBurstHitOf(slot, enemy, buffs, input.attackRounding)
          : skillHitValueOf(
              skillHitInput,
              slot,
              slotIndex,
              effect,
              buffs,
              frame,
              SKILL_HIT_FULL_BURST_BONUS && fullBurst,
            ).hit;
      return (hit?.perActivation ?? 0) * damageFactorAt(damageBlocks?.[slotIndex]?.skill, frame);
    },
  });
  const { shots, schedule, instants, cycleGaugeHits, dotGauges, shotGauges, allyGauges, timerGauges } = first;
  // バフの区間は、1 パス目の件の一覧の履歴から作る（plan/design-holder-effects.md 2.7 節）
  const sustainedHitRateUp = input.sustainedHitRateUp ?? true;
  const timeline = buffTimelineOf(first.history, schedule, landing, sustainedHitRateUp);
  const skillHits = planSkillHits({
    ...skillHitInput,
    slots,
    timeline,
    history: first.history,
    schedule,
    frames,
    shots,
    summonHits: first.summonHits,
    accumulateReleases: first.accumulateReleases,
    cooldownTimerFires: first.cooldownTimerFires,
  });
  return {
    frames,
    shots,
    schedule,
    timeline,
    skillHits,
    instants,
    untargetable,
    damageBlocks,
    landing,
    cycleGaugeHits,
    dotGauges,
    counterGauges: first.counterGauges,
    shotGauges,
    allyGauges,
    timerGauges,
    accumulateReleases: first.accumulateReleases,
    lifestealHits: first.lifestealHits,
    history: first.history,
  };
}
