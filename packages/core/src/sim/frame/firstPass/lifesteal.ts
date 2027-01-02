// 1 パス目（../firstPass.ts の runFirstPassOnce）の吸収回復（heal の scaling 'attackDamage'。plan/design-hp-heal-over-time.md 2.3 節）:
// 窓の付いた枠が与えたダメージ（通常攻撃・バースト・倍率ダメージ・持続ダメージの刻み。C-1859・C-1878）の値を、当たったフレームの終わりに
// 2 パス目と同じ関数で出し、その割合を枠の HP に足す。数えるのは、窓が続いていて HP の割合が下がっている間だけ。
//
// shortcut: 持続ダメージのうちスタックするもの・付くたびに刻みを数え直すもの・同じ状態を 2 つ以上の効果が付けるもの・状態の終わりまで続くものなど（全部は countedDot）・味方全員の
// ダメージを溜める爆発（accumulate の team）・敵のスタック数を掛ける倍率ダメージ（perCount の enemyState）は数えない。持続ダメージが写す数は、
// 付く遅れがあっても発火のフレームで読む。飛ぶ弾の着弾の遅れ・同じ発動で前に付いた▲（sequential と sameActivationBuffsOnHit）・
// 持続の▲の増幅（amplifies）は値に入れない（1 ヒットの値は 2 パス目より最大で半分近く小さい）。吸収回復の付いた枠で HP の割合がずれたと分かったら足す
import { burstDelaysOf } from '../../../burstDelays.ts';
import { effectFrameOf, hitFramesOf, hitShareOf } from '../../burst/schedule.ts';
import {
  type ResolvedDamageEffect,
  isResolvedEventCount,
  isResolvedTimer,
  resolveBurstDamage,
  resolveDotEffects,
} from '../../../skills/resolve.ts';
import {
  ENEMY_HELD_STATS,
  enemyStateHolds,
  enemyStateOf,
  isCounterFullTrigger,
  isStacksCondition,
  isSummonAttackTrigger,
  selfHpHolds,
  splitsPerCount,
} from '../../../skills/types.ts';
import type { CounterId } from '../../../skills/counters.ts';
import { type BuffTotals, ZERO_BUFFS } from '../../effects/buffs.ts';
import { damageHitFramesOf, effectHitFrames } from '../../effects/burstDamage.ts';
import { resolveCycles } from '../../effects/cycles.ts';
import { timerDamageTimer } from '../../effects/triggerFrames.ts';
import {
  advanceShotCount,
  fireContextOf,
  fireCount,
  type FrameEvents,
  shotsOf,
  type TriggerTracker,
} from '../../effects/triggers.ts';
import { type DotTickTracker, dotTickTracker } from '../dot.ts';
import type { FirstPassResult } from '../firstPass.ts';
import type { FirstPassBase } from './base.ts';
import type { GaugeEffects } from './gaugeEffects.ts';
import type { InstantSources } from './instants.ts';
import { createShotValues } from './shotValues.ts';

/** 当たる倍率ダメージ（effect が null ならバーストのヒット）。shooterAt・enemyAt は、撃つ側と敵の側のバフを読むフレーム */
type PendingHit = {
  slotIndex: number;
  at: number;
  effect: ResolvedDamageEffect | null;
  shooterAt: number;
  enemyAt: number;
  /** フルバースト補正を読むフレーム */
  bonusAt: number;
  /** perCount のスタック数か、分かれたバーストのヒットの割合 */
  scale: number;
};

/** 刻みを発火のたびに並べられる持続ダメージか（all は同じ定義の全部。ほかは冒頭の shortcut） */
function countedDot(effect: ResolvedDamageEffect, all: readonly ResolvedDamageEffect[]): boolean {
  const dot = effect.dot!;
  const from = dot.stacksFrom;
  const ofState = (state: string): number => all.filter((e) => e.dot!.state === state).length;
  return (
    dot.maxStacks === 1 &&
    dot.restartOnReapply !== true &&
    dot.hitOnApply !== true &&
    dot.copyEachTick !== true &&
    dot.untilStateEnd === undefined &&
    effect.perCount === undefined &&
    effect.perBurstHit !== true &&
    (dot.state === undefined || ofState(dot.state) === 1) &&
    (from === undefined || 'counter' in from || ofState(from.enemyState) === 0)
  );
}

