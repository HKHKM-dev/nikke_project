// 件の一覧の層 7: 発火（plan/design-split-first-pass.md 3.3 節・9.2 節）。持続バフ・状態の付与・解除・延長・デバフ解除・スタック量の発火を
// 件の列に入れ、{ applied } の出どころに付いた記録を配る。条件で落とした記録と順位の記録もここで足す。
import {
  isRecordTriggered,
  isResolvedApplied,
  isResolvedFullStack,
  type ResolvedEffect,
  type ResolvedShotCountTrigger,
} from '../../../skills/resolve.ts';
import { tiedAtCutoff } from '../ranking.ts';
import { isRemovableDebuff } from '../../../skills/buffType.ts';
import { namedStateGroup, statesMatching, type NamedStateId } from '../../../skills/states.ts';
import { isEffectTarget, type FireContext } from '../../../skills/targets.ts';

const buffKey = (holder: number, stat: BuffStat): string => `${holder}:${stat}`;
import { chanceQ, shotsOf, type ShotEvent } from '../triggers.ts';
import type { BuffStat, EffectCondition, RankTie } from '../../../skills/types.ts';
import type { AppliedRecord } from '../timeline.ts';
import {
  ENEMY,
  type ExtendSource,
  type GrantSource,
  type HeldItem,
  type HeldStage,
  type HeldTrack,
  type RemoveDebuffSource,
  type RemoveSource,
  type StackSource,
  type AllStackSource,
  grantedStateOf,
  pickRemoveDebuff,
} from './types.ts';
import { HP_RATIO_EPS } from './hpViews.ts';
import {
  allyGrantOf,
  closeTakesEffect,
  insertSorted,
  isBuffUp,
  isStackableBuffTrack,
  isStackableDebuffTrack,
} from './items.ts';
import { alliesOf } from './history.ts';
import type { HolderBase, Records } from './records.ts';
import type { Fires } from './fires.ts';
import type { Sources } from './sources.ts';
import type { Read } from './read.ts';
import type { Views } from './views.ts';
import type { Conditions } from './conditions.ts';

