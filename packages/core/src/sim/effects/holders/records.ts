// 件の一覧（../holders.ts の createHolderLists）の層 1: 記録の入れ物と件の列の作り方（plan/design-split-first-pass.md 3.3 節・9.2 節）。
// 件の列（tracks）・付いた記録・条件で落とした記録・順位・デバフ解除の読み・回復・強化の列、常時の値（passive）、カウンタの鍵と上限に
// 届いたフレーム、件の列を作る・閉じる・消費する関数。層の作り手が共通に受けるもの（HolderBase）と、前の層が後の層の関数を、作った後に
// 呼ばれた時に読む口（LateReaders）もここに置く。
import type { ChanceOpportunity } from '../chance.ts';
import type { ResolvedShotCountTrigger } from '../../../skills/resolve.ts';
import type { RankingRecord } from '../ranking.ts';
import type { CounterId } from '../../../skills/counters.ts';
import type { NamedStateId } from '../../../skills/states.ts';
import type { StackDecrease } from '../stacks.ts';
import type { FullStackRecord, HealRecord, TriggerTracker } from '../triggers.ts';
import { resolvePassiveStates, type AppliedRecord, type ConditionSkip, type TimelineSlot } from '../timeline.ts';
import type {
  AmplifierSource,
  BuffAppliedRecord,
  HeldItem,
  HeldOrigin,
  HeldStage,
  HeldTrack,
  HolderListsOptions,
  RemoveDebuffGuessRecord,
  StateEndGuessRecord,
} from './types.ts';
import { heldStateOf } from './types.ts';
import { type ClosedItemsMemo, type TrackReads, insertSorted, trackReadsOf } from './items.ts';

/**
 * 前の層が、後の層の関数を、作った後に呼ばれた時に読む口。createHolderLists が後の層を作った後に埋める（埋める前に読むと落ちる）
 */
export type LateReaders = {
  /** 層 6（conditions）: { ended } の発火 */
  endedAt: (holder: number, state: NamedStateId, frame: number) => boolean;
  /** 層 3（sources）: 状態の窓の中の射撃を数えるきっかけ */
  stateWindowFires: (
    trigger: ResolvedShotCountTrigger,
    slotIndex: number,
    state: NamedStateId,
    conditionState?: NamedStateId,
  ) => TriggerTracker;
  /** 層 5（views）: 自分の HP の割合 */
  selfHpRatioAt: (slotIndex: number, frame: number) => number;
  /** 層 5（views）: 自分の HP の割合が閾値以下か */
  selfHpAtMostAt: (slotIndex: number, frame: number, threshold: number) => boolean;
  /** 層 4（read）: 件の列の件 */
  readItems: (track: HeldTrack) => readonly HeldItem[];
  /** 層 4（read）: 件の列のうち、そのフレームに効いている件 */
  activeAt: (track: HeldTrack, frame: number) => HeldItem[];
  /** 層 5（views）: 枠のその状態の、フレームのスタックの段の最大（{ stateStacks } の発火） */
  stackLevelAt: (holder: number, state: NamedStateId, frame: number) => number;
};

/** 層の作り手が共通に受けるもの */
export type HolderBase = { slots: readonly TimelineSlot[]; options: HolderListsOptions };

/** 後の層を読む層（fires・sources）が受ける口 */
export type WithLate = { late: LateReaders };

/** 件の列の入力（書き手のほかは読むだけの型。HeldTrack） */
type Writable<T> = T extends readonly (infer U)[] ? U[] : T;
type TrackInputs = {
  -readonly [
    K in keyof Pick<HeldTrack, 'starts' | 'closes' | 'consumes' | 'decreases' | 'extensions' | 'opportunities'>
  ]: Writable<HeldTrack[K]>;
};
const inputsOf = (track: HeldTrack): TrackInputs => track as unknown as TrackInputs;

