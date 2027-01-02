// 静かなフレームの早送り（kernel.ts。plan/design-wasm-sim.md 3.5・10 節）が止まるフレームを決めるために、1 パス目の仕組みが知らせる口。
// フレームで何かをする仕組みは、次のどれかを必ず知らせる: 止まるフレーム（stopAt・stopBefore）・射撃の回数（count）・件の変化（changed）・
// 件の境目（watchItemEdges）・早送りできないこと（unsupported）。知らせが抜けると、そのフレームを飛ばして値がずれる。
// 抜けは __tests__/quietFrames.isolated.test.ts（全キャラで、早送りのある・なしを比べる）で見つける。
import { statesMatching, type NamedStateId } from '../../../skills/states.ts';
import type { ShotCountKind } from '../../../skills/types.ts';
import type { FirstPassResult } from '../firstPass.ts';
import {
  ALLY_HITS,
  COUNT_TEAM_AMMO,
  COUNT_TEAM_SHOTS,
  GAUGES,
  MARK_AFTER,
  MARK_BEFORE,
  MARKS,
  MAX_COUNTS,
  MAX_FRAMES,
  SLOTS,
} from './kernel.ts';

/** kernel.ts の countWeight の kind の並び */
const COUNT_KINDS: readonly ShotCountKind[] = [
  'normalShot',
  'normalHit',
  'coreHit',
  'nonCoreHit',
  'critHit',
  'critPelletHit',
  'fullChargeShot',
  'lastShot',
  'lastShotOnce',
  'pelletHit',
  'weaponChangeShot',
  'partialChargeShot',
];

/** 射撃の回数を数える追い手 1 つ */
export type QuietCount = {
  slotIndex: number;
  kind: number;
  /** 追い手が持つ数。早送りの前に読み、後に書く */
  cell: { n: number };
  /** フレーム f からの早送りの間の数え方: 発火の間隔・発火しない（Infinity）・数えない（'off'）・数える発があれば止まる（'stop'） */
  rule: (f: number) => number | 'off' | 'stop';
};

/** 味方のゲージを足す枠（firstPass/gaugeEffects/landing.ts の allyAdders） */
export type QuietAlly = {
  adders: {
    slotIndex: number;
    before: number;
    after: number;
    whileState: NamedStateId | null;
    landing: number | null;
  }[];
  receives: readonly boolean[];
  /** 足したゲージの記録 */
  gauges: FirstPassResult['allyGauges'];
};

