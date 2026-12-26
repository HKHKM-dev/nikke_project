// Stage 6: 持続バフのタイムライン。plan/design-stage6.md 6.1 節の表を固定する。
// 持ち主ごとの一覧編（plan/design-holder-effects.md 段 B）: 1 パス目（固定サイクル）から作り、効果の始まりと終わりは件で確かめる。
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../__tests__/fixtures.ts';
import { FIXED_BURST_CYCLE, isFullBurstFrame, planFixedCycle } from '../../burst/fixedCycle.ts';
import { slotsByStep } from '../../burst/schedule.ts';
import { MAX_SKILL_LEVELS, isTimedItem, type ItemEffect } from '../resolve.ts';

/** 件を持つ効果のトリガー（名前の付いた状態の中身はトリガーを持たない） */
const triggerOf = (e: ItemEffect) => (isTimedItem(e) ? e.trigger : undefined);
import {
  buildSegments,
  groupTimeline,
  segmentIndexAt,
  slotKeyOf,
  type SegmentPiece,
  triggerFrames,
  type BuffTimeline,
  type SlotBuffState,
  type TimelineSegment,
  type TimelineSlot,
} from '../timeline.ts';
import { ZERO_BUFFS } from '../buffs.ts';
import { firstPassTimeline } from '../../__tests__/firstPassTimeline.ts';
import { itemsOf, valuePiecesOf } from '../holders.ts';
import type { BuffTrigger, SkillDefinition, SkillEntry, TimedEffect } from '../types.ts';
import type { BurstStep, SkillRaw } from '../../types.ts';
import { framesToGameSeconds, gameSecondsToFrames } from '../../time.ts';

// Stage 21-B: 180 秒 = 10,588f。固定サイクルは通常 10 秒 = H（588f）+ フルバースト 10 秒、1 サイクル C（1,176f）
const FRAMES = gameSecondsToFrames(180);
const H = FIXED_BURST_CYCLE.normalFrames;
const C = FIXED_BURST_CYCLE.cycleFrames;
const NINE = [0, 1, 2, 3, 4, 5, 6, 7, 8];
const tenLevels = (v: string) => Array.from({ length: 10 }, () => v);
const unsupported: SkillEntry = { support: 'unsupported', effects: [] };

/** values: [1] = 比率 %、[2] = 維持秒数 */
function timedSlot(
  resourceId: number,
  burstStep: BurstStep,
  effects: TimedEffect[],
  ratioPercent = '50',
  durationSeconds = '10',
  slotKey: 'skill1' | 'burst' = 'burst',
): TimelineSlot {
  const raw: SkillRaw = {
    id: resourceId,
    name: { ja: 'S', en: 'S' },
    description: { ja: '', en: '' },
    values: [tenLevels(ratioPercent), tenLevels(durationSeconds)],
  };
  const blank: SkillRaw = { ...raw, values: [] };
  const character = makeCharacter(
    {},
    {
      resourceId,
      burstStep,
      skills: {
        skill1: slotKey === 'skill1' ? raw : blank,
        skill2: blank,
        burst: slotKey === 'burst' ? raw : blank,
      },
    },
  );
  const entry: SkillEntry = { support: 'supported', effects };
  const definition: SkillDefinition = {
    formatVersion: 1,
    resourceId,
    checkedAt: '2026-09-22',
    skills: {
      skill1: slotKey === 'skill1' ? entry : unsupported,
      skill2: unsupported,
      burst: slotKey === 'burst' ? entry : unsupported,
    },
  };
  return { character, definition, levels: MAX_SKILL_LEVELS, casterBaseAttack: 1000 };
}

function timed(trigger: BuffTrigger, over: Partial<TimedEffect> = {}): TimedEffect {
  return { kind: 'timed', trigger, target: 'self', stat: 'attack', ref: 1, durationRef: 2, ...over };
}

const schedule = planFixedCycle([{ burstStep: 'Step3' }, { burstStep: 'Step1' }], FRAMES);

