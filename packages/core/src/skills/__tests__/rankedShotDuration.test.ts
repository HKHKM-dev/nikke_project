// 順位の発数編: 対象「最終攻撃力が最も高い味方 N 機」（topAttack）と「N 発間維持」（durationShots）の組み合わせ。
// 窓は発火のフレームの順位で決まった枠の射撃で切る。会心率は 1 で頭打ち（plan/design-ranked-shot-duration.md 2 節・7 節）。
import { describe, expect, it } from 'vitest';
import { firstPassTimeline } from '../../__tests__/firstPassTimeline.ts';
import { gameSecondsToFrames } from '../../time.ts';
import { applyCritBuffs, capCritRate, ZERO_BUFFS } from '../../sim/effects/buffs.ts';
import { unnamedEffectOf, itemsOf } from '../../sim/effects/holders.ts';
import { MAX_SKILL_LEVELS } from '../resolve.ts';
import type { TimelineSlot } from '../../sim/effects/timeline.ts';
import { applyTreasure } from '../treasure.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { characterOf, rawDefinition } from '../../__tests__/data.ts';

/** ミランダの宝物版 S2 の 3 行目（設計書 2 節の形） */
const LINE3 = {
  kind: 'timed',
  trigger: 'fullBurstStart',
  target: 'topAttack',
  buffType: 'buff',
  targetCountRef: 7,
  excludeSelf: 'unlessShort',
  stat: 'normalCritRate',
  ref: 8,
  durationShotsRef: 9,
};

const miranda = characterOf(32);
const delta = characterOf(20);
const sun = characterOf(308);

/** 宝物版のミランダ（S2 の 3 行目は C-0334・C-1756） */
function mirandaWithLine3() {
  return applyTreasure(miranda, parseSkillDefinition(rawDefinition(32)), 3);
}

const FRAMES = gameSecondsToFrames(180);

function team(deltaAttack: number, sunAttack: number): TimelineSlot[] {
  const m = mirandaWithLine3();
  return [
    { character: m.character, definition: m.definition, levels: MAX_SKILL_LEVELS, casterBaseAttack: 3000 },
    { character: delta, definition: null, levels: MAX_SKILL_LEVELS, casterBaseAttack: deltaAttack },
    { character: sun, definition: null, levels: MAX_SKILL_LEVELS, casterBaseAttack: sunAttack },
  ];
}

/** S2 の 3 行目の件（持ち主ごとの一覧編: 1 パス目の履歴。plan/design-holder-effects.md 段 B） */
function line3Items(slots: TimelineSlot[]) {
  const { first: pass, timeline } = firstPassTimeline(slots, { frames: FRAMES, burst: true });
  const items = itemsOf(pass.history, { kind: 'timed', named: false, skill: 'skill2', stat: 'normalCritRate' }).filter(
    (i) => unnamedEffectOf(i.origin)?.target === 'topAttack',
  );
  return { pass, timeline, items };
}

describe('parseSkillDefinition（順位の発数編）', () => {
  const definition = (effect: unknown) => ({
    formatVersion: 1,
    resourceId: 32,
    checkedAt: '2026-10-06',
    skills: {
      skill1: { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] },
      skill2: { effects: [effect] },
      burst: { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] },
    },
  });

  it('accepts a duration in shots on topAttack', () => {
    expect(() => parseSkillDefinition(definition(LINE3))).not.toThrow();
  });

  it('still rejects ATK up in shots on topAttack', () => {
    expect(() => parseSkillDefinition(definition({ ...LINE3, stat: 'attack' }))).toThrow(/with target "topAttack"/);
  });
});

describe('topAttack × durationShots', () => {
  it('gives the item to the top other ally at each full burst start, until its first shot', () => {
    const { pass, items } = line3Items(team(1000, 2000));
    const fbStarts = pass.schedule!.fullBurstWindows.map((w) => w.start);
    expect(fbStarts.length).toBeGreaterThanOrEqual(3);
    // 自分（3000）を除いた 1 位はサン（枠 3）
    expect(new Set(items.map((i) => i.holder))).toEqual(new Set([2]));
    const sunShots = pass.shots[2]!.frames;
    for (const i of items) {
      expect(fbStarts).toContain(i.start);
      const first = sunShots.find((f) => f >= i.start)!;
      expect(i.end).toBe(first + 1);
    }
    expect(items.map((i) => i.start)).toEqual(fbStarts);
    // 順位の記録は 1 機
    const ranks = pass.history.rankings.filter((r) => r.effect.source.skill === 'skill2');
    expect(ranks.every((r) => r.targets.length === 1 && r.targets[0] === 2)).toBe(true);
  });

  it('follows the ranking (Delta when it has the higher attack)', () => {
    const { items } = line3Items(team(2000, 1000));
    expect(new Set(items.map((i) => i.holder))).toEqual(new Set([1]));
  });

  it('puts the crit rate up only on the segment that holds the first shot', () => {
    const { timeline, items } = line3Items(team(1000, 2000));
    const i = items[0]!;
    const at = (frame: number) =>
      timeline.segments.find((s) => s.start <= frame && frame < s.end)!.slots[2]!.buffs.normalCritRate;
    expect(at(i.end - 1)).toBeCloseTo(0.8542, 12);
    expect(at(i.end)).toBe(0);
  });
});

describe('会心率の頭打ち', () => {
  it('caps the crit rate at 1', () => {
    expect(capCritRate(1.0042)).toBe(1);
    expect(capCritRate(0.451)).toBe(0.451);
    expect(applyCritBuffs({ rate: 0.15, damage: 1.5 }, { ...ZERO_BUFFS, critRate: 0.8542 }).rate).toBe(1);
  });
});