/** 1 パス目 1 回分の見張りを作る（予約の表を空にする）。早送りできない長さの戦闘なら null */
export function createQuietWatch(frames: number, slotCount: number) {
  if (frames > MAX_FRAMES || slotCount > SLOTS) return null;
  GAUGES.fill(0);
  MARKS.fill(0);
  ALLY_HITS.fill(0);
  let supported = true;
  const inputTracks = new Set<object>();
  const readsOthers = new Array<boolean>(SLOTS).fill(false);
  const seenItems = new Map<object, readonly { start: number; end: number }[]>();
  const versions = new Array<number>(SLOTS).fill(0);
  const mark = (f: number, kind: number): void => {
    if (f >= 0 && f < frames && MARKS[f]! < kind) MARKS[f] = kind;
  };
  let allEdges = false;
  const edgeStates = new Set<NamedStateId>();
  const watchesEdgesOf = (state: NamedStateId | undefined): boolean =>
    allEdges || (state !== undefined && edgeStates.has(state));
  const watch = {
    /** フレームに予約したゲージと、フレーム × SLOTS + 枠 に着くゲージの回数（どちらも早送りと共有する） */
    gauges: GAUGES,
    allyHits: ALLY_HITS,
    counts: [] as QuietCount[],
    ally: null as QuietAlly | null,
    /** 枠の入力の版（読む件の列が変わった回数。読む件がほかの件の列・HP の割合・カウンタで変わる枠は、全部の変わった回数も足す） */
    versionOf: (slotIndex: number): number => versions[slotIndex]! + (readsOthers[slotIndex] ? watch.changes : 0),
    /** 直前に読んだ値が変わらない終わりのうち、いちばん早いもの（読む前に Infinity に戻す） */
    until: Infinity,
    /** 直前に読んだ値が、射撃の列で変わりうる持ち主（枠の番号のビット。読む前に 0 に戻す） */
    shotReaders: 0,
    /** 枠の入力を組んでいる間か（shotReaders を書く間） */
    building: false,
    isSupported: (): boolean => supported,
    /** 早送りの核が知らない仕組みがある（when が真のとき）。1 つでもあれば、この回は早送りしない */
    unsupported: (when: boolean): void => {
      if (when) supported = false;
    },
    /** フレーム f で、射手の後の手順を通す */
    stopAt: (f: number): void => mark(f, MARK_AFTER),
    /** フレーム f は、射手の前の手順から通す */
    stopBefore: (f: number): void => mark(f, MARK_BEFORE),
    /**
     * 件の変わったフレーム・次のフレーム・終わりで何かが起きる仕組みがある（when が真のとき）。以後に読む件の境目と、件の変わった次の
     * フレームで止まる。見る件が状態 state のものだけなら state を渡す（ほかの件では止まらない）
     */
    watchItemEdges: (when: boolean, state?: NamedStateId): void => {
      if (!when) return;
      if (state === undefined) allEdges = true;
      else for (const s of statesMatching(state)) edgeStates.add(s);
      watch.itemEdges = true;
    },
    /** 境目で止まる件があるか */
    itemEdges: false,
    /** フレーム f に、状態 state（無名なら undefined）の件の始まりを入れた */
    itemStarts: (f: number, state: NamedStateId | undefined): void => {
      if (!watchesEdgesOf(state)) return;
      mark(f, MARK_AFTER);
      mark(f + 1, MARK_AFTER);
    },
    /** 状態 state の件の列 key の件を読んだ（itemEdges のときだけ呼ぶ） */
    readItems: (
      key: object,
      items: readonly { start: number; end: number }[],
      state: NamedStateId | undefined,
    ): void => {
      if (!watchesEdgesOf(state) || seenItems.get(key) === items) return;
      seenItems.set(key, items);
      for (const it of items) {
        mark(it.start, MARK_AFTER);
        mark(it.start + 1, MARK_AFTER);
        mark(it.end, MARK_AFTER);
      }
    },
    /** 件の入力・カウンタ・HP の割合の区間が変わった回数 */
    changes: 0,
    /** そのうち、境目で止まる件に効きうるもの */
    edgeChanges: 0,
    /** 件の列の外の、件を決める値（カウンタ・HP の割合の区間・見る状態の終わり・味方に配る while の件が見る射撃の記録）が変わった */
    changedOutside: (): void => {
      watch.changes += 1;
      watch.edgeChanges += 1;
    },
    /** 状態 state の件の列 track の入力が変わった */
    changed: (holder: number, track: object, state: NamedStateId | undefined): void => {
      watch.changes += 1;
      if (watchesEdgesOf(state)) watch.edgeChanges += 1;
      if (inputTracks.has(track)) versions[holder]! += 1;
    },
    /** 枠 slotIndex の入力（実効値・当たりなど）が件の列 track を読む。others は、その件がほかの件の列・HP の割合・カウンタで変わるか */
    slotReads: (slotIndex: number, track: object, others: boolean): void => {
      inputTracks.add(track);
      if (others) readsOthers[slotIndex] = true;
    },
    /** 射撃の回数 count を数える追い手。数は cell.n */
    count: (slotIndex: number, count: ShotCountKind, cell: { n: number }, rule: QuietCount['rule']): void => {
      const kind = COUNT_KINDS.indexOf(count);
      const team = count === 'teamAmmo' ? COUNT_TEAM_AMMO : count === 'teamHit' ? COUNT_TEAM_SHOTS : null;
      if ((kind < 0 && team === null) || watch.counts.length >= MAX_COUNTS) watch.unsupported(true);
      else watch.counts.push({ slotIndex: team ?? slotIndex, kind: Math.max(kind, 0), cell, rule });
    },
    /** 自分の状態 state の間だけ数える回数。状態の間は発で止まる（数は今の計算の追い手が数える） */
    countInState: (slotIndex: number, count: ShotCountKind, state: NamedStateId): void => {
      watch.watchItemEdges(true, state);
      watch.count(slotIndex, count === 'teamHit' ? 'teamHit' : 'normalShot', { n: 0 }, (f) =>
        watch.stateHeldAt(slotIndex, state, f) || watch.stateHeldAt(slotIndex, state, f - 1) ? 'stop' : 'off',
      );
    },
    /** 件の一覧と射手の読み口（どちらも追い手の後に作るので、frames.ts が入れる） */
    stateHeldAt: (_slotIndex: number, _state: NamedStateId, _f: number): boolean => true,
    holdsChangedWeapon: (_slotIndex: number): boolean => true,
  };
  return watch;
}

export type QuietWatch = NonNullable<ReturnType<typeof createQuietWatch>>;