/** 1 パス目から作る（固定サイクル。burst が false ならバーストなし） */
function run(slots: TimelineSlot[], frames = FRAMES, burst = true) {
  return firstPassTimeline(slots, { frames, burst, burstModel: 'fixed' });
}

/** timed の件の [start, end] */
const spans = (slots: TimelineSlot[], frames = FRAMES, burst = true) =>
  itemsOf(run(slots, frames, burst).first.history, { kind: 'timed' }).map((i) => [i.start, i.end]);

describe('triggerFrames', () => {
  it('fires battleStart once, fullBurstStart on every activation and fullBurstEnd on every closed window', () => {
    expect(triggerFrames('battleStart', schedule, 0, FRAMES)).toEqual([0]);
    expect(triggerFrames('fullBurstStart', schedule, 0, FRAMES)).toEqual(NINE.map((k) => H + k * C));
    // 9 回目のフルバースト窓は 9C = 10,584f で閉じ、戦闘の終わり（10,588f）より前なので 9 回とも fullBurstEnd が発火する
    expect(triggerFrames('fullBurstEnd', schedule, 0, FRAMES)).toEqual(NINE.map((k) => (k + 1) * C));
    // 窓が戦闘の終わりで切れるときは発火しない
    expect(triggerFrames('fullBurstEnd', planFixedCycle([{ burstStep: 'Step3' }], 9 * C), 0, 9 * C)).toHaveLength(8);
  });

  it('fires burstUse only for the slot assigned to a step', () => {
    expect(slotsByStep(schedule)).toEqual({ Step1: [1], Step2: [], Step3: [0] });
    expect(triggerFrames('burstUse', schedule, 0, FRAMES)).toHaveLength(9);
    expect(triggerFrames('burstUse', schedule, 1, FRAMES)).toHaveLength(9);
    // 同じ段階の 2 体目・空枠は割当がないので発火しない
    const crowded = planFixedCycle([{ burstStep: 'Step3' }, { burstStep: 'Step3' }, null], FRAMES);
    expect(slotsByStep(crowded).Step3).toEqual([0]);
    expect(triggerFrames('burstUse', crowded, 1, FRAMES)).toEqual([]);
    expect(triggerFrames('burstUse', crowded, 2, FRAMES)).toEqual([]);
  });

  it('fills an empty step with an AllStep slot and gives it that step’s frames', () => {
    const all = planFixedCycle([{ burstStep: 'AllStep' }, { burstStep: 'Step3' }], FRAMES);
    expect(slotsByStep(all)).toEqual({ Step1: [0], Step2: [], Step3: [1] });
    expect(triggerFrames('burstUse', all, 0, FRAMES)).toHaveLength(9);
  });

  it('fires nothing but battleStart without a burst schedule', () => {
    for (const trigger of ['burstUse', 'fullBurstStart', 'fullBurstEnd'] as const) {
      expect(triggerFrames(trigger, null, 0, FRAMES)).toEqual([]);
    }
    expect(triggerFrames('battleStart', null, 0, FRAMES)).toEqual([0]);
    expect(triggerFrames('battleStart', null, 0, 0)).toEqual([]);
  });
});

