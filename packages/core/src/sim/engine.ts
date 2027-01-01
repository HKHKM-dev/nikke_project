// 計算の入口 runSimulation（ヘッドレス・純関数）。画面・CLI・records 層はこれを使い、画面と CLI は画面の形に simTeamResult(input,
// runSimulation(input)) でする（plan/design-unify-sim-calc.md 5.2 節）。このファイルは入口と 2 パス目で、1 パス目は sim/frame/・sim/burst/・
// sim/effects/ にある（plan/requirements.md 3 節）。
// 1 パス目（sim/frame/plan.ts の planTeamRun）の結果を、2 パス目（ここ）で集計する:
//   - 通常攻撃: 区間ごとに 1 トリガーの値（computeTriggerDamage の期待値。乱数なし）を先に出し、射撃の列から二分探索で引いた区間の
//     発数（countShotsInRanges）を掛ける。条件が自動の枠は、区間の着地点の条件で 1 トリガーの値を出す（plan/design-stage18.md 12.3 節）。
//   - バーストスキル（computeBurstHit）と倍率ダメージ（damage）は、1 パス目の発動の列のとおりに足す。
//   - 1 秒ごとのダメージ（タイムラインの表示用）は、射撃の列・バーストのヒット・倍率ダメージの列から直接足す。
// 敵の出来事のうち、狙えない窓は 1 パス目で効き（plan/design-stage16.md 9 節）、ダメージの入らない・減る区間（damageBlocks）はここで倍率を掛ける。
// 出来事の列は trace のときだけ sim/traceEvents.ts のフレームループで作り、値は作らない（__tests__/shotCount.test.ts で一致を固定）。
import { type BurstSchedule, hitFramesOf, hitShareOf, type BurstActivation } from './burst/schedule.ts';
import { type TriggerDamage, type ModelNote, partialChargeTriggerDamage, baseAttackOf, modelNotes } from './damage.ts';
import { slotConditionNotes, autoAttackCoreRowNotes } from './frame/landingNotes.ts';
import {
  type AutoConditionSummary,
  type LandingFrameSpan,
  slotFlightsOf,
  flightFramesAt,
  autoConditionSummary,
  hitRateNSpansOf,
} from './frame/landing.ts';
import { type AppliedEffect, type AppliedTimedEffect, MAX_SKILL_LEVELS } from '../skills/resolve.ts';
import {
  type BurstHitResult,
  withDamageFactor,
  expectedHitCount,
  slotBurstHit,
  combineBurstHitParts,
  withSkillHitValue,
} from './effects/burstDamage.ts';
import { applyCompositionToTeam } from '../skills/composition.ts';
import { applyTreasureToTeam } from '../skills/treasure.ts';
import type { BuffTotals } from './effects/buffs.ts';
import type { BuildEffect } from '../buildEffects.ts';
import { damageFactorAt } from './frame/events.ts';
import { type BuffTimeline, type FrameRange, EMPTY_BUFF_STATE } from './effects/timeline.ts';
import {
  type SkillHitEvent,
  burstHitBuffs,
  BURST_HIT_USES_PRE_ACTIVATION_BUFFS,
  sameActivationPiecesOf,
} from './skillHits.ts';
import { shotSkillDamageOf, slotTriggerDamage, slotHitTriggerDamage } from './triggerDamage.ts';
import { type TeamPlan, planTeamRun } from './frame/plan.ts';
import { type TeamInput, validateTeamSlots } from '../team.ts';
import type { PartialChargeTotals, DamagePerSecond } from './teamResultTypes.ts';
import type { CharacterData } from '../types.ts';
import { framesToGameSeconds } from '../time.ts';
import { DEFAULT_WEAPON_MODEL } from '../weapons.ts';
import type { InstantApplication } from './frame/firstPass.ts';
import {
  type ShotLog,
  countShotsInRanges,
  weightedShotsInRanges,
  assertEveryShotCounted,
  lowerBound,
} from './frame/shots.ts';
import { type SimEvent, traceEvents, type BurstHitAt } from './traceEvents.ts';
import { type Runner, shotParts } from './shotParts.ts';
import { removeDebuffNotes, stateEndNotes, countedAlliesNotes } from './engineNotes.ts';

