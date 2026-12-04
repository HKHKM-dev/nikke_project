// 件の一覧の層 8: 1 フレームの登録（plan/design-split-first-pass.md 3.3 節・9.2 節）。段ごとの出どころの列と前の回の発を作り、
// フレームの出来事から、前の処理 → 段 1 → 敵の状態 → 段 1.5 → 段 2 → デバフ解除 → 強化 → カウンタの順に登録する（plan/design-holder-effects.md 2.4 節）。
// 戦闘開始時とフレームごとの登録（registerBattleStart・registerFrame）と、leadFrames のある付与が発火した発のフレーム（leadShots）を返す。
import { isRecordTriggered, isResolvedApplied, isResolvedChance, type ResolvedTrigger } from '../resolve.ts';
import { attackRankFor } from '../ranking.ts';
import { counterMax, type CounterId } from '../counters.ts';
import { dependsOnDefense, type FireContext } from '../targets.ts';
import {
  emptyFrameEvents,
  fireContextOf,
  isShotsOnlyFrame,
  shotsOnlyPollOf,
  type FrameEvents,
  type ShotsOnlyPoll,
  type TriggerTracker,
} from '../triggers.ts';
import { isEndedTrigger } from '../types.ts';
import { ENEMY, type GrantSource, type HeldStage, type HolderLists, type TimedSource, leadShotKey } from './types.ts';
import { atBattleStart, grantStartOf, lastAtOrBefore, startOfFire } from './items.ts';
import type { HolderBase, Records } from './records.ts';
import type { Fires } from './fires.ts';
import type { Sources } from './sources.ts';
import type { Read } from './read.ts';
import type { Views } from './views.ts';
import type { Conditions } from './conditions.ts';
import type { Fire } from './fire.ts';

