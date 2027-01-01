// エード編（plan/design-ade.md）: エード（310）を含む編成で、S2・バーストの最大HP のみ▲（味方全体）と、それで自分の HP の割合が 90% 以下に
// 下がった時の S1 の攻撃力▲（味方全体・5 秒）、バーストの攻撃力▲が意図どおりに出るか
import { describe, expect, it } from 'vitest';
import { computeFixedSpecDefence } from '../fixedSpec.ts';
import { removeDebuffNotes } from '../sim/engineNotes.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import type { RawDefinition } from './data.ts';
import { stateItemsOf } from './historyHelpers.ts';
import { characterOf, fixedSlot, fixedTeam, rawDefinition, SHOOTING_RANGE_ENEMY } from './teamHelpers.ts';

/** 防御力もスペック固定にし、コア命中率を 0.1 にした枠 */
const slot = (id: number): TeamSlotInput => ({
  ...fixedSlot(id),
  defenceOverride: computeFixedSpecDefence(characterOf(id)),
  condition: { coreHitRate: 0.1, distanceBonus: true },
});

const ADE = 310;
const FLOWER = 304;
const team = (ids: number[], controlledSlot: number, extra: Partial<TeamInput> = {}): TeamInput =>
  fixedTeam(ids.map(slot), controlledSlot, extra);

const TEAMS: Record<string, TeamInput> = {
  エード単騎: team([ADE], 0, { durationSeconds: 90, burst: false }),
  'I-DOLL・フラワー + エード（撮影 B の編成）': team([FLOWER, ADE], 1),
  '実戦寄り（リター + エード + アリス + クラウン + ドレイク）': team([82, ADE, 191, 330, 101], 2),
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const ade = input.slots.findIndex((s) => s?.character.resourceId === ADE);
  const plan = planTeamRun(input);
  const timed = { sourceSlotIndex: ade, named: false } as const;
  const windows = (filter: Parameters<typeof itemsOf>[1]) =>
    itemsOf(plan.history, filter).map(({ start, end }) => ({ start, end }));
  // S2 の最大HP のみ▲、S1 の攻撃力▲と、バーストを使う編成ではバーストの最大HP のみ▲・攻撃力▲
  const effects = [
    { ...timed, skill: 'skill2', stat: 'maxHpOnly' },
    { ...timed, skill: 'skill1', stat: 'attack' },
    ...(input.burst
      ? ([
          { ...timed, skill: 'burst', stat: 'maxHpOnly' },
          { ...timed, skill: 'burst', stat: 'attack' },
        ] as const)
      : []),
  ] as const;

  it('gives each max-HP-only up, ATK up and the S1 ATK up to every ally, in the same windows', () => {
    for (const filter of effects) {
      const own = windows({ ...filter, holder: ade });
      expect(own.length).toBeGreaterThan(0);
      input.slots.forEach((_, holder) => expect(windows({ ...filter, holder })).toEqual(own));
    }
  });

  it('fires the S1 ATK up for 5 s the frame after Ade drops to 90% or lower, and not again while she stays there', () => {
    const maxHpOnly = windows({ ...timed, holder: ade, stat: 'maxHpOnly' });
    expect(maxHpOnly.length).toBeGreaterThan(0);
    // S2 のスキル Lv10 の最大HP のみ 15.62%▲ だけで 1 ÷ 1.1562 ≒ 86.5% に下がるので、どの件の始まりも、ほかの件が効いていなければ下がった時になる
    const drops = [
      ...new Set(
        maxHpOnly.filter((w) => !maxHpOnly.some((o) => o.start < w.start && w.start < o.end)).map((w) => w.start + 1),
      ),
    ];
    const s1 = windows({ ...timed, holder: ade, skill: 'skill1', stat: 'attack' });
    expect(s1.map((w) => w.start)).toEqual(drops);
    // 戦闘の終わりで切れる件のほかは 5 秒
    const battleEnd = Math.max(...maxHpOnly.map((w) => w.end));
    for (const w of s1) expect(w.end === battleEnd || w.end - w.start === gameSecondsToFrames(5)).toBe(true);
  });
});

