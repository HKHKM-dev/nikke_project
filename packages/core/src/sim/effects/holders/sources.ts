// 件の一覧の層 3: 出どころの準備（plan/design-split-first-pass.md 3.3 節・9.2 節）。出どころの種類ごとの関数（常時の件・持続バフ・
// 状態の付与の組・while・循環の間隔・解除・延長・デバフ解除・スタック量・自分に付いた記録・カウンタ・消費・吸収回復・敵の状態と消去・
// 静的な状態の記録）を、件の列を作る順（tracks の並びと準備の検査が投げる順）に呼び、件の列が出そろった後に、持ち主ごとの状態の件の列
// （stateTracks）を作る。フルバーストの窓の判定（inFullBurstAt）もここに置く。
import { groupDotsByState } from '../../frame/dot.ts';
import {
  resolveDamageEffects,
  resolveDotEffects,
  isRecordTriggered,
  isResolvedApplied,
  isResolvedBuffApplied,
  isResolvedSelfHpAtMost,
  isResolvedChance,
  isResolvedFullStack,
  isResolvedTimer,
  resolveCounterChanges,
  resolveDotCancels,
  resolveInstant,
  resolvePassives,
  resolveRemoveDebuffs,
  resolveRemoveStates,
  resolveStateGrants,
  resolveStateExtends,
  resolveStackChanges,
  resolveAllStackableChanges,
  resolveEnemyStackUps,
  resolveTimed,
  resolveWhileEffects,
  type ResolvedGrant,
  type ResolvedInstantEffect,
  type ResolvedTimedEffect,
  type ResolvedShotCountTrigger,
  isHpWhileEffect,
  resolveCounterWhileEffects,
  resolveHpWhileEffects,
} from '../../../skills/resolve.ts';
import type { ChanceOpportunity } from '../chance.ts';
import { resolveCycleEvery } from '../cycles.ts';
import type { CounterId } from '../../../skills/counters.ts';
import type { NamedStateId } from '../../../skills/states.ts';
import { canEverTarget, isEffectTarget } from '../../../skills/targets.ts';
import {
  createStateWindowTracker,
  earliestHeldStart,
  type ShotCountEveryAt,
  type TriggerTracker,
} from '../triggers.ts';
import { conditionReadsItems, isEndedTrigger, staticStatesOf, type TimerTrigger } from '../../../skills/types.ts';
import type { SkillSlot } from '../../../types.ts';
import { timerFramesOf } from '../triggerFrames.ts';
import type { AppliedRecord, TimelineSlot } from '../timeline.ts';
import {
  type CounterRecord,
  type CounterSource,
  type CycleSource,
  ENEMY,
  type EnemyStateSource,
  type ExtendSource,
  type HeldItem,
  type HeldTrack,
  type HolderLists,
  type RemoveDebuffSource,
  type RemoveSource,
  type StackSource,
  type AllStackSource,
  type GrantContent,
  type GrantGroup,
  type HeldOrigin,
  type HeldStage,
  grantedStateOf,
  isEnemyEffect,
} from './types.ts';
import {
  STAGE_RANK,
  appliedStagesOf,
  buffAppliedStagesOf,
  grantEntriesOf,
  insertSorted,
  lastAtOrBefore,
  laterStage,
  stageOfGrant,
  stageOfStackChange,
} from './items.ts';
import type { HolderBase, Records, WithLate } from './records.ts';
import type { Fires } from './fires.ts';

/** 出どころの種類ごとの関数が受けるもの */
type SourceDeps = HolderBase & Records & Fires & WithLate;
/** 持ち主ごとの、状態 → その状態の件の列（段 1・1.5） */
type StateTracks = Map<NamedStateId, HeldTrack[]>[];