export type SimInput = TeamInput & {
  /** true なら全イベントを events に残す（テスト・デバッグ用。既定 false） */
  trace?: boolean;
};

/** 1 区間ぶんの結果。区間は timeline.segments と 1:1 */
export type SimSlotSegment = {
  start: number;
  end: number;
  seconds: number;
  fullBurst: boolean;
  buffs: BuffTotals;
  passiveEffects: AppliedEffect[];
  timedEffects: AppliedTimedEffect[];
  trigger: TriggerDamage;
  /** この区間に実際に撃った数（整数。1 パス目の射撃の列から数えた発数） */
  triggers: number;
  /**
   * この区間の発の命中の倍率（撃ち始めの外れ。ShotLog.hitWeights。ダメージの入らない・減る区間の発は、その倍率も掛ける）の和。
   * damage の通常攻撃は triggers ではなくこの数で数える（plan/design-mg-start-misses.md 3 節）。どちらも無い枠はキーごと無い（triggers と同じ）
   */
  hitTriggers?: number;
  damage: number;
  /** triggers・damage のうち部分チャージの発。無ければキーごと無い */
  partialCharge?: PartialChargeTotals;
  /**
   * 射撃ごとの倍率ダメージを着弾のフレームで出す枠（飛ぶ時間のある枠。plan/design-anis-star-unimplemented.md 3 節。C-0992）: この区間に
   * 着いた発の数。damage の射撃ごとの倍率ダメージは triggers ではなくこの数で数える。ほかの枠はキーごと無い
   */
  landedShots?: number;
};

export type SimSlotResult = {
  index: number;
  character: CharacterData;
  baseAttack: number;
  notes: ModelNote[];
  /** 常時パッシブだけ（表示用） */
  passiveBuffs: BuffTotals;
  passiveEffects: AppliedEffect[];
  /** 育成入力の効果層（OL・キューブ・コレクション）。passiveBuffs に含まれている */
  buildEffects: readonly BuildEffect[];
  segments: SimSlotSegment[];
  /** Σ segments.damage */
  normalDamage: number;
  /** バーストスキル。activations は、当たった発動ごとの最初のヒットのフレーム。hit は定義がない・unsupported なら null */
  burst: {
    activations: number[];
    hit: BurstHitResult | null;
    damage: number;
    /** 発動ごとの内訳（activations と同じ順） */ hits: BurstHitResult[];
  };
  /**
   * 倍率ダメージ（damage）の発動フレームと合計。count はヒットの回数の期待値（確率のきっかけの持続ダメージの tick は出る確率で数える。
   * plan/design-chance-dot-damage.md 3.4 節。ほかは frames の数と同じ）
   */
  skillHits: { frames: number[]; damage: number; count: number };
  totalDamage: number;
  /** 条件が自動の枠で使った条件の平均（発数の重み）。手入力の枠は null */
  autoCondition: AutoConditionSummary | null;
};