/** 記録の入れ物と、件の列を作る・閉じる・消費する関数 */
export function createRecords({ options, slots }: HolderBase) {
  const { frames, logs } = options;
  const passive = resolvePassiveStates(slots);
  const tracks: HeldTrack[] = [];
  const applications: AppliedRecord[] = [];
  const buffApplications: BuffAppliedRecord[] = [];
  const conditionSkips: ConditionSkip[] = [];
  const rankings: RankingRecord[] = [];
  const removeDebuffGuesses: RemoveDebuffGuessRecord[] = [];
  const stateEndGuesses: StateEndGuessRecord[] = [];
  const heals: HealRecord[] = [];
  const fullStacks: FullStackRecord[] = [];
  const amplifiers: AmplifierSource[] = [];
  /**
   * 件の列ごとの、件を作る関数が読む入力（trackReadsOf）と、件を作った時の入力の長さ（始まり・機会・射撃・使用武器の変更の終わり・
   * リロードの込め終わり・フルバーストの窓・閉じるフレーム・消費のフレーム・減少・上限を上げる状態の件の列の入力。読まない入力は 0。
   * updateLengths）
   */
  // version: 前に readItems で読んだ時の件の列の入力の版。volatile: 版によらず件が作り直されうるか（while と、件の列の外で
  // 書かれる入力（射撃の列など）を読む件の列と、上限が上がる件の列）。builds: 件を作り直した回数。closed: 区切る状態の件の続き（closedStateItems）
  const itemsSeen = new Map<
    HeldTrack,
    {
      reads: TrackReads;
      lengths: number[];
      verified: number[];
      version: number;
      volatile: boolean;
      builds: number;
      closed: ClosedItemsMemo;
    }
  >();
  /**
   * 件の列の入力の版: 下の書き手が入力（始まり・機会・閉じるフレーム・消費のフレーム・減少・延長）を書くたびに 1 つ進む。
   * readItems と使い回し（createSpanMemo）が、版が同じなら入力の長さの見比べを省く（plan/design-normal-candidates-speed.md 3.1 節）
   */
  let version = 0;
  const inputVersion = (): number => version;
  const bumpVersion = (track: HeldTrack): void => {
    version++;
    options.quiet?.changed(track.holder, track, heldStateOf(track.origin));
  };
  /** 件の列に始まりを入れる（昇順。同じフレームは後ろ） */
  const insertStart = (track: HeldTrack, frame: number): void => {
    bumpVersion(track);
    insertSorted(inputsOf(track).starts, frame);
    options.quiet?.itemStarts(frame, heldStateOf(track.origin));
  };
  /** 件の列の閉じるフレームを入れる（同じフレームも入れる。closeTrack は重ねない） */
  const insertClose = (track: HeldTrack, frame: number): void => {
    bumpVersion(track);
    insertSorted(inputsOf(track).closes, frame);
  };
  /** 件の列の消費のフレームを入れる（consumeTrack は重ねない） */
  const insertConsume = (track: HeldTrack, frame: number): void => {
    bumpVersion(track);
    insertSorted(inputsOf(track).consumes, frame);
  };
  /** スタック量の減少を入れる（フレームの昇順。同じフレームは後ろ） */
  const insertDecrease = (track: HeldTrack, decrease: StackDecrease): void => {
    bumpVersion(track);
    const decreases = inputsOf(track).decreases;
    let i = decreases.length;
    while (i > 0 && decreases[i - 1]!.frame > decrease.frame) i--;
    decreases.splice(i, 0, decrease);
  };
  /** 状態の維持の延長を足す（発火のフレームの順に呼ぶ） */
  const pushExtension = (track: HeldTrack, extension: { frame: number; frames: number }): void => {
    bumpVersion(track);
    (inputsOf(track).extensions ??= []).push(extension);
  };
  /** 確率のきっかけの機会を足す（出どころで共有する列。発のフレームの順に呼ぶ） */
  const pushOpportunity = (track: HeldTrack, opportunity: ChanceOpportunity): void => {
    bumpVersion(track);
    inputsOf(track).opportunities!.push(opportunity);
  };
  /**
   * 発動者の最大HP 基準（scaling casterMaxHp）の中身を、持ち主
   * holder の比率（X × 発動者のバフ前の最大HP ÷ 持ち主のバフ前の最大HP）の ratio に直す
   * （plan/design-hp-ratio-readers.md 9 節の論点 8）。HP の割合・最終最大HP・表示は比率をそのまま読む
   */
  const holderScaledOrigin = (origin: HeldOrigin, sourceSlotIndex: number, holder: number): HeldOrigin => {
    if (origin.kind !== 'timed' || !origin.contents.some((c) => c.scaling === 'casterMaxHp')) return origin;
    const caster = slots[sourceSlotIndex]?.casterMaxHp;
    const own = slots[holder]?.casterMaxHp;
    if (caster === undefined || own === undefined)
      throw new RangeError(`slot ${holder}: casterMaxHp needs the base max HP of the caster and the holder`);
    return {
      ...origin,
      contents: origin.contents.map((c) =>
        c.scaling === 'casterMaxHp' ? { ...c, scaling: 'ratio', value: (c.value * caster) / own } : c,
      ),
    };
  };
  const newTrack = (
    holder: number,
    sourceSlotIndex: number,
    origin: HeldOrigin,
    stage: HeldStage,
    opportunities: readonly ChanceOpportunity[] | null = null,
  ): HeldTrack => {
    const track: HeldTrack = {
      holder,
      sourceSlotIndex,
      casterBaseAttack: slots[sourceSlotIndex]?.casterBaseAttack ?? 0,
      casterMaxHp: slots[sourceSlotIndex]?.casterMaxHp,
      origin: holderScaledOrigin(origin, sourceSlotIndex, holder),
      stage,
      starts: [],
      closes: [],
      consumes: [],
      decreases: [],
      opportunities,
      items: [],
    };
    tracks.push(track);
    // verified はテスト用（verifyItems）: 確かめた時の入力の長さ（件を作る関数が読まない入力も含む）
    const reads = trackReadsOf(origin);
    // TrackReads の入力は、どれも件の列の外（射手・バーストの制御・HP の割合）で書かれる
    const volatile = origin.kind === 'while' || Object.values(reads).includes(true);
    itemsSeen.set(track, {
      reads,
      lengths: new Array<number>(12).fill(-1),
      verified: [],
      version: -1,
      volatile,
      builds: 0,
      closed: {},
    });
    return track;
  };
  const counterKey = (slotIndex: number, counter: CounterId): string => `${slotIndex}:${counter}`;
  /** 件の列を frame で閉じる（同じフレームは 1 つ。戦闘の後は閉じない）。効果解除（fireRemove）とカウンタの 0（registerCounters） */
  const closeTrack = (track: HeldTrack, frame: number): void => {
    if (frame < frames && !track.closes.includes(frame)) insertClose(track, frame);
  };
  /** 件の列を frame で消費する（同じフレームに始まった件も次のフレームで切る。フルスタックの消費・デバフ効果免疫と、{ applied } の付与の切り替え） */
  const consumeTrack = (track: HeldTrack, frame: number): void => {
    if (frame < frames && !track.consumes.includes(frame)) insertConsume(track, frame);
  };
  /** 枠のカウンタが上限に届いたフレームの次のフレーム（{ counterFull } の発火。届くたびに書き替える） */
  const counterFullAt = new Map<string, number>();
  /** 枠のカウンタが増えたフレームの次のフレーム（{ counterUp } の発火。戦闘開始時の増減は入れない。plan/design-guillotine-ws.md 2.2 節） */
  const counterUpAt = new Map<string, Set<number>>();
  /** 枠のカウンタの { counterUp } が、フレーム frame に発火するか */
  const counterUpFiresAt = (slotIndex: number, counter: CounterId, frame: number): boolean =>
    counterUpAt.get(counterKey(slotIndex, counter))?.has(frame) === true;
  return {
    amplifiers,
    applications,
    buffApplications,
    closeTrack,
    conditionSkips,
    consumeTrack,
    counterFullAt,
    counterKey,
    counterUpAt,
    counterUpFiresAt,
    frames,
    fullStacks,
    heals,
    insertClose,
    insertDecrease,
    insertStart,
    inputVersion,
    itemsSeen,
    logs,
    newTrack,
    passive,
    pushExtension,
    pushOpportunity,
    rankings,
    removeDebuffGuesses,
    stateEndGuesses,
    tracks,
  };
}
export type Records = ReturnType<typeof createRecords>;
