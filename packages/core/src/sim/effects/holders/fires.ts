// 件の一覧の層 2: 発火の読み（plan/design-split-first-pass.md 3.3 節・9.2 節）。きっかけから TriggerTracker を作る firesOf と、
// 自分の HP の割合のきっかけの状態。
import {
  isResolvedAdjacentHp,
  isRecordTriggered,
  isResolvedSelfHpAtMost,
  isResolvedCounterUp,
  isResolvedShotCount,
  isResolvedStacks,
  isResolvedTimer,
  type ResolvedTrigger,
} from '../../../skills/resolve.ts';
import { adjacentSlotsOf } from '../../../skills/targets.ts';
import { HP_RATIO_EPS } from './hpViews.ts';
import {
  createPolledTracker,
  pollCheckedTracker,
  type ShotCountEveryAt,
  type ShotsOnlyPoll,
  type TriggerTracker,
} from '../triggers.ts';
import {
  isEndedTrigger,
  isStateCountWindow,
  isCounterFullTrigger,
  type EffectCondition,
} from '../../../skills/types.ts';
import { timerFramesOf } from '../triggerFrames.ts';
import type { HolderBase, Records, WithLate } from './records.ts';

/**
 * 「HP が最大」の判定の閾値。割合がこれ以下なら最大でない（selfHpAtMostAt は閾値に HP_RATIO_EPS を足して比べるので、割合が
 * 1 − HP_RATIO_EPS より大きければ最大とみなす）
 */
const BELOW_FULL_HP = 1 - 2 * HP_RATIO_EPS;

/** 追い手の、射撃のほかの出来事が無いフレームでの見方と、追い手の枠（ownShot は、この枠が撃ったフレームだけ呼ぶ） */
export type TrackerPoll = { poll: ShotsOnlyPoll; slotIndex: number };
const ALWAYS: TrackerPoll = { poll: 'always', slotIndex: -1 };