export type SimResult = {
  /** 回したフレーム数 = battleSecondsToFrames(durationSeconds)（切り上げ。180 秒は 10,589f。V-0086） */
  frames: number;
  schedule: BurstSchedule | null;
  timeline: BuffTimeline;
  /** 各枠の射撃の列（1 パス目）。2 パス目の射撃はこの列どおり */
  shots: (ShotLog | null)[];
  /** 即時効果（CT 短縮・弾丸チャージ）を当てた記録（1 パス目） */
  instants: InstantApplication[];
  /** 倍率ダメージの発動（1 パス目） */
  skillHits: SkillHitEvent[];
  slots: (SimSlotResult | null)[];
  totalDamage: number;
  /** 敵を狙えない窓（1 パス目。出来事が無ければ空） */
  untargetable: FrameRange[];
  /** 着地点の区間（条件が自動の枠が無い、または的の表の無い敵では空） */
  landings: LandingFrameSpan[];
  /** 1 秒ごとのダメージ（通常攻撃・バーストスキル・倍率ダメージの合計） */
  damagePerSecond: DamagePerSecond;
  /** 発のゲージ（着弾のフレーム。1 パス目の記録。照合用） */
  shotGauges: TeamPlan['shotGauges'];
  /** 味方のゲージ（allyGaugeAdd）で足したゲージ（1 パス目の記録。照合用） */
  allyGauges: TeamPlan['allyGauges'];
  /** 周期のゲージ（1 パス目の記録（V-0483）。照合用） */
  timerGauges: TeamPlan['timerGauges'];
  /** 持続ダメージのゲージ（付けた時と tick。1 パス目の記録（V-0847）。照合用） */
  dotGauges: TeamPlan['dotGauges'];
  /** 1 パス目の件の一覧の履歴（観測値の指標が読む。plan/design-holder-effects.md 段 D の 5） */
  history: TeamPlan['history'];
  /** trace: false なら空 */
  events: SimEvent[];
};

export function runSimulation(simInput: SimInput): SimResult {
  return simulate(simInput, false);
}

/**
 * 総ダメージだけの計算（最適編成計算。plan/design-optimal-party-run-lighter.md）。runSimulation の totalDamage とビット単位で同じ値を、
 * 総ダメージに効かない集計（1 秒ごとのダメージ・注記・条件の平均・バーストの代表値・発も着弾も無い区間の 1 トリガーの値）を省いて出す
 */
export function simTotalDamage(input: TeamInput): number {
  return simulate(input, true).totalDamage;
}