// V-0906（plan/design-ade.md 9 節）: 完璧なメイド：デバフ効果免疫（S1 の戦闘開始時・S2 の 420 発ごと。removeDebuff の immunity）は、
// 付いた時にほろ酔いがあればスタックごと外し、無ければ次のほろ酔いの付与を 1 回防ぐ。撮影の編成（I-DOLL・フラワー（I）・マスト：RM（II）・
// エード（II・操作）。III なし）
describe('完璧なメイド：デバフ効果免疫とマスト：RM のほろ酔い', () => {
  const MAST = 354;
  const input: TeamInput = fixedTeam([FLOWER, MAST, ADE], 2, { enemy: { ...SHOOTING_RANGE_ENEMY, element: 'Fire' } });
  const plan = planTeamRun(input);
  const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === 1);
  const stageOne = plan.schedule!.gaugeFullFrames;
  const adeShots = plan.shots[2]!.frames;
  // エードの 420 発ごとの発（免疫が付く。回数のきっかけは次のフレームから効く）
  const regrants = adeShots.filter((_, i) => (i + 1) % 420 === 0);

  it('blocks the Drunken of the first Burst stage 1 entry with the battle-start immunity', () => {
    expect(stageOne.length).toBeGreaterThan(3);
    expect(drunken.length).toBeGreaterThan(0);
    expect(Math.min(...drunken.map((s) => s.start))).toBeGreaterThan(stageOne[0]!);
    expect(drunken.some((s) => s.start <= stageOne[1]! + 1)).toBe(true);
  });

  it('removes Drunken with all its stacks when the immunity is given again, and does not block the next grant', () => {
    expect(regrants.length).toBeGreaterThan(1);
    let removed = 0;
    for (const shot of regrants) {
      const held = drunken.filter((s) => s.start <= shot && shot < s.end);
      if (held.length === 0) continue;
      // 外れるのは 420 発目の 2 フレーム後（効くのは発の次のフレーム、閉じるのはその次）
      for (const s of held) expect(s.end).toBe(shot + 2);
      removed++;
      // 外れた後の次の 1 段階突入では、また 1 スタックから付く（付き直しの免疫は外すのに使った）
      const next = stageOne.find((f) => f > shot);
      if (next === undefined) continue;
      const after = drunken.filter((s) => s.start > shot && s.start <= next + 1);
      expect(after.length).toBeGreaterThan(0);
      expect(Math.max(...after.map((s) => s.stack ?? 1))).toBe(1);
    }
    expect(removed).toBeGreaterThan(1);
  });

  it('keeps Drunken stacking without Ade (the Flower + Mast: Romantic Maid pair)', () => {
    const without = stateItemsOf(planTeamRun(fixedTeam([FLOWER, MAST], 1, { enemy: input.enemy })));
    const own = without.filter((s) => s.state === 'drunken' && s.slotIndex === 1);
    expect(Math.max(...own.map((s) => s.stack ?? 1))).toBe(3);
  });
});

// V-1062（plan/design-ade.md 10 節）: クレイの S2 の免疫は、同じ突入で付くほろ酔いを、枠の左右によらず外す
describe('クレイのデバフ効果免疫とマスト：RM のほろ酔い', () => {
  const MAST = 354;
  const CLAY = 551;
  it.each([
    ['Mast: Romantic Maid on the left', [FLOWER, MAST, CLAY], 1],
    ['Clay on the left', [FLOWER, CLAY, MAST], 2],
  ])('cancels every Drunken on the same Burst stage 1 entry (%s)', (_, ids, mast) => {
    const plan = planTeamRun(fixedTeam(ids, 2, { enemy: { ...SHOOTING_RANGE_ENEMY, element: 'Fire' } }));
    const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === mast);
    expect(plan.schedule!.gaugeFullFrames.length).toBeGreaterThan(3);
    // 付いたフレームだけ残って外れ、次の突入へ持ち越さない
    for (const s of drunken) {
      expect(s.end).toBe(s.start + 1);
      expect(s.stack ?? 1).toBe(1);
    }
  });
});