/** フレームの出来事から、段の順に件を登録する */
export function createRegister({
  amplifiers,
  closeTrack,
  counterConditionHolds,
  counterEmptyTracks,
  counterFullAt,
  counterUpAt,
  counterKey,
  counterRecords,
  counterSources,
  counterValues,
  cycleSources,
  dispatchApplied,
  markDispatched,
  dotCancelSources,
  endedAt,
  enemyStateSources,
  extendSources,
  finalAttacksAtFrame,
  fireContextHolds,
  fireExtend,
  fireGrant,
  fireRemove,
  fireRemoveDebuff,
  advanceSelfHpStates,
  firesOf,
  fireStackChange,
  fireAllStackable,
  allStackSources,
  fireTimed,
  frames,
  holdsAt,
  insertClose,
  insertStart,
  lowerDefenseAt,
  options,
  ownAppliedOf,
  pendingRemoveDebuffs,
  pushChanceOpportunity,
  rankSlots,
  readItems,
  recordRanking,
  removeDebuffSources,
  removeSources,
  selfHpAtMostAt,
  selfHpUntilTracks,
  skipEffect,
  skipGrant,
  slots,
  stackSources,
  stateEndTracks,
  stateGroups,
  stateHoldersAt,
  timedSources,
  tracks,
  updateHpAtLeast,
}: HolderBase & Records & Fires & Sources & Read & Views & Conditions & Fire) {
  // 付いた記録から発火する出どころ（{ applied }・{ buffApplied }）は出来事では発火しない（dispatchApplied）
  const timedAt = (stage: HeldStage): TimedSource[] =>
    timedSources.filter((s) => s.stage === stage && !isRecordTriggered(s.effect.trigger));
  /**
   * 時間で変わる〈状態〉の味方（targetStateHeld）なら、発火の文脈に、フレーム f にその状態を持つ枠を足す（plan/design-rei-tentative.md
   * 2.2 節）。段 1.5 と段 2 の timed の発火が通る
   */
  const heldContext = (src: TimedSource, context: FireContext, f: number): FireContext =>
    src.effect.targetStateHeld === true && src.effect.targetState !== undefined
      ? { ...context, stateHolders: stateHoldersAt(src.effect.targetState, f) }
      : context;
  const stage1Timed = timedAt(1);
  const stage15Timed = timedAt(1.5);
  const stage2Timed = timedAt(2);
  const grantsAt = (stage: HeldStage): GrantSource[] =>
    stateGroups.flatMap((group) =>
      group.grants.filter((g) => g.stage === stage && !isRecordTriggered(g.grant.trigger)),
    );
  const stage1Grants = grantsAt(1);
  // 1 パス目も件の始まりから見る（plan/design-explosive-round-lead.md 5.2 節）: leadFrames のある付与（段 1 だけ。skills/parse/state.ts が条件・
  // stacksFrom・順位の対象を止める）の、前の回の発（known）と、件の始まりのフレーム → その件の数（early）と、この回の発（fired）
  if (stateGroups.some((group) => group.grants.some((g) => g.grant.leadFrames !== undefined && g.stage !== 1)))
    throw new Error('a grant with leadFrames must be in stage 1');
  // HP の割合で解除される付与の「発火のフレームにすでに閾値以下なら付かない」は段 1 の付与だけが見る（skills/parse/state.ts が
  // 条件を止める）。前の回の発から始める付与（leadFrames）とは組まない
  if (
    stateGroups.some((group) =>
      group.grants.some(
        (g) => g.grant.untilSelfHpAtMost !== undefined && (g.stage !== 1 || g.grant.leadFrames !== undefined),
      ),
    )
  )
    throw new Error('a grant lasting until the HP drops must be in stage 1 without leadFrames');
  const leads = new Map(
    stage1Grants.flatMap((g) => {
      if (g.grant.leadFrames === undefined) return [];
      const known = options.leadShots?.[leadShotKey(g)] ?? [];
      const early = new Map<number, number[]>();
      for (const shot of known) {
        const at = grantStartOf(g.grant, shot);
        const shots = early.get(at);
        if (shots === undefined) early.set(at, [shot]);
        else shots.push(shot);
      }
      return [[g, { known: new Set(known), early, fired: [] as number[] }] as const];
    }),
  );
  const stage15Grants = grantsAt(1.5);
  const stage2Grants = grantsAt(2);
  const stage1Removes = removeSources.filter((r) => r.stage === 1);
  const stage15Removes = removeSources.filter((r) => r.stage === 1.5);
  const stage1Stacks = stackSources.filter((x) => x.stage === 1);
  const stage15Stacks = stackSources.filter((x) => x.stage === 1.5);
  const ampFires = new Map(amplifiers.map((amp) => [amp, firesOf(amp.effect.trigger, amp.sourceSlotIndex)]));
  /**
   * 出どころの列の見回り（plan/design-register-quiet-frames.md 3.1・3.2 節）。射撃のほかの出来事が無いフレーム（isShotsOnlyFrame）では、
   * 追い手を呼ぶ要のある出どころ（shotsOnlyPollOf）だけを見る。順は all と同じ
   */
  type Round<T> = {
    all: readonly T[];
    /** 射撃のほかの出来事が無いフレームに見る出どころと、その枠が撃ったフレームだけ見る枠（毎フレーム見るなら −1） */
    polled: readonly { source: T; shotSlot: number }[];
  };
  type Poll = { poll: ShotsOnlyPoll; slotIndex: number; fires: TriggerTracker | null };
  /** テスト用（verifyItems）: 見ない出どころの追い手と、その枠が撃ったフレームだけ見る枠（どのフレームも見ないなら −1） */
  const unpolled: { fires: TriggerTracker; shotSlot: number }[] = [];
  const roundOf = <T>(all: readonly T[], pollOf: (source: T) => Poll): Round<T> => {
    const polled: { source: T; shotSlot: number }[] = [];
    for (const source of all) {
      const { poll, slotIndex, fires } = pollOf(source);
      const shotSlot = poll === 'ownShot' ? slotIndex : -1;
      if (poll !== 'never') polled.push({ source, shotSlot });
      if (poll !== 'always' && fires !== null && options.verifyItems === true) unpolled.push({ fires, shotSlot });
    }
    return { all, polled };
  };
  const effectPoll = (x: {
    sourceSlotIndex: number;
    effect: { trigger: ResolvedTrigger };
    fires: TriggerTracker | null;
  }): Poll => ({
    // 追い手を持たない出どころ（カウンタの { ended }・{ applied }）は、件の一覧を毎フレーム読む
    poll: x.fires === null ? 'always' : shotsOnlyPollOf(x.effect.trigger),
    slotIndex: x.sourceSlotIndex,
    fires: x.fires,
  });
  const grantPoll = (g: GrantSource): Poll => ({
    // 前の回の発から始める付与（leadFrames）は、発火によらず件の始まりのフレームに登録する
    poll: g.grant.leadFrames !== undefined ? 'always' : shotsOnlyPollOf(g.grant.trigger),
    slotIndex: g.group.sourceSlotIndex,
    fires: g.fires,
  });
  // 確率の timed は、きっかけによらず発ごとに機会を貯める
  const timedPoll = (src: TimedSource): Poll => (src.chance ? { ...effectPoll(src), poll: 'always' } : effectPoll(src));
  const rounds = {
    stage1Grants: roundOf(stage1Grants, grantPoll),
    stage1Timed: roundOf(stage1Timed, timedPoll),
    stage1Removes: roundOf(stage1Removes, effectPoll),
    stage1Stacks: roundOf(stage1Stacks, effectPoll),
    enemyStateEffects: roundOf(
      enemyStateSources.flatMap(({ effects, track }) =>
        effects.map(({ effect, fires }) => ({ effect, fires, track, sourceSlotIndex: track.sourceSlotIndex })),
      ),
      effectPoll,
    ),
    dotCancels: roundOf(dotCancelSources, (c) => ({
      poll: shotsOnlyPollOf(c.trigger),
      slotIndex: c.sourceSlotIndex,
      fires: c.fires,
    })),
    cycles: roundOf(cycleSources, (c) => ({
      poll: shotsOnlyPollOf(c.effect.trigger),
      slotIndex: c.slotIndex,
      fires: c.fires,
    })),
    stage15Grants: roundOf(stage15Grants, grantPoll),
    stage15Timed: roundOf(stage15Timed, timedPoll),
    stage15Removes: roundOf(stage15Removes, effectPoll),
    extends: roundOf(extendSources, effectPoll),
    stage15Stacks: roundOf(stage15Stacks, effectPoll),
    allStacks: roundOf(allStackSources, effectPoll),
    stage2Grants: roundOf(stage2Grants, grantPoll),
    stage2Timed: roundOf(stage2Timed, timedPoll),
    removeDebuffs: roundOf(removeDebuffSources, effectPoll),
    amplifiers: roundOf(amplifiers, (amp) => effectPoll({ ...amp, fires: ampFires.get(amp)! })),
    counters: roundOf(counterSources, effectPoll),
  };
  /** 撃った枠の組（枠 i が撃っていればビット i） */
  const shotMaskOf = (shots: FrameEvents['shots']): number => {
    let mask = 0;
    for (let i = 0; i < shots.length; i++) if (shots[i]) mask |= 1 << i;
    return mask;
  };
  /** 見回りのうち、枠 shotSlot だけを見る出どころを、撃った枠の組 shots のフレームに見るか */
  const polledAt = (shotSlot: number, shots: number): boolean => shotSlot < 0 || ((shots >> shotSlot) & 1) === 1;
  /** 1 フレームに見る出どころ（見回りごとの列） */
  type Seen = { [K in keyof typeof rounds]: (typeof rounds)[K]['all'] };
  const seenOf = (pick: (round: Round<unknown>) => readonly unknown[]): Seen =>
    Object.fromEntries(Object.entries(rounds).map(([key, round]) => [key, pick(round)])) as Seen;
  const seenAll = seenOf((round) => round.all);
  /** 射撃のほかの出来事が無いフレームに見る出どころ（撃った枠の組ごとに、初めてのフレームで作る） */
  const seenByShots: (Seen | undefined)[] = [];
  const seenQuiet = (shots: number): Seen =>
    (seenByShots[shots] ??= seenOf((round) =>
      round.polled.filter(({ shotSlot }) => polledAt(shotSlot, shots)).map(({ source }) => source),
    ));
  /** 1 フレームの登録の手順が共有する値 */
  type FrameStep = {
    ev: FrameEvents;
    battleStartOnly: boolean;
    /** このフレームに見る出どころ */
    seen: Seen;
    take: (trigger: ResolvedTrigger) => boolean;
  };
  /** このフレームのカウンタの増減を、すべての判定の後に足す（0 と上限の間で切る） */
  const registerCounters = ({ ev, battleStartOnly, seen }: FrameStep): void => {
    if (counterSources.length === 0) return;
    const f = ev.frame;
    let deltas: Map<string, { slotIndex: number; counter: CounterId; delta: number; floor: number }> | undefined;
    for (const src of seen.counters) {
      const t = src.effect.trigger;
      let fired: boolean;
      if (isEndedTrigger(t)) fired = !battleStartOnly && endedAt(src.sourceSlotIndex, t.ended, f);
      // 自分にその状態が付いたフレーム（このフレームのすべての付与の後。戦闘開始時の付与はフレーム 0 の
      // 出来事で読む）
      else if (isResolvedApplied(t))
        fired = !battleStartOnly && lastAtOrBefore(ownAppliedOf(src.sourceSlotIndex, t.applied), f) === f;
      else if (battleStartOnly) fired = atBattleStart(t);
      else fired = t !== 'battleStart' && src.fires!(ev);
      if (!fired) continue;
      const condition = src.effect.condition;
      if (
        !fireContextHolds(condition, t, ev, src.sourceSlotIndex) ||
        (condition !== undefined && !counterConditionHolds(condition, src.sourceSlotIndex, f))
      ) {
        skipEffect(src.sourceSlotIndex, src.effect, f);
        continue;
      }
      const key = counterKey(src.sourceSlotIndex, src.effect.counter);
      deltas ??= new Map();
      const d = deltas.get(key) ?? { slotIndex: src.sourceSlotIndex, counter: src.effect.counter, delta: 0, floor: 0 };
      d.delta += src.effect.decrease === true ? -src.effect.amount : src.effect.amount;
      // 「最低 N を維持」は、増減の和を足した後に、このフレームで発火した下限の最大で止める（plan/design-elegg-bs.md 2.3 節）
      if (src.effect.floor !== undefined) d.floor = Math.max(d.floor, src.effect.floor);
      deltas.set(key, d);
    }
    if (deltas === undefined) return;
    for (const [key, { slotIndex, counter, delta, floor }] of deltas) {
      const before = counterValues.get(key) ?? 0;
      // 減らす前が下限より小さければ、下限は減らす前の値（上げはしない）
      const after = Math.max(Math.min(floor, before), Math.min(counterMax(counter), before + delta));
      if (after === before) continue;
      counterValues.set(key, after);
      counterRecords.push(
        battleStartOnly
          ? { frame: 0, slotIndex, counter, value: after, battleStart: true }
          : { frame: f, slotIndex, counter, value: after },
      );
      if (after === counterMax(counter)) counterFullAt.set(key, (battleStartOnly ? 0 : f) + 1);
      // 増えた次のフレームに { counterUp } が発火する（戦闘開始時の増減では起きない。plan/design-guillotine-ws.md 2.2 節）
      if (after > before && !battleStartOnly) {
        let ups = counterUpAt.get(key);
        if (ups === undefined) counterUpAt.set(key, (ups = new Set()));
        ups.add(f + 1);
      }
      // 0 に届いたら、そのカウンタで続く自分の状態の件の列を次のフレームで閉じる（解除不可でも）
      if (after === 0)
        for (const track of counterEmptyTracks.get(key) ?? []) closeTrack(track, battleStartOnly ? 0 : f);
    }
  };
  /** 見る状態の件が外れたフレームを窓の終わりに足し、HP の割合で解除される件を閉じる（段 1 の付与より前） */
  const registerEnds = ({ ev, battleStartOnly }: FrameStep): void => {
    const f = ev.frame;
    // 見る状態の持ち主の件が f に外れたら、f を窓の終わりに足す（f には付いていない。plan/design-grave.md 2.5 節）
    if (!battleStartOnly)
      for (const { track, state } of stateEndTracks) {
        const ends = track.untilEnds!;
        if (ends.at(-1) !== f && endedAt(track.holder, state, f)) ends.push(f);
      }
    // HP の割合が閾値を上回るまでの窓（plan/design-mast.md 8 節）の終わりを、同じフレームの読み手より前に決める
    if (!battleStartOnly) advanceSelfHpStates(f);
    // HP の割合で解除される件（plan/design-hp-down-interval.md 2.2 節）: f より前に付いた件が f に効いていて、持ち主の HP の割合が閾値以下と読めたら、
    // f + 1 で閉じる（f には付いている。HP の割合は f より前の現在の HP▼ から。付いた時にすでに以下なら付かない（段 1 の付与））
    if (!battleStartOnly)
      for (const { track, threshold } of selfHpUntilTracks)
        if (readItems(track).some((it) => it.start < f && f < it.end) && selfHpAtMostAt(track.holder, f, threshold))
          closeTrack(track, f);
  };

  /** 段 1 の付与と効果・解除・スタック量の増減と、その { applied } */
  const registerStage1 = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // 段 1: 条件なし・順位の対象でない付与と効果（確率のきっかけは機会を貯める）
    for (const g of seen.stage1Grants) {
      const lead = leads.size > 0 ? leads.get(g) : undefined;
      // 前の回の発の件は、その始まりのフレームに登録する（同じフレームの段 1.5 の enemyState が見る）
      if (lead !== undefined && !battleStartOnly) {
        const shots = lead.early.get(f);
        if (shots !== undefined) for (const shot of shots) fireGrant(g, f, null, shot);
      }
      // 確率のきっかけの付与は、timed の確率と同じく機会を貯める（付いた記録は作らない）
      if (isResolvedChance(g.grant.trigger)) {
        if (!battleStartOnly) {
          const track = g.group.tracks.find((t) => t !== null);
          pushChanceOpportunity(track, g.grant.trigger, ev.shots[g.group.sourceSlotIndex], f);
        }
        continue;
      }
      if (!take(g.grant.trigger) || !(battleStartOnly || g.fires(ev))) continue;
      if (!fireContextHolds(g.grant.condition, g.grant.trigger, ev, g.group.sourceSlotIndex)) {
        skipGrant(g, f);
        continue;
      }
      // HP の割合で解除される状態は、発火のフレームにすでに閾値以下なら付かない（不発に数える。V-0729）
      const hpUntil = g.grant.untilSelfHpAtMost;
      if (hpUntil !== undefined && !battleStartOnly && selfHpAtMostAt(g.group.sourceSlotIndex, f, hpUntil)) {
        skipGrant(g, f);
        continue;
      }
      if (lead !== undefined) {
        lead.fired.push(f);
        if (lead.known.has(f)) continue;
      }
      fireGrant(
        g,
        battleStartOnly ? 0 : grantStartOf(g.grant, f),
        fireContextOf(g.grant.trigger, ev),
        lead !== undefined ? f : undefined,
      );
    }
    for (const src of seen.stage1Timed) {
      if (src.chance) {
        const trigger = src.effect.trigger;
        if (!battleStartOnly && isResolvedChance(trigger)) {
          const track = src.enemy ?? src.tracks.find((t) => t !== null);
          pushChanceOpportunity(track, trigger, ev.shots[src.sourceSlotIndex], f);
        }
        continue;
      }
      if (!take(src.effect.trigger) || !(battleStartOnly || src.fires(ev))) continue;
      if (!fireContextHolds(src.effect.condition, src.effect.trigger, ev, src.sourceSlotIndex)) {
        skipEffect(src.sourceSlotIndex, src.effect, f);
        continue;
      }
      fireTimed(
        src,
        battleStartOnly ? 0 : startOfFire(src.effect.trigger, f, src.effect.delayFrames),
        fireContextOf(src.effect.trigger, ev),
      );
    }
    // 解除（閉じるのは発火の次のフレームなので、段の中の順は同じフレームの判定に効かない。plan/design-skill-stage1.md 1.2 節）
    for (const r of seen.stage1Removes) {
      if (!take(r.effect.trigger) || !(battleStartOnly || r.fires(ev))) continue;
      if (!fireContextHolds(r.effect.condition, r.effect.trigger, ev, r.sourceSlotIndex)) {
        skipEffect(r.sourceSlotIndex, r.effect, f);
        continue;
      }
      fireRemove(r, battleStartOnly ? 0 : startOfFire(r.effect.trigger, f));
    }
    // スタック量の増減（増加は状態の件の列の始まりを足すだけなので、段 1 の付与と同じ見え方。減少は次のフレームで切るので、
    // 段の中の順は同じフレームの判定に効かない）
    for (const x of seen.stage1Stacks) {
      if (!take(x.effect.trigger) || !(battleStartOnly || x.fires(ev))) continue;
      if (!fireContextHolds(x.effect.condition, x.effect.trigger, ev, x.sourceSlotIndex)) {
        skipEffect(x.sourceSlotIndex, x.effect, f);
        continue;
      }
      fireStackChange(x, battleStartOnly ? 0 : startOfFire(x.effect.trigger, f));
    }
    // 段 1 の { applied }（段 1 の付与・スタック量の増加で付いた記録から）
    dispatchApplied(1);
  };

  /** 敵の状態・消去・循環の間隔の変更（段 1 の { applied } の後。ループの中の判定は読まない） */
  const registerEnemyStates = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // 敵の状態（持続ダメージの発火のフレーム。ループの中の判定は読まない）
    for (const { effect, fires, track } of seen.enemyStateEffects) {
      if (!take(effect.trigger) || !(battleStartOnly || fires(ev))) continue;
      const at = battleStartOnly ? 0 : f + (effect.dot!.applyDelayFrames ?? 0);
      if (at < frames) insertStart(track, at);
    }
    // 消去（f の判定には付いている。dotActiveSpans が f + 1 で切る）。敵に付けた状態の付与は、同じ枠のその状態の件の列を
    // 解除と同じく、遅れ d の後の f + d + 1 で閉じる（closedStateItems。plan/design-asuka-wille.md 2.3 節）
    if (!battleStartOnly)
      for (const c of seen.dotCancels) {
        if (!c.fires(ev)) continue;
        if (c.track !== null) {
          insertClose(c.track, f);
          continue;
        }
        // 件の列は組み立ての後に増えないので、初めての消去で集める
        c.grantTracks ??= tracks.filter(
          (t) =>
            t.holder === ENEMY &&
            t.sourceSlotIndex === c.sourceSlotIndex &&
            t.origin.kind === 'state' &&
            t.origin.state === c.state,
        );
        for (const track of c.grantTracks) closeTrack(track, f + c.delayFrames);
      }
    if (!battleStartOnly) {
      // 循環の間隔の変更はループの中でしか読まないので、戦闘開始時もフレーム 0 の出来事で登録する
      for (const c of seen.cycles) {
        if (!c.fires(ev)) continue;
        const start = startOfFire(c.effect.trigger, f);
        if (start < frames) insertStart(c.track, start);
      }
    }
  };
  /** 段 1.5 の付与と効果・解除・延長・スタック量の増減と、その { applied } */
  const registerStage15 = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // 段 1.5: 条件つきの付与と効果（と、状態のスタック数を数で読む付与）。判定は段 1 の件だけを見る（条件つきどうしは
    // 連鎖させない）
    for (const g of seen.stage15Grants) {
      if (!take(g.grant.trigger) || !(battleStartOnly || g.fires(ev))) continue;
      if (
        !fireContextHolds(g.grant.condition, g.grant.trigger, ev, g.group.sourceSlotIndex) ||
        !holdsAt(g.grant.condition, g.group.sourceSlotIndex, f)
      ) {
        skipGrant(g, f);
        continue;
      }
      fireGrant(g, battleStartOnly ? 0 : grantStartOf(g.grant, f), fireContextOf(g.grant.trigger, ev));
    }
    for (const src of seen.stage15Timed) {
      if (!take(src.effect.trigger) || !(battleStartOnly || src.fires(ev))) continue;
      if (
        !fireContextHolds(src.effect.condition, src.effect.trigger, ev, src.sourceSlotIndex) ||
        !holdsAt(src.effect.condition, src.sourceSlotIndex, f)
      ) {
        skipEffect(src.sourceSlotIndex, src.effect, f);
        continue;
      }
      fireTimed(
        src,
        battleStartOnly ? 0 : startOfFire(src.effect.trigger, f, src.effect.delayFrames),
        heldContext(src, fireContextOf(src.effect.trigger, ev), f),
      );
    }
    for (const r of seen.stage15Removes) {
      if (!take(r.effect.trigger) || !(battleStartOnly || r.fires(ev))) continue;
      if (
        !fireContextHolds(r.effect.condition, r.effect.trigger, ev, r.sourceSlotIndex) ||
        !holdsAt(r.effect.condition, r.sourceSlotIndex, f)
      ) {
        skipEffect(r.sourceSlotIndex, r.effect, f);
        continue;
      }
      fireRemove(r, battleStartOnly ? 0 : startOfFire(r.effect.trigger, f));
    }
    // 状態の維持の延長（{ applied } のほか。段 1.5 までに付いた件を延ばす。plan/design-mint-prika.md 2.5 節）
    for (const x of seen.extends) {
      if (isResolvedApplied(x.effect.trigger)) continue;
      if (!take(x.effect.trigger) || !(battleStartOnly || x.fires(ev))) continue;
      if (!holdsAt(x.effect.condition, x.sourceSlotIndex, f)) {
        skipEffect(x.sourceSlotIndex, x.effect, f);
        continue;
      }
      fireExtend(x, battleStartOnly ? 0 : startOfFire(x.effect.trigger, f));
    }
    for (const x of seen.stage15Stacks) {
      if (!take(x.effect.trigger) || !(battleStartOnly || x.fires(ev))) continue;
      if (
        !fireContextHolds(x.effect.condition, x.effect.trigger, ev, x.sourceSlotIndex) ||
        !holdsAt(x.effect.condition, x.sourceSlotIndex, f) ||
        // 付いている時だけ足す（足す段の始まりのフレームにその状態の件が無ければ不発。フルスタックで外した件は除かれ、同じ発の
        // 付与の件は入る。plan/design-diesel.md 8.1 節）
        (x.effect.existingOnly === true &&
          !holdsAt(
            { selfState: { state: x.effect.state, present: true } },
            x.sourceSlotIndex,
            battleStartOnly ? 0 : startOfFire(x.effect.trigger, f),
          ))
      ) {
        skipEffect(x.sourceSlotIndex, x.effect, f);
        continue;
      }
      fireStackChange(x, battleStartOnly ? 0 : startOfFire(x.effect.trigger, f));
    }
    // 味方の全部のスタック可能バフへのスタック量▲（足す先の件を読むので段 1.5。plan/design-adjacent-allies.md 2.5 節）
    for (const x of seen.allStacks) {
      if (!take(x.effect.trigger) || !(battleStartOnly || x.fires(ev))) continue;
      if (
        !fireContextHolds(x.effect.condition, x.effect.trigger, ev, x.sourceSlotIndex) ||
        !holdsAt(x.effect.condition, x.sourceSlotIndex, f)
      ) {
        skipEffect(x.sourceSlotIndex, x.effect, f);
        continue;
      }
      fireAllStackable(x, battleStartOnly ? 0 : startOfFire(x.effect.trigger, f));
    }
    dispatchApplied(1.5);
  };

  /** 段 2（順位・最終防御力の比べの対象）の付与と効果と、その { applied } */
  const registerStage2 = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // 段 2: 順位の対象。発火のフレームの順位（段 1・1.5 の攻撃力の件。同じフレームに付いたものも入れる）
    for (const g of seen.stage2Grants) {
      if (!take(g.grant.trigger) || !(battleStartOnly || g.fires(ev))) continue;
      const start = battleStartOnly ? 0 : startOfFire(g.grant.trigger, f, g.grant.delayFrames);
      if (start >= frames) continue;
      const finalAttacks = finalAttacksAtFrame(f);
      const attackRank = attackRankFor(g.grant, rankSlots, finalAttacks, g.group.sourceSlotIndex);
      const targets = fireGrant(g, start, { ...fireContextOf(g.grant.trigger, ev), attackRank });
      recordRanking(f, g.group.sourceSlotIndex, g.grant, attackRank, finalAttacks, targets);
    }
    for (const src of seen.stage2Timed) {
      if (!take(src.effect.trigger) || !(battleStartOnly || src.fires(ev))) continue;
      const start = battleStartOnly ? 0 : startOfFire(src.effect.trigger, f, src.effect.delayFrames);
      if (start >= frames) continue;
      // 最終防御力の比べの対象（発火のフレームの最終防御力。段 1・1.5 の防御力▲ の件。同じフレームに付いたものも入れる）
      if (dependsOnDefense(src.effect)) {
        fireTimed(
          src,
          start,
          heldContext(
            src,
            { ...fireContextOf(src.effect.trigger, ev), lowerDefense: lowerDefenseAt(src.sourceSlotIndex, f) },
            f,
          ),
        );
        continue;
      }
      const finalAttacks = finalAttacksAtFrame(f);
      const attackRank = attackRankFor(src.effect, rankSlots, finalAttacks, src.sourceSlotIndex);
      const targets = fireTimed(
        src,
        start,
        heldContext(src, { ...fireContextOf(src.effect.trigger, ev), attackRank }, f),
      );
      recordRanking(f, src.sourceSlotIndex, src.effect, attackRank, finalAttacks, targets);
    }
    dispatchApplied(2);
  };

  /** デバフ解除（予約した解除を先に） */
  const registerRemoveDebuffs = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // デバフ解除（解除と同じく、閉じるのは効くフレームの次のフレームなので、同じフレームの判定には効かない）。遅れのある解除は
    // 効くフレームに予約し、そのフレームで対象を選ぶ（予約した解除を先に）。対象は、このフレームのすべての段の付与の後に選ぶ
    const due = battleStartOnly || pendingRemoveDebuffs.size === 0 ? undefined : pendingRemoveDebuffs.get(f);
    if (due !== undefined) {
      pendingRemoveDebuffs.delete(f);
      for (const r of due) fireRemoveDebuff(r, f);
    }
    for (const r of seen.removeDebuffs) {
      if (!take(r.effect.trigger) || !(battleStartOnly || r.fires(ev))) continue;
      const at = battleStartOnly ? 0 : startOfFire(r.effect.trigger, f, r.effect.delayFrames);
      if (at === f) fireRemoveDebuff(r, at);
      else if (at < frames) {
        const list = pendingRemoveDebuffs.get(at);
        if (list === undefined) pendingRemoveDebuffs.set(at, [r]);
        else list.push(r);
      }
    }
  };

  /** 強化の発火の窓の始まりを貯める */
  const registerAmplifiers = ({ ev, battleStartOnly, seen, take }: FrameStep): void => {
    const f = ev.frame;
    // 2.5 段目: 強化は発火の窓の始まりだけを貯める（受け付けと値は、履歴を閉じる時に amplify で決める）
    for (const amp of seen.amplifiers) {
      if (!take(amp.effect.trigger)) continue;
      if (!battleStartOnly && !ampFires.get(amp)!(ev)) continue;
      const start = battleStartOnly ? 0 : startOfFire(amp.effect.trigger, f);
      if (start < frames) amp.starts.push(start);
    }
  };

  /** 段 1〜2 と強化の発火（手順 3。battleStartOnly ならループの前の戦闘開始時の分だけ） */
  const register = (ev: FrameEvents, battleStartOnly: boolean): void => {
    const f = ev.frame;
    // このフレームの HP の割合の while の可否（このフレームのどの登録よりも先）
    updateHpAtLeast(f);
    const take = (trigger: ResolvedTrigger): boolean =>
      battleStartOnly ? atBattleStart(trigger) : trigger !== 'battleStart';
    const quietShots = battleStartOnly || !isShotsOnlyFrame(ev) ? -1 : shotMaskOf(ev.shots);
    // テスト用: 見ない出どころの追い手も呼び、発火しないことを確かめる（きっかけの分け方（shotsOnlyPollOf）の誤りを捕まえる）
    if (quietShots >= 0)
      for (const { fires, shotSlot } of unpolled)
        if (!(shotSlot >= 0 && polledAt(shotSlot, quietShots)) && fires(ev))
          throw new Error(`a source not polled on a shots-only frame fired at frame ${f}`);
    const step: FrameStep = { ev, battleStartOnly, seen: quietShots < 0 ? seenAll : seenQuiet(quietShots), take };
    registerEnds(step);
    registerStage1(step);
    registerEnemyStates(step);
    registerStage15(step);
    registerStage2(step);
    markDispatched();
    registerRemoveDebuffs(step);
    registerAmplifiers(step);
    // カウンタの増減は、このフレームのすべての判定の後
    registerCounters(step);
  };
  const emptyEvents = (frame: number): FrameEvents =>
    emptyFrameEvents(
      frame,
      slots.map(() => null),
      slots.map(() => false),
    );
  const registerBattleStart: HolderLists['registerBattleStart'] = () => {
    if (frames <= 0) return;
    register(emptyEvents(0), true);
  };
  const registerFrame: HolderLists['registerFrame'] = (ev) => {
    register(ev, false);
    // テスト用: ループの中で読まれない件の列も、毎フレーム読んで確かめる（いまは読まない列を、後の定義が読んでも落とし漏れが分かる）
    if (options.verifyItems === true) for (const track of tracks) readItems(track);
  };
  const leadShots: HolderLists['leadShots'] = () =>
    Object.fromEntries([...leads].filter(([, l]) => l.fired.length > 0).map(([g, l]) => [leadShotKey(g), l.fired]));
  return { leadShots, registerBattleStart, registerFrame };
}