/** 出どころと件の列を作る（件の列はここで出そろう） */
export function createSources(deps: SourceDeps) {
  const { options, slots, tracks } = deps;
  addPassiveTracks(deps);
  const { appliedStageOf, grantGroups, grantSources } = createGrantSources(deps);
  const { hpWhileStates, updateHpAtLeast, whileTracks } = createWhileSources(deps);
  const { cycleSources, shotCountEveryOf } = createCycleSources(deps);
  const removeSources = createRemoveSources(deps);
  const extendSources = createExtendSources(deps);
  const removeDebuffSources = createRemoveDebuffSources(deps);
  const stackSources = createStackSources(deps, grantGroups);
  const allStackSources = createAllStackSources(deps);
  /** フレーム frame がフルバーストの窓 [start, end) の中か（条件 inFullBurst） */
  const inFullBurstAt = (frame: number): boolean =>
    options.fullBurstWindows().some((w) => w.start <= frame && frame < w.end);
  const {
    chainedApplications,
    ownAppliedOf,
    ownStateActive,
    ownUnchainedApplied,
    readOwnApplied,
    sinceFires,
    stateWindowFires,
  } = createOwnApplied(deps, () => stateTracks);
  const { counterRecords, counterSources, counterValue, counterValues } = createCounterSources(
    deps,
    shotCountEveryOf,
    sinceFires,
  );
  const consuming = consumingStatesOf(deps);
  const { healKey, healTracks } = createHealTracks(deps);
  const { dotCancelSources, enemyStateSources } = createEnemyStateSources(deps);
  addStaticApplications(deps);
  const stateTracks = stateTracksOf(slots, tracks);
  return {
    appliedStageOf,
    chainedApplications,
    consuming,
    counterRecords,
    counterSources,
    counterValue,
    counterValues,
    cycleSources,
    dotCancelSources,
    enemyStateSources,
    extendSources,
    healKey,
    healTracks,
    hpWhileStates,
    inFullBurstAt,
    ownAppliedOf,
    ownStateActive,
    ownUnchainedApplied,
    readOwnApplied,
    removeDebuffSources,
    removeSources,
    shotCountEveryOf,
    sinceFires,
    stackSources,
    allStackSources,
    grantSources,
    stateTracks,
    stateWindowFires,
    updateHpAtLeast,
    whileTracks,
  };
}
export type Sources = ReturnType<typeof createSources>;

/** 常時の件（スキルの常時パッシブと静的な状態の中身。論点 3）。戦闘の始めから終わりまで */
function addPassiveTracks({ frames, insertStart, newTrack, slots }: SourceDeps): void {
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolvePassives(slot.definition, slot.character, slot.levels)) {
      slots.forEach((target, holder) => {
        if (target === null || !isEffectTarget(effect, sourceSlotIndex, holder, target.character)) return;
        const track = newTrack(holder, sourceSlotIndex, { kind: 'passive', effect }, 1);
        if (frames > 0) insertStart(track, 0);
      });
    }
  });
}

/**
 * 付与（持続バフと、時間で変わる状態）のまとまりと件の列。件の列を作る順は「名前なし → 名前あり」（区間の値を足す順）、発火の順
 * （grantSources）は「名前あり → 名前なし」（同じ発で先に付いた状態を、持続バフの条件 sameFiring が見る）
 */
