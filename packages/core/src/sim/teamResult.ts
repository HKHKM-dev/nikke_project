// sim の結果を画面の形（TeamResult）にする（plan/design-stage16.md 3 節）。
// 通常攻撃は同じバフ状態のグループに集計し、トリガー数は sim が実際に撃った数（triggerSource: 'shots'）。
// バーストスキルと倍率ダメージは sim の発動列（1 パス目の値）をそのまま使う。
import { summarizeSchedule } from './burst/schedule.ts';
import { enemyEventNotes } from './frame/events.ts';
import { assertEveryShotCounted, countShotsInRanges } from './frame/shots.ts';
import { applyCompositionToTeam } from '../skills/composition.ts';
import { applyTreasureToTeam } from '../skills/treasure.ts';
import { cycleSummariesOf, effectSummariesOf, stateSummariesOf } from './effects/summaries.ts';
import { groupTimeline, mergeAdjacentRanges } from './effects/timeline.ts';
import { skillSupportOf, treasureOf, type TeamInput } from '../team.ts';
import type {
  SlotSegmentResult,
  SlotSkillHitsResult,
  TeamResult,
  TeamSlotResult,
  PartialChargeTotals,
} from './teamResultTypes.ts';
import { framesToGameSeconds } from '../time.ts';
import type { SimResult, SimSlotSegment } from './engine.ts';

/** teamInput は runSimulation に渡したものと同じ（宝物の適用前）。dps と宝物の段階の表示に使う */
export function simTeamResult(teamInput: TeamInput, sim: SimResult): TeamResult {
  const input = applyCompositionToTeam(applyTreasureToTeam(teamInput));
  const { durationSeconds } = input;
  const segmentIndex = new Map(sim.timeline.segments.map((segment, i) => [segment, i]));

  const computed = sim.slots.map((slot): Omit<TeamSlotResult, 'share'> | null => {
    if (slot === null) return null;
    const index = slot.index;
    const slotInput = input.slots[index]!;

    const segments: SlotSegmentResult[] = [];
    for (const group of groupTimeline(sim.timeline, index)) {
      const simSegments = group.segments.map((s) => slot.segments[segmentIndex.get(s)!]!);
      const first = simSegments[0]!;
      segments.push({
        ranges: mergeAdjacentRanges(group.segments.map((s) => ({ start: s.start, end: s.end }))),
        seconds: group.seconds,
        fullBurst: group.fullBurst,
        buffs: group.state.buffs,
        passiveEffects: group.state.passiveEffects,
        timedEffects: group.state.timedEffects,
        trigger: first.trigger,
        triggers: simSegments.reduce((sum, s) => sum + s.triggers, 0),
        triggerSource: 'shots',
        damage: simSegments.reduce((sum, s) => sum + s.damage, 0),
        ...partialChargeOf(simSegments),
      });
    }
    // グループの区間は射撃の列を漏れなく重ねずに分ける（groupTimeline は枠の状態の無い区間を飛ばすが、sim はその区間も数える）
    const shotFrames = sim.shots[index]?.frames ?? [];
    assertEveryShotCounted(
      'simTeamResult',
      index,
      segments.reduce((sum, g) => sum + countShotsInRanges(shotFrames, g.ranges), 0),
      shotFrames.length,
    );

    const skillHitActivations: SlotSkillHitsResult['activations'] = sim.skillHits
      .filter((h) => h.slotIndex === index)
      .map((h) => ({
        seconds: framesToGameSeconds(h.frame),
        effect: h.effect,
        hit: h.hit,
        ...(h.stacks === undefined ? {} : { stacks: h.stacks }),
      }));

    return {
      index,
      character: slot.character,
      baseAttack: slot.baseAttack,
      notes: slot.notes,
      passiveBuffs: slot.passiveBuffs,
      passiveEffects: slot.passiveEffects,
      buildEffects: slot.buildEffects,
      effects: effectSummariesOf(sim.history, index),
      cycleChanges: cycleSummariesOf(sim.history, index),
      states: stateSummariesOf(sim.history, index),
      segments,
      normalDamage: slot.normalDamage,
      burst: {
        activations: slot.burst.activations.map((frame, k) => ({
          seconds: framesToGameSeconds(frame),
          hit: slot.burst.hits[k]!,
        })),
        hit: slot.burst.hit,
        totalDamage: slot.burst.damage,
      },
      skillHits: { activations: skillHitActivations, totalDamage: slot.skillHits.damage },
      instants: sim.instants.filter((x) => x.slotIndex === index),
      totalDamage: slot.totalDamage,
      autoCondition: slot.autoCondition,
      dps: durationSeconds > 0 ? slot.totalDamage / durationSeconds : 0,
      skillSupport: skillSupportOf(slotInput),
      ...treasureOf(teamInput.slots[index] ?? null),
    };
  });

  // 枠 0 から順に加算する
  let totalDps = 0;
  let totalDamage = 0;
  let filledCount = 0;
  for (const c of computed) {
    if (c === null) continue;
    totalDps += c.dps;
    totalDamage += c.totalDamage;
    filledCount += 1;
  }

  return {
    slots: computed.map((c) =>
      c === null ? null : { ...c, share: totalDamage > 0 ? c.totalDamage / totalDamage : 0 },
    ),
    filledCount,
    totalDps,
    totalDamage,
    schedule: sim.schedule,
    burstSummary: sim.schedule === null ? null : summarizeSchedule(sim.schedule, sim.frames),
    timeline: sim.timeline,
    history: sim.history,
    enemyEvents: [...(input.enemy.events ?? [])],
    enemyNotes: enemyEventNotes(input.enemy.events, sim.landings.length > 0),
    landings: sim.landings,
    damagePerSecond: sim.damagePerSecond,
  };
}

/** sim の区間の部分チャージの発を、グループにまとめる（無ければキーごと出さない） */
function partialChargeOf(segments: readonly SimSlotSegment[]): { partialCharge?: PartialChargeTotals } {
  let triggers = 0;
  let damage = 0;
  for (const s of segments) {
    if (!s.partialCharge) continue;
    triggers += s.partialCharge.triggers;
    damage += s.partialCharge.damage;
  }
  return triggers > 0 ? { partialCharge: { triggers, damage } } : {};
}