// V-1075（plan/design-ade.md 11 節）: 免疫の相手は、デバフ解除が外すもの。使わなければ 10 秒で切れる
describe('クレイのデバフ効果免疫と、ほろ酔いのほかのデバフ', () => {
  const [CLAY, LITER, GRAVE, MODERNIA, PRIVATY, WILLE] = [551, 82, 514, 260, 170, 835];
  /** 枠 source のニケが枠 holder に付けた、名前の無い stat の▼の件 */
  const downs = (plan: ReturnType<typeof planTeamRun>, source: number, holder: number, stat = 'maxAmmo') =>
    plan.history.tracks.flatMap((t) => {
      const o = t.origin;
      if (t.sourceSlotIndex !== source || t.holder !== holder || o.kind !== 'timed') return [];
      const { state, buffType } = o.grant;
      const named = o.contents.some((c) => 'stat' in c && c.stat === stat);
      return state === undefined && named && buffType !== 'buff' ? t.items : [];
    });

  it("blocks Grave's Prediction as a whole, and Heat Emission never starts", () => {
    const states = (ids: number[]) =>
      new Set(stateItemsOf(planTeamRun(fixedTeam(ids, 2))).map((s) => s.state as string));
    expect(states([LITER, PRIVATY, GRAVE])).toContain('prediction');
    const held = states([LITER, PRIVATY, GRAVE, CLAY]);
    expect(held).not.toContain('prediction');
    expect(held).not.toContain('heatEmission');
  });

  it("does not block Asuka: WILLE's Annihilation Mode debuff", () => {
    const plan = planTeamRun(fixedTeam([LITER, WILLE, CLAY], 1));
    expect(downs(plan, 1, 1, 'normalAttackDamage').length).toBeGreaterThan(1);
  });

  it("removes Modernia's ammo debuff with all its stacks on each later Burst stage 1 entry", () => {
    const plan = planTeamRun(fixedTeam([LITER, MODERNIA, CLAY], 1));
    const held = downs(plan, 1, 1);
    const entries = plan.schedule!.gaugeFullFrames;
    expect(entries.length).toBeGreaterThan(3);
    let removed = 0;
    for (const at of entries) {
      for (const d of held.filter((d) => d.start <= at && at < d.end)) {
        expect(d.end).toBe(at + 1);
        removed++;
      }
    }
    expect(removed).toBeGreaterThan(2);
  });

  it("blocks Privaty's ammo debuff only while the 10 s immunity lasts", () => {
    const entry = planTeamRun(fixedTeam([LITER, CLAY, PRIVATY], 1)).schedule!.gaugeFullFrames[0]!;
    const first = (delaySeconds: number) => {
      const plan = planTeamRun(
        fixedTeam([LITER, CLAY, PRIVATY], 1, { manualBursts: [entry + gameSecondsToFrames(delaySeconds)] }),
      );
      return downs(plan, 2, 1).length;
    };
    expect(first(2)).toBe(0);
    expect(first(11)).toBe(1);
  });

  it("does not let Clay's 10 s shorten the continuous immunity from Ade", () => {
    const entry = planTeamRun(fixedTeam([LITER, CLAY, PRIVATY, ADE], 1)).schedule!.gaugeFullFrames[0]!;
    const plan = planTeamRun(
      fixedTeam([LITER, CLAY, PRIVATY, ADE], 1, { manualBursts: [entry + gameSecondsToFrames(11)] }),
    );
    expect(downs(plan, 2, 1)).toHaveLength(0);
  });

  it("lets Clay's immunity expire on an ally whose immunity from Ade is already used", () => {
    // マスト：RM は、エードの免疫を 1 回目の突入のほろ酔いで使い終える
    const ids = [LITER, CLAY, PRIVATY, 354, ADE];
    const entry = planTeamRun(fixedTeam(ids, 1)).schedule!.gaugeFullFrames[0]!;
    const plan = planTeamRun(fixedTeam(ids, 1, { manualBursts: [entry + gameSecondsToFrames(11)] }));
    expect(downs(plan, 2, 1)).toHaveLength(0);
    expect(downs(plan, 2, 3)).toHaveLength(1);
  });

  it('names the immunity, not debuff removal, in the note on which debuff it removed', () => {
    const notes = removeDebuffNotes(planTeamRun(fixedTeam([LITER, CLAY, 41, MODERNIA], 1)).history, 1);
    expect(notes.map((n) => n.message.ja)).toEqual([
      expect.stringMatching(/^デバフ効果免疫（.*デバフ解除と同じとみて/),
    ]);
  });
});

describe('removeDebuff の immunity の読み込み', () => {
  const base = { kind: 'removeDebuff', trigger: 'battleStart', count: 1 };
  const parse = (effect: Record<string, unknown>) => {
    const raw = rawDefinition<RawDefinition>(ADE);
    raw.skills['skill1']!.effects.push(effect);
    return parseSkillDefinition(raw).skills.skill1.effects.at(-1);
  };

  it('takes immunity: true with target allies only', () => {
    expect(parse({ ...base, target: 'allies', immunity: true })).toMatchObject({ immunity: true });
    expect(() => parse({ ...base, target: 'debuffedRandom', targetCount: 1, immunity: true })).toThrow(/immunity/);
    expect(() => parse({ ...base, target: 'allies', immunity: false })).toThrow(/immunity/);
    expect(() => parse({ ...base, target: 'allies', durationRef: 1 })).toThrow(/durationRef/);
  });
});
