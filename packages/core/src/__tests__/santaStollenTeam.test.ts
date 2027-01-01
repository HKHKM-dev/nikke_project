// ブレッディ：サンタシュトーレン（522）を含む編成（plan/design-bready-santa-stollen.md。V-0937）。語彙は
// skills/__tests__/santaStollen.test.ts。ここでは味方と組んだ時に: 戦闘開始時とフルバーストの終わりに、HP が 50% 以上の味方の数だけ
// ギフト（ラブリープレゼント）が付き、フルバーストの始まりに消えて、その数の赤のフレーバー（攻撃力▲）が味方全体に付く。バースト 2 段階
// 突入のたびにクッキーと風圧の味方への▲が 1 スタックずつ付き、バーストの 4f 後の追加ダメージがクッキーの数を掛けて出た後にクッキーが消える。
import { describe, expect, it } from 'vitest';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { selfHpRatioOf } from '../sim/effects/holders/types.ts';
import { gameSecondsToFrames } from '../time.ts';
import { fixedTeam } from './teamHelpers.ts';

const SANTA_STOLLEN = 522;
const HIT_DELAY = 4;

const TEAMS = {
  'I-DOLL・フラワー + クロウ + サンタシュトーレン（V-0937 の撮り方 1）': fixedTeam([304, 110, SANTA_STOLLEN], 2),
  // 紅蓮（222）は命中 10 回ごとに自分の現在の HP を下げるので、後のフルバーストの終わりでは HP が 50% を下回りうる
  '実戦寄り（I-DOLL・フラワー + サンタシュトーレン + 紅蓮 + クロウ + サクラ：ブルーム・イン・サマー）': fixedTeam(
    [304, SANTA_STOLLEN, 222, 110, 284],
    1,
  ),
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const s = input.slots.findIndex((slot) => slot?.character.resourceId === SANTA_STOLLEN);
  const plan = planTeamRun(input);
  const schedule = plan.schedule!;
  const battleFrames = gameSecondsToFrames(input.durationSeconds);
  const stacksAt = (items: readonly { start: number; end: number }[], f: number) =>
    items.filter((w) => w.start <= f && f < w.end).length;
  const gifts = itemsOf(plan.history, { holder: s, state: 'lovelyPresent' });
  const cookies = itemsOf(plan.history, { holder: s, state: 'gingerbreadCookie' });
  const alliesAtLeastHalf = (f: number) =>
    input.slots.filter((slot, i) => slot !== null && selfHpRatioOf(plan.history, i, f) >= 0.5 - 1e-9).length;
  const stage2Enters = schedule.activations.filter((a) => a.step === 'Step1').map((a) => a.frame);
  const ownBursts = schedule.activations.filter((a) => a.slotIndex === s).map((a) => a.frame);

  it('applies one Gift per ally with 50% or more HP at the start of battle and at each Full Burst end, and cancels them at each Full Burst start', () => {
    expect(stacksAt(gifts, 1)).toBe(Math.min(alliesAtLeastHalf(0), 5));
    for (const w of schedule.fullBurstWindows) {
      expect(stacksAt(gifts, w.start + 1)).toBe(0);
      if (w.end < battleFrames) expect(stacksAt(gifts, w.end + 1)).toBe(Math.min(alliesAtLeastHalf(w.end), 5));
    }
  });

  it('gives all allies Red Flavor for the Gift count at each Full Burst start', () => {
    const reds = itemsOf(plan.history, {
      sourceSlotIndex: s,
      skill: 'skill1',
      kind: 'timed',
      named: false,
      stat: 'attack',
    });
    for (const w of schedule.fullBurstWindows) {
      const holders = new Set(reds.filter((r) => r.start <= w.start + 1 && w.start + 1 < r.end).map((r) => r.holder));
      expect(holders.size).toBe(input.slots.filter((slot) => slot !== null).length);
    }
  });

  it('adds a Gingerbread Cookie at each Burst Stage 2 entry and hits for the cookie count 4 frames after her Burst, then cancels them', () => {
    for (const f of stage2Enters) expect(stacksAt(cookies, f + 1)).toBeGreaterThanOrEqual(1);
    const hits = plan.skillHits.filter((h) => h.slotIndex === s && h.effect.source.skill === 'burst');
    expect(hits.map((h) => h.frame)).toEqual(ownBursts.map((f) => f + HIT_DELAY));
    for (const f of ownBursts) {
      expect(stacksAt(cookies, f + HIT_DELAY)).toBeGreaterThanOrEqual(1);
      expect(stacksAt(cookies, f + HIT_DELAY + 1)).toBe(0);
    }
  });

  it('stacks the Wind allies’ Elemental Advantage Attack Damage up to 4 and only on Wind allies', () => {
    const ups = itemsOf(plan.history, {
      sourceSlotIndex: s,
      skill: 'skill2',
      kind: 'timed',
      named: false,
      stat: 'elementDamage',
    });
    const holders = new Set(ups.map((u) => u.holder));
    input.slots.forEach((slot, i) => {
      if (slot !== null) expect(holders.has(i)).toBe(slot.character.element === 'Wind');
    });
    expect(stage2Enters.length).toBeGreaterThan(4);
    const last = stage2Enters[stage2Enters.length - 1]!;
    expect(
      stacksAt(
        ups.filter((u) => u.holder === s),
        last + 1,
      ),
    ).toBe(Math.min(stage2Enters.length, 4));
  });
});
