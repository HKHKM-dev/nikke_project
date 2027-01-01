// 持ち主ごとの一覧編（plan/design-holder-effects.md 3 節の段 A の 1）: 件の種類ごとの単体テスト。
// 付き直しの境目・スタック・発数・出来事の終わり・吸収回復の窓・段の見え方（2.5 節の表）・確率のきっかけ・値の小片の並び（論点 5）
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../../__tests__/fixtures.ts';
import type { FullBurstWindow } from '../../burst/schedule.ts';
import type { ShotLog } from '../../frame/shots.ts';
import { gameSecondsToFrames } from '../../../time.ts';
import type { SkillRaw } from '../../../types.ts';
import { dotActiveSpans } from '../../frame/dot.ts';
import {
  ENEMY,
  createHolderLists,
  itemsOf,
  pickRemoveDebuff,
  valuePiecesOf,
  type HeldOrigin,
  type HeldTrack,
  type HolderHistory,
  type HolderListsOptions,
} from '../holders.ts';
import { buildTrackItems, type ClosedItemsMemo } from '../holders/items.ts';
import { createRecords } from '../holders/records.ts';
import { MAX_SKILL_LEVELS, resolveInstant } from '../../../skills/resolve.ts';
import { timerFramesOf, type TimelineSlot } from '../timeline.ts';
import type { FrameEvents, ShotEvent } from '../triggers.ts';
import type {
  RemoveDebuffEffect,
  SkillDefinition,
  SkillEntry,
  StateGrantEffect,
  TimedEffect,
} from '../../../skills/types.ts';

const D10 = gameSecondsToFrames(10);
const D5 = gameSecondsToFrames(5);
const FRAMES = 10 * D10;
const tenLevels = (v: string) => Array.from({ length: 10 }, () => v);
const unsupported: SkillEntry = { support: 'unsupported', effects: [] };
const SHOT: ShotEvent = { lastShot: false, fullCharge: false, hits: 1, coreHits: 0 };

/** skill1 に効果を並べた枠。値: [1] = 50%、[2] = 10 秒、[3] = 5 秒 */
function slotWith(resourceId: number, effects: SkillEntry['effects']): NonNullable<TimelineSlot> {
  const raw: SkillRaw = {
    id: resourceId,
    name: { ja: 'S', en: 'S' },
    description: { ja: '', en: '' },
    values: [tenLevels('50'), tenLevels('10'), tenLevels('5')],
  };
  const blank: SkillRaw = { ...raw, values: [] };
  const character = makeCharacter({}, { resourceId, skills: { skill1: raw, skill2: blank, burst: blank } });
  const definition: SkillDefinition = {
    formatVersion: 1,
    resourceId,
    checkedAt: '2026-10-15',
    skills: { skill1: { support: 'supported', effects }, skill2: unsupported, burst: unsupported },
  };
  return { character, definition, levels: MAX_SKILL_LEVELS, casterBaseAttack: 1000 };
}

function timed(over: Partial<TimedEffect> = {}): TimedEffect {
  return {
    kind: 'timed',
    trigger: 'fullBurstStart',
    target: 'self',
    buffType: 'buff',
    stat: 'attack',
    ref: 1,
    durationRef: 2,
    ...over,
  };
}

function listsOf(slots: TimelineSlot[], over: Partial<HolderListsOptions> = {}) {
  return createHolderLists(slots, {
    frames: FRAMES,
    scheduleModel: 'fixed',
    logs: slots.map(() => null),
    fullBurstWindows: () => [],
    ...over,
  });
}

function events(frame: number, over: Partial<FrameEvents> = {}, slotCount = 1): FrameEvents {
  return {
    frame,
    shots: Array.from({ length: slotCount }, () => null),
    activations: [],
    burstEffects: [],
    fullBurstStart: false,
    fullBurstEnd: false,
    gaugeFull: false,
    fullBurstStartUsers: [],
    fullBurstEndUsers: [],
    healed: Array.from({ length: slotCount }, () => false),
    ...over,
  };
}

/** 持ち主 holder の、効果の番号 effectIndex の timed の件の列 */
function timedTrack(tracks: readonly HeldTrack[], holder: number, effectIndex: number): HeldTrack {
  const track = tracks.find(
    (t) => t.holder === holder && t.origin.kind === 'timed' && t.origin.effect.effectIndex === effectIndex,
  );
  if (track === undefined) throw new Error(`no timed track ${effectIndex} on ${holder}`);
  return track;
}

