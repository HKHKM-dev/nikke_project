// 件の一覧の層 5: 見る側（plan/design-split-first-pass.md 3.3 節・9.2 節）。stat ごとの見る列（射撃・ダメージ・当たり・射程・会心・ペレット・
// 条件・順位・ゲージ・CT）、状態の件のスタックの段と敵の状態、登録が閉じる件の列（カウンタの 0・HP の割合・見る状態の終わり）、
// 最終防御力・最終攻撃力と順位。HP の系（最大 HP▲・現在の HP▼・回復・HP の割合）は hpViews.ts の createHpViews が作り、ここから返す。
// 見る列を読む問い合わせ（射手の実効値・当たり・与ダメージの値・状態のスタック数）も返す。
import {
  ZERO_HIT_RATE,
  applyResolvedEffect,
  applyStatLocks,
  fixedAttackBaseOf,
  rangeUpOf,
  statLockOf,
  type BuffTotals,
  type HitRateN,
  type RangeUp,
  type StatLock,
} from '../buffs.ts';
import { chanceStackLevelsAt } from '../chance.ts';
import { createSpanMemo } from '../spanMemo.ts';
import { attackRankFor, finalAttacksAt, type AttackItem } from '../ranking.ts';
import { stateMatches, statesMatching, type NamedStateId } from '../../../skills/states.ts';
import { dependsOnRank } from '../../../skills/targets.ts';
import {
  isFiringStat,
  HIT_STATE_STATS,
  isHealOnlyTarget,
  isStateStat,
  lostHpScaled,
  staticStatesOf,
  type BuffStat,
} from '../../../skills/types.ts';
import { rankSlotsOf } from '../timeline.ts';
import {
  ENEMY,
  type HeldItem,
  type HeldTrack,
  type HolderLists,
  type View,
  type ViewsOf,
  heldStateOf,
  valueEffectsOf,
} from './types.ts';
import { STAGE_RANK, maxStacksOf, scaledEffect, stacksHold, valueOf } from './items.ts';
import { alliesOf } from './history.ts';
import type { HolderBase, Records } from './records.ts';
import type { Fires } from './fires.ts';
import type { Sources } from './sources.ts';
import type { Read } from './read.ts';
import { createHpViews } from './hpViews.ts';