function createGrantSources(deps: SourceDeps) {
  const { amplifiers, firesOf, newTrack, selfHpStateOf, slots } = deps;
  const { unnamed, named } = grantEntriesOf(slots);
  const buffAppliedStageOf = buffAppliedStagesOf([...unnamed, ...named]);
  const appliedStageOf = appliedStagesOf(slots, named, buffAppliedStageOf);
  /** 付与の段。{ applied } は見る状態を付ける付与の段（plan/design-skill-stage4.md 1.1 節）、{ buffApplied } は見る▲の段と自分の段の後のほう */
  const stageOf = (grant: ResolvedGrant): HeldStage =>
    isResolvedApplied(grant.trigger)
      ? appliedStageOf(grant.trigger.applied)
      : isResolvedBuffApplied(grant.trigger)
        ? laterStage(buffAppliedStageOf(grant.trigger.buffApplied), stageOfGrant(grant))
        : stageOfGrant(grant);
  const grantGroups: GrantGroup[] = [];
  for (const { sourceSlotIndex, grant, contents } of [...unnamed, ...named]) {
    assertHeldTargetSupported(grant, contents);
    const stage = stageOf(grant);
    if (grant.amplifies !== undefined) {
      amplifiers.push({ sourceSlotIndex, effect: contents[0] as ResolvedTimedEffect, starts: [] });
      continue;
    }
    let group =
      grant.state === undefined
        ? undefined
        : grantGroups.find((g) => g.sourceSlotIndex === sourceSlotIndex && g.state === grant.state);
    if (group === undefined) {
      group = {
        sourceSlotIndex,
        state: grant.state,
        grants: [],
        contents,
        stage: 1,
        tracks: slots.map(() => null),
        enemy: null,
      };
      grantGroups.push(group);
    }
    group.grants.push({
      grant,
      stage,
      fires: firesOf(grant.trigger, sourceSlotIndex, undefined, grant.condition),
      group,
    });
    if (STAGE_RANK[stage] > STAGE_RANK[group.stage]) group.stage = stage;
  }
  for (const group of grantGroups) {
    const { sourceSlotIndex, contents, stage } = group;
    const grant = group.grants[0]!.grant;
    const origin: HeldOrigin = { kind: 'timed', grant, contents };
    // 確率のきっかけの付与は、機会を件の列で共有する（状態なら付与はその状態の 1 つだけ。skills/parse/crossChecks.ts）
    const opportunities: readonly ChanceOpportunity[] | null = isResolvedChance(grant.trigger) ? [] : null;
    const canTarget = slots.map(
      (target, holder) =>
        target !== null && group.grants.some((g) => canEverTarget(g.grant, sourceSlotIndex, holder, target.character)),
    );
    // 敵に付くものは、味方ごとではなく敵の 1 つの件の列（対象の味方が編成にいれば）
    if (isOnEnemy(grant, contents)) {
      if (canTarget.some(Boolean)) group.enemy = newTrack(ENEMY, sourceSlotIndex, origin, stage, opportunities);
    } else {
      group.tracks = canTarget.map((can, holder) =>
        can ? newTrack(holder, sourceSlotIndex, origin, stage, opportunities) : null,
      );
    }
    // HP の割合の窓の終わりは、発動者 × 閾値の追跡と共有する（秒の維持の件は読まない）
    if (isResolvedSelfHpAtMost(grant.trigger) && grant.durationUntil === 'selfHpAbove') {
      const ends = selfHpStateOf(sourceSlotIndex, grant.trigger.selfHpAtMost).ends;
      for (const track of [...group.tracks, group.enemy]) if (track !== null) track.untilEnds = ends;
    }
  }
  const grantSources = [
    ...grantGroups.filter((g) => g.state !== undefined),
    ...grantGroups.filter((g) => g.state === undefined),
  ].flatMap((g) => g.grants);
  return { appliedStageOf, grantGroups, grantSources };
}

/** 敵に付く付与か（敵に付く状態の付与の印と、名前の無い持続バフのうち敵が持つ stat） */
function isOnEnemy(grant: ResolvedGrant, contents: readonly GrantContent[]): boolean {
  return grant.enemy === true || (grant.state === undefined && contents.some(isEnemyEffect));
}

/**
 * 状態の間だけ効く常時の効果（while。plan/design-skill-stage9.md 1.3 節）。対象ごとに件の列（段 1.5）。
 * 件は出どころの枠の状態の件から作るので、始まりは登録しない（readWhileItems）
 */