describe('付き直しの境目（和集合）', () => {
  it('extends the item when the effect fires again exactly at its end (f ≤ end)', () => {
    const lists = listsOf([slotWith(1, [timed()])]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(100 + D10, { fullBurstStart: true }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([{ start: 100, end: 100 + 2 * D10 }]);
  });

  it('opens a new item when the effect fires one frame after its end', () => {
    const lists = listsOf([slotWith(1, [timed()])]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(101 + D10, { fullBurstStart: true }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([
      { start: 100, end: 100 + D10 },
      { start: 101 + D10, end: 101 + 2 * D10 },
    ]);
  });

  it('starts a shot-count trigger on the frame after the shot', () => {
    const lists = listsOf([slotWith(1, [timed({ trigger: { count: 'normalShot', every: 2 } })])]);
    lists.registerBattleStart();
    lists.registerFrame(events(10, { shots: [SHOT] }));
    lists.registerFrame(events(20, { shots: [SHOT] }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([{ start: 21, end: 21 + D10 }]);
  });

  it('starts a battleStart effect at frame 0 before the loop', () => {
    const lists = listsOf([slotWith(1, [timed({ trigger: 'battleStart' })])]);
    lists.registerBattleStart();
    lists.registerFrame(events(0));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([{ start: 0, end: D10 }]);
  });
});

// 件の列の入力の版（plan/design-normal-candidates-speed.md 3.1・4 節）: 入力は書き手（版を進める）だけが書く。
// 書き手を通さずに入力を書くと、版で見比べを省いた読みが古い件を返すので、verifyItems がそれを捕まえる
describe('件の列の入力の版', () => {
  it('書き手を通さずに始まりを足すと、verifyItems の読みで落ちる', () => {
    const lists = listsOf([slotWith(1, [timed()])], { verifyItems: true });
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(101));
    const track = timedTrack(lists.history().tracks, 0, 0);
    (track.starts as number[]).push(500);
    // 版を進める書き込みを挟まずに読む（history は全部の件の列を読む）
    expect(() => lists.history()).toThrow(/stale items/);
  });

  it('書き手で足した始まりは、版を進めて件を作り直す', () => {
    const lists = listsOf([slotWith(1, [timed()])], { verifyItems: true });
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(101));
    lists.registerFrame(events(1000, { fullBurstStart: true }));
    lists.registerFrame(events(1001));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([
      { start: 100, end: 100 + D10 },
      { start: 1000, end: 1000 + D10 },
    ]);
  });

  it('どの書き手も、書くたびに版を 1 つ進める', () => {
    const records = createRecords({
      slots: [],
      options: { frames: FRAMES, scheduleModel: 'fixed', logs: [], fullBurstWindows: () => [] },
    });
    const origin = { kind: 'state', state: 'drunken', grant: {}, contents: [] } as unknown as HeldOrigin;
    const track = records.newTrack(0, 0, origin, 1, []);
    const writes: (() => void)[] = [
      () => records.insertStart(track, 10),
      () => records.insertClose(track, 20),
      () => records.consumeTrack(track, 30),
      () => records.insertDecrease(track, { frame: 40, amount: 1 }),
      () => records.pushExtension(track, { frame: 50, frames: 60 }),
      () => records.pushOpportunity(track, { start: 60, q: 0.5 }),
    ];
    for (const write of writes) {
      const before = records.inputVersion();
      write();
      expect(records.inputVersion()).toBe(before + 1);
    }
    expect([
      track.starts,
      track.closes,
      track.consumes,
      track.decreases,
      track.extensions,
      track.opportunities,
    ]).toEqual([[10], [20], [30], [{ frame: 40, amount: 1 }], [{ frame: 50, frames: 60 }], [{ start: 60, q: 0.5 }]]);
  });

  it('区切る状態の件は、最後の区切りの続きから作っても、全部を作り直した件と同じ', () => {
    const records = createRecords({
      slots: [],
      options: { frames: FRAMES, scheduleModel: 'fixed', logs: [], fullBurstWindows: () => [] },
    });
    const grant = { state: 'drunken', durationFrames: 100, maxStacks: 3 };
    const origin = { kind: 'state', state: 'drunken', grant, contents: [] } as unknown as HeldOrigin;
    const track = records.newTrack(0, 0, origin, 1);
    const memo: ClosedItemsMemo = {};
    const check = () => {
      const items = buildTrackItems(track, null, [], FRAMES, undefined, memo);
      expect(items).toEqual(buildTrackItems(track, null, [], FRAMES));
      return memo.kept;
    };
    for (const f of [10, 20, 30]) records.insertStart(track, f);
    records.consumeTrack(track, 30);
    const first = check();
    // 最後の区切りの後ろに始まりを足すだけなら、覚えた区切りまでの件を使う
    for (const f of [40, 50]) records.insertStart(track, f);
    expect(check()).toBe(first);
    // 閉じるフレームが足されたら、全部を作り直す
    records.closeTrack(track, 45);
    const second = check();
    expect(second).not.toBe(first);
    records.insertStart(track, 70);
    expect(check()).toBe(second);
  });

  /** 区切る状態の件の列 1 本と、続きの覚え。check は覚えを使って作り、覚えを使わずに作った件と同じかを見て、覚えを返す */
  function closedTrack(grant: Record<string, unknown>) {
    const records = createRecords({
      slots: [],
      options: { frames: FRAMES, scheduleModel: 'fixed', logs: [], fullBurstWindows: () => [] },
    });
    const origin = { kind: 'state', state: 'drunken', grant: { state: 'drunken', ...grant }, contents: [] };
    const track = records.newTrack(0, 0, origin as unknown as HeldOrigin, 1);
    const memo: ClosedItemsMemo = {};
    const windows: FullBurstWindow[] = [];
    const check = () => {
      const items = buildTrackItems(track, null, windows, FRAMES, undefined, memo);
      expect(items).toEqual(buildTrackItems(track, null, windows, FRAMES));
      return memo.kept;
    };
    return { records, track, memo, windows, check };
  }

  it('スタックしない件が前の区切りの件につながっても、覚えた件と前に返した件を書き換えない', () => {
    const { records, track, memo, check } = closedTrack({ durationFrames: 100 });
    records.insertStart(track, 10);
    records.closeTrack(track, 50);
    const first = check();
    const before = buildTrackItems(track, null, [], FRAMES, undefined, memo);
    // 閉じた件の終わり（51）から始まる件は、前の件と 1 つになる
    records.insertStart(track, 51);
    expect(check()).toBe(first);
    expect(buildTrackItems(track, null, [], FRAMES, undefined, memo)).toEqual([{ start: 10, end: 151 }]);
    expect(before).toEqual([{ start: 10, end: 51 }]);
    expect(first!.prefix).toEqual([{ start: 10, end: 51 }]);
  });

  it.each([
    [
      '最後の区切りより前に始まりを足す',
      ({ records, track }: ReturnType<typeof closedTrack>) => records.insertStart(track, 25),
    ],
    ['消費を足す', ({ records, track }: ReturnType<typeof closedTrack>) => records.consumeTrack(track, 60)],
    [
      '減少を足す',
      ({ records, track }: ReturnType<typeof closedTrack>) => records.insertDecrease(track, { frame: 45, amount: 1 }),
    ],
    [
      '延長を足す',
      ({ records, track }: ReturnType<typeof closedTrack>) => records.pushExtension(track, { frame: 45, frames: 30 }),
    ],
  ])('区切る状態の件は、%sと、全部を作り直す', (_, change) => {
    const t = closedTrack({ durationFrames: 100, maxStacks: 3 });
    for (const f of [10, 20, 30]) t.records.insertStart(t.track, f);
    t.records.consumeTrack(t.track, 30);
    t.records.insertStart(t.track, 40);
    const first = t.check();
    change(t);
    expect(t.check()).not.toBe(first);
  });

  it('区切る状態の件は、外の入力（フルバーストの窓）が増えると、全部を作り直す', () => {
    const t = closedTrack({ durationFrames: 100, durationUntil: 'fullBurstEnd' });
    t.records.insertStart(t.track, 10);
    t.records.closeTrack(t.track, 50);
    t.records.insertStart(t.track, 60);
    const first = t.check();
    t.windows.push({ start: 30, end: 40, burstUsers: [] });
    expect(t.check()).not.toBe(first);
  });

  it('上限が上がる件の列は、続きの覚えを使わない', () => {
    const t = closedTrack({ durationFrames: 100, maxStacks: 3 });
    for (const f of [10, 20, 30]) t.records.insertStart(t.track, f);
    t.records.consumeTrack(t.track, 30);
    const raised = () => 5;
    expect(buildTrackItems(t.track, null, [], FRAMES, raised, t.memo)).toEqual(
      buildTrackItems(t.track, null, [], FRAMES, raised),
    );
    expect(t.memo.kept).toBeUndefined();
  });

  it('互いに上限を上げる状態は、件の一覧を作る時に落とす', () => {
    const grant = (state: 'drunken' | 'autoFireReady', raises: 'drunken' | 'autoFireReady'): StateGrantEffect => ({
      kind: 'state',
      state,
      trigger: 'fullBurstStart',
      target: 'self',
      buffType: 'buff',
      durationRef: 2,
      maxStacks: 3,
      contents: [{ maxStacksUp: { state: raises, amountRef: 3 } }],
    });
    expect(() =>
      listsOf([slotWith(1, [grant('drunken', 'autoFireReady'), grant('autoFireReady', 'drunken')])]),
    ).toThrow(/maxStacksUp raises in a cycle/);
  });

  it('上限を上げる件の列が版によらず作り直されたら、上がる件の列も作り直す', () => {
    // 上げる状態（フルバーストの終わりまで）は、フルバーストの窓が足されると、版を進めずに件が変わる
    const raiser: StateGrantEffect = {
      kind: 'state',
      state: 'sevenDwarvesFullyActive',
      trigger: 'fullBurstStart',
      target: 'self',
      buffType: 'buff',
      durationUntil: 'fullBurstEnd',
      contents: [{ maxStacksUp: { state: 'autoFireReady', amountRef: 3 } }],
    };
    const raised: StateGrantEffect = {
      kind: 'state',
      state: 'autoFireReady',
      trigger: { count: 'normalShot', every: 1 },
      target: 'self',
      buffType: 'buff',
      durationUntil: 'battleEnd',
      maxStacks: 1,
    };
    const run = (late: boolean) => {
      const windows: FullBurstWindow[] = late ? [] : [{ start: 10, end: 25, burstUsers: [] }];
      const lists = listsOf([slotWith(1, [raiser, raised])], { verifyItems: true, fullBurstWindows: () => windows });
      lists.registerBattleStart();
      lists.registerFrame(events(10, { fullBurstStart: true }));
      for (const f of [20, 30, 40]) lists.registerFrame(events(f, { shots: [SHOT] }));
      windows.splice(0, windows.length, { start: 10, end: 25, burstUsers: [] });
      lists.registerFrame(events(50));
      return lists
        .history()
        .tracks.filter((t) => t.origin.kind === 'state' && t.origin.state === 'autoFireReady')
        .flatMap((t) => t.items);
    };
    expect(run(true)).toEqual(run(false));
  });
});

describe('スタック・発数・出来事の終わり', () => {
  it('raises stacks and refreshes every stack on each fire (STACK_REFRESH all)', () => {
    const lists = listsOf([slotWith(1, [timed({ maxStacks: 2 })])]);
    lists.registerBattleStart();
    for (const f of [100, 200, 300]) lists.registerFrame(events(f, { fullBurstStart: true }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([
      { start: 100, end: 300 + D10, stack: 1 },
      { start: 200, end: 300 + D10, stack: 2 },
    ]);
  });

  it('keeps a shot-count duration until the frame after the holder’s N-th shot', () => {
    const log: ShotLog = { frames: [50, 150, 160, 170, 180], fullCharge: false };
    const lists = listsOf([slotWith(1, [timed({ stat: 'critRate', durationRef: undefined, durationShots: 3 })])], {
      logs: [log],
    });
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([{ start: 100, end: 171 }]);
  });

  it('ends a fullBurstEnd duration at the next full burst end, or at the end of the battle', () => {
    const windows: FullBurstWindow[] = [{ start: 100, end: 100 + D10, burstUsers: [] }];
    const lists = listsOf(
      [slotWith(1, [timed({ stat: 'critRate', durationRef: undefined, durationUntil: 'fullBurstEnd' })])],
      { fullBurstWindows: () => windows },
    );
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(150 + D10, { fullBurstStart: true }));
    expect(timedTrack(lists.history().tracks, 0, 0).items).toEqual([
      { start: 100, end: 100 + D10 },
      { start: 150 + D10, end: FRAMES },
    ]);
  });
});

describe('吸収回復の窓', () => {
  it('opens (heals) only when no window is active, with a strict end (f < end)', () => {
    const slot = slotWith(1, [{ kind: 'heal', trigger: 'fullBurstStart', target: 'self', ref: 1, durationRef: 3 }]);
    const heal = resolveInstant(slot.definition!, slot.character, slot.levels).find((e) => e.kind === 'heal')!;
    const lists = listsOf([slot]);
    lists.registerBattleStart();
    expect(lists.applyHeal(heal, 0, 0, 0, 0)).toBe(true);
    // 窓 [0, D5) の中の付き直しは回復を起こさず、窓を延ばす（[0, 2·D5 − 1)）
    expect(lists.applyHeal(heal, 0, 0, D5 - 1, D5 - 1)).toBe(false);
    // 窓のちょうど終わりのフレームは窓の外
    expect(lists.applyHeal(heal, 0, 0, 2 * D5 - 1, 2 * D5 - 1)).toBe(true);
    expect(lists.history().heals).toEqual([
      { frame: 0, sourceSlotIndex: 0, slotIndex: 0 },
      { frame: 2 * D5 - 1, sourceSlotIndex: 0, slotIndex: 0 },
    ]);
  });
});

describe('吸収回復の窓（効果ごと・対象の枠ごと）', () => {
  it('keeps one window per target, extends it on a refresh, and always heals without a duration', () => {
    const slot = slotWith(1, [
      { kind: 'heal', trigger: 'fullBurstStart', target: 'allies', ref: 1, durationRef: 3 },
      { kind: 'heal', trigger: 'fullBurstStart', target: 'self', ref: 1 },
    ]);
    const [lasting, instant] = resolveInstant(slot.definition!, slot.character, slot.levels).filter(
      (e) => e.kind === 'heal',
    );
    const lists = listsOf([slot, slotWith(2, [])]);
    lists.registerBattleStart();
    expect(lists.applyHeal(lasting!, 0, 0, 10, 10)).toBe(true);
    expect(lists.applyHeal(lasting!, 0, 0, 60, 60)).toBe(false); // 付き直し（窓は 60 + D5 まで延びる）
    expect(lists.applyHeal(lasting!, 0, 0, 59 + D5, 59 + D5)).toBe(false); // 延びた窓の中
    expect(lists.applyHeal(lasting!, 0, 1, 60, 60)).toBe(true); // 対象の枠ごと
    expect(lists.applyHeal(lasting!, 0, 0, 59 + 2 * D5, 59 + 2 * D5)).toBe(true); // 延びた窓が切れた後
    expect(lists.applyHeal(instant!, 0, 0, 61, 61)).toBe(true);
    expect(lists.applyHeal(instant!, 0, 0, 62, 62)).toBe(true);
  });
});

describe('段の見え方（2.5 節の表）', () => {
  // e0: 攻撃力▲（段 1）。e1: 攻撃力の増加状態なら会心率▲（段 1.5）。e2: 会心率の増加状態なら会心ダメージ▲（段 1.5）
  const slot = slotWith(1, [
    timed(),
    timed({ stat: 'critRate', condition: { selfBuffed: 'attack' } }),
    timed({ stat: 'critDamage', condition: { selfBuffed: 'critRate' } }),
  ]);

  it('lets a conditional effect see a stage-1 item that starts on the same frame', () => {
    const lists = listsOf([slot]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    const { tracks } = lists.history();
    expect(timedTrack(tracks, 0, 0).items).toEqual([{ start: 100, end: 100 + D10 }]);
    expect(timedTrack(tracks, 0, 1).items).toEqual([{ start: 100, end: 100 + D10 }]);
  });

  it('stops seeing an item at its end frame (f < end), and does not see another slot’s item', () => {
    const conditional = timed({ trigger: 'fullBurstEnd', stat: 'critRate', condition: { selfBuffed: 'attack' } });
    // 枠 0: 攻撃力▲（フルバースト開始から 10 秒）と、フルバースト終了で攻撃力の増加状態なら会心率▲。枠 1 は同じ条件の効果だけ
    const lists = listsOf([slotWith(1, [timed(), conditional]), slotWith(2, [conditional])]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }, 2));
    lists.registerFrame(events(99 + D10, { fullBurstEnd: true }, 2));
    lists.registerFrame(events(100 + D10, { fullBurstEnd: true }, 2));
    const history = lists.history();
    expect(timedTrack(history.tracks, 0, 1).items).toEqual([{ start: 99 + D10, end: 99 + 2 * D10 }]);
    expect(timedTrack(history.tracks, 1, 0).items).toEqual([]);
    expect(history.conditionSkips.map((s) => [s.frame, s.sourceSlotIndex])).toEqual([
      [99 + D10, 1],
      [100 + D10, 0],
      [100 + D10, 1],
    ]);
  });

  it('counts a passive of the holder as the buffed state', () => {
    const lists = listsOf([
      slotWith(1, [
        { kind: 'passive', target: 'self', stat: 'attack', ref: 1 },
        timed({ stat: 'critRate', condition: { selfBuffed: 'attack' } }),
      ]),
    ]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    const history = lists.history();
    expect(timedTrack(history.tracks, 0, 1).items).toEqual([{ start: 100, end: 100 + D10 }]);
    expect(history.conditionSkips).toEqual([]);
  });

  it('hides a conditional item from another conditional effect (no chaining), even while it is active', () => {
    const lists = listsOf([slot]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(200, { fullBurstStart: true }));
    const history = lists.history();
    expect(timedTrack(history.tracks, 0, 2).items).toEqual([]);
    expect(history.conditionSkips.map((s) => [s.frame, s.effect.effectIndex])).toEqual([
      [100, 2],
      [200, 2],
    ]);
  });
});

describe('確率のきっかけ', () => {
  it('keeps the opportunity from the frame after the shot, with the expected value of the piece', () => {
    const lists = listsOf([slotWith(1, [timed({ trigger: { count: 'normalShot', chance: 50 } })])]);
    lists.registerBattleStart();
    lists.registerFrame(events(10, { shots: [SHOT] }));
    const history = lists.history();
    expect(timedTrack(history.tracks, 0, 0).items).toEqual([{ start: 11, end: 11 + D10, scale: 0.5 }]);
    const [w] = valuePiecesOf(history);
    expect(w).toMatchObject({ start: 11, end: 11 + D10 });
    expect(w!.effect.value).toBeCloseTo(0.25, 12);
  });
});

describe('値の小片の並び（論点 5）', () => {
  it('orders the value pieces in time order, and on the same frame by stage, source slot and definition order', () => {
    const slots = [
      slotWith(1, [
        timed({ trigger: 'fullBurstEnd', stat: 'critDamage' }),
        timed({ stat: 'critRate', condition: { selfBuffed: 'attack' } }),
        timed(),
      ]),
      slotWith(2, [timed({ stat: 'chargeDamage' })]),
    ];
    const lists = listsOf(slots);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }, 2));
    lists.registerFrame(events(300, { fullBurstEnd: true }, 2));
    const order = valuePiecesOf(lists.history()).map((w) => [w.start, w.sourceSlotIndex, w.effect.effectIndex]);
    // 100: 段 1（枠 0 の効果 2、枠 1 の効果 0）→ 段 1.5（枠 0 の効果 1）。300: 枠 0 の効果 0
    expect(order).toEqual([
      [100, 0, 2],
      [100, 1, 0],
      [100, 0, 1],
      [300, 0, 0],
    ]);
  });
});

describe('敵の件（段 C。plan/design-holder-effects.md 2.8 節）', () => {
  it('keeps an enemy debuff as one enemy item and copies its value pieces to every ally', () => {
    const slots = [slotWith(1, [timed({ stat: 'damageTaken', target: 'allies' })]), slotWith(2, []), null];
    const lists = listsOf(slots);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }, 3));
    const history = lists.history();
    expect(itemsOf(history, { stat: 'damageTaken' }).map((i) => [i.holder, i.start, i.end])).toEqual([
      [ENEMY, 100, 100 + D10],
    ]);
    const written = valuePiecesOf(history).filter((w) => w.effect.stat === 'damageTaken');
    expect(written.map((w) => [w.slotIndex, w.start, w.end])).toEqual([
      [0, 100, 100 + D10],
      [1, 100, 100 + D10],
    ]);
  });

  it('keeps the enemy state of a dot from its first fire to its last tick', () => {
    const slot = slotWith(1, [
      {
        kind: 'dot',
        trigger: 'fullBurstStart',
        ref: 1,
        intervalSeconds: 1,
        durationRef: 3,
        firstTick: 'afterInterval',
        state: 'hacked',
      },
    ]);
    const lists = listsOf([slot]);
    lists.registerBattleStart();
    lists.registerFrame(events(100, { fullBurstStart: true }));
    lists.registerFrame(events(150, { fullBurstStart: true }));
    const items = itemsOf(lists.history(), { holder: ENEMY, state: 'hacked' });
    expect(items.map((i) => [i.start, i.end])).toEqual(
      dotActiveSpans([100, 150], 1, 5, 'afterInterval').map((sp) => [sp.start, sp.end]),
    );
    expect(items).toHaveLength(1);
  });
});