describe('件（1 パス目の履歴）', () => {
  it('merges a re-fired item instead of stacking it (refresh, not stack)', () => {
    // 持続 20 秒（= サイクル長）を 20 秒ごとに発火 → 1 回目の発動から最後まで途切れない 1 件
    const { first } = run([timedSlot(1, 'Step3', [timed('burstUse')], '50', '20')]);
    const items = itemsOf(first.history, { kind: 'timed' });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ holder: 0, sourceSlotIndex: 0, start: H, end: FRAMES });
    // 持続 30 秒でも同じ（重ねない）
    expect(spans([timedSlot(1, 'Step3', [timed('burstUse')], '50', '30')])).toEqual([[H, FRAMES]]);
    // 持続 10 秒なら 9 件に分かれる
    const short = spans([timedSlot(1, 'Step3', [timed('burstUse')])]);
    expect(short).toHaveLength(9);
    expect(short[0]).toEqual([H, C]);
  });

  it('clips the last item at the battle end', () => {
    // fullBurstEnd の 15 秒の件: 最後は 9C（10,584f）に付き、戦闘の終わり（10,588f）で切れる
    const slots = [timedSlot(1, 'Step3', [timed('fullBurstEnd')], '50', '15')];
    const items = spans(slots);
    expect(items.at(-1)).toEqual([9 * C, FRAMES]);
    expect(items.at(-2)).toEqual([8 * C, 8 * C + gameSecondsToFrames(15)]);
    expect(spans(slots, 10000).at(-1)).toEqual([8 * C, 10000]);
  });

  it('gives an allies item to every filled slot and a self item only to the caster', () => {
    const holders = (effects: TimedEffect[]) =>
      new Set(
        itemsOf(run([timedSlot(1, 'Step3', effects), timedSlot(2, 'Step1', []), null]).first.history, {
          kind: 'timed',
        }).map((i) => i.holder),
      );
    expect(holders([timed('burstUse', { target: 'allies' })])).toEqual(new Set([0, 1]));
    expect(holders([timed('burstUse')])).toEqual(new Set([0]));
  });

  it('drops a zero-duration effect entirely', () => {
    const { first, timeline: t } = run([
      timedSlot(1, 'Step3', [timed('burstUse', { durationRef: undefined, durationSeconds: 0 })]),
    ]);
    expect(itemsOf(first.history, { kind: 'timed' })).toEqual([]);
    expect(t.segments.every((s) => s.slots[0]?.timedEffects.length === 0)).toBe(true);
  });
});

describe('区間', () => {
  const t = run([timedSlot(1, 'Step3', [timed('burstUse')])]).timeline;

  it('covers [0, frames) with no gaps or overlaps', () => {
    expect(t.segments[0]?.start).toBe(0);
    expect(t.segments.at(-1)?.end).toBe(FRAMES);
    for (let i = 0; i < t.segments.length; i++) {
      const seg = t.segments[i]!;
      expect(seg.start).toBeLessThan(seg.end);
      if (i > 0) expect(seg.start).toBe(t.segments[i - 1]!.end);
    }
    expect(t.segments.reduce((a, s) => a + (s.end - s.start), 0)).toBe(FRAMES);
  });

  it('agrees with isFullBurstFrame on every frame of every segment', () => {
    for (const seg of t.segments) {
      for (const f of [seg.start, seg.end - 1, Math.floor((seg.start + seg.end) / 2)]) {
        expect(isFullBurstFrame(f), `frame ${f}`).toBe(seg.fullBurst);
      }
    }
  });

  it('splits 180 s into 19 segments for a 10 s burstUse buff (buff item == full burst window)', () => {
    // バフの件 [H, C) がフルバースト窓と一致するので、境界は H と C の 2 つ/サイクル。9 サイクルの後に 4f の通常区間が残る
    expect(t.segments).toHaveLength(19);
    expect(t.segments.at(-1)).toMatchObject({ start: 9 * C, end: FRAMES, fullBurst: false });
    expect(t.segments.map((s) => s.fullBurst).slice(0, 4)).toEqual([false, true, false, true]);
    expect(t.segments[0]?.slots[0]?.timedEffects).toEqual([]);
    expect(t.segments[1]?.slots[0]?.timedEffects).toHaveLength(1);
    expect(t.segments[1]?.slots[0]?.buffs.attackRatio).toBeCloseTo(0.5, 12);
  });

  it('adds boundaries for a 15 s battleStart buff that does not line up with the cycle', () => {
    const q = run([timedSlot(1, 'Step3', [timed('battleStart')], '50', '15')]).timeline;
    // 境界に 15 秒（バフ切れ）が増える
    expect(q.segments.map((s) => s.start).slice(0, 4)).toEqual([0, H, gameSecondsToFrames(15), C]);
    expect(q.segments[0]?.slots[0]?.buffs.attackRatio).toBeCloseTo(0.5, 12);
    expect(q.segments[1]?.slots[0]?.buffs.attackRatio).toBeCloseTo(0.5, 12);
    expect(q.segments[2]?.slots[0]?.buffs.attackRatio).toBe(0);
  });

  it('uses the caster’s pre-buff attack for casterAttack, like Stage 4', () => {
    const caster = timedSlot(1, 'Step3', [timed('burstUse', { target: 'allies', scaling: 'casterAttack' })], '10');
    const t2 = run([caster, timedSlot(2, 'Step1', [])]).timeline;
    const buffed = t2.segments.find((s) => (s.slots[1]?.timedEffects.length ?? 0) > 0);
    expect(buffed?.slots[1]?.buffs.attackFlat).toBeCloseTo(100, 10); // 1000 × 0.10
    expect(buffed?.slots[1]?.buffs.attackRatio).toBe(0);
  });

  it('has a single segment without a schedule and without timed effects', () => {
    const plain = run([timedSlot(1, 'Step3', [])], FRAMES, false).timeline;
    expect(plain.segments).toHaveLength(1);
    expect(plain.segments[0]).toMatchObject({ start: 0, end: FRAMES, fullBurst: false });
  });

  it('keeps only battleStart when there is no burst schedule', () => {
    const slots = [timedSlot(1, 'Step3', [timed('battleStart'), timed('burstUse')], '50', '15')];
    const { first, timeline: t2 } = run(slots, FRAMES, false);
    const q = gameSecondsToFrames(15);
    expect(itemsOf(first.history, { kind: 'timed' }).map((i) => [i.start, i.end])).toEqual([[0, q]]);
    expect(t2.segments.map((s) => [s.start, s.end])).toEqual([
      [0, q],
      [q, FRAMES],
    ]);
  });
});