function createWhileSources({ frames, late, newTrack, options, slots }: SourceDeps) {
  /**
   * 出どころの枠 × 閾値ごとの、HP の割合が閾値以上の区間の件（plan/design-hp-ratio-readers.md 2.1 節。開いて
   * いる件の終わりは戦闘の終わり。変わった時だけ新しい配列にする）。フレーム f の可否は、f の登録の始め（updateHpAtLeast）に、f より前に始まった最大HP の件と前の現在の
   * HP▼ から出す（selfHpRatioAt。循環しない）。1 パス目が f の射撃（射手の実効値）で読む stat は f の登録より前に読むので、常時の
   * selfHp に書けない（skills/parse/timed.ts）
   */
  type HpAtLeastState = { slotIndex: number; threshold: number; holds: boolean; items: HeldItem[] };
  const hpAtLeastStates = new Map<string, HpAtLeastState>();
  /** HP の割合の while の件の列 → 出どころ × 閾値の状態（件の列を作る時に結び付ける） */
  const hpWhileStates = new Map<HeldTrack, HpAtLeastState>();
  const hpAtLeastOf = (slotIndex: number, threshold: number): HpAtLeastState => {
    const key = `${slotIndex}:${threshold}`;
    let state = hpAtLeastStates.get(key);
    if (state === undefined) {
      state = { slotIndex, threshold, holds: false, items: [] };
      hpAtLeastStates.set(key, state);
    }
    return state;
  };
  let hpAtLeastFrame = -1;
  const updateHpAtLeast = (frame: number): void => {
    if (hpAtLeastStates.size === 0 || frame <= hpAtLeastFrame || frame >= frames) return;
    hpAtLeastFrame = frame;
    for (const state of hpAtLeastStates.values()) {
      const holds = late.selfHpRatioAt(state.slotIndex, frame) >= state.threshold - 1e-9;
      if (holds === state.holds) continue;
      state.items = holds
        ? [...state.items, { start: frame, end: frames }]
        : state.items.with(-1, { ...state.items.at(-1)!, end: frame });
      state.holds = holds;
      options.quiet?.changedOutside();
    }
  };
  const whileTracks: HeldTrack[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of [
      ...resolveWhileEffects(slot.definition, slot.character, slot.levels),
      ...resolveCounterWhileEffects(slot.definition, slot.character, slot.levels),
      ...resolveHpWhileEffects(slot.definition, slot.character, slot.levels),
    ]) {
      const hp = isHpWhileEffect(effect) ? hpAtLeastOf(sourceSlotIndex, effect.whileSelfHp.atLeast) : undefined;
      slots.forEach((target, holder) => {
        if (target === null || !isEffectTarget(effect, sourceSlotIndex, holder, target.character)) return;
        const track = newTrack(holder, sourceSlotIndex, { kind: 'while', effect }, 1.5);
        if (hp !== undefined) hpWhileStates.set(track, hp);
        whileTracks.push(track);
      });
    }
  });
  options.quiet?.watchItemEdges(hpAtLeastStates.size > 0);
  return { hpWhileStates, updateHpAtLeast, whileTracks };
}

/** 循環の間隔の変更（対象は自分）と、それで変わる射撃の回数のきっかけの間隔 */
function createCycleSources({ firesOf, late, newTrack, slots }: SourceDeps) {
  const cycleSources: CycleSource[] = [];
  slots.forEach((slot, slotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveCycleEvery(slot.definition, slot.character, slot.levels)) {
      cycleSources.push({
        slotIndex,
        effect,
        fires: firesOf(effect.trigger, slotIndex),
        track: newTrack(slotIndex, slotIndex, { kind: 'cycleEvery', effect }, 1),
      });
    }
  });
  /**
   * 枠 slotIndex のスロット skill の射撃の回数のきっかけの、フレームごとの間隔
   * （cycleEvery の shotCounts の窓の中ならその間隔。重なれば小さいほう。plan/design-skill-stage12.md 2.4 節）。窓の件はそのフレームに付いたものも見る
   */
  const shotCountEveryOf = (slotIndex: number, skill: SkillSlot): ShotCountEveryAt | undefined => {
    const own = cycleSources.filter(
      (c) => c.slotIndex === slotIndex && c.effect.target === 'shotCounts' && c.effect.targetSkill === skill,
    );
    if (own.length === 0) return undefined;
    return (frame) => {
      let every: number | undefined;
      for (const c of own) {
        if (late.readItems(c.track).some((it) => it.start <= frame && frame < it.end))
          every = every === undefined ? c.effect.every : Math.min(every, c.effect.every);
      }
      return every;
    };
  };
  return { cycleSources, shotCountEveryOf };
}

/** 解除（対象は自分。件を見る条件つきは段 1.5。plan/design-skill-stage1.md 1.2 節） */
function createRemoveSources({ firesOf, slots }: SourceDeps): RemoveSource[] {
  const removeSources: RemoveSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveRemoveStates(slot.definition, slot.character, slot.levels)) {
      removeSources.push({
        sourceSlotIndex,
        effect,
        stage: conditionReadsItems(effect.condition) ? 1.5 : 1,
        fires: firesOf(effect.trigger, sourceSlotIndex),
      });
    }
  });
  return removeSources;
}