/** totalOnly の結果は、totalDamage のほかは揃っていない（simTotalDamage だけが使い、外に出さない） */
function simulate(simInput: SimInput, totalOnly: boolean): SimResult {
  // 宝物版への差し替えの前に確かめる
  validateTeamSlots(simInput.slots);
  // 宝物版への差し替えは最上位で 1 回だけ（planTeamRun の外でもバーストの定義と character を読むため）
  const input = applyCompositionToTeam(applyTreasureToTeam(simInput));
  const { slots, enemy } = input;
  const model = input.model ?? DEFAULT_WEAPON_MODEL;
  const trace = input.trace ?? false;

  // 1 パス目: 射撃の列 → 時刻表 → バフの区間 → 倍率ダメージの発動。2 パス目はこの下の区間ごとの集計
  const {
    frames,
    shots,
    schedule,
    timeline,
    skillHits: plannedHits,
    instants,
    untargetable,
    damageBlocks,
    landing,
    shotGauges,
    allyGauges,
    timerGauges,
    dotGauges,
    history,
  } = planTeamRun({
    ...input,
    model,
  });
  // 1 秒ごとのダメージ（タイムラインの表示用）
  // 最後のフレーム（180 秒の戦闘では 179.996 秒）が入る秒までの列（V-0086）
  const seconds = frames > 0 ? Math.floor(framesToGameSeconds(frames - 1)) + 1 : 0;
  const perSecond: DamagePerSecond = {
    total: new Array<number>(seconds).fill(0),
    slots: slots.map((slot) => (slot === null ? null : new Array<number>(seconds).fill(0))),
  };
  // フレーム frame の、枠 slotIndex のスキルのダメージ（バースト・倍率ダメージ・持続ダメージ）に掛ける倍率（0 = 入らない）
  const skillFactorAt = (slotIndex: number, frame: number): number =>
    damageFactorAt(damageBlocks?.[slotIndex]?.skill, frame);
  // 2 パス目の結果の倍率ダメージの列（1 パス目の列は書き換えない。蓄積して爆発するダメージの値は下で置き換える）
  const skillHits: SkillHitEvent[] =
    damageBlocks === null
      ? [...plannedHits]
      : plannedHits.map((h) => {
          const factor = skillFactorAt(h.slotIndex, h.frame);
          return factor === 1 ? h : { ...h, hit: withDamageFactor(h.hit, factor) };
        });
  // 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.2 節）: 爆発の窓が読む、2 パス目のヒットの記録（使う編成だけ）
  const damageLog: DamageLogEntry[] | null = plannedHits.some((h) => h.accumulate?.source === 'team') ? [] : null;
  // 蓄積爆破（同 2.3 節）: 爆発の窓が読む、発動者の発の値と、値 × 蓄積割合▲ の累計（使う枠だけ。発のフレーム順）
  const ownShots = slots.map((_, i): OwnShotLog | null =>
    plannedHits.some((h) => h.slotIndex === i && h.accumulate?.source === 'self')
      ? { frames: [], value: [0], ratioValue: [0] }
      : null,
  );
  const addPerSecond = (slotIndex: number, frame: number, damage: number): void => {
    damageLog?.push({ slotIndex, frame, damage });
    if (totalOnly) return;
    const k = Math.floor(framesToGameSeconds(frame));
    perSecond.total[k]! += damage;
    perSecond.slots[slotIndex]![k]! += damage;
  };

  // plan/design-anis-star-unimplemented.md 3 節（C-0992）: 飛ぶ時間のある枠の射撃ごとの倍率ダメージ（S1 の追加ダメージ）は、着弾のフレームに
  // 出し、バフも着弾のフレームの区間で引く（本体は発射のフレームのまま）
  const flights = slotFlightsOf(slots, enemy, frames);
  const segmentEnds = timeline.segments.map((s) => s.end);
  const runnerContext: RunnerContext = {
    input,
    timeline,
    shots,
    flights,
    frames,
    landing,
    damageBlocks,
    history,
    totalOnly,
  };
  const runners: (Runner | null)[] = slots.map((slot, index) => createRunner(runnerContext, slot, index));

  // バーストの倍率ダメージはヒットのフレーム（発動 + 遅れ）に出す。遅れの無いキャラは発動のフレーム（時刻表の順のまま）。
  // 分かれたヒットはヒットごとに、倍率の share ぶんを出す（plan/design-burst-split-hits.md 4 節）
  const burstHits = (schedule?.activations ?? [])
    .flatMap((activation) => {
      const hitFrames = hitFramesOf(activation);
      return hitFrames.map((frame) => ({ activation, frame, share: hitShareOf(activation) }));
    })
    .filter((h) => h.frame < frames)
    .sort((a, b) => a.frame - b.frame);
  // 発動ごとの、当たったヒットの部分（結果の burst.hits は発動ごとに 1 つで、値はその和）
  const burstParts: BurstParts = new Map();
  // バーストのヒット（ヒットのフレーム順。同じフレームなら時刻表の順 = I → II → III）。値は burstHits と同じ並び（出さないヒットは null）
  const burstHitContext: BurstHitContext = {
    runners,
    timeline,
    history,
    input,
    burstParts,
    skillFactorAt,
    addPerSecond,
  };
  const burstHitDamages = burstHits.map((hitAt) => burstHitDamageOf(burstHitContext, hitAt));
  const addSkillHit = (h: SkillHitEvent): void => {
    if (h.frame >= frames) return;
    const runner = runners[h.slotIndex];
    if (!runner) return;
    runner.result.skillHits.frames.push(h.frame);
    runner.result.skillHits.damage += h.hit.perActivation;
    runner.result.skillHits.count += expectedHitCount(h.hit);
    addPerSecond(h.slotIndex, h.frame, h.hit.perActivation);
  };
  // 倍率ダメージ（damage）。値は 1 パス目で計算済み（フレーム順）。蓄積して爆発するダメージは、ほかのヒットの後に決める
  for (const h of skillHits) if (h.accumulate === undefined) addSkillHit(h);
  // 通常射撃。区間の発数とダメージは上で引いた。1 秒ごとのダメージは射撃の列を 1 回なめて足す（O(発数)）
  for (const runner of runners) {
    if (runner === null) continue;
    // 総ダメージだけなら、発ごとの値は蓄積して爆発するダメージの窓が読むときだけ要る
    if (totalOnly && damageLog === null && ownShots[runner.index] === null) continue;
    let segIndex = 0;
    for (let j = 0; j < runner.shots.length; j++) {
      const f = runner.shots[j]!;
      if (f >= frames) break;
      while (segIndex + 1 < timeline.segments.length && timeline.segments[segIndex]!.end <= f) segIndex += 1;
      const segment = runner.result.segments[segIndex]!;
      const { fired, late } = shotParts(runner, segmentEnds, segment, j, frames);
      addPerSecond(runner.index, f, fired);
      if (late !== null && late.frame < frames) addPerSecond(runner.index, late.frame, late.damage);
      const own = ownShots[runner.index];
      if (own) {
        own.frames.push(f);
        const value = fired + (late?.damage ?? 0);
        own.value.push(own.value.at(-1)! + value);
        own.ratioValue.push(own.ratioValue.at(-1)! + value * segment.buffs.accumulateRatio);
      }
    }
  }
  // 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.2 節）: 爆発のヒットの値を、窓の中に的が受けたダメージの和
  // （最大量で切る）にする。爆発のフレーム順に決め、前の爆発の値も後の窓に入れる
  if (damageLog !== null || ownShots.some((x) => x !== null))
    settleAccumulates(skillHits, damageLog ?? [], ownShots, skillFactorAt, addSkillHit);

  const events = trace
    ? traceEvents(frames, schedule, timeline, history, burstHits, burstHitDamages, skillHits, instants, runners)
    : [];

  // 枠 0 から順に加算する
  let totalDamage = 0;
  const results = runners.map((runner) => {
    if (runner === null) return null;
    const r = runner.result;
    for (const segment of r.segments) r.normalDamage += segment.damage;
    // バーストの合計は発動ごとの値（当たったヒットの和）を順に足す
    for (const hit of r.burst.hits) r.burst.damage += hit.perActivation;
    r.totalDamage = r.normalDamage + r.burst.damage + r.skillHits.damage;
    totalDamage += r.totalDamage;
    return r;
  });

  return {
    frames,
    schedule,
    timeline,
    shots,
    instants,
    skillHits,
    slots: results,
    totalDamage,
    untargetable,
    landings: landing?.spans ?? [],
    damagePerSecond: perSecond,
    shotGauges,
    allyGauges,
    timerGauges,
    dotGauges,
    history,
    events,
  };
}