describe('groupTimeline', () => {
  it('collapses the 19 segments of a 10 s burstUse buff into 2 buff states', () => {
    const groups = groupTimeline(run([timedSlot(1, 'Step3', [timed('burstUse')])]).timeline, 0);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.fullBurst)).toEqual([false, true]);
    // 通常 9 × 588 + 4 = 5,296f、フルバースト 9 × 588 = 5,292f（ゲーム内の秒）
    expect(groups[0]!.seconds).toBeCloseTo(framesToGameSeconds(9 * H + 4), 9);
    expect(groups[1]!.seconds).toBeCloseTo(framesToGameSeconds(9 * H), 9);
    expect(groups.map((g) => g.segments.length)).toEqual([10, 9]);
    expect(groups.reduce((a, g) => a + g.seconds, 0)).toBeCloseTo(framesToGameSeconds(FRAMES), 9);
  });

  it('degenerates to 2 groups with no timed effects (Stage 5 shape)', () => {
    const groups = groupTimeline(run([timedSlot(1, 'Step3', [])]).timeline, 0);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.seconds).toBeCloseTo(framesToGameSeconds(9 * H + 4), 9);
    expect(groups[1]!.seconds).toBeCloseTo(framesToGameSeconds(9 * H), 9);
  });

  it('keeps 3 groups for a 15 s battleStart buff (buffed normal / buffed FB / plain)', () => {
    const groups = groupTimeline(run([timedSlot(1, 'Step3', [timed('battleStart')], '50', '15')]).timeline, 0);
    // [0,H) バフあり通常、[H,15 秒) バフあり FB、[15 秒,C) バフなし FB、[C,C+H) バフなし通常 …
    expect(groups).toHaveLength(4);
    expect(groups.map((g) => [g.fullBurst, g.state.buffs.attackRatio !== 0])).toEqual([
      [false, true],
      [true, true],
      [true, false],
      [false, false],
    ]);
    expect(groups.reduce((a, g) => a + g.seconds, 0)).toBeCloseTo(framesToGameSeconds(FRAMES), 9);
  });

  it('rounds the numeric part of the key so floating-point noise does not split a state', () => {
    // 同じ +50% を「1 件で 50%」と「2 件で 30% + 20%」で組む。加算経路が違うので最下位ビットがずれうる
    const one = run([timedSlot(1, 'Step3', [timed('battleStart')], '50', '0180')]).timeline;
    const twoSlot = timedSlot(2, 'Step3', [timed('battleStart'), timed('battleStart', { ref: 3 })], '30', '0180')!;
    const two = run([
      {
        ...twoSlot,
        character: {
          ...twoSlot.character,
          skills: {
            ...twoSlot.character.skills,
            burst: {
              ...twoSlot.character.skills.burst,
              values: [tenLevels('30'), tenLevels('0180'), tenLevels('20')],
            },
          },
        },
      },
    ]).timeline;
    expect(two.segments[0]?.slots[0]?.buffs.attackRatio).toBeCloseTo(0.5, 12);
    // 鍵の数値部分（FB フラグ + BuffTotals の 6 桁）は 0.5 と 0.30000000000000004 + 0.2 で同じになる
    const numeric = (key: string | null | undefined): string => (key ?? '').split('|').slice(0, 7).join('|');
    expect(numeric(slotKeyOf(two, two.segments[0]!, 0))).toBe(numeric(slotKeyOf(one, one.segments[0]!, 0)));
    // 意味のある差（0.001）は別の鍵になる
    const other = run([timedSlot(3, 'Step3', [timed('battleStart')], '50.1', '0180')]).timeline;
    expect(numeric(slotKeyOf(other, other.segments[0]!, 0))).not.toBe(numeric(slotKeyOf(one, one.segments[0]!, 0)));
  });

  it('keeps two effects with equal totals but different sources in separate groups', () => {
    // クイーン（真）と同じ形: battleStart と fullBurstEnd がどちらも +50%。合計は同じでも出どころが違うので別グループ
    const slots = [timedSlot(4, 'Step3', [timed('battleStart'), timed('fullBurstEnd')], '50', '15')];
    const groups = groupTimeline(run(slots).timeline, 0);
    const first = groups[0]!;
    expect(first.state.timedEffects.map(triggerOf)).toEqual(['battleStart']);
    expect(groups.some((g) => g.state.timedEffects.some((e) => triggerOf(e) === 'fullBurstEnd'))).toBe(true);
    // どのグループも「効いている効果」が 1 通りに決まる
    for (const g of groups) {
      const ids = g.state.timedEffects.map((e) => `${triggerOf(e)}`).join(',');
      for (const seg of g.segments) {
        expect(seg.slots[0]!.timedEffects.map((e) => `${triggerOf(e)}`).join(',')).toBe(ids);
      }
    }
  });
});