/** 状態の維持の延長（{ applied } のほかは段 1.5 の後に発火する。plan/design-mint-prika.md 2.5 節） */
function createExtendSources({ firesOf, slots }: SourceDeps): ExtendSource[] {
  const extendSources: ExtendSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveStateExtends(slot.definition, slot.character, slot.levels)) {
      extendSources.push({ sourceSlotIndex, effect, fires: firesOf(effect.trigger, sourceSlotIndex) });
    }
  });
  return extendSources;
}

/** デバフ解除（対象は味方。段 1 の解除と同じ時に閉じる。plan/design-debuff-removal.md 2.2 節） */
function createRemoveDebuffSources({ firesOf, slots }: SourceDeps): RemoveDebuffSource[] {
  const removeDebuffSources: RemoveDebuffSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveRemoveDebuffs(slot.definition, slot.character, slot.levels)) {
      removeDebuffSources.push({ sourceSlotIndex, effect, fires: firesOf(effect.trigger, sourceSlotIndex) });
    }
  });
  return removeDebuffSources;
}

/**
 * 時間で変わる〈状態〉の味方の対象（targetStateHeld）は、段 1.5・2 の timed の発火の文脈（stateHolders）で決める
 * （plan/design-rei-tentative.md 2.2 節）。文脈の入らない経路（確率のきっかけ・付いた記録のきっかけ・強化・敵の件の効果）は使い手が
 * いないので、黙って誰にも掛けずに通さず落とす
 */
function assertHeldTargetSupported(grant: ResolvedGrant, contents: readonly GrantContent[]): void {
  if (grant.targetStateHeld !== true) return;
  if (
    isResolvedChance(grant.trigger) ||
    isRecordTriggered(grant.trigger) ||
    grant.amplifies !== undefined ||
    isOnEnemy(grant, contents)
  )
    throw new RangeError(
      `${grant.source.skill}[${grant.effectIndex}]: a target state that changes over time is supported only for timed effects fired by events on allies`,
    );
}

/** スタック量の増減（足す・減らす先は、同じ定義の付与の状態の、自分の件の列。plan/design-skill-stage3.md 1.1・1.5 節） */
function createStackSources({ firesOf, slots }: SourceDeps, grantGroups: readonly GrantGroup[]): StackSource[] {
  const stackSources: StackSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveStackChanges(slot.definition, slot.character, slot.levels)) {
      const group = grantGroups.find((g) => g.sourceSlotIndex === sourceSlotIndex && g.state === effect.state);
      const track = group?.tracks[sourceSlotIndex] ?? null;
      if (track === null) {
        throw new Error(
          `no state track for ${effect.state} on slot ${sourceSlotIndex} (stackChange needs a grant on self)`,
        );
      }
      stackSources.push({
        sourceSlotIndex,
        effect,
        stage: stageOfStackChange(effect),
        fires: firesOf(effect.trigger, sourceSlotIndex),
        track,
      });
    }
  });
  return stackSources;
}

/**
 * 味方の全部のスタック可能バフへのスタック量▲（対象の枠は編成で決まる。plan/design-adjacent-allies.md 2.5 節）と、敵に付いた付与の
 * 状態へのスタック量▲（plan/design-rei-tentative.md 2.1 節）
 */
function createAllStackSources({ firesOf, slots }: SourceDeps): AllStackSource[] {
  const out: AllStackSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveAllStackableChanges(slot.definition, slot.character, slot.levels)) {
      const targets = slots.flatMap((t, i) =>
        t !== null && isEffectTarget(effect, sourceSlotIndex, i, t.character) ? [i] : [],
      );
      out.push({ kind: 'allies', sourceSlotIndex, effect, fires: firesOf(effect.trigger, sourceSlotIndex), targets });
    }
    // 敵に付いた付与の状態（他の枠の付与でもよい）へのスタック量▲も、件を読んで足す同じ形（plan/design-rei-tentative.md 2.1 節）
    for (const effect of resolveEnemyStackUps(slot.definition, slot.character, slot.levels))
      out.push({ kind: 'enemyState', sourceSlotIndex, effect, fires: firesOf(effect.trigger, sourceSlotIndex) });
  });
  return out;
}

