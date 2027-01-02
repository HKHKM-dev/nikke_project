// ココア（311）を含む編成: 定義はダメージに効く効果を持たない（S1 の遮蔽物 HP 回復は、遮蔽物を読む味方がいる時だけ効く。段 17 の PR 3、
// C-0822。デバフ解除は、デバフの状態を持つ味方がいる時だけ効く。課題 2-59）。
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { piecesOf } from './historyHelpers.ts';
import { rawDefinition } from './data.ts';
import { fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const enemy: EnemyInput = fixedEnemy();

function team(slots: TeamSlotInput[], controlledSlot: number): TeamInput {
  return fixedTeam(slots, controlledSlot, { enemy });
}

const COCOA = 311;
// 撮影の計画の編成（ココア + ニヒリスター。V-0031）と、ココアが I の実戦寄りの 5 人
const TEAMS: Record<string, { input: TeamInput; cocoa: number }> = {
  '撮影の計画の編成（ココア + ニヒリスター）': {
    input: team([fixedSlot(COCOA), fixedSlot(261)], 1),
    cocoa: 0,
  },
  '実戦寄り（ココア + クラウン + アリス + 紅蓮BS + モダニア）': {
    input: team([fixedSlot(COCOA), fixedSlot(330), fixedSlot(191), fixedSlot(225), fixedSlot(260)], 2),
    cocoa: 0,
  },
};

describe('ココアの定義', () => {
  it('has the S1 cover heal and the debuff removals (S1 and burst) as effects', () => {
    const def = parseSkillDefinition(rawDefinition(COCOA));
    expect(def.skills.skill1.effects.map((e) => e.kind)).toEqual(['coverHeal', 'removeDebuff']);
    expect(def.skills.burst.effects.map((e) => e.kind)).toEqual(['removeDebuff']);
    expect(def.skills.skill2.effects).toEqual([]);
    expect(def.skills.skill2.support).toBe('noEffect');
  });
});

describe.each(Object.entries(TEAMS))('編成: %s', (_name, { input, cocoa }) => {
  const plan = planTeamRun(input);

  it('gives no buff windows or instants from Cocoa (C-0977)', () => {
    expect(piecesOf(plan).filter((w) => w.sourceSlotIndex === cocoa)).toEqual([]);
    expect(plan.instants.filter((e) => e.sourceSlotIndex === cocoa)).toEqual([]);
  });
});

// V-1070（録画 1719・1720 の編成）。どの状態を丸ごと外し、どれを外さないか
describe('ココアの S1 のデバフ解除の相手（C-1846〜C-1850）', () => {
  /** S1 の効くフレーム（CT 15 秒ごと。C-0822） */
  const S1 = Array.from({ length: 11 }, (_, k) => 887 + 883 * k);
  const during = (w: { start: number; end: number }) => S1.find((f) => w.start < f && f < w.end);
  const windows = (plan: ReturnType<typeof planTeamRun>, holder: number, state: string) =>
    itemsOf(plan.history, { holder, state: state as never });

  it('K の正義の実現は、S1 のたびに 2 人から外れる', () => {
    const plan = planTeamRun({ ...team([fixedSlot(COCOA), fixedSlot(41)], 1), burst: false });
    for (const holder of [0, 1]) {
      const items = windows(plan, holder, 'fulfillmentOfRighteousness');
      expect(items.filter(during)).toEqual([]);
      for (const f of S1) expect(items.some((w) => w.end === f)).toBe(true);
    }
  });

  describe('グレイブ・アスカ：WILLE・エイダ', () => {
    const plan = planTeamRun(team([fixedSlot(COCOA), fixedSlot(514), fixedSlot(835), fixedSlot(840)], 2));

    it.each([
      ['完全計算', 1, 'prediction'],
      ['放熱', 1, 'heatEmission'],
      ['特殊改造', 3, 'specialModification'],
    ])('%s は、途中に来た S1 で外れる', (_name, holder, state) => {
      const items = windows(plan, holder, state);
      expect(items.filter(during)).toEqual([]);
      expect(items.some((w) => S1.includes(w.end))).toBe(true);
    });

    it('完全計算が外れると、自分に付く装弾数無限も切れ、放熱が始まる。味方全体の▲は残る', () => {
      const cut = windows(plan, 1, 'prediction').filter((w) => S1.includes(w.end));
      const infinite = piecesOf(plan).filter((w) => w.slotIndex === 1 && w.effect.stat === 'infiniteAmmo');
      const heat = windows(plan, 1, 'heatEmission');
      for (const w of cut) {
        expect(infinite.some((p) => p.end === w.end)).toBe(true);
        expect(heat.some((h) => h.start === w.end)).toBe(true);
        for (const stat of ['attackDamage', 'pierceDamage', 'maxAmmo'])
          expect(
            piecesOf(plan).some(
              (p) =>
                p.sourceSlotIndex === 1 &&
                p.slotIndex === 0 &&
                p.effect.stat === stat &&
                p.start < w.end &&
                w.end < p.end,
            ),
          ).toBe(true);
      }
    });

    it('アスカ：WILLE の通常攻撃ダメージ▼は、途中に S1 が来ても 9 秒続く', () => {
      const down = piecesOf(plan).filter((w) => w.slotIndex === 2 && w.effect.stat === 'normalAttackDamage');
      expect(down.some(during)).toBe(true);
      for (const w of down) expect(S1).not.toContain(w.end);
    });
  });

  // V-1078（録画 1735 の編成）
  describe('A2・スノーホワイト：ヘビーアームズ', () => {
    const plan = planTeamRun(team([fixedSlot(COCOA), fixedSlot(301), fixedSlot(811), fixedSlot(471)], 2));

    it('B モードは S1 で外れて現在の HP▼も止まり、後のバーストでまた付く（C-1873）', () => {
      const items = windows(plan, 2, 'modeB');
      expect(items.length).toBeGreaterThan(1);
      expect(items.filter(during)).toEqual([]);
      expect(S1).toContain(items[0]!.end);
      const downs = plan.instants.filter((e) => e.slotIndex === 2 && e.effect.kind === 'currentHpDown');
      expect(downs.every((e) => items.some((w) => w.start <= e.frame && e.frame <= w.end))).toBe(true);
    });

    it('セブンスドワーフ・フルアクティブは、途中に S1 が来ても続く（C-1874）', () => {
      const items = windows(plan, 3, 'sevenDwarvesFullyActive');
      expect(items.some(during)).toBe(true);
      for (const w of items) expect(S1).not.toContain(w.end);
    });
  });
});