/** createRunner が読む、1 パス目の結果と入力 */
type RunnerContext = Pick<TeamPlan, 'timeline' | 'shots' | 'frames' | 'landing' | 'damageBlocks' | 'history'> & {
  input: SimInput;
  flights: ReturnType<typeof slotFlightsOf>;
  totalOnly: boolean;
};

/** 総ダメージだけの計算で、発も着弾も無い区間の 1 トリガーの値（出さない）。誤って読めばすぐ落ちるように null にする */
const NO_TRIGGER = null as unknown as TriggerDamage;

/** 枠の区間ごとの読み手を作る（2 パス目。区間の発数とダメージ・1 秒ごとのダメージを引く） */
function createRunner(c: RunnerContext, slot: SimInput['slots'][number], index: number): Runner | null {
  const { input, timeline, shots, flights, frames, landing, damageBlocks, history, totalOnly } = c;
  const { enemy } = input;
  if (slot === null) return null;
  const passive = timeline.passive[index] ?? EMPTY_BUFF_STATE;
  const shotSkills = shotSkillDamageOf(slot);
  const { perShot } = shotSkills;
  const shotFrames = shots[index]?.frames ?? [];
  const flight = flights[index]?.shot ?? null;
  const landAt = flight === null || perShot.length === 0 ? null : (f: number) => f + flightFramesAt(flight, f);
  // 戦闘の終わりの後に着く発の射撃ごとの倍率ダメージは出さない
  const landingsOf = (fired: readonly number[]): number[] =>
    landAt === null
      ? []
      : fired
          .map(landAt)
          .filter((f) => f < frames)
          .sort((a, b) => a - b);
  // 発の命中の倍率（撃ち始めの外れ。plan/design-mg-start-misses.md 3 節）。着弾で出す枠は、着弾の列と同じ並びの倍率も作る
  const hitWeights = shots[index]?.hitWeights;
  // ダメージの入らない・減る区間の発は、命中の倍率にその倍率を掛ける
  const shotBlocks = damageBlocks?.[index]?.shot ?? [];
  const factorAt = (f: number): number => damageFactorAt(shotBlocks, f);
  const weightsAt = (frameOf: (f: number) => number): readonly number[] | undefined =>
    shotBlocks.length === 0 ? hitWeights : shotFrames.map((f, k) => (hitWeights?.[k] ?? 1) * factorAt(frameOf(f)));
  const weights = weightsAt((f) => f);
  const landingWeights = landAt === null ? undefined : weightsAt(landAt);
  let landings: number[];
  let sortedLandingWeights: number[] | undefined;
  if (landingWeights === undefined || landAt === null) landings = landingsOf(shotFrames);
  else {
    const order = shotFrames
      .map((f, k) => ({ at: landAt(f), k }))
      .filter((x) => x.at < frames)
      .sort((a, b) => a.at - b.at);
    landings = order.map((x) => x.at);
    sortedLandingWeights = order.map((x) => landingWeights[x.k]!);
  }
  const partialShots = shots[index]?.partialShots ?? [];
  const partialLandings = landingsOf(partialShots.map((p) => p.frame));
  const partialLandingWeights = shotBlocks.length === 0 ? undefined : partialLandings.map(factorAt);
  const partialDamaging = partialShots.filter((p) => factorAt(p.frame) > 0);
  // 区間ごとの 1 トリガー値と発数。発数は射撃の列から二分探索で引く（区間は [0, frames) を隙間なく覆う）
  const segments: SimSlotSegment[] = timeline.segments.map((segment) => {
    const state = segment.slots[index] ?? EMPTY_BUFF_STATE;
    const range = [{ start: segment.start, end: segment.end }];
    const triggers = countShotsInRanges(shotFrames, range);
    const landed = landAt === null ? undefined : countShotsInRanges(landings, range);
    const head = {
      start: segment.start,
      end: segment.end,
      seconds: segment.seconds,
      fullBurst: segment.fullBurst,
      buffs: state.buffs,
      passiveEffects: state.passiveEffects,
      timedEffects: state.timedEffects,
    };
    if (totalOnly && triggers === 0 && (landed ?? 0) === 0) {
      return { ...head, trigger: NO_TRIGGER, triggers, damage: 0 };
    }
    const trigger = slotTriggerDamage(
      slot,
      index,
      enemy,
      landing,
      segment.landing,
      state.buffs,
      segment.fullBurst,
      shotSkills,
      input.attackRounding,
    );
    const hitTriggers = weightedShotsInRanges(shotFrames, weights, range);
    // 部分チャージの発（C-1001。値は C-0855）は、その発のチャージの進みで値を出し直す
    const partial = partialDamaging.filter((p) => segment.start <= p.frame && p.frame < segment.end);
    const partialWeight = partial.reduce((sum, p) => sum + factorAt(p.frame), 0);
    const partialDamage = partial.reduce(
      (sum, p) => sum + partialChargeTriggerDamage(trigger, p.progress).perTrigger * factorAt(p.frame),
      0,
    );
    const hitLanded = landAt === null ? undefined : weightedShotsInRanges(landings, sortedLandingWeights, range);
    // 着弾で出す枠は、射撃ごとの倍率ダメージを撃った数から着いた数に置き換える。部分チャージの発の射撃ごとの倍率ダメージは、
    // フルチャージの発にだけ乗る分を外す（shotParts と同じ。plan/design-full-charge-fold.md 3.3 節）
    const landedPartial = landAt === null ? 0 : weightedShotsInRanges(partialLandings, partialLandingWeights, range);
    const damage =
      trigger.perTrigger * (hitTriggers - partialWeight) +
      partialDamage +
      (hitLanded === undefined
        ? 0
        : trigger.perShot * (hitLanded - hitTriggers) - trigger.perShotFullCharge * (landedPartial - partialWeight));
    return {
      ...head,
      trigger,
      triggers,
      ...(weights === undefined ? {} : { hitTriggers }),
      damage,
      ...(partial.length > 0 ? { partialCharge: { triggers: partial.length, damage: partialDamage } } : {}),
      ...(landed === undefined ? {} : { landedShots: landed }),
    };
  });
  assertEveryShotCounted(
    'runSimulation',
    index,
    segments.reduce((sum, s) => sum + s.triggers, 0),
    shotFrames.length,
  );
  const autoCondition = totalOnly
    ? null
    : autoConditionSummary(landing, slot, index, shotFrames, hitRateNSpansOf(timeline, index));
  return {
    index,
    shots: shotFrames,
    weights,
    landingWeights,
    partial: new Map(partialShots.map((p) => [p.frame, p.progress])),
    landAt,
    result: {
      index,
      character: slot.character,
      baseAttack: baseAttackOf(slot),
      notes: totalOnly
        ? []
        : [
            ...modelNotes(slot.character),
            ...slotConditionNotes(landing, slot, index, enemy, autoCondition),
            ...autoAttackCoreRowNotes(slot, enemy),
            ...removeDebuffNotes(history, index),
            ...stateEndNotes(history, index),
            ...countedAlliesNotes(slot),
          ],
      passiveBuffs: passive.buffs,
      passiveEffects: passive.passiveEffects,
      buildEffects: passive.buildEffects,
      segments,
      normalDamage: 0,
      // 代表値（1 発動の内訳）は割当に関係なく出す。発動があれば 1 回目のスナップショットで上書きする
      burst: {
        activations: [],
        hit: totalOnly
          ? null
          : slotBurstHit(
              slot.skills?.definition,
              slot.skills?.levels ?? MAX_SKILL_LEVELS,
              slot.character,
              enemy,
              slotHitTriggerDamage(slot, enemy, passive.buffs, input.attackRounding),
              passive.buffs,
              slot,
            ),
        damage: 0,
        hits: [],
      },
      skillHits: { frames: [], damage: 0, count: 0 },
      totalDamage: 0,
      autoCondition,
    },
  };
}