/**
 * 自分に付いた記録と、それを読むきっかけ（周期の since・状態の窓の中の射撃の回数）。stateTracks は、件の列が出そろった後に作る
 * 持ち主ごとの状態の件の列を読む（作る前に読むと落ちる。返す関数はそれより後に呼ばれる）
 */
function createOwnApplied({ applications, frames, late, options }: SourceDeps, stateTracks: () => StateTracks) {
  /**
   * 枠 × 状態ごとの、その枠に付いた記録のフレーム（昇順。plan/design-skill-stage19.md 2.1 節）。counterChange の { applied } と
   * 周期の since が読む。読むたびに、まだ見ていない記録を足す
   */
  const ownApplied = new Map<string, number[]>();
  /** 同じ索引の、{ applied } の付与で付いたのでない記録だけのもの（即時効果の { applied }。plan/design-mint-prika.md 2.6 節） */
  const ownUnchainedApplied = new Map<string, number[]>();
  /** { applied } の付与で付いた記録（timed・付与・即時効果の { applied } を起こさない。連鎖させない）。記録を足した直後に印を付ける */
  const chainedApplications = new Set<AppliedRecord>();
  let ownAppliedSeen = 0;
  const readOwnApplied = (index: Map<string, number[]>, slotIndex: number, state: NamedStateId): readonly number[] => {
    for (; ownAppliedSeen < applications.length; ownAppliedSeen++) {
      const r = applications[ownAppliedSeen]!;
      const key = `${r.slotIndex}:${r.state}`;
      const lists = chainedApplications.has(r) ? [ownApplied] : [ownApplied, ownUnchainedApplied];
      for (const map of lists) {
        const list = map.get(key) ?? [];
        if (!list.includes(r.frame)) insertSorted(list, r.frame);
        map.set(key, list);
      }
    }
    return index.get(`${slotIndex}:${state}`) ?? [];
  };
  const ownAppliedOf = (slotIndex: number, state: NamedStateId): readonly number[] =>
    readOwnApplied(ownApplied, slotIndex, state);
  /** 同: 枠にその状態の件（段によらない）が効いているか */
  const ownStateActive = (slotIndex: number, state: NamedStateId, frame: number): boolean =>
    (stateTracks()[slotIndex]?.get(state) ?? []).some((t) => late.activeAt(t, frame).length > 0);
  /**
   * 同（論点 2）: 状態の付いた時から数える周期（since）。起点はそのフレームまでに付いた最後の記録で、k 回目は起点から k × everySeconds 秒
   * （timerFramesOf と同じ数え方）。その状態が効いている間だけ。atStart なら付いたフレームにも発火する（V-0729。currentHpDown。
   * 1 パス目の即時効果も件の一覧の sinceFires で決める）
   */
  const sinceFires = (trigger: TimerTrigger, slotIndex: number): TriggerTracker => {
    options.quiet?.unsupported(true);
    const state = trigger.since!.applied;
    const offsets = new Set(timerFramesOf(trigger, frames));
    if (trigger.atStart === true) offsets.add(0);
    return (ev) => {
      const start = lastAtOrBefore(ownAppliedOf(slotIndex, state), ev.frame);
      return start !== undefined && offsets.has(ev.frame - start) && ownStateActive(slotIndex, state, ev.frame);
    };
  };
  /** 自分の状態の間だけ数える回数のきっかけ（during: { state }）。数え方は sim/effects/triggers.ts の createStateWindowTracker */
  const stateWindowFires = (
    trigger: ResolvedShotCountTrigger,
    slotIndex: number,
    state: NamedStateId,
    conditionState?: NamedStateId,
  ): TriggerTracker => {
    /** 枠のその状態の件のうち、maxStart までに始まり frame にまだ続く件の始まりの最小（無ければ undefined） */
    const startOfHeld = (s: NamedStateId, frame: number, maxStart: number): number | undefined => {
      let start: number | undefined;
      for (const t of stateTracks()[slotIndex]?.get(s) ?? []) {
        const x = earliestHeldStart(late.readItems(t), frame, maxStart);
        if (x !== undefined && (start === undefined || x < start)) start = x;
      }
      return start;
    };
    return createStateWindowTracker(trigger, slotIndex, state, startOfHeld, conditionState);
  };
  return {
    chainedApplications,
    ownAppliedOf,
    ownStateActive,
    ownUnchainedApplied,
    readOwnApplied,
    sinceFires,
    stateWindowFires,
  };
}

