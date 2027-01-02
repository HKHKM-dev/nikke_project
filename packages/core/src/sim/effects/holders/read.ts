// 件の一覧の層 4: 件の読み（plan/design-split-first-pass.md 3.3 節・9.2 節）。件の列の件を、読む入力が伸びたときだけ作り直して返す（readItems）。
// 最大スタック数▲で上がる上限、while の件、カウンタの while の件もここで作る。件の列に書く問い合わせ（吸収回復の窓・フルスタックの
// 消費）と、使用武器の変更の窓の読みも返す。
import type { ShotLog } from '../../frame/shots.ts';
import {
  resolveMaxStacksUps,
  type ResolvedInstantEffect,
  type ResolvedWhileEffect,
  type ResolvedCounterWhileEffect,
  isCounterWhileEffect,
  isHpWhileEffect,
} from '../../../skills/resolve.ts';
import type { MaxStacksAt } from '../stacks.ts';
import { statesMatching } from '../../../skills/states.ts';
import type { FullStackEvent } from '../triggers.ts';
import {
  ENEMY,
  type HeldItem,
  type HeldTrack,
  type HolderLists,
  counterEffectiveFrom,
  grantedStateOf,
  heldStateOf,
  unnamedEffectOf,
} from './types.ts';
import { ALL_READS, type TrackReads, buildTrackItems, maxStacksOf, setLength, whileItems } from './items.ts';
import type { HolderBase, Records } from './records.ts';
import type { Fires } from './fires.ts';
import type { Sources } from './sources.ts';
import { liveItemsAt } from '../liveItems.ts';