describe('segmentIndexAt', () => {
  const segment = (start: number, end: number) => ({ start, end }) as TimelineSegment;
  const timelineOf = (segments: TimelineSegment[]): BuffTimeline => ({ frames: 100, segments, passive: [] });
  const scan = (t: BuffTimeline, frame: number) => t.segments.findIndex((s) => s.start <= frame && frame < s.end);
  it('finds the same segment as a scan from the head, at edges, outside the range and across a gap', () => {
    for (const t of [
      timelineOf([]),
      timelineOf([segment(0, 100)]),
      timelineOf([segment(0, 10), segment(10, 11), segment(11, 60), segment(60, 100)]),
      // 隙間のある区間（sim/__tests__/shotCoverage.test.ts が作る形）
      timelineOf([segment(0, 10), segment(20, 30), segment(30, 100)]),
    ]) {
      for (let frame = -2; frame <= 102; frame++) expect(segmentIndexAt(t, frame)).toBe(scan(t, frame));
    }
  });
});

describe('slotKeyOf', () => {
  const state: SlotBuffState = { buffs: ZERO_BUFFS, passiveEffects: [], buildEffects: [], timedEffects: [] };
  const segmentAt = (landing?: string | null): TimelineSegment => ({
    start: 0,
    end: 10,
    seconds: 1,
    fullBurst: false,
    slots: [state, state, null],
    ...(landing === undefined ? {} : { landing }),
  });
  it('puts the landing in the key only for the slots whose condition is automatic', () => {
    const withLandings = (landing: string | null): BuffTimeline => ({
      frames: 10,
      segments: [segmentAt(landing)],
      passive: [],
      autoSlots: [true, false, false],
    });
    const near = withLandings('near');
    expect(slotKeyOf(near, near.segments[0]!, 0)).toContain('|L:near|');
    const unknown = withLandings(null);
    expect(slotKeyOf(unknown, unknown.segments[0]!, 0)).toContain('|L:?|');
    expect(slotKeyOf(near, near.segments[0]!, 1)).not.toContain('|L:');
    const manual: BuffTimeline = { frames: 10, segments: [segmentAt()], passive: [] };
    expect(slotKeyOf(manual, manual.segments[0]!, 0)).toBe(slotKeyOf(near, near.segments[0]!, 1));
  });
  it('is null for an empty slot and a slot outside the team', () => {
    const t: BuffTimeline = { frames: 10, segments: [segmentAt()], passive: [] };
    expect(slotKeyOf(t, t.segments[0]!, 2)).toBeNull();
    expect(slotKeyOf(t, t.segments[0]!, 5)).toBeNull();
  });
});