/** カウンタの増減（対象は自分。値は枠 × カウンタごとに 1 つ。plan/design-skill-stage10.md 2.3 節） */
function createCounterSources(
  { counterKey, firesOf, options, slots }: SourceDeps,
  shotCountEveryOf: HolderLists['shotCountEveryOf'],
  sinceFires: HolderLists['sinceFires'],
) {
  const counterSources: CounterSource[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveCounterChanges(slot.definition, slot.character, slot.levels)) {
      const t = effect.trigger;
      if (isEndedTrigger(t)) options.quiet?.watchItemEdges(true, t.ended);
      if (isResolvedApplied(t)) options.quiet?.watchItemEdges(true, t.applied);
      counterSources.push({
        sourceSlotIndex,
        effect,
        fires:
          isEndedTrigger(t) || isResolvedApplied(t)
            ? null
            : isResolvedTimer(t) && t.since !== undefined
              ? sinceFires(t, sourceSlotIndex)
              : firesOf(t, sourceSlotIndex, shotCountEveryOf(sourceSlotIndex, effect.source.skill)),
      });
    }
  });
  const counterValues = new Map<string, number>();
  const counterRecords: CounterRecord[] = [];
  /** 枠のカウンタの、いまの値（そのフレームの増減は、すべての判定の後に足すので、前のフレームの終わりの値） */
  const counterValue = (slotIndex: number, counter: CounterId): number =>
    counterValues.get(counterKey(slotIndex, counter)) ?? 0;
  return { counterRecords, counterSources, counterValue, counterValues };
}

/**
 * フルスタックの消費（定義の回復のきっかけ { fullStack } の状態。自分だけ。plan/design-skill-stage3.md 1.3 節）。
 * 使用武器の変更（plan/design-skill-stage11.md 2.1 節）・弾丸チャージ・timed（plan/design-diesel.md 2.1 節）・状態の付与・解除・
 * 倍率ダメージ（plan/design-phantom.md 2.2 節）のきっかけ { fullStack } の状態も
 */
function consumingStatesOf({ slots }: SourceDeps) {
  const consuming: { holder: number; state: NamedStateId }[] = [];
  slots.forEach((slot, holder) => {
    if (slot === null || slot.definition === null) return;
    const effects = [
      ...resolveInstant(slot.definition, slot.character, slot.levels),
      ...resolveTimed(slot.definition, slot.character, slot.levels),
      ...resolveStateGrants(slot.definition, slot.character, slot.levels),
      ...resolveRemoveStates(slot.definition, slot.character, slot.levels),
      ...resolveDamageEffects(slot.definition, slot.character, slot.levels),
    ];
    for (const effect of effects) {
      if (!isResolvedFullStack(effect.trigger)) continue;
      const state = effect.trigger.fullStack;
      if (!consuming.some((c) => c.holder === holder && c.state === state)) consuming.push({ holder, state });
    }
  });
  return consuming;
}

/** 吸収回復の窓（効果ごと・持ち主ごと。C-0082・C-0087） */
function createHealTracks({ newTrack, slots }: SourceDeps) {
  /** 効果は出どころの枠・スロット・効果の番号で引く（1 パス目は効果を別に解決するので、同じオブジェクトではない） */
  const healKey = (sourceSlotIndex: number, effect: ResolvedInstantEffect): string =>
    `${sourceSlotIndex}:${effect.source.skill}:${effect.effectIndex}`;
  const healTracks = new Map<string, (HeldTrack | null)[]>();
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolveInstant(slot.definition, slot.character, slot.levels)) {
      if (effect.kind !== 'heal') continue;
      healTracks.set(
        healKey(sourceSlotIndex, effect),
        slots.map((target, holder) =>
          target !== null && canEverTarget(effect, sourceSlotIndex, holder, target.character)
            ? newTrack(holder, sourceSlotIndex, { kind: 'healWindow', effect }, 1)
            : null,
        ),
      );
    }
  });
  return { healKey, healTracks };
}