// 課題 2-59（plan/design-debuff-removal.md 2.2 節）: デバフ解除。遅れ（delayFrames）のある解除は効くフレームで対象を選び、外すフレームちょうどの
// 付与は付与が勝ち（removeState と同じ規則。実機の根拠なし）、選び方を確かめていない所は決め打ちを記録する
describe('デバフ解除（removeDebuff）', () => {
  const TIMER = { everySeconds: 10 };
  const T = timerFramesOf(TIMER, FRAMES)[0]!;
  const DELAY = 50;
  const AT = T + DELAY;
  /** ほろ酔い（デバフの印）を fullBurstStart で 10 秒・最大 3 スタック */
  const drunken = (over: Partial<StateGrantEffect> = {}): StateGrantEffect => ({
    kind: 'state',
    state: 'drunken',
    trigger: 'fullBurstStart',
    target: 'self',
    buffType: 'debuff',
    durationRef: 2,
    maxStacks: 3,
    ...over,
  });
  const removal = (over: Partial<RemoveDebuffEffect> = {}): RemoveDebuffEffect => ({
    kind: 'removeDebuff',
    trigger: TIMER,
    target: 'allies',
    count: 1,
    delayFrames: DELAY,
    ...over,
  });
  /** debuffedRandom の 1 機 */
  const randomOne = () => removal({ target: 'debuffedRandom', targetCount: 1 });
  /** 毎フレームを回す（予約した解除は、ループがそのフレームに来た時に効く）。byFrame はフレームごとの出来事 */
  function runEvents(slots: TimelineSlot[], byFrame: Record<number, Partial<FrameEvents>>): HolderHistory {
    const lists = listsOf(slots);
    lists.registerBattleStart();
    for (let f = 0; f <= AT + 10; f++) lists.registerFrame(events(f, byFrame[f] ?? {}, slots.length));
    return lists.history();
  }
  /** grants のフレームが fullBurstStart */
  const run = (slots: TimelineSlot[], grants: readonly number[]): HolderHistory =>
    runEvents(slots, Object.fromEntries(grants.map((f) => [f, { fullBurstStart: true }])));
  const drunkenOf = (history: HolderHistory, holder: number) =>
    history.tracks
      .filter((t) => t.holder === holder && t.origin.kind === 'state' && t.origin.state === 'drunken')
      .flatMap((t) => t.items);

  it('removes a state applied during the delay, choosing the targets on the frame the removal lands', () => {
    const history = run([slotWith(1, [drunken(), removal()])], [T + 10]);
    expect(drunkenOf(history, 0)).toEqual([{ start: T + 10, end: AT + 1, stack: 1 }]);
  });

  it('keeps every stack when a grant lands on the removal frame (the grant wins, like removeState)', () => {
    const history = run([slotWith(1, [drunken(), removal()])], [T - 100, AT]);
    expect(drunkenOf(history, 0)).toEqual([
      { start: T - 100, end: AT + D10, stack: 1 },
      { start: AT, end: AT + D10, stack: 2 },
    ]);
    expect(history.removeDebuffGuesses).toEqual([]);
  });

  it('picks the first slots and records the guess when more allies are debuffed than the random N', () => {
    const history = run(
      [
        slotWith(1, [drunken({ target: 'allies' }), removal({ target: 'debuffedRandom', targetCount: 2 })]),
        slotWith(2, []),
        slotWith(3, []),
      ],
      [T - 100],
    );
    expect(drunkenOf(history, 0).at(-1)!.end).toBe(AT + 1);
    expect(drunkenOf(history, 1).at(-1)!.end).toBe(AT + 1);
    expect(drunkenOf(history, 2).at(-1)!.end).toBe(T - 100 + D10);
    expect(history.removeDebuffGuesses).toEqual([
      expect.objectContaining({ frame: AT, sourceSlotIndex: 0, guess: 'targets', limit: 2 }),
    ]);
  });

  it('records no guess when the debuffed allies are N or fewer', () => {
    const history = run(
      [slotWith(1, [drunken(), removal({ target: 'debuffedRandom', targetCount: 2 })]), slotWith(2, [])],
      [T - 100],
    );
    expect(drunkenOf(history, 0).at(-1)!.end).toBe(AT + 1);
    expect(history.removeDebuffGuesses).toEqual([]);
  });

  // 課題 2-64（plan/design-debuff-removal-timed.md 2.1〜2.4 節）: 味方に付く timed の▼
  const ammoDown = (over: Partial<TimedEffect> = {}) =>
    timed({ stat: 'maxAmmo', buffType: 'debuff', decrease: true, ...over });
  const timedOf = (history: HolderHistory, holder: number, stat: string) =>
    history.tracks
      .filter((t) => t.holder === holder && t.origin.kind === 'timed' && t.origin.effect.stat === stat)
      .flatMap((t) => t.items);

  it('removes a timed decrease on an ally and keeps the buffs (C-1038)', () => {
    const history = run([slotWith(1, [ammoDown(), timed({ stat: 'reloadSpeed' }), removal()])], [T - 100]);
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([{ start: T - 100, end: AT + 1 }]);
    expect(timedOf(history, 0, 'reloadSpeed')).toEqual([{ start: T - 100, end: T - 100 + D10 }]);
    expect(history.removeDebuffGuesses).toEqual([]);
  });

  it('removes every stack of a stacking decrease as one debuff', () => {
    const history = run([slotWith(1, [ammoDown({ maxStacks: 3 }), removal()])], [T - 100, T - 50]);
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([
      { start: T - 100, end: AT + 1, stack: 1 },
      { start: T - 50, end: AT + 1, stack: 2 },
    ]);
  });

  it('keeps a decrease applied on the removal frame (the grant wins)', () => {
    const history = run([slotWith(1, [ammoDown(), removal()])], [T - 100, AT]);
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([{ start: T - 100, end: AT + D10 }]);
  });

  // 外れない件で枠を使わない（plan/design-debuff-removal.md 2.2 節）: 効くフレームに付いた件の列（付与が勝つ）と、同じフレームに別の解除が
  // 閉じた件の列は、外す候補にしない。選び方の注記は、付いているデバフ全部で決める（ゲームはそこから選ぶ）

  it('does not spend the random N on an ally whose state is applied on the removal frame', () => {
    const history = runEvents(
      [slotWith(1, [drunken()]), slotWith(2, [drunken({ trigger: 'fullBurstEnd' }), randomOne()])],
      { [T - 100]: { fullBurstEnd: true }, [AT]: { fullBurstStart: true } },
    );
    expect(drunkenOf(history, 1)).toEqual([{ start: T - 100, end: AT + 1, stack: 1 }]);
    expect(drunkenOf(history, 0)).toEqual([{ start: AT, end: AT + D10, stack: 1 }]);
    expect(history.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'targets', limit: 1 })]);
  });

  it('does not spend the random N on an ally whose decrease is applied on the removal frame', () => {
    const history = runEvents(
      [slotWith(1, [ammoDown()]), slotWith(2, [ammoDown({ trigger: 'fullBurstEnd' }), randomOne()])],
      { [T - 100]: { fullBurstEnd: true }, [AT]: { fullBurstStart: true } },
    );
    expect(timedOf(history, 1, 'maxAmmo')).toEqual([{ start: T - 100, end: AT + 1 }]);
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([{ start: AT, end: AT + D10 }]);
    expect(history.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'targets', limit: 1 })]);
  });

  it('does not spend the random N on an ally whose stacks rise on the removal frame after the removal step', () => {
    // スタック量の増加は、段 1 の中で解除より後に登録する。解除はこのフレームのすべての段の付与の後に対象を選ぶ
    const raise: SkillEntry['effects'][number] = {
      kind: 'stackChange',
      state: 'drunken',
      trigger: 'fullBurstStart',
      target: 'self',
      amount: 1,
    };
    const history = runEvents(
      [
        slotWith(1, [drunken({ trigger: 'fullBurstEnd' }), raise]),
        slotWith(2, [drunken({ trigger: 'fullBurstEnd' }), randomOne()]),
      ],
      { [T - 100]: { fullBurstEnd: true }, [AT]: { fullBurstStart: true } },
    );
    expect(drunkenOf(history, 1)).toEqual([{ start: T - 100, end: AT + 1, stack: 1 }]);
    // 枠 1 は外れず、増えた段で付き直す
    expect(drunkenOf(history, 0)).toEqual([
      { start: T - 100, end: AT + D10, stack: 1 },
      { start: AT, end: AT + D10, stack: 2 },
    ]);
    expect(history.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'targets', limit: 1 })]);
  });

  it('removes another debuff when the earliest one is applied again on the removal frame', () => {
    const history = runEvents([slotWith(1, [ammoDown(), drunken({ trigger: 'fullBurstEnd' }), removal()])], {
      [T - 200]: { fullBurstStart: true },
      [T - 100]: { fullBurstEnd: true },
      [AT]: { fullBurstStart: true },
    });
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([{ start: T - 200, end: AT + D10 }]);
    expect(drunkenOf(history, 0)).toEqual([{ start: T - 100, end: AT + 1, stack: 1 }]);
    expect(history.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'states', limit: 1 })]);
  });

  it('does not pick a debuff another removal closed on the same frame', () => {
    const history = runEvents([slotWith(1, [drunken(), ammoDown({ trigger: 'fullBurstEnd' }), removal(), removal()])], {
      [T - 100]: { fullBurstStart: true },
      [T - 50]: { fullBurstEnd: true },
    });
    expect(drunkenOf(history, 0)).toEqual([{ start: T - 100, end: AT + 1, stack: 1 }]);
    expect(timedOf(history, 0, 'maxAmmo')).toEqual([{ start: T - 50, end: AT + 1 }]);
    // 1 つ目の解除は、2 個のうち付いたのが早いほろ酔いを選ぶ（選び方の決め打ち）。2 つ目は残った▼だけ
    expect(history.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'states', limit: 1 })]);
  });

  it('counts an ally with a decrease as debuffed for the random N, and picks the earliest of a state and a decrease', () => {
    const history = run(
      [slotWith(1, [drunken(), randomOne()]), slotWith(2, [ammoDown({ trigger: 'burstUse' })])],
      [T - 100],
    );
    // 枠 2 の▼は付いていない（burstUse が来ない）ので、デバフのかかった味方は枠 1 だけ
    expect(drunkenOf(history, 0).at(-1)!.end).toBe(AT + 1);
    expect(history.removeDebuffGuesses).toEqual([]);

    // ▼だけが付いた枠 2 も対象に選ばれる
    const downOnly = run([slotWith(1, [randomOne()]), slotWith(2, [ammoDown()])], [T - 100]);
    expect(timedOf(downOnly, 1, 'maxAmmo')).toEqual([{ start: T - 100, end: AT + 1 }]);
    expect(downOnly.removeDebuffGuesses).toEqual([]);

    const both = run([slotWith(1, [ammoDown({ trigger: { everySeconds: 1 } }), drunken(), removal()])], [T - 100]);
    // ▼は戦闘の始めから 1 秒ごとに付き直していて始まりが早いので、▼を外し（次の発火で付き直す）、ほろ酔いは残る
    expect(timedOf(both, 0, 'maxAmmo').some((it) => it.end === AT + 1)).toBe(true);
    expect(drunkenOf(both, 0).at(-1)!.end).toBe(T - 100 + D10);
    expect(both.removeDebuffGuesses).toEqual([expect.objectContaining({ frame: AT, guess: 'states', limit: 1 })]);
  });

  // 印の付いた状態はいまほろ酔いだけなので、状態が count 個より多い味方は選び方の関数で確かめる
  it('removes the earliest states and records the guess when an ally has more than count states', () => {
    const held = [
      [],
      [
        { tracks: 'late', firstStart: 20 },
        { tracks: 'early', firstStart: 10 },
      ],
      [{ tracks: 'x', firstStart: 5 }],
    ];
    expect(pickRemoveDebuff(held, 1, undefined)).toEqual({
      chosen: ['early', 'x'],
      guesses: [{ guess: 'states', limit: 1 }],
    });
    expect(pickRemoveDebuff(held, 2, 1)).toEqual({
      chosen: ['early', 'late'],
      guesses: [{ guess: 'targets', limit: 1 }],
    });
    expect(pickRemoveDebuff(held, 2, undefined)).toEqual({ chosen: ['early', 'late', 'x'], guesses: [] });
  });
});