describe('buildSegments（変わらない枠の状態の共有。plan/design-optimal-party-run-lighter.md）', () => {
  const effect = (over: Partial<ItemEffect>) =>
    ({
      stat: 'attack',
      scaling: 'ratio',
      value: 0.1,
      effectIndex: 0,
      source: { resourceId: 1, skill: 'skill1', name: { ja: 'S', en: 'S' } },
      ...over,
    }) as ItemEffect;
  const piece = (slotIndex: number, sourceSlotIndex: number, start: number, end: number, over: Partial<ItemEffect>) =>
    ({ slotIndex, sourceSlotIndex, start, end, effect: effect(over) }) satisfies SegmentPiece;
  const slot = { ...timedSlot(1, 'Step1', []), casterMaxHp: 1000 } as TimelineSlot;
  const build = (pieces: SegmentPiece[]) => {
    const passive: SlotBuffState = { buffs: ZERO_BUFFS, passiveEffects: [], buildEffects: [], timedEffects: [] };
    return buildSegments({
      slots: [slot, slot, slot],
      schedule: null,
      frames: 100,
      pieces,
      passive: [passive, passive, passive],
      landings: null,
      sustainedHitRateUp: true,
    });
  };

  it('shares the state of a slot whose pieces did not change, and rebuilds it when a piece ends', () => {
    const segments = build([piece(0, 0, 0, 80, {}), piece(1, 1, 20, 50, {})]);
    expect(segments.map((s) => s.start)).toEqual([0, 20, 50, 80]);
    const states = segments.map((s) => s.slots[0]!);
    expect(states[1]).toBe(states[0]);
    expect(states[2]).toBe(states[0]);
    expect(states.map((s) => s.buffs.attackRatio)).toEqual([0.1, 0.1, 0.1, 0]);
    expect(segments.map((s) => s.slots[1]!.buffs.attackRatio)).toEqual([0, 0.1, 0, 0]);
    expect(ZERO_BUFFS.attackRatio).toBe(0);
  });

  it('rebuilds the state of a slot when the max HP up of the caster of its casterFinalMaxHp piece changes', () => {
    // 枠 0 の小片は変わらないが、発動者（枠 1）の最大HP▲ が 20〜50 だけ付く
    const segments = build([
      piece(0, 1, 0, 100, { scaling: 'casterFinalMaxHp', value: 0.5 }),
      piece(1, 1, 20, 50, { stat: 'maxHp', value: 1 }),
    ]);
    expect(segments.map((s) => s.slots[0]!.buffs.attackFlat)).toEqual([500, 1000, 500]);
    expect(segments[1]!.slots[2]).toBe(segments[0]!.slots[2]);
  });
});

describe('valuePiecesOf', () => {
  it('keeps the pieces per history, not per tracks', () => {
    const { history } = run([timedSlot(1, 'Step3', [timed('burstUse')])]).first;
    const pieces = valuePiecesOf(history);
    expect(pieces.length).toBeGreaterThan(0);
    expect(valuePiecesOf(history)).toBe(pieces);
    // tracks が同じでも、ほかの欄（ここでは枠）の違う履歴は作り直す
    expect(valuePiecesOf({ ...history })).not.toBe(pieces);
  });
});