/** 持続ダメージが付ける敵の状態（出どころ × 状態ごとに 1 つの件の列。持ち主は敵）と、敵の状態（持続ダメージか、敵に付けた付与）の消去 */
function createEnemyStateSources({ firesOf, newTrack, slots }: SourceDeps) {
  const enemyStateSources: EnemyStateSource[] = [];
  // track は持続ダメージの状態の件の列。null なら、敵にスタックで付ける付与の状態（register.ts が同じ枠のその状態の件の列を閉じる。
  // plan/design-asuka-wille.md 2.3 節）
  const dotCancelSources: {
    track: HeldTrack | null;
    sourceSlotIndex: number;
    state: NamedStateId;
    delayFrames: number;
    fires: TriggerTracker;
    /** 付与の状態の、閉じる件の列（register.ts が初めての消去で集める） */
    grantTracks?: HeldTrack[];
  }[] = [];
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const group of groupDotsByState(resolveDotEffects(slot.definition, slot.character, slot.levels))) {
      const state = group[0]!.dot!.state;
      if (state === undefined) continue;
      enemyStateSources.push({
        effects: group.map((effect) => ({ effect, fires: firesOf(effect.trigger, sourceSlotIndex) })),
        track: newTrack(ENEMY, sourceSlotIndex, { kind: 'enemyState', state, effects: group }, 1),
      });
    }
    // 消去（cancelState）は、同じ枠の持続ダメージの状態の件か、敵に付けた状態の付与の件を閉じる（plan/design-skill-stage13.md 2.5 節・
    // plan/design-asuka-wille.md 2.3 節）
    for (const cancel of resolveDotCancels(slot.definition, slot.character, slot.levels)) {
      const source = enemyStateSources.find(
        ({ track }) =>
          track.sourceSlotIndex === sourceSlotIndex &&
          track.origin.kind === 'enemyState' &&
          track.origin.state === cancel.state,
      );
      dotCancelSources.push({
        track: source?.track ?? null,
        sourceSlotIndex,
        state: cancel.state,
        delayFrames: cancel.delayFrames ?? 0,
        fires: firesOf(cancel.trigger, sourceSlotIndex),
      });
    }
  });
  return { dotCancelSources, enemyStateSources };
}

/** 静的な状態はフレーム 0 に付いた記録を作る（見る側の規則を状態の種類で分けない。plan/design-named-state.md 5.4 節） */
function addStaticApplications({ applications, frames, slots }: SourceDeps): void {
  if (frames > 0) {
    slots.forEach((slot, slotIndex) => {
      for (const state of staticStatesOf(slot?.definition)) {
        applications.push({ frame: 0, state, sourceSlotIndex: slotIndex, slotIndex });
      }
    });
  }
}

/**
 * 持ち主ごとの状態の件の列。段 1.5（条件つきの付与）の状態の件も入れ、前のフレームまでに付いた件だけを見る
 * （同じフレームの条件つきどうしは連鎖させない。超火力（カウンタの条件で付く）を、後のフルバーストの開始の条件が見る。plan/design-skill-stage10.md 3.2 節）
 */
function stateTracksOf(slots: readonly TimelineSlot[], tracks: readonly HeldTrack[]): StateTracks {
  return slots.map((_, holder) => {
    const byState = new Map<NamedStateId, HeldTrack[]>();
    for (const track of tracks) {
      const state = grantedStateOf(track.origin);
      if (track.holder !== holder || (track.stage !== 1 && track.stage !== 1.5) || state === undefined) continue;
      byState.set(state, [...(byState.get(state) ?? []), track]);
    }
    return byState;
  });
}