/** stat ごとの見る列・状態の件・HP・防御力・順位を読む */
export function createViews(layers: HolderBase & Records & Fires & Sources & Read) {
  const {
    activeAt,
    counterKey,
    inputVersion,
    options,
    passive,
    readItems,
    readsOthers,
    slots,
    stateTracks,
    tracks,
    updateHpAtLeast,
    volatileTrack,
  } = layers;
  // ---- 読む側の索引（持ち主ごと。並びは作った順） ----
  const viewsOf: ViewsOf = (test) =>
    slots.map((_, holder) => {
      const views: View[] = [];
      for (const track of tracks) {
        if (track.holder !== holder) continue;
        for (const effect of valueEffectsOf(track.origin)) if (test(track, effect)) views.push({ track, effect });
      }
      return views;
    });
  /** views の件の、フレーム frame に効いている値の和（件の scale を掛ける） */
  const sumAt = (views: readonly View[] | undefined, frame: number): number => {
    let sum = 0;
    for (const v of views ?? []) for (const it of activeAt(v.track, frame)) sum += valueOf(v.effect, it);
    return sum;
  };
  /**
   * 持ち主ごとの views で決まる値 compute(views, frame, base) を、件の境目まで使い回す関数の列（sim/effects/spanMemo.ts。
   * 毎フレームか毎発 × 枠で読む射手の実効値・当たり・会心・ペレット・ゲージ速度。plan/design-first-pass-perf.md 3.2 節）
   */
  const spanMemosOf = <B, T>(
    viewsByHolder: readonly View[][],
    compute: (views: readonly View[], frame: number, base: B) => T,
  ): ((frame: number, base: B) => T)[] =>
    viewsByHolder.map((views, holder) => {
      for (const { track } of views) options.quiet?.slotReads(holder, track, readsOthers(track));
      return createSpanMemo(
        views.length,
        (i) => readItems(views[i]!.track),
        (frame, base: B) => compute(views, frame, base),
        inputVersion,
        views.flatMap((v, i) => (volatileTrack(v.track) ? [i] : [])),
        options.quiet,
      );
    });
  // 射手: 射撃に効く stat（timed は段によらない。状態の中身も）
  const firingViews = viewsOf((_, e) => isFiringStat(e.stat));
  const hasFiring = slots.map((_, i) => (firingViews[i] ?? []).length > 0);
  /** 射手の実効値（持ち主ごと）。効いている件の組が変わらない間（件の境目まで）は前の値を使い回す */
  const firingBuffs = spanMemosOf(firingViews, (views, frame, base: BuffTotals): BuffTotals | null => {
    let buffs = base;
    let changed = false;
    // 値の固定は、ほかの件を全部足した後に和を上書きする（スキルの常時の値も。plan/design-stat-lock.md 3.4・8 節）
    const locks: StatLock[] = [];
    for (const v of views) {
      // 和集合の窓は重ならないので効いているのは多くて 1 つ。スタックする効果は効いている段の数だけ足す。件の scale（perCount の
      // スタック数）は 2 パス目（piecesOfTrack）と同じく値に掛ける
      for (const it of activeAt(v.track, frame)) {
        const effect = scaledEffect(v.effect, it);
        const lock = statLockOf(effect);
        if (lock !== null) locks.push(lock);
        buffs = applyResolvedEffect(
          buffs,
          effect,
          fixedAttackBaseOf(effect, v.track.casterBaseAttack, slots),
          v.track.casterMaxHp,
        ).totals;
        changed = true;
      }
    }
    return changed ? applyStatLocks(buffs, locks) : null;
  });
  const firingBuffsAt: HolderLists['firingBuffsAt'] = (holder, frame, base) =>
    hasFiring[holder] ? firingBuffs[holder]!(frame, base) : null;
  // 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.4 節）: 与ダメージの値に効く件（piecesOfTrack と同じ持ち主の写し方）。
  // 読む枠だけ、初めて読むときに作る
  const damageViews: (View[] | undefined)[] = slots.map(() => undefined);
  const damageViewsOf = (holder: number): View[] => {
    const views: View[] = [];
    for (const track of tracks) {
      const o = track.origin;
      for (const effect of valueEffectsOf(o)) {
        if (isStateStat(effect.stat)) continue;
        const holds =
          track.holder === holder ||
          (track.holder === ENEMY &&
            alliesOf(o.kind === 'timed' ? o.grant : effect, track.sourceSlotIndex, slots).includes(holder));
        if (holds) views.push({ track, effect });
      }
    }
    return views;
  };
  const damageBuffsAt: HolderLists['damageBuffsAt'] = (holder, frame, base) => {
    let buffs = base;
    // 値の固定は射手の実効値（firingBuffs）と同じく、全部足した後に和を上書きする（チャージ速度の超過分の変換が読む）
    const locks: StatLock[] = [];
    for (const v of (damageViews[holder] ??= damageViewsOf(holder))) {
      for (const it of activeAt(v.track, frame)) {
        // 失った HP 1% ごとの▲は、持ち主のそのフレームの HP の割合で出す（plan/design-guillotine.md 2.1 節）
        const effect = lostHpScaled(scaledEffect(v.effect, it), () => selfHpRatioAt(holder, frame));
        const lock = statLockOf(effect);
        if (lock !== null) locks.push(lock);
        buffs = applyResolvedEffect(
          buffs,
          effect,
          fixedAttackBaseOf(effect, v.track.casterBaseAttack, slots),
          // 発動者の最終最大HP 基準の攻撃力▲は、そのフレームの最大HP▲の件で読み直す（2 パス目の区間と同じ）
          effect.scaling === 'casterFinalMaxHp' ? finalMaxHpAt(v.track.sourceSlotIndex, frame) : undefined,
          // 発動者基準の防御力▼（casterDefence）は付けた枠の基礎防御力を読む（2 パス目の sim/effects/timeline.ts と同じ）
          slots[v.track.sourceSlotIndex]?.baseDefence,
        ).totals;
      }
    }
    return applyStatLocks(buffs, locks);
  };
  /** 当たりと同じ段の件（段 1.5 まで。順位の対象の段 2 は名前があっても読まない）で、stat が stats のどれかの件の索引 */
  const hitStageViewsOf = (...stats: readonly BuffStat[]): View[][] =>
    viewsOf((track, e) => (stats as readonly string[]).includes(e.stat) && STAGE_RANK[track.stage] <= STAGE_RANK[1.5]);
  // 当たり: 順位の対象でない当たりの stat。条件つき（段 1.5）の
  // 命中率▲（ソーダ：トゥインクルバニーのバースト）も、区間（2 パス目）と同じ N にするため入れる（plan/design-skill-stage3.md 経過）
  const hitViews = hitStageViewsOf(...HIT_STATE_STATS);
  // 件の scale（perCount のスタック数・確率）は 2 パス目と同じく値に掛ける。毎発 × 枠で読むので、件の境目まで使い回す
  const hitRates = spanMemosOf(hitViews, (views, frame, _base: null): HitRateN => {
    let n = 0;
    let up = 0;
    for (const v of views) {
      for (const it of activeAt(v.track, frame)) {
        const value = valueOf(v.effect, it);
        n += value;
        if (v.effect.value > 0) up += value;
      }
    }
    return n === 0 && up === 0 ? ZERO_HIT_RATE : { n, up };
  });
  const hitRateAt: HolderLists['hitRateAt'] = (holder, frame) => {
    const rate = hitRates[holder]?.(frame, null) ?? ZERO_HIT_RATE;
    return singlePelletAt(holder, frame) > 0 ? { ...rate, singlePellet: true } : rate;
  };
  /** 持ち主ごとの views の、フレーム frame に効いている値の和（sumAt）を件の境目まで使い回す */
  const spanSumsOf = (viewsByHolder: readonly View[][]) => {
    const memos = spanMemosOf(viewsByHolder, (views, frame, _base: null) => sumAt(views, frame));
    return (holder: number, frame: number): number => memos[holder]?.(frame, null) ?? 0;
  };
  // 条件 inEffectiveRange が読む適正射程距離の▲（plan/design-agent-bunny.md 2.2 節・plan/design-leona.md 2.1 節）。順位の材料で
  // ないので、順位の対象（段 2）の件も入れる（2 パス目の区間と同じ件）
  const minRangeViews = viewsOf((_track, e) => e.stat === 'minEffectiveRange');
  const maxRangeViews = viewsOf((_track, e) => e.stat === 'maxEffectiveRange');
  const rangeUpAt = (holder: number, frame: number): RangeUp =>
    rangeUpOf({
      minEffectiveRange: sumAt(minRangeViews[holder], frame),
      maxEffectiveRange: sumAt(maxRangeViews[holder], frame),
    });
  // 会心率▲・通常攻撃のクリティカル確率▲（当たりと同じ段の件。plan/design-new-chars-1029.md 5.7 節）
  const critViews = hitStageViewsOf('critRate', 'normalCritRate');
  // ペレット数▲・ペレットの数の固定（当たりと同じ段の件）。ペレット数▲は順位の対象（段 2）の件も入れる（ペレット数は順位の材料で
  // ないので循環しない。plan/design-leona.md 2.2 節）
  const pelletCountViews = viewsOf((track, e) => e.stat === 'pelletCount');
  const singlePelletViews = hitStageViewsOf('singlePellet');
  const hasPellets = slots.map((_, h) => pelletCountViews[h]!.length > 0 || singlePelletViews[h]!.length > 0);
  const critUpAt = spanSumsOf(critViews);
  const fixedCritAt = spanSumsOf(hitStageViewsOf('fixedCritRate'));
  const pelletCountAt = spanSumsOf(pelletCountViews);
  const singlePelletAt = spanSumsOf(singlePelletViews);
  // 条件 selfBuffed: 段 1 の件
  const conditionViews = viewsOf((track) => track.stage === 1);
  // 順位: 段 1・1.5 の攻撃力の件
  const rankViews = viewsOf((track, e) => e.stat === 'attack' && STAGE_RANK[track.stage] <= STAGE_RANK[1.5]);
  // 条件 selfState が見る、枠の静的な状態と、段 1 の状態の件の列（持ち主 → 状態。plan/design-skill-stage1.md 1.1 節）。
  // 静的な状態を見る selfState は編成の段（skills/composition.ts）で決まるので、ここに来るのは時間で変わる状態がほとんど
  const staticStates = slots.map((slot) => new Set(staticStatesOf(slot?.definition)));
  const selfStackCountAt: HolderLists['selfStackCountAt'] = (holder, state, frame) => {
    let level = 0;
    for (const s of statesMatching(state)) {
      if (staticStates[holder]?.has(s) === true) level = Math.max(level, 1);
      for (const t of stateTracks[holder]?.get(s) ?? [])
        for (const it of activeAt(t, frame)) if (it.start < frame) level = Math.max(level, it.stack ?? 1);
    }
    return level;
  };
  const selfStacksHoldAt: HolderLists['selfStacksHoldAt'] = (holder, condition, frame) => {
    const family = statesMatching(condition.state);
    return stacksHold(
      condition,
      family.some((s) => staticStates[holder]?.has(s) === true),
      family.flatMap((s) =>
        (stateTracks[holder]?.get(s) ?? []).map((t) => ({
          origin: t.origin,
          items: activeAt(t, frame).filter((it) => it.start < frame),
        })),
      ),
    );
  };
  /**
   * 持ち主 × カウンタごとの、そのカウンタが 0 に届いたら閉じる自分の状態の件の列（付与の untilCounterEmpty。
   * 解除不可でも閉じる。registerCounters）
   */
  const counterEmptyTracks = new Map<string, HeldTrack[]>();
  /** HP の割合で解除される自分の状態の件の列（付与の untilSelfHpAtMost）と閾値（plan/design-hp-down-interval.md 2.2 節） */
  const selfHpUntilTracks: { track: HeldTrack; threshold: number }[] = [];
  /** ほかの状態の終わりで閉じる自分の状態の件の列（付与の untilStateEnd）と、見る状態（plan/design-grave.md 2.5 節） */
  const stateEndTracks: { track: HeldTrack; state: NamedStateId }[] = [];
  for (const track of tracks) {
    const o = track.origin;
    if (o.kind !== 'timed') continue;
    if (o.grant.untilStateEnd !== undefined) {
      track.untilEnds = [];
      stateEndTracks.push({ track, state: o.grant.untilStateEnd });
    }
    if (o.grant.untilSelfHpAtMost !== undefined)
      selfHpUntilTracks.push({ track, threshold: o.grant.untilSelfHpAtMost });
    if (o.grant.untilCounterEmpty === undefined) continue;
    const key = counterKey(track.holder, o.grant.untilCounterEmpty);
    counterEmptyTracks.set(key, [...(counterEmptyTracks.get(key) ?? []), track]);
  }
  /** selfState が見る件: 段 1 はそのフレームに効いている件、段 1.5 は前のフレームまでに付いた件 */
  const selfStateItemsAt = (track: HeldTrack, frame: number): HeldItem[] =>
    track.stage === 1 ? activeAt(track, frame) : activeAt(track, frame).filter((it) => it.start < frame);
  /** 枠のその状態の、フレームのスタックの段の最大（selfState と同じ件。無ければ 0） */
  const stackLevelAt = (holder: number, state: NamedStateId, frame: number): number => {
    let level = 0;
    for (const t of stateTracks[holder]?.get(state) ?? []) {
      for (const it of selfStateItemsAt(t, frame)) level = Math.max(level, it.stack ?? 1);
    }
    return level;
  };
  /**
   * 枠のその状態が確率の状態なら、フレームの段ごとの「スタック数がその段以上の確率」（添字は段 − 1）。確率の状態で
   * なければ undefined
   */
  const chanceLevelsAt = (holder: number, state: NamedStateId, frame: number): number[] | undefined => {
    const track = (stateTracks[holder]?.get(state) ?? []).find((t) => t.opportunities !== null);
    if (track === undefined) return undefined;
    return chanceStackLevelsAt(selfStateItemsAt(track, frame), frame, maxStacksOf(track.origin) ?? 1);
  };
  // エレグの段 3（plan/design-elegg-s3.md 3.2 節）: 条件 enemyState が見る、敵の状態の件の列（付与で付いた状態と、持続ダメージの状態）。
  // damage の enemyState（sim/skillHits.ts の damageConditionHolds）と同じく、そのフレームに付いた件も入れる
  const enemyStateTracks = tracks.flatMap((track) => {
    const state = track.holder === ENEMY ? heldStateOf(track.origin) : undefined;
    return state === undefined ? [] : [{ track, state }];
  });
  const enemyStateAt = (state: NamedStateId, frame: number): boolean =>
    enemyStateTracks.some((t) => stateMatches(state, t.state) && activeAt(t.track, frame).length > 0);
  const enemyStackCountAt: HolderLists['enemyStackCountAt'] = (source, state, frame) =>
    enemyStateTracks
      .filter((t) => t.state === state && t.track.sourceSlotIndex === source)
      .flatMap((t) => activeAt(t.track, frame))
      .reduce((max, it) => Math.max(max, it.stack ?? 0), 0);
  // ゲージ: 時間で変わるバーストゲージのチャージ速度の件（plan/design-skill-stage1.md 1.6 節。段によらない。状態の中身も）
  const gaugeViews = viewsOf((_, e) => e.stat === 'burstGaugeSpeed');
  const gaugeSpeedAt = spanSumsOf(gaugeViews);
  // バーストスキルのクールタイム▼ の維持の付いた形（T4）の件
  const cooldownViews = viewsOf((_, e) => e.stat === 'burstCooldown');
  /** 枠 holder の T4 の▼ の件のうち、pick に合うものの秒の和 */
  const cooldownSum = (holder: number, pick: (it: HeldItem) => boolean): number => {
    let sum = 0;
    for (const v of cooldownViews[holder] ?? [])
      for (const it of readItems(v.track)) if (pick(it)) sum += valueOf(v.effect, it);
    return sum;
  };
  const rankSlots = rankSlotsOf(slots, passive);
  // HP の系（最大 HP▲・現在の HP▼・回復・HP の割合）
  const {
    applyHeal,
    canLifesteal,
    lifestealOpensAt,
    restoreByDamage,
    extendRegens,
    finalMaxHpAt,
    healAmountsOf,
    hpRatioStepsOf,
    lowerCurrentHp,
    selfHpAtMostAt,
    selfHpAtMostHolds,
    selfHpRatioAt,
  } = createHpViews({ ...layers, viewsOf });
  // 枠のそのフレームの最終防御力（常時 + 効いている防御力▲ の件）と、
  // 発動者より低い枠（同値は含まない）と発動者自身（plan/design-skill-stage7.md 1.2・1.4 節）
  const defenseViews = viewsOf((_, e) => e.stat === 'defense');
  const finalDefenceAt = (slotIndex: number, frame: number): number => {
    const base = slots[slotIndex]?.baseDefence;
    if (base === undefined)
      throw new RangeError(`slot ${slotIndex}: the base defence is needed to compare final defence`);
    let up = passive[slotIndex]?.buffs.defenseRatio ?? 0;
    for (const v of defenseViews[slotIndex] ?? [])
      for (const it of activeAt(v.track, frame)) up += valueOf(v.effect, it);
    return base * (1 + up);
  };
  const lowerDefenseAt = (sourceSlotIndex: number, frame: number): number[] => {
    const own = finalDefenceAt(sourceSlotIndex, frame);
    const out: number[] = [];
    slots.forEach((slot, i) => {
      if (slot !== null && (i === sourceSlotIndex || finalDefenceAt(i, frame) < own)) out.push(i);
    });
    return out;
  };
  const finalAttacksAtFrame = (frame: number): (number | null)[] => {
    const windows: AttackItem[] = [];
    rankViews.forEach((views, holder) => {
      for (const v of views) {
        for (const it of activeAt(v.track, frame)) {
          const casterMaxHp =
            v.effect.scaling === 'casterFinalMaxHp' ? finalMaxHpAt(v.track.sourceSlotIndex, frame) : undefined;
          windows.push({
            slotIndex: holder,
            sourceSlotIndex: v.track.sourceSlotIndex,
            // 失った HP 1% ごとの▲は、持ち主のそのフレームの HP の割合で出す（plan/design-guillotine.md 2.1 節）
            effect: lostHpScaled({ stat: v.effect.stat, scaling: v.effect.scaling, value: valueOf(v.effect, it) }, () =>
              selfHpRatioAt(holder, frame),
            ),
            start: it.start,
            end: it.end,
            ...(casterMaxHp === undefined ? {} : { casterMaxHp }),
          });
        }
      }
    });
    return finalAttacksAt(rankSlots, windows, frame);
  };
  /** 枠の frame より前に付いた件の最終最大HP（残りの HP の値の並びが読む。バフ前の最大HP が無ければ並べられないので投げる） */
  const finalMaxHpOf = (slotIndex: number, frame: number): number => {
    const hp = finalMaxHpAt(slotIndex, frame, true);
    if (hp === undefined) throw new RangeError(`slot ${slotIndex}: the base max HP is needed to rank remaining HP`);
    return hp;
  };
  const rankContext: HolderLists['rankContext'] = (e, sourceSlotIndex, context, frame) => {
    // 回復は手順 3 の最初（このフレームの登録の前）に当てるので、順位が読む HP の割合の while の可否を先に出す
    // （f より前に始まった件と前の現在の HP▼ だけを読むので、登録の始めに出すのと同じ）
    updateHpAtLeast(frame);
    // heal にだけ書ける対象（HEAL_ONLY_TARGETS）は、候補の枠（fixedTargets）を発火のフレームの値の順に並べる。同値は枠の若い順。
    // 「残りの HP の割合が最も低い味方」は HP の割合（frame より前に始まった件と前の現在の HP▼。plan/design-hp-ratio-readers.md 2.2 節）、
    // 「残りの HP の値が最も低い味方」は割合 × 最終最大HP の低い順、「最終防御力が最も高い味方」は最終防御力の高い順
    // （plan/design-heal-target-rank.md 2.2・2.3 節）。対象の HP の割合の閾値のある回復は、閾値以下の枠だけ（同 2.4 節）
    if (isHealOnlyTarget(e.target) && e.fixedTargets !== undefined) {
      const { target, targetHpAtMost } = e;
      const candidates =
        targetHpAtMost === undefined
          ? e.fixedTargets
          : e.fixedTargets.filter((i) => selfHpAtMostAt(i, frame, targetHpAtMost));
      // 並べる値（小さいほど先）
      const keyOf = (i: number): number =>
        target === 'topDefense'
          ? -finalDefenceAt(i, frame)
          : selfHpRatioAt(i, frame) * (target === 'lowestHp' ? finalMaxHpOf(i, frame) : 1);
      const keys = new Map(candidates.map((i) => [i, keyOf(i)]));
      return { ...context, targetRank: [...candidates].sort((x, y) => keys.get(x)! - keys.get(y)! || x - y) };
    }
    if (!dependsOnRank(e)) return context;
    const finalAttacks = finalAttacksAtFrame(frame);
    return { ...context, attackRank: attackRankFor(e, rankSlots, finalAttacks, sourceSlotIndex) };
  };
  return {
    applyHeal,
    canLifesteal,
    lifestealOpensAt,
    restoreByDamage,
    extendRegens,
    chanceLevelsAt,
    conditionViews,
    cooldownSum,
    cooldownViews,
    counterEmptyTracks,
    critUpAt,
    fixedCritAt,
    damageBuffsAt,
    enemyStackCountAt,
    enemyStateAt,
    finalAttacksAtFrame,
    firingBuffsAt,
    gaugeSpeedAt,
    gaugeViews,
    hasFiring,
    hasPellets,
    hitRateAt,
    hitViews,
    healAmountsOf,
    hpRatioStepsOf,
    lowerCurrentHp,
    lowerDefenseAt,
    rangeUpAt,
    pelletCountAt,
    rankContext,
    rankSlots,
    selfHpAtMostAt,
    selfHpAtMostHolds,
    selfHpRatioAt,
    selfHpUntilTracks,
    selfStackCountAt,
    selfStacksHoldAt,
    selfStateItemsAt,
    singlePelletAt,
    singlePelletViews,
    stackLevelAt,
    stateEndTracks,
    staticStates,
  };
}
export type Views = ReturnType<typeof createViews>;