/** 吸収回復を追う。返す関数は、フレームの最後（そのフレームの件の登録と召喚・クールタイムの記録の後）に毎フレーム呼ぶ */
export function createLifesteal({
  quiet,
  accumulateReleases,
  activationsOf,
  cooldownTimerFires,
  damageEffects,
  frames,
  instantTracker,
  lists,
  logs,
  options,
  passive,
  shotEvents,
  slots,
  summonHits,
  windowsOf,
}: FirstPassBase & GaugeEffects & InstantSources & Pick<FirstPassResult, 'accumulateReleases' | 'summonHits'>) {
  const lifestealHits: FirstPassResult['lifestealHits'] = [];
  const holders = slots.flatMap((slot, i) => (slot !== null && lists.canLifesteal(i) ? [i] : []));
  if (holders.length === 0) return { lifestealHits, stepLifesteal: (): void => {} };
  quiet?.unsupported(true);
  const { shotValueAt, skillFactorAt, skillHitValueAt } = options;
  if (shotValueAt === undefined || skillHitValueAt === undefined || skillFactorAt === undefined)
    throw new Error('a lifesteal needs shotValueAt, skillHitValueAt and skillFactorAt');
  const { shotAt, shotPartsOf } = createShotValues({ lists, logs, options, passive, windowsOf });
  let pending: PendingHit[] = [];
  const buffsAt = (i: number, frame: number): BuffTotals =>
    lists.damageBuffsAt(i, frame, passive[i]?.buffs ?? ZERO_BUFFS);
  const inFullBurst = (frame: number): boolean => windowsOf().some((w) => w.start <= frame && frame < w.end);
  const ownActivations = (i: number) => activationsOf().filter((a) => a.slotIndex === i);

  const trackerOf = (effect: ResolvedDamageEffect, i: number): TriggerTracker => {
    const t = effect.trigger;
    const { skill } = effect.source;
    if (isSummonAttackTrigger(t))
      return (ev) => summonHits.some((h) => h.frame === ev.frame && h.slotIndex === i && h.summon === t.summon);
    if (isCounterFullTrigger(t)) return (ev) => lists.counterFullFiresAt(i, t.counterFull, ev.frame);
    if (isResolvedTimer(t)) {
      if (t.cooldown === true) {
        const fires = cooldownTimerFires.find((c) => c.slotIndex === i && c.skill === skill)!.frames;
        return (ev) => fires.at(-1) === ev.frame;
      }
      const starts = () => ownActivations(i).map(effectFrameOf);
      const fires = timerDamageTimer(t, effect.periodShorten, frames, starts, (s, f) => lists.selfStateAt(i, s, f));
      return (ev) => fires(ev.frame);
    }
    return instantTracker(effect, i, 0, lists.shotCountEveryOf(i, skill));
  };
  const newDotTicks = ({ dot }: ResolvedDamageEffect): DotTickTracker =>
    dotTickTracker(dot!.intervalSeconds, dot!.durationSeconds, frames, dot!.firstTick);
  const sources = holders.flatMap((slotIndex) =>
    damageEffects[slotIndex]!.filter((e) => e.accumulate === undefined).map((effect) => ({
      slotIndex,
      effect,
      fires: trackerOf(effect, slotIndex),
    })),
  );
  const dotSources = holders.flatMap((slotIndex) => {
    const { definition, character, levels } = slots[slotIndex]!;
    const dots = definition === null ? [] : resolveDotEffects(definition, character, levels);
    return dots
      .filter((e) => countedDot(e, dots))
      .map((effect) => ({
        slotIndex,
        effect,
        fires: trackerOf(effect, slotIndex),
        ticks: newDotTicks(effect),
      }));
  });
  const cycles = holders.flatMap((slotIndex) => {
    const { definition, character, levels } = slots[slotIndex]!;
    return definition === null
      ? []
      : resolveCycles(definition, character, levels).map((cycle) => ({ slotIndex, cycle, count: 0, step: 0 }));
  });
  const bursts = holders.filter((i) => {
    const { definition, character, levels } = slots[i]!;
    return definition !== null && resolveBurstDamage(definition, character, levels).length > 0;
  });

  // 条件 selfCounter と perCount が読む、前のフレームの終わりのカウンタの値
  const counters = new Map<string, { slotIndex: number; counter: CounterId; value: number }>();
  for (const { slotIndex, effect } of [...sources, ...dotSources]) {
    const per = effect.perCount;
    const from = effect.dot?.stacksFrom;
    const used = [
      effect.condition?.selfCounter?.counter,
      per !== undefined && 'counter' in per ? per.counter : undefined,
      from !== undefined && 'counter' in from ? from.counter : undefined,
    ];
    for (const counter of used)
      if (counter !== undefined)
        counters.set(`${slotIndex}:${counter}`, {
          slotIndex,
          counter,
          value: lists.counterValueAt(slotIndex, counter),
        });
  }
  const counterAt = (i: number, counter: CounterId): number => counters.get(`${i}:${counter}`)!.value;

  /** damage の発火の条件（sim/skillHits.ts の damageConditionHolds・usedBurstHolds と同じ読み） */
  const holds = (effect: ResolvedDamageEffect, i: number, ev: FrameEvents): boolean => {
    const c = effect.condition;
    if (c === undefined) return true;
    const f = ev.frame;
    if (c.selfHp !== undefined && !selfHpHolds(c.selfHp, lists.selfHpRatioAt(i, f))) return false;
    if (c.selfState !== undefined) {
      const { state, present } = c.selfState;
      if (isStacksCondition(c.selfState)) {
        if (!lists.selfStacksHoldAt(i, c.selfState, f)) return false;
      } else if (lists.selfStateAt(i, state, f) !== present) return false;
    }
    if (c.selfCounter !== undefined) {
      const value = counterAt(i, c.selfCounter.counter);
      if (value < (c.selfCounter.atLeast ?? -Infinity) || value >= (c.selfCounter.below ?? Infinity)) return false;
    }
    if (c.inFullBurst === true && !inFullBurst(f)) return false;
    if (c.usedBurst !== undefined && fireContextOf(effect.trigger, ev)?.burstUsers?.includes(i) !== c.usedBurst)
      return false;
    return enemyStateHolds(enemyStateOf(c), f, lists.enemyStateAt);
  };

  /** フレーム f に発火した倍率ダメージのヒットを並べる（フレームとバフの見方は sim/skillHits.ts の damageEffectHits と同じ） */
  const fire = (i: number, effect: ResolvedDamageEffect, f: number): void => {
    const per = effect.perCount;
    const copied =
      per === undefined
        ? undefined
        : 'state' in per
          ? lists.selfStackCountAt(i, per.state, f)
          : 'counter' in per
            ? counterAt(i, per.counter)
            : 0;
    if (copied === 0) return;
    const t = effect.trigger;
    // バースト使用時は、撃つ側は発動の直前、敵の側は当たる直前の値
    const pre =
      effect.delayFrames === undefined && (t === 'burstUse' || (isResolvedEventCount(t) && t.count === 'burstUse'));
    const push = (at: number, valueAt: number, scale: number, shooterAt = pre ? at - 1 : valueAt): void => {
      pending.push({ slotIndex: i, at, effect, shooterAt, enemyAt: pre ? at - 1 : valueAt, bonusAt: valueAt, scale });
    };
    if (effect.perBurstHit === true) {
      const activation = ownActivations(i).find((a) => effectFrameOf(a) === f)!;
      for (const at of hitFramesOf(activation)) if (at < frames) push(at, at, copied ?? 1);
      return;
    }
    const shooterAt = pre ? f - burstDelaysOf(slots[i]!.character).effectFrames - 1 : undefined;
    if (splitsPerCount(effect) && copied !== undefined) {
      for (const at of effectHitFrames(effect, f, copied, frames))
        push(at, effect.sequential === true ? f : at, 1, shooterAt);
      return;
    }
    for (const at of damageHitFramesOf(effect, f, frames)) {
      const valueAt =
        effect.valueDelayFrames !== undefined
          ? f + effect.valueDelayFrames
          : effect.valueBeforeFire === true
            ? f - 1
            : at;
      push(at, valueAt, copied ?? 1, shooterAt);
    }
  };

  /** フレーム f に付いた持続ダメージの刻みを並べる（sim/skillHits.ts の dotHits と同じ。スタックを写す形は、付くたびに別の刻み） */
  const fireDot = ({ slotIndex: i, effect, ticks }: (typeof dotSources)[number], f: number): void => {
    const dot = effect.dot!;
    const from = dot.stacksFrom;
    const start = f + (dot.applyDelayFrames ?? 0);
    let stacks = 1;
    if (from !== undefined)
      stacks = 'counter' in from ? counterAt(i, from.counter) : lists.enemyStackCountAt(i, from.enemyState, f);
    if (stacks === 0) return;
    const tracker = from === undefined ? ticks : newDotTicks(effect);
    for (const at of tracker.fire(start + (dot.tickDelayFrames ?? 0)).ticks)
      pending.push({ slotIndex: i, at, effect, shooterAt: at, enemyAt: at, bonusAt: at, scale: stacks });
  };

  let nextActivation = 0;
  /** このフレームの発動・発火から、当たるヒットを並べる */
  const collect = (ev: FrameEvents): void => {
    const f = ev.frame;
    const activations = activationsOf();
    for (; nextActivation < activations.length; nextActivation++) {
      const a = activations[nextActivation]!;
      if (!bursts.includes(a.slotIndex)) continue;
      for (const at of hitFramesOf(a))
        pending.push({
          slotIndex: a.slotIndex,
          at,
          effect: null,
          shooterAt: a.frame - 1,
          enemyAt: a.frame - 1,
          bonusAt: at,
          scale: hitShareOf(a),
        });
    }
    for (const s of sources) {
      const n = fireCount(s.fires(ev));
      if (n > 0 && holds(s.effect, s.slotIndex, ev)) for (let k = 0; k < n; k++) fire(s.slotIndex, s.effect, f);
    }
    for (const s of dotSources) if (fireCount(s.fires(ev)) > 0 && holds(s.effect, s.slotIndex, ev)) fireDot(s, f);
    for (const c of cycles) {
      const shot = shotEvents[c.slotIndex];
      const { trigger, steps, source } = c.cycle;
      if (shot === null || shot === undefined || (trigger.count === 'fullChargeShot' && !shot.fullCharge)) continue;
      const every = Math.min(trigger.every, ...lists.cycleEveryAt(c.slotIndex, source.skill, f));
      const counted = advanceShotCount(c.count, shotsOf(shot), every, shotsOf(shot));
      c.count = counted.count;
      for (let k = 0; k < counted.fires; k++) {
        const effect = steps[c.step]!;
        const at = f + (effect.delayFrames ?? 0);
        pending.push({ slotIndex: c.slotIndex, at, effect, shooterAt: at, enemyAt: at, bonusAt: at, scale: 1 });
        c.step = (c.step + 1) % steps.length;
      }
    }
  };
  const hitValue = (h: PendingHit): number => {
    let buffs = buffsAt(h.slotIndex, h.shooterAt);
    if (h.enemyAt !== h.shooterAt) {
      const atHit = buffsAt(h.slotIndex, h.enemyAt);
      buffs = { ...buffs };
      for (const stat of ENEMY_HELD_STATS) buffs[stat] = atHit[stat];
    }
    return skillHitValueAt(h.slotIndex, h.at, h.effect, buffs, inFullBurst(h.bonusAt)) * h.scale;
  };
  const stepLifesteal = (f: number, ev: FrameEvents | null): void => {
    // 吸収回復の出どころ（即時効果）がある部隊では、出来事を毎フレーム作る
    if (ev === null) throw new Error('a lifesteal needs the frame events');
    collect(ev);
    for (const c of counters.values()) c.value = lists.counterValueAt(c.slotIndex, c.counter);
    for (const i of holders) {
      if (!lists.lifestealOpensAt(i, f)) continue;
      let damage = 0;
      const shot = shotEvents[i];
      if (shot !== null && shot !== undefined) {
        const { progress, weight } = shotPartsOf(i, f, shot);
        damage += shotAt(i, f, progress).value * weight * shotsOf(shot);
      }
      let skill = 0;
      for (const h of pending) if (h.at === f && h.slotIndex === i) skill += hitValue(h);
      for (const r of accumulateReleases) if (r.frame === f && r.slotIndex === i) skill += Math.min(r.cap, r.stored);
      if (skill > 0) damage += skill * skillFactorAt(i, f);
      if (damage === 0) continue;
      lifestealHits.push({ slotIndex: i, frame: f, damage, restored: lists.restoreByDamage(i, f, damage) });
    }
    if (pending.length > 0) pending = pending.filter((h) => h.at > f);
  };
  return { lifestealHits, stepLifesteal };
}