/** バーストのヒットの、発動ごとの当たった部分（結果の burst.hits は発動ごとに 1 つで、値はその和） */
type BurstParts = Map<BurstActivation, { index: number; parts: { hit: BurstHitResult; share: number }[] }>;

/** burstHitDamageOf が読む、1 パス目の結果・枠の読み手・入力 */
type BurstHitContext = Pick<TeamPlan, 'timeline' | 'history'> & {
  runners: readonly (Runner | null)[];
  input: SimInput;
  burstParts: BurstParts;
  /** フレーム frame の、枠 slotIndex のスキルのダメージに掛ける倍率（0 = 入らない） */
  skillFactorAt: (slotIndex: number, frame: number) => number;
  addPerSecond: (slotIndex: number, frame: number, damage: number) => void;
};

/** バーストのヒット 1 つの値（出さないヒットは null）。発動ごとの当たったヒットの部分（burstParts）に足す */
function burstHitDamageOf(c: BurstHitContext, hitAt: BurstHitAt): number | null {
  const { runners, timeline, history, input, burstParts, skillFactorAt, addPerSecond } = c;
  const { slots, enemy } = input;
  const { activation, frame: f, share } = hitAt;
  const index = activation.slotIndex;
  const runner = runners[index];
  if (!runner) return null;
  const slot = slots[index]!;
  const buffs = burstHitBuffs(
    timeline,
    activation.frame,
    f,
    index,
    BURST_HIT_USES_PRE_ACTIVATION_BUFFS,
    sameActivationPiecesOf(history, slot.character),
    enemy.burstHitEnemyDebuffs,
  );
  const trigger = slotHitTriggerDamage(slot, enemy, buffs, input.attackRounding);
  const planned = slotBurstHit(
    slot.skills?.definition,
    slot.skills?.levels ?? MAX_SKILL_LEVELS,
    slot.character,
    enemy,
    trigger,
    buffs,
    slot,
  );
  if (planned === null) return null;
  const hit = withDamageFactor(planned, skillFactorAt(index, f));
  const result = runner.result.burst;
  let entry = burstParts.get(activation);
  if (entry === undefined) {
    entry = { index: result.activations.length, parts: [] };
    burstParts.set(activation, entry);
    result.activations.push(f);
  }
  entry.parts.push({ hit, share });
  const combined = combineBurstHitParts(entry.parts);
  result.hits[entry.index] = combined;
  if (entry.index === 0) result.hit = combined;
  const damage = hit.perActivation * share;
  addPerSecond(index, f, damage);
  return damage;
}