/** 件の列の件を読む（読む入力が伸びたときだけ作り直す） */
export function createRead({
  consumeTrack,
  consuming,
  counterRecords,
  frames,
  fullStacks,
  healKey,
  healTracks,
  heals,
  hpWhileStates,
  inputVersion,
  insertStart,
  itemsSeen,
  logs,
  options,
  slots,
  stateTracks,
  tracks,
}: HolderBase & Records & Fires & Sources) {
  // ---- 状態の中身の最大スタック数▲（plan/design-skill-stage14.md 2.7 節。論点 5） ----
  // 上限が上がる件の列（持ち主のその状態の、スタックする件の列）→ 上げる状態の件の列（同じ持ち主に、中身を持つ定義の枠が付けたもの）と量
  const capRaisers = new Map<HeldTrack, { base: number; raisers: { track: HeldTrack; amount: number }[] }>();
  slots.forEach((slot, sourceSlotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const up of resolveMaxStacksUps(slot.definition, slot.character, slot.levels)) {
      for (const raiser of tracks) {
        if (raiser.sourceSlotIndex !== sourceSlotIndex || grantedStateOf(raiser.origin) !== up.whileState) continue;
        for (const target of tracks) {
          if (target.holder !== raiser.holder || grantedStateOf(target.origin) !== up.state) continue;
          const base = maxStacksOf(target.origin);
          if (base === undefined) continue;
          const entry = capRaisers.get(target) ?? { base, raisers: [] };
          entry.raisers.push({ track: raiser, amount: up.amount });
          capRaisers.set(target, entry);
        }
      }
    }
  });
  // 上がる件の列は、件を作る時に上げる件の列の件を読む。上げる件の列は版によらず作り直されうる（外の入力・ほかの上がる件の列）ので、
  // 上がる件の列は版で見比べを省かない
  for (const target of capRaisers.keys()) itemsSeen.get(target)!.volatile = true;
  // 上げる件の列をたどって同じ件の列に戻る（互いに上限を上げる）と、件を作る順が決まらず、読みが終わらないので止める
  const visiting = new Set<HeldTrack>();
  const visited = new Set<HeldTrack>();
  const visitRaisers = (track: HeldTrack): void => {
    if (visited.has(track)) return;
    if (visiting.has(track)) throw new RangeError(`maxStacksUp raises in a cycle: track ${tracks.indexOf(track)}`);
    visiting.add(track);
    for (const r of capRaisers.get(track)?.raisers ?? []) visitRaisers(r.track);
    visiting.delete(track);
    visited.add(track);
  };
  for (const target of capRaisers.keys()) visitRaisers(target);
  /**
   * 件の列の、始まりのフレームごとの上限（上げる状態の件がそのフレームに付いていれば量を足す。上げる状態のスタック数によらず 1 回）。
   * 上げる件の列が無ければ undefined（付与の上限のまま）。上げる件の列の件は、件を作る直前に 1 回だけ読む（作り直されれば updateLengths
   * が作り直させる）
   */
  const maxStacksAtOf = (track: HeldTrack): MaxStacksAt | undefined => {
    const entry = capRaisers.get(track);
    if (entry === undefined) return undefined;
    const raisers = entry.raisers.map((r) => ({ items: readItems(r.track), amount: r.amount }));
    return (frame) => {
      let cap = entry.base;
      for (const r of raisers) if (r.items.some((it) => it.start <= frame && frame < it.end)) cap += r.amount;
      return cap;
    };
  };
  // ---- 件を作る ----
  /**
   * 件の列の、件を作る関数が読む入力（reads）の長さを lengths に書き、前に書いた長さと違えば true（読まない入力は 0）。
   * 毎フレーム読まれるので、配列を作らずに比べる（plan/design-first-pass-perf.md 3.1 節）
   */
  const updateLengths = (
    track: HeldTrack,
    log: ShotLog | null | undefined,
    reads: TrackReads,
    lengths: number[],
  ): boolean => {
    let changed = setLength(lengths, 0, track.starts.length);
    changed = setLength(lengths, 1, track.opportunities?.length ?? 0) || changed;
    changed = setLength(lengths, 2, reads.shots ? (log?.frames.length ?? 0) : 0) || changed;
    changed = setLength(lengths, 3, reads.weaponChangeEnds ? (log?.weaponChangeEnds?.length ?? 0) : 0) || changed;
    changed = setLength(lengths, 4, reads.reloadEnds ? (log?.reloadEnds?.length ?? 0) : 0) || changed;
    changed = setLength(lengths, 5, reads.fullBurstWindows ? options.fullBurstWindows().length : 0) || changed;
    changed = setLength(lengths, 6, track.closes.length) || changed;
    changed = setLength(lengths, 7, track.consumes.length) || changed;
    changed = setLength(lengths, 8, track.decreases.length) || changed;
    changed = setLength(lengths, 10, reads.untilEnds ? (track.untilEnds?.length ?? 0) : 0) || changed;
    changed = setLength(lengths, 11, track.extensions?.length ?? 0) || changed;
    // 上限を上げる状態の件の列を読み、件を作り直した回数を足す（回数は増えるだけなので、どれかが作り直されれば和が変わる）
    const raisers = capRaisers.get(track)?.raisers;
    if (raisers === undefined) return changed;
    let raised = 0;
    for (const r of raisers) {
      readItems(r.track);
      raised += itemsSeen.get(r.track)!.builds;
    }
    return setLength(lengths, 9, raised) || changed;
  };
  /**
   * 件の列の件（件を作る関数が読む入力が変わったときだけ作り直す）。外の入力を読まない件の列は、件の列の入力の版（inputVersion）が
   * 前に読んだ時と同じなら、入力の長さを見比べずに前の件を返す（plan/design-normal-candidates-speed.md 3.1 節）
   */
  const { quiet } = options;
  const readItems = (track: HeldTrack): readonly HeldItem[] => {
    const items = builtItems(track);
    if (quiet && quiet.itemEdges) quiet.readItems(track, items, heldStateOf(track.origin));
    if (quiet && quiet.building && itemsSeen.get(track)!.reads.shots)
      quiet.shotReaders |= 1 << Math.max(0, track.holder);
    return items;
  };
  const builtItems = (track: HeldTrack): readonly HeldItem[] => {
    // while の件は、出どころの枠の状態の件から作る（入力の長さでなく、元の件が作り直されたかで見る）
    if (track.origin.kind === 'while') {
      const effect = track.origin.effect;
      // 出どころ × 閾値の区間の件（updateHpAtLeast）をそのまま使う（plan/design-hp-ratio-readers.md 2.1 節）
      if (isHpWhileEffect(effect)) return (track.items = hpWhileStates.get(track)!.items);
      return isCounterWhileEffect(effect) ? readCounterWhileItems(track, effect) : readWhileItems(track, effect);
    }
    const log = track.holder === ENEMY ? null : logs[track.holder];
    const seen = itemsSeen.get(track)!;
    const version = inputVersion();
    const fresh = seen.version === version && !seen.volatile;
    seen.version = version;
    if (fresh && options.verifyItems !== true) return track.items;
    const { reads, lengths, verified } = seen;
    if (!fresh && updateLengths(track, log, reads, lengths)) {
      track.items = buildTrackItems(track, log, options.fullBurstWindows(), frames, maxStacksAtOf(track), seen.closed);
      seen.builds++;
    }
    if (options.verifyItems === true) {
      // 返す件が、いまの入力から覚えを使わずに作り直した件と同じか（入力のどれも変わっていなければ確かめ直さない）。
      // 作り直した直後も確かめる（区切る状態の件の続き（closedStateItems の覚え）から作った件を比べる）
      if (
        updateLengths(track, log, ALL_READS, verified) &&
        JSON.stringify(track.items) !==
          JSON.stringify(buildTrackItems(track, log, options.fullBurstWindows(), frames, maxStacksAtOf(track)))
      )
        throw new Error(`stale items: track ${tracks.indexOf(track)}`);
    }
    return track.items;
  };
  const activeAt = (track: HeldTrack, frame: number): HeldItem[] => liveItemsAt(readItems(track), frame);
  /**
   * while の件の列が見る、出どころの枠のその状態（家族の根なら家族のどれか）の
   * 段 1 の件の列（出どころは問わない。条件の selfState が見るものと同じ。plan/design-skill-stage9.md 1.3 節）。
   * 段 1.5（条件つきの付与）の状態の件の列も見る（V-0702。
   * クエンシー：エスケープクイーンの S1 の「ルート探索 2 段階フルスタック状態の時のみ」。2 段階の付与は 1 段階のフルスタックの条件つき）。件の列は
   * 条件の selfState と同じ stateTracks から引く。段 1.5 の件も付いたフレームから効かせる（while は stat を出すだけで状態を付けないので連鎖しない）
   */
  const whileOwn = new Map<HeldTrack, HeldTrack[]>();
  /** while の件を作った時の、元の状態の件（件の列ごとの items。作り直すと別の配列になる） */
  const whileSeen = new Map<HeldTrack, readonly (readonly HeldItem[])[]>();
  const readWhileItems = (track: HeldTrack, effect: ResolvedWhileEffect): readonly HeldItem[] => {
    let own = whileOwn.get(track);
    if (own === undefined) {
      const family = statesMatching(effect.whileState);
      own = family.flatMap((s) => stateTracks[track.sourceSlotIndex]?.get(s) ?? []);
      whileOwn.set(track, own);
    }
    const deps = own.map((t) => readItems(t));
    const seen = whileSeen.get(track);
    if (seen !== undefined && seen.length === deps.length && seen.every((d, i) => d === deps[i])) return track.items;
    whileSeen.set(track, deps);
    track.items = whileItems(
      own.map((t, i) => ({ origin: t.origin, items: deps[i]!, chance: t.opportunities !== null })),
      effect.whileStacks,
    );
    return track.items;
  };
  /**
   * カウンタの while の件（plan/design-skill-stage11.md 2.4 節）。出どころの枠のそのカウンタが atLeast 以上の間。
   * 記録の値はそのフレームのすべての判定の後に足したものなので、効くのは次のフレームから（戦闘開始時の増減はフレーム 0 から）。
   * カウンタの記録が増えた時だけ作り直す
   */
  const counterWhileSeen = new Map<HeldTrack, number>();
  const readCounterWhileItems = (track: HeldTrack, effect: ResolvedCounterWhileEffect): readonly HeldItem[] => {
    if (counterWhileSeen.get(track) === counterRecords.length) return track.items;
    counterWhileSeen.set(track, counterRecords.length);
    const { counter, atLeast } = effect.whileCounter;
    const items: HeldItem[] = [];
    let open: number | null = null;
    for (const r of counterRecords) {
      if (r.slotIndex !== track.sourceSlotIndex || r.counter !== counter) continue;
      const from = counterEffectiveFrom(r);
      if (r.value >= atLeast) open ??= from;
      else if (open !== null) {
        if (open < from) items.push({ start: open, end: Math.min(from, frames) });
        open = null;
      }
    }
    if (open !== null && open < frames) items.push({ start: open, end: frames });
    track.items = items;
    return track.items;
  };
  /** 回復の記録と吸収回復の件（量で追う回復の HP も足す問い合わせは sim/effects/holders/hpViews.ts の applyHeal） */
  const recordHeal = (
    effect: ResolvedInstantEffect,
    sourceSlotIndex: number,
    holder: number,
    frame: number,
  ): boolean => {
    const track = healTracks.get(healKey(sourceSlotIndex, effect))?.[holder] ?? null;
    if (track === null) throw new Error(`no heal track for ${effect.source.skill}[${effect.effectIndex}] on ${holder}`);
    const opens = effect.durationFrames === undefined || activeAt(track, frame).length === 0;
    if (frame < frames) insertStart(track, frame);
    if (opens) heals.push({ frame, sourceSlotIndex, slotIndex: holder });
    return opens;
  };
  const openWeaponChange: HolderLists['openWeaponChange'] = (holder, weaponId, end) => {
    for (const track of tracks) {
      const o = track.origin;
      if (track.holder !== holder || o.kind !== 'timed') continue;
      if (o.grant.durationUntil !== 'ammoSpent' || unnamedEffectOf(o)?.weapon?.id !== weaponId) continue;
      const last = readItems(track).at(-1);
      if (last === undefined || last.start >= end || last.end < end) continue;
      return true;
    }
    return false;
  };
  // 毎フレーム読むので、消費する状態の持ち主の件の列は前もって引く（件の列は出どころの準備で作り終わる。plan/design-first-pass-perf.md 3.1 節）
  const consumingTracks = consuming.map(({ holder, state }) => ({
    holder,
    state,
    own: tracks.filter((t) => t.holder === holder && grantedStateOf(t.origin) === state),
  }));
  /** 消費のある件の列の、フルスタックの件の始まり（件の配列が変わったら作り直す。plan/design-normal-candidates-speed.md 3.2 節） */
  const fullStartsOf = new Map<HeldTrack, { items: readonly HeldItem[]; starts: Set<number> }>();
  for (const { state } of consumingTracks) options.quiet?.watchItemEdges(true, state);
  const consumeFullStacks: HolderLists['consumeFullStacks'] = (frame) => {
    const out: FullStackEvent[] = [];
    for (const { holder, state, own } of consumingTracks) {
      const full = own.some((t) => {
        const max = maxStacksOf(t.origin);
        if (max === undefined) return false;
        const items = readItems(t);
        let c = fullStartsOf.get(t);
        if (c === undefined || c.items !== items) {
          const starts = new Set<number>();
          for (const it of items) if (it.stack === max) starts.add(it.start);
          fullStartsOf.set(t, (c = { items, starts }));
        }
        return c.starts.has(frame);
      });
      if (!full) continue;
      for (const t of own) consumeTrack(t, frame);
      out.push({ slotIndex: holder, state });
      fullStacks.push({ frame, slotIndex: holder, state });
    }
    return out;
  };
  /** 件の列の入力の版によらず件が作り直されうる件の列（while と、外の入力を読む件の列） */
  const volatileTrack = (track: HeldTrack): boolean => itemsSeen.get(track)!.volatile;
  /** 持ち主の射撃の記録・フルバーストの窓のほかの、件の列の外の入力で件が変わるか（ほかの件の列・HP の割合・カウンタ） */
  const readsOthers = (track: HeldTrack): boolean =>
    track.origin.kind === 'while' || itemsSeen.get(track)!.reads.untilEnds || capRaisers.has(track);
  return { activeAt, consumeFullStacks, openWeaponChange, readItems, readsOthers, recordHeal, volatileTrack };
}
export type Read = ReturnType<typeof createRead>;