/** 発火を件の列に入れ、{ applied } を配る */
export function createFire({
  activeAt,
  applications,
  buffApplications,
  appliedStageOf,
  chainedApplications,
  chanceLevelsAt,
  closeTrack,
  conditionSkips,
  consumeTrack,
  counterValue,
  extendRegens,
  extendSources,
  frames,
  grantSources,
  holdsAt,
  insertDecrease,
  insertStart,
  pushExtension,
  pushOpportunity,
  rankings,
  readItems,
  removeDebuffGuesses,
  removeSources,
  selfHpRatioAt,
  slots,
  stackLevelAt,
  tracks,
}: HolderBase & Records & Fires & Sources & Read & Views & Conditions) {
  const skipGrant = ({ grant, group }: GrantSource, frame: number): void => {
    conditionSkips.push({
      frame,
      sourceSlotIndex: group.sourceSlotIndex,
      effect: { source: grant.source, effectIndex: grant.effectIndex },
      ...(group.state === undefined ? {} : { state: group.state }),
    });
  };
  const skipEffect = (
    sourceSlotIndex: number,
    e: { source: ResolvedEffect['source']; effectIndex: number },
    frame: number,
  ): void => {
    conditionSkips.push({ frame, sourceSlotIndex, effect: { source: e.source, effectIndex: e.effectIndex } });
  };
  /**
   * 確率のきっかけ（timed・付与）の機会を、発 1 つにつき 1 つ貯める。発のフレーム f の次のフレームから、確率 × その発の回数の量（回数の量が 0 の発と、
   * 戦闘の後に始まる機会は除く。plan/design-soldier-eg.md 3.1 節）
   */
  const pushChanceOpportunity = (
    track: HeldTrack | null | undefined,
    trigger: ResolvedShotCountTrigger & { chance: number },
    shot: ShotEvent | null | undefined,
    f: number,
  ): void => {
    if (!track?.opportunities || !shot || f + 1 >= frames) return;
    const q = chanceQ(trigger, shot);
    // 同じフレームの発（ShotEvent.shots）は発の数だけ機会を積む
    if (q > 0) for (let k = shotsOf(shot); k > 0; k--) pushOpportunity(track, { start: f + 1, q });
  };
  /**
   * デバフ効果免疫（removeDebuff の immunity。plan/design-ade.md 9 節）の、持ち主ごとの残りの個数と、切れるフレーム。ループのフレームの順に、
   * 免疫が付いて増え、デバフの付与（buffType.ts の isRemovableDebuff）を防いで減る（付与は、付く始まりではなく登録したフレームで防ぐ）
   */
  // shortcut: 免疫を味方ごとに個数と期限の 1 組で持ち、別のキャラの免疫が重なっても count 個までにする（仮定。いまの使い手は 1 個ずつなので、期限は延びすぎない）, 2 個以上の免疫を足す時か、重なった分が別々に残ると分かった時に分ける（課題 2-114）
  const immunities = slots.map(() => ({ count: 0, until: 0 }));
  /** フレーム f に残っている免疫の個数 */
  const immunityAt = (holder: number, f: number): number =>
    f < immunities[holder]!.until ? immunities[holder]!.count : 0;
  /** フレーム f に HP の割合が threshold（割合）以上の味方の枠の数（判定は HP の割合のほかの読み方と同じく誤差を許す） */
  const alliesAtLeastHp = (threshold: number, f: number): number =>
    slots.reduce((n, slot, i) => (slot !== null && selfHpRatioAt(i, f) >= threshold - HP_RATIO_EPS ? n + 1 : n), 0);
  /** 状態のスタックコピー（stacksFrom: { state }）の件の列の、数え元。ほかの件の列は undefined */
  const stateCopiedBy = ({ origin }: HeldTrack): { state: NamedStateId } | undefined => {
    const from = origin.kind === 'timed' ? origin.grant.stacksFrom : undefined;
    return from !== undefined && 'state' in from ? from : undefined;
  };
  /** 付いている件を、start から count スタックの件に置き換える（同じフレームに▲とバーストが重なっても積み増さない） */
  const replaceStarts = (track: HeldTrack, start: number, count: number): void => {
    consumeTrack(track, start - 1);
    for (let k = track.starts.filter((s) => s === start).length; k < count; k++) insertStart(track, start);
  };
  // ---- 登録 ----
  /**
   * 付与の発火 1 つを、対象の持ち主の件の列と、（名前があれば）付いた記録に足す。対象になった枠を返す。fire は leadFrames のある付与の
   * きっかけの発のフレーム（件の列の leadFires に足す）
   */
  const fireGrant = (g: GrantSource, start: number, context: FireContext, fire?: number): number[] => {
    if (start >= frames) return [];
    const group = g.group;
    // 値 × 発火のフレームの自分のその状態のスタック数（0 なら出さない。plan/design-maids.md 2.1 節）か、自分のカウンタの値
    // （前のフレームの終わりの値。plan/design-guillotine-ws.md 2.3 節）
    const per = g.grant.perCount;
    const scale =
      per === undefined
        ? undefined
        : 'counter' in per
          ? counterValue(group.sourceSlotIndex, per.counter)
          : stackLevelAt(group.sourceSlotIndex, per.state, start);
    if (scale !== undefined && scale <= 0) return [];
    // スタックの数をカウンタの値か、自分の状態のスタック数（発火のフレームの段の最大。条件 selfState と同じ件を見る。
    // plan/design-skill-stage10.md 2.1 節）から取る（0 なら付けない）。付いた後は、数え元が変わっても段は変わらない（V-0523）
    const from = g.grant.stacksFrom;
    // 使用回数のある状態は、1 回の発火で stacksPerFire のスタック（セブンスドワーフ・フルアクティブの 2 回）
    // 確率の状態から写すときは、段ごとの「元のスタック数がその段以上の確率」で
    // 段を付け、件の段の scale にする（値はスタック数の期待値 × 値になる。plan/design-tove-base.md 2.1 節）
    // HP の割合が閾値以上の味方（自分を含む）の数（plan/design-bready-santa-stollen.md 2.1 節）。上限を超える分は付かない
    const levels =
      from !== undefined && 'state' in from ? chanceLevelsAt(group.sourceSlotIndex, from.state, start) : undefined;
    const count =
      from === undefined
        ? (g.grant.stacksPerFire ?? 1)
        : 'counter' in from
          ? counterValue(group.sourceSlotIndex, from.counter)
          : 'allies' in from
            ? Math.min(alliesAtLeastHp(from.allies.hpAtLeast, start), g.grant.maxStacks ?? 1)
            : levels !== undefined
              ? levels.filter((p) => p > 0).length
              : stackLevelAt(group.sourceSlotIndex, from.state, start);
    if (count <= 0) return [];
    const addStart = (track: HeldTrack): void => {
      let fires: number[] | undefined;
      if (fire !== undefined) {
        const byStart = (track.leadFires ??= new Map());
        fires = byStart.get(start);
        if (fires === undefined) byStart.set(start, (fires = []));
      }
      // shortcut: 確率の状態の写しの撃ち直しは、数え元が 0 で前の写しが残る分を落とす。基礎版の奇跡を▲で切らさない部隊の差が要る時に直す
      if (stateCopiedBy(track) !== undefined) replaceStarts(track, start, count);
      else
        for (let k = 0; k < count; k++) {
          insertStart(track, start);
          if (fires !== undefined) insertSorted(fires, fire!);
        }
      if (scale !== undefined) (track.startScales ??= new Map()).set(start, scale);
      if (levels !== undefined) (track.levelScales ??= new Map()).set(start, levels);
      // 元の付与と維持の違う付与（スタックしない秒の維持だけ。skills/resolve/state.ts の secondsOnly）は、始まりごとの維持を持つ
      // 同じ始まりに複数の付与が付いたら長いほう（表に無い始まりで、前に元の付与が同じフレームに付いていれば元の維持も比べる）
      const own = g.grant.durationFrames;
      const origin = group.grants[0]!.grant.durationFrames;
      const prev = track.startDurations?.get(start);
      if (own !== origin || prev !== undefined) {
        const earlier = track.starts.filter((s) => s === start).length > count;
        (track.startDurations ??= new Map()).set(start, Math.max(prev ?? (earlier ? origin : own), own));
      }
    };
    // 敵に付くものは、対象の味方があれば敵の件の列に 1 回だけ足す（付いた記録は作らない。{ applied } で見る語彙は味方の状態だけ）
    if (group.enemy !== null) {
      const on = alliesOf(g.grant, group.sourceSlotIndex, slots, context);
      if (on.length > 0) addStart(group.enemy);
      return on;
    }
    const targets: number[] = [];
    slots.forEach((target, holder) => {
      if (target === null) return;
      if (!isEffectTarget(g.grant, group.sourceSlotIndex, holder, target.character, context)) return;
      // デバフ効果免疫があれば、デバフの付与を 1 回防ぎ、免疫を 1 個減らす（C-1638）
      if (immunityAt(holder, start) > 0 && isRemovableDebuff(g.grant)) {
        immunities[holder]!.count--;
        return;
      }
      const track = group.tracks[holder];
      if (!track) throw new Error(`no track for ${g.grant.source.skill}[${g.grant.effectIndex}] on slot ${holder}`);
      addStart(track);
      if (group.state !== undefined) {
        // { applied } のきっかけの付与（文脈に appliedCasters がある）は、同じフレームの切り替えでは後とみなす
        switchGroup(holder, group.state, start, context?.appliedCasters !== undefined);
        applications.push({
          frame: start,
          state: group.state,
          sourceSlotIndex: group.sourceSlotIndex,
          slotIndex: holder,
        });
      }
      for (const c of group.contents) recordBuffUp(c, holder, start, context);
      targets.push(holder);
    });
    return targets;
  };
  /**
   * 切り替えの組の状態 state が持ち主 holder にフレーム start に付いたら、組のほかの状態の
   * 件の列（出どころは問わない。解除不可も。plan/design-mint-prika.md 2.2 節）を閉じる。
   * ふだんは解除と同じく start + 1 で切り、同じフレームに始まった件は残す（付与が勝つ）。
   * { applied } のきっかけの付与は、同じフレームの付与より後とみなし、同じフレームに始まった件も切る（消費と同じ）
   */
  const switchGroup = (holder: number, state: NamedStateId, start: number, fromApplied: boolean): void => {
    const switchGroupOf = namedStateGroup(state);
    if (switchGroupOf === undefined) return;
    for (const other of tracks) {
      const held = grantedStateOf(other.origin);
      if (other.holder !== holder || held === undefined || held === state) continue;
      if (namedStateGroup(held) !== switchGroupOf) continue;
      if (fromApplied) consumeTrack(other, start);
      else closeTrack(other, start);
    }
  };
  /**
   * 解除の発火 1 つ（plan/design-skill-stage1.md 1.2 節）。持ち主（自分）のその状態の件の列（出どころは問わない）に、
   * 閉じるフレームを足す（きっかけがフルスタックの消費なら、同じフレームに付いた件も外す）。解除不可の件の列は閉じない。敵の状態の解除は、敵のその状態の件の列（出どころは問わない。
   * plan/design-phantom.md 2.3 節）、味方全体の解除は、敵を除くどの枠のその状態の件の列（plan/design-k.md 2.1 節）
   */
  const fireRemove = (src: RemoveSource, frame: number): void => {
    const holder = src.effect.enemy === true ? ENEMY : src.sourceSlotIndex;
    const holds = (h: number): boolean => (src.effect.allies === true ? h !== ENEMY : h === holder);
    const consume = isResolvedFullStack(src.effect.trigger);
    for (const track of tracks) {
      const o = track.origin;
      if (!holds(track.holder) || o.kind !== 'timed' || o.grant.state !== src.effect.state) continue;
      // 消去（cancel）は解除不可の件も閉じる（plan/design-mint-prika.md 2.1 節）
      if (o.grant.undispellable === true && src.effect.cancel !== true) continue;
      // フルスタックの消費のきっかけの解除は、消費と同じく同じフレームに付いた件も外す（短剣が満ちた命中で付いた予告状。
      // plan/design-phantom.md 2.3 節）
      if (consume) consumeTrack(track, frame);
      else closeTrack(track, frame + (src.effect.delayFrames ?? 0));
    }
  };
  /**
   * 延長の発火 1 つ（plan/design-mint-prika.md 2.5 節）。対象の枠のその状態の件の列（出どころは問わない）に、延長を足す
   * （そのフレームに付いていて後まで続く件だけが延びる。extendItems）
   */
  const fireExtend = (src: ExtendSource, frame: number): void => {
    if (frame >= frames) return;
    if (src.targets === undefined) {
      const matching = statesMatching(src.effect.state);
      src.targets = tracks.filter((track) => {
        const held = grantedStateOf(track.origin);
        return (
          held !== undefined &&
          matching.includes(held) &&
          (src.effect.target === 'self' ? track.holder === src.sourceSlotIndex : track.holder !== ENEMY)
        );
      });
    }
    const states = statesMatching(src.effect.state);
    slots.forEach((slot, holder) => {
      if (slot !== null && (src.effect.target === 'allies' || holder === src.sourceSlotIndex))
        extendRegens(states, holder, frame, src.effect.frames);
    });
    for (const track of src.targets) pushExtension(track, { frame, frames: src.effect.frames });
  };
  /**
   * 持ち主ごとの、デバフ 1 個ごとの件の列。名前のあるデバフは状態ごと、名前の無いデバフ（timed）は効果ごと
   * （plan/design-debuff-removal-timed.md 2.1・2.2 節）。件の列は組み立ての後に増えないので、初めての発火で作る
   */
  let debuffTracks: HeldTrack[][][] | undefined;
  /**
   * 遅れ（delayFrames）のあるデバフ解除の予約（効くフレーム → 解除）。対象は、ループがそのフレームに来た時に、そのフレームまでに
   * 付いた状態で選ぶ（発火のフレームで先読みすると、遅れの間に付いた状態が件の列にまだ無い）
   */
  const pendingRemoveDebuffs = new Map<number, RemoveDebuffSource[]>();
  /**
   * デバフ解除の効くフレーム at（ループがいるフレーム）に効いている、味方のデバフ（buffType.ts の isRemovableDebuff）の
   * 件を、対象の味方ごとに count 個まで、スタックごと閉じる（選び方は pickRemoveDebuff）。at のすべての段の付与を登録した後に呼ぶ
   */
  const fireRemoveDebuff = (src: RemoveDebuffSource, at: number): void => {
    debuffTracks ??= slots.map((_, holder) => {
      const byState = new Map<NamedStateId, HeldTrack[]>();
      const unnamed: HeldTrack[][] = [];
      for (const track of tracks) {
        if (track.holder !== holder) continue;
        const grant = allyGrantOf(track);
        if (grant === null || !isRemovableDebuff(grant)) continue;
        if (grant.state === undefined) {
          unnamed.push([track]);
          continue;
        }
        const list = byState.get(grant.state);
        if (list === undefined) byState.set(grant.state, [track]);
        else list.push(track);
      }
      return [...byState.values(), ...unnamed];
    });
    // 持ち主ごとに、at に効いているデバフと、その最も早い始まり。at に別の解除が閉じた件の列はもう外れているので数えない。removable は
    // そのうちこの解除で外れるもの（閉じても付与が勝つ件の列（免疫は同じフレームの付与も外すので除かない）と、閉じるフレームを読まない確率の件の列を除く）。外すのは removable から選び
    // （外れない件で N 機・count 個の枠を使わない）、選び方を確かめていない所の注記は、ゲームが選ぶ元の、付いているデバフ全部で決める
    // （plan/design-debuff-removal.md 2.2 節）
    const { effect } = src;
    const heldOf = (removable: boolean) =>
      debuffTracks!.map((debuffs) =>
        debuffs.flatMap((ts) => {
          const starts = ts.flatMap((t) =>
            t.closes.includes(at) ||
            t.consumes.includes(at) ||
            (removable && ((effect.immunity !== true && !closeTakesEffect(t.starts, at)) || t.opportunities !== null))
              ? []
              : activeAt(t, at).map((it) => it.start),
          );
          return starts.length === 0 ? [] : [{ tracks: ts, firstStart: Math.min(...starts) }];
        }),
      );
    const pick = effect.target === 'debuffedRandom' ? effect.pick : undefined;
    const { chosen } = pickRemoveDebuff(heldOf(true), effect.count, pick);
    const { guesses } = pickRemoveDebuff(heldOf(false), effect.count, pick);
    // 免疫は、同じフレームに付いた状態も外す（付与が勝たない。C-1833）
    const close = effect.immunity === true ? consumeTrack : closeTrack;
    for (const ts of chosen) for (const track of ts) close(track, at);
    // 免疫は、外さなかった分を味方ごとに持つ（count 個まで。外した分は残らない。C-1639）
    if (effect.immunity === true) {
      slots.forEach((slot, holder) => {
        if (slot === null) return;
        const removed = chosen.filter((ts) => ts[0]!.holder === holder).length;
        const left = immunityAt(holder, at);
        const until = at + (effect.durationFrames ?? Infinity);
        immunities[holder] = {
          count: Math.min(effect.count, left + effect.count - removed),
          until: left > 0 ? Math.max(until, immunities[holder]!.until) : until,
        };
      });
    }
    for (const guess of guesses) {
      removeDebuffGuesses.push({
        frame: at,
        sourceSlotIndex: src.sourceSlotIndex,
        effect: { source: effect.source, effectIndex: effect.effectIndex },
        ...guess,
        ...(effect.immunity === true ? { immunity: true } : {}),
      });
    }
  };
  /**
   * スタック量の増加の発火 1 つ（plan/design-skill-stage3.md 1.1 節）。状態の件の列に、同じフレームの始まりを N 個入れる
   * （スタックの段は始まりの数で上がり、上限と維持は付与のもの）。付いた記録は 1 件。
   * 減少（同 1.5 節）は、件の列に減少（そのフレームに効いている段の上から N 段を次のフレームで切る）を入れる。付いた記録は作らない
   */
  const fireStackChange = (src: StackSource, start: number): void => {
    if (start >= frames) return;
    if (src.effect.decrease === true) {
      // 0 になったら件を閉じる減少（使用回数を使い切った時）
      insertDecrease(src.track, {
        frame: start,
        amount: src.effect.amount,
        ...(src.effect.closesAtZero === true ? { closesAtZero: true as const } : {}),
      });
      return;
    }
    for (let k = 0; k < src.effect.amount; k++) insertStart(src.track, start);
    const record: AppliedRecord = {
      frame: start,
      state: src.effect.state,
      sourceSlotIndex: src.sourceSlotIndex,
      slotIndex: src.sourceSlotIndex,
    };
    applications.push(record);
  };
  /**
   * 状態のスタックコピーへのスタック量▲: 付いている件を、数え元のいまのスタック数（0 なら 1）の件に置き換え、維持を付け直す。
   * 確率の状態の写しは、写しが付いている確率（いまの件の段 1 の scale）を段ごとの確率に掛ける
   */
  const recopyStacks = (track: HeldTrack, from: { state: NamedStateId }, held: HeldItem, start: number): void => {
    const source = track.sourceSlotIndex;
    const levels = chanceLevelsAt(source, from.state, start);
    const count = levels?.filter((p) => p > 0).length ?? stackLevelAt(source, from.state, start);
    replaceStarts(track, start, Math.max(1, count));
    if (levels === undefined) return;
    const on = held.scale ?? 1;
    (track.levelScales ??= new Map()).set(start, [on, ...levels.slice(1).map((p) => on * p)]);
  };
  /**
   * 味方の全部のスタック可能バフへのスタック量▲（plan/design-adjacent-allies.md 2.5 節）。対象の枠の、上限のある状態の付与（敵に付く
   * 状態・スタック量増減効果無効を除く）と上限のある timed（確率のきっかけを除く）の、デバフでない件の列のうち、start に件が付いているものに
   * 始まりを足す（付与と同じに数える）。状態には記録を足す（{ applied } が読む。fireStackChange と同じ）。足す先の件の列は、件の列が
   * 出そろった後の最初の発火で 1 回だけ選ぶ（fireExtend と同じ）。decrease は、上限のあるデバフの件の列から段を減らし、記録は
   * 作らない（plan/design-maids.md 9.2 節）。状態のスタックコピーは、足さずに写し直す（recopyStacks）
   */
  const fireAllStackable = (src: AllStackSource, start: number): void => {
    if (start >= frames) return;
    const enemyState = src.kind === 'enemyState' ? src.effect.state : undefined;
    const decrease = src.kind === 'allies' && src.effect.decrease === true;
    // スタックコピーは、同じ▲で数え元が増える前の数を写すので、先に回す
    src.tracks ??= tracks
      .filter((t) =>
        src.kind === 'enemyState'
          ? t.holder === ENEMY &&
            t.origin.kind === 'timed' &&
            t.origin.grant.state === enemyState &&
            t.origin.grant.stackImmutable !== true
          : src.targets.includes(t.holder) && (decrease ? isStackableDebuffTrack(t) : isStackableBuffTrack(t)),
      )
      .sort((a, b) => Number(stateCopiedBy(a) === undefined) - Number(stateCopiedBy(b) === undefined));
    for (const track of src.tracks) {
      const from = stateCopiedBy(track);
      const on = readItems(track).filter((it) => it.start <= start && start < it.end);
      if (on.length === 0) continue;
      if (decrease) {
        insertDecrease(track, { frame: start, amount: src.effect.amount });
        continue;
      }
      const base = on.find((it) => (it.stack ?? 1) === 1);
      if (from !== undefined && base !== undefined) recopyStacks(track, from, base, start);
      else for (let k = 0; k < src.effect.amount; k++) insertStart(track, start);
      // 敵の状態の記録は作らない（{ applied } が見るのは味方の状態だけ）
      const held = grantedStateOf(track.origin);
      if (held !== undefined && enemyState === undefined) {
        applications.push({
          frame: start,
          state: held,
          sourceSlotIndex: src.sourceSlotIndex,
          slotIndex: track.holder,
        });
      }
    }
  };
  // ---- { applied } の出どころ（付与・延長・解除。見る状態が自分に付いた記録から発火する。plan/design-skill-stage4.md 1.1 節） ----
  type AppliedSource = {
    /** 見る状態（{ applied }）か、見る stat（{ buffApplied }。plan/design-bready.md 2.1 節） */
    watch: { state: NamedStateId } | { stat: BuffStat };
    sourceSlotIndex: number;
    stage: HeldStage;
    /** 最後に発火したフレーム。記録のフレームは呼び出しの順に減らないので、前の呼び出しと同じフレームの 2 回目を落とす */
    last: number;
    /** 発火の条件（selfState だけ。plan/design-mint-prika.md 2.3 節） */
    condition: EffectCondition | undefined;
    /** 同: 条件を満たさない発火を記録する（付与は skipGrant で状態も残す） */
    skip: (frame: number) => void;
    /** casters はそのフレームにきっかけの状態の件を付けた枠（対象 appliedCaster。同 2.4 節） */
    fire: (start: number, casters: readonly number[]) => void;
  };
  const appliedSources: AppliedSource[] = [];
  for (const g of grantSources) {
    const t = g.grant.trigger;
    if (!isRecordTriggered(t)) continue;
    appliedSources.push({
      watch: isResolvedApplied(t) ? { state: t.applied } : { stat: t.buffApplied },
      sourceSlotIndex: g.group.sourceSlotIndex,
      stage: g.stage,
      last: -1,
      condition: g.grant.condition,
      skip: (frame) => skipGrant(g, frame),
      fire: (start, casters) => {
        const before = applications.length;
        fireGrant(g, start, { appliedCasters: casters });
        for (let k = before; k < applications.length; k++) chainedApplications.add(applications[k]!);
      },
    });
  }
  // { applied } の状態の維持の延長（plan/design-mint-prika.md 2.5 節）
  for (const src of extendSources) {
    const t = src.effect.trigger;
    if (!isResolvedApplied(t)) continue;
    appliedSources.push({
      watch: { state: t.applied },
      sourceSlotIndex: src.sourceSlotIndex,
      stage: appliedStageOf(t.applied),
      last: -1,
      condition: src.effect.condition,
      skip: (frame) => skipEffect(src.sourceSlotIndex, src.effect, frame),
      fire: (start) => fireExtend(src, start),
    });
  }
  // { applied } の解除（自分の状態。閉じるのは出来事の解除と同じく fireRemove。plan/design-shiratsuru-proof-clear.md 2.1 節）
  for (const src of removeSources) {
    const t = src.effect.trigger;
    if (!isResolvedApplied(t)) continue;
    appliedSources.push({
      watch: { state: t.applied },
      sourceSlotIndex: src.sourceSlotIndex,
      stage: appliedStageOf(t.applied),
      last: -1,
      condition: src.effect.condition,
      skip: (frame) => skipEffect(src.sourceSlotIndex, src.effect, frame),
      fire: (start) => fireRemove(src, start + 1),
    });
  }
  // { buffApplied } が見る（枠, stat）。聞く出どころの無い▲は記録しない
  const buffListeners = new Set(
    appliedSources.flatMap((a) => ('stat' in a.watch ? [buffKey(a.sourceSlotIndex, a.watch.stat)] : [])),
  );
  /**
   * 付与の中身の▲が枠 holder に付いた記録（{ buffApplied } が読む）。{ applied }・{ buffApplied } のきっかけの効果
   * （文脈に appliedCasters がある）が付けたものは記録しない（連鎖させない）
   */
  function recordBuffUp(
    effect: Parameters<typeof isBuffUp>[0],
    holder: number,
    start: number,
    context: FireContext | undefined,
  ): void {
    if (buffListeners.size === 0 || !isBuffUp(effect) || context?.appliedCasters !== undefined) return;
    if (buffListeners.has(buffKey(holder, effect.stat)))
      buffApplications.push({ frame: start, stat: effect.stat, slotIndex: holder });
  }
  /** まだ dispatchApplied で読んでいない記録の始まり（静的な状態の記録は、戦闘開始時の呼び出しで読む）。フレームの登録の後に進める */
  let appliedFrom = 0;
  let buffFrom = 0;
  const markDispatched = (): void => {
    appliedFrom = applications.length;
    buffFrom = buffApplications.length;
  };
  /**
   * 段 stage の { applied }・{ buffApplied } の出どころを、このフレームに付いた記録（{ applied } の付与の記録を除く）から
   * 発火する。窓は記録のフレームから。同じフレームに 2 つの出どころから付いても 1 回（appliedFrames と同じ）
   */
  const dispatchApplied = (stage: HeldStage): void => {
    if (appliedFrom >= applications.length && buffFrom >= buffApplications.length) return;
    for (const a of appliedSources) {
      if (a.stage !== stage) continue;
      const fires = new Map<number, number[]>();
      if ('stat' in a.watch) {
        // { buffApplied }: 見る stat の▲が自分に付いた記録（付けた枠は問わない。対象 appliedCaster は書けない）
        for (let k = buffFrom; k < buffApplications.length; k++) {
          const r = buffApplications[k]!;
          if (r.stat === a.watch.stat && r.slotIndex === a.sourceSlotIndex) fires.set(r.frame, []);
        }
      } else {
        for (let k = appliedFrom; k < applications.length; k++) {
          const r = applications[k]!;
          if (r.state !== a.watch.state || r.slotIndex !== a.sourceSlotIndex || chainedApplications.has(r)) continue;
          const casters = fires.get(r.frame) ?? [];
          if (!casters.includes(r.sourceSlotIndex)) casters.push(r.sourceSlotIndex);
          fires.set(r.frame, casters);
        }
      }
      if (fires.size === 0) continue;
      for (const frame of [...fires.keys()].sort((x, y) => x - y)) {
        if (frame <= a.last) continue;
        a.last = frame;
        // 条件（自分の状態）は段 1.5 と同じく前のフレームまでに付いた件を見る（plan/design-mint-prika.md 2.3 節）
        if (!holdsAt(a.condition, a.sourceSlotIndex, frame)) {
          a.skip(frame);
          continue;
        }
        a.fire(frame, fires.get(frame)!);
      }
    }
  };
  const recordRanking = (
    frame: number,
    sourceSlotIndex: number,
    e: {
      source: ResolvedEffect['source'];
      effectIndex: number;
      targetCount?: number;
      excludeSelf?: string;
      rankTie?: RankTie;
    },
    attackRank: readonly number[],
    finalAttacks: (number | null)[],
    targets: readonly number[],
  ): void => {
    rankings.push({
      frame,
      sourceSlotIndex,
      effect: { source: e.source, effectIndex: e.effectIndex },
      finalAttacks,
      targets: attackRank.filter((i) => targets.includes(i)),
      // unlessShort で末尾に足した自分は、同値の比べに入れない（順位ではなく足りない分の補い）
      tied: tiedAtCutoff(
        e.excludeSelf === 'unlessShort' ? attackRank.slice(0, -1) : attackRank,
        finalAttacks,
        e.targetCount ?? 1,
      ),
      ...(e.rankTie !== undefined && { rankTie: e.rankTie }),
    });
  };
  return {
    dispatchApplied,
    markDispatched,
    fireExtend,
    fireGrant,
    fireRemove,
    fireRemoveDebuff,
    fireStackChange,
    fireAllStackable,
    pendingRemoveDebuffs,
    pushChanceOpportunity,
    recordRanking,
    skipEffect,
    skipGrant,
  };
}
export type Fire = ReturnType<typeof createFire>;