/** 2 パス目のヒットの記録の 1 件（蓄積して爆発するダメージの窓が読む） */
type DamageLogEntry = { slotIndex: number; frame: number; damage: number };

/** 蓄積爆破の窓が読む、枠の発の記録（value・ratioValue は、frames の前から k 発の値と、値 × 蓄積割合▲ の和。先頭は 0） */
type OwnShotLog = { frames: number[]; value: number[]; ratioValue: number[] };

/**
 * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.2・2.3 節）: skillHits の爆発のヒット（accumulate のあるもの）の値を、
 * 窓 [start, end) の累計を最大量で切ったものにする（式の補正は掛けない。C-0901・C-0903）。累計は、team なら的が受けた味方全員のダメージ
 * （log。通常攻撃・バーストのヒット・ほかの倍率ダメージと持続ダメージ）と前の爆発の和、self なら発動者の発の値 × (割合 + 蓄積割合▲) の和
 * （ownShots）。ダメージの入らない・減る区間の爆発には、切った後に倍率（factorAt）を掛ける。skillHits の要素を置き換え、値の決まった爆発を add に渡す
 */
function settleAccumulates(
  skillHits: SkillHitEvent[],
  log: DamageLogEntry[],
  ownShots: readonly (OwnShotLog | null)[],
  factorAt: (slotIndex: number, frame: number) => number,
  add: (h: SkillHitEvent) => void,
): void {
  log.sort((x, y) => x.frame - y.frame);
  const logFrames = log.map((x) => x.frame);
  const prefix = [0];
  for (const x of log) prefix.push(prefix[prefix.length - 1]! + x.damage);
  const released: { frame: number; damage: number }[] = [];
  skillHits.forEach((h, i) => {
    const acc = h.accumulate;
    if (acc === undefined) return;
    let sum: number;
    if (acc.source === 'self') {
      const own = ownShots[h.slotIndex]!;
      const from = lowerBound(own.frames, acc.start);
      const to = lowerBound(own.frames, acc.end);
      sum = acc.ratio * (own.value[to]! - own.value[from]!) + (own.ratioValue[to]! - own.ratioValue[from]!);
    } else {
      sum = prefix[lowerBound(logFrames, acc.end)]! - prefix[lowerBound(logFrames, acc.start)]!;
      for (const r of released) if (r.frame >= acc.start && r.frame < acc.end) sum += r.damage;
    }
    const value = Math.min(acc.cap, sum) * factorAt(h.slotIndex, h.frame);
    skillHits[i] = { ...h, hit: withSkillHitValue(h.hit, value) };
    released.push({ frame: h.frame, damage: value });
    add(skillHits[i]!);
  });
}

export type SimIntervalTotals = { triggers: number; damage: number };

/** 区間を「通常区間 / フルバースト区間」の 2 つに集計する（テスト・CLI 用） */
export function simIntervalTotals(slot: SimSlotResult): {
  nonFullBurst: SimIntervalTotals;
  fullBurst: SimIntervalTotals;
} {
  const totals = { nonFullBurst: { triggers: 0, damage: 0 }, fullBurst: { triggers: 0, damage: 0 } };
  for (const segment of slot.segments) {
    const bucket = segment.fullBurst ? totals.fullBurst : totals.nonFullBurst;
    bucket.triggers += segment.triggers;
    bucket.damage += segment.damage;
  }
  return totals;
}