/** きっかけから発火の追跡（TriggerTracker）を作る */
export function createFires({
  counterFullAt,
  counterKey,
  counterUpFiresAt,
  frames,
  options,
  late,
  slots,
}: HolderBase & Records & WithLate) {
  /** 周期のトリガーは出来事の列に無いので、周期のフレームで発火する（atStart のフレーム 0 はループの前に登録する） */
  /**
   * 発動者 × 閾値ごとの、HP の割合の窓の追跡（plan/design-mast.md 8 節）。毎フレームのきっかけの判定で 1 回だけ割合を求め、
   * 閾値以下に下がったフレーム（dropped）と、上回ったフレーム（ends。件の列の untilEnds と共有）を記録する
   */
  type SelfHpState = {
    slotIndex: number;
    threshold: number;
    frame: number;
    low: boolean;
    dropped: boolean;
    /** 閾値を上回ったフレームか（そのフレームの判定。上がったフレームは ends にも足す） */
    rose: boolean;
    ends: number[];
  };
  const selfHpStates = new Map<string, SelfHpState>();
  const selfHpStateOf = (slotIndex: number, threshold: number): SelfHpState => {
    const key = `${slotIndex}:${threshold}`;
    let state = selfHpStates.get(key);
    if (state === undefined) {
      state = { slotIndex, threshold, frame: -1, low: false, dropped: false, rose: false, ends: [] };
      selfHpStates.set(key, state);
    }
    return state;
  };
  const selfHpDropped = (state: SelfHpState, frame: number): boolean => {
    if (state.frame !== frame) {
      const low = late.selfHpAtMostAt(state.slotIndex, frame, state.threshold);
      state.rose = state.low && !low && frame < frames;
      if (state.rose) {
        state.ends.push(frame);
        options.quiet?.changedOutside();
      }
      state.dropped = low && !state.low;
      state.low = low;
      state.frame = frame;
    }
    return state.dropped;
  };
  /**
   * 追い手 → 射撃のほかの出来事が無いフレームでの見方と、追い手の枠（plan/design-register-quiet-frames.md 7.1 節）。出来事の列で追う追い手
   * （createPolledTracker）のうち、毎フレーム見なくてよいものだけを覚える
   */
  const polls = new Map<TriggerTracker, TrackerPoll>();
  /** 追い手の見方（件の登録の見回りが使う）。件の一覧が自分で追う追い手と、追い手の無い出どころ（null）は、毎フレーム見る */
  const pollOf = (fires: TriggerTracker | null): TrackerPoll =>
    (fires === null ? undefined : polls.get(fires)) ?? ALWAYS;
  const firesOf = (
    trigger: ResolvedTrigger,
    slotIndex: number,
    everyAt?: ShotCountEveryAt,
    /** 自分の状態の窓で数える回数は、効果の条件を満たす発だけを数える（付与の条件。stateWindowFires） */
    condition?: EffectCondition,
  ): TriggerTracker => {
    // { applied } は出来事では発火しない（段の登録の後に、付いた記録から発火する。dispatchApplied）
    if (isRecordTriggered(trigger)) return () => false;
    options.quiet?.watchItemEdges(isResolvedSelfHpAtMost(trigger) || isResolvedAdjacentHp(trigger));
    // 自分の HP の割合が閾値以下に下がったフレーム（上がったフレームは窓の終わりに書く。plan/design-mast.md 8 節）
    if (isResolvedSelfHpAtMost(trigger)) {
      const state = selfHpStateOf(slotIndex, trigger.selfHpAtMost);
      return (ev) => selfHpDropped(state, ev.frame);
    }
    // 両隣の味方の HP の割合が閾値以下に下がったフレーム・100% に上がったフレーム（どちらかの枠で起きれば 1 回。
    // plan/design-adjacent-allies.md 2.3・2.4 節）。最大になった時は、割合が 100% のまま回復を受けたフレーム（その枠の healed）も
    // 起きる（戦闘開始時の持続回復で起きる。同 9 節の論点 7・V-0776）
    if (isResolvedAdjacentHp(trigger)) {
      const full = 'adjacentHpFull' in trigger;
      const steps = adjacentSlotsOf(slots, slotIndex, false).map((i) => ({
        i,
        state: selfHpStateOf(i, full ? BELOW_FULL_HP : trigger.adjacentHpAtMost),
      }));
      const step: (x: (typeof steps)[number], ev: Parameters<TriggerTracker>[0]) => boolean = full
        ? (x, ev) => {
            selfHpDropped(x.state, ev.frame);
            return x.state.rose || (ev.healed[x.i] === true && !x.state.low);
          }
        : (x, ev) => selfHpDropped(x.state, ev.frame);
      // どの枠の状態も毎フレーム進める（短絡させない）
      return (ev) => {
        let fired = false;
        for (const x of steps) fired = step(x, ev) || fired;
        return fired;
      };
    }
    // カウンタが上限に届いた次のフレーム（registerCounters が counterFullAt に書く）
    if (isCounterFullTrigger(trigger)) {
      const key = counterKey(slotIndex, trigger.counterFull);
      return (ev) => counterFullAt.get(key) === ev.frame;
    }
    // カウンタが増えた次のフレーム（registerCounters が counterUpAt に書く。plan/design-guillotine-ws.md 2.2 節）
    if (isResolvedCounterUp(trigger)) {
      const counter = trigger.counterUp;
      return (ev) => counterUpFiresAt(slotIndex, counter, ev.frame);
    }
    // 自分のその状態のスタック数が N の倍数を越えたフレーム（同 2.2 節）。毎フレームの判定で、前に見た段と比べる
    if (isResolvedStacks(trigger)) {
      const { stateStacks: state, step } = trigger;
      options.quiet?.watchItemEdges(true, state);
      let seen = 0;
      return (ev) => {
        const level = late.stackLevelAt(slotIndex, state, ev.frame);
        const crossed = Math.floor(level / step) > Math.floor(seen / step);
        seen = level;
        return crossed;
      };
    }
    // 自分のその状態の件が外れた最初のフレーム（counterChange の { ended } と同じ endedAt。plan/design-grave.md 2.1 節）
    if (isEndedTrigger(trigger)) {
      const state = trigger.ended;
      options.quiet?.watchItemEdges(true, state);
      return (ev) => late.endedAt(slotIndex, state, ev.frame);
    }
    // 同 2.4 節: 自分の状態の間だけ数える回数（状態が付くたびに 0 から数え直す）
    // （stateWindowFires は件の一覧の後に作るので、最初の呼び出しで作る）
    if (isResolvedShotCount(trigger) && isStateCountWindow(trigger.during)) {
      const window = trigger.during.state;
      options.quiet?.countInState(slotIndex, trigger.count, window);
      let fires: TriggerTracker | undefined;
      return (ev) => (fires ??= late.stateWindowFires(trigger, slotIndex, window, condition?.selfState?.state))(ev);
    }
    if (!isResolvedTimer(trigger)) {
      const tracker = () => createPolledTracker(trigger, slotIndex, options.scheduleModel, everyAt, options.quiet);
      const { poll, fires } = tracker();
      // テスト用: 件の登録が呼ぶはずのフレームだけ呼ぶ追い手を別に持ち、毎フレーム呼ぶ追い手と発火を比べる。見方は覚えないので、
      // 件の登録はこの追い手を毎フレーム呼ぶ（pollOf）
      if (options.verifyItems === true) return pollCheckedTracker(poll, slotIndex, fires, tracker().fires);
      if (poll !== 'always') polls.set(fires, { poll, slotIndex });
      return fires;
    }
    const at = new Set(timerFramesOf(trigger, frames));
    for (const f of at) options.quiet?.stopAt(f);
    return (ev) => at.has(ev.frame);
  };
  /**
   * フレーム frame の HP の割合の追跡を全部進める（判定はフレームごとに 1 回で、後のきっかけの判定は同じ結果を読む）。上回ったフレームを、
   * 同じフレームの読み手（1 パス目の順位が読む攻撃力の窓など。plan/design-guillotine.md 2.1 節）より前に窓の終わりに足す（registerEnds）
   */
  const advanceSelfHpStates = (frame: number): void => {
    for (const state of selfHpStates.values()) selfHpDropped(state, frame);
  };
  return { firesOf, pollOf, selfHpStateOf, advanceSelfHpStates };
}
export type Fires = ReturnType<typeof createFires>;
