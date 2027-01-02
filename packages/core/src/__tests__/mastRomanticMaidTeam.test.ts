// マスト：ロマンチックメイド（354）を含む編成: S1 のほろ酔い（バースト 1 段階突入のたびに 1 スタック・最大 3・持続）と、その間の味方全体の
// ▲、S2 とバーストの「X% × ほろ酔いのスタック数」（timed の perCount）、フルスタックのフルバーストの終わりの解除と二日酔い（気絶 10 秒。
// shotPause の { applied }。気絶の間はバーストの候補にもならない）（plan/design-maids.md、V-0668）。
import { describe, expect, it } from 'vitest';
import { enemyEventsOf, enemyLandingsOf } from '../enemies.ts';
import { effectFrameOf } from '../sim/burst/schedule.ts';
import { landingMix } from '../sim/frame/landing.ts';
import { planTeamRun, type TeamPlan } from '../sim/frame/plan.ts';
import { removeDebuffNotes } from '../sim/engineNotes.ts';
import { runSimulation } from '../sim/engine.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import type { BuildEffect } from '../buildEffects.ts';
import type { TeamInput } from '../team.ts';
import { piecesOf, stateItemsOf, statePiecesOf } from './historyHelpers.ts';
import {
  fixedSlot,
  fixedTeam,
  rawDefinition,
  ENEMY_PRESETS,
  RANGE_BIGARMS,
  skillValueOf,
  SHOOTING_RANGE_ENEMY,
} from './teamHelpers.ts';

const MAST = 354;
const MAST_SLOT = 1;
const STUN_FRAMES = 600;

function team(ids: readonly number[]): TeamInput {
  return fixedTeam(ids, MAST_SLOT, { enemy: { ...SHOOTING_RANGE_ENEMY, element: 'Fire' } });
}

// 撮影 B の編成（リター + マスト：RM + サン。V-0668）と、マスト：RM が II の実戦寄りの 5 人
const TEAMS: Record<string, TeamInput> = {
  '撮影 B の編成（リター + マスト：RM + サン）': team([82, MAST, 308]),
  '実戦寄り（リター + マスト：RM + アリス + ドレイク + クラウン）': team([82, MAST, 191, 101, 330]),
};

const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const plan = planTeamRun(input);
  const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === MAST_SLOT);
  const hangover = stateItemsOf(plan).filter((s) => s.state === 'hangover' && s.slotIndex === MAST_SLOT);
  const levelAt = (f: number) =>
    Math.max(0, ...drunken.filter((s) => s.start < f && f < s.end).map((s) => s.stack ?? 1));

  it('stacks Drunken up to 3 on her only', () => {
    expect(drunken.length).toBeGreaterThan(0);
    expect(Math.max(...drunken.map((s) => s.stack ?? 1))).toBe(3);
  });

  it('gives all allies the S1 buffs only while she is Drunken', () => {
    const s1 = [...piecesOf(plan), ...statePiecesOf(plan)].filter(
      (p) => p.sourceSlotIndex === MAST_SLOT && p.effect.source.skill === 'skill1',
    );
    expect(new Set(s1.map((p) => p.effect.stat))).toEqual(new Set(['hitRate', 'critRate', 'attack']));
    const allies = s1.filter((p) => p.effect.stat !== 'hitRate');
    expect(new Set(allies.map((p) => p.slotIndex))).toEqual(new Set(input.slots.map((_, i) => i)));
    for (const p of allies) expect(levelAt(p.start + 1)).toBeGreaterThan(0);
    // 命中率▼は自分にだけ（ほろ酔いの中身）
    expect(s1.filter((p) => p.effect.stat === 'hitRate').every((p) => p.slotIndex === MAST_SLOT)).toBe(true);
  });

  it('multiplies the S2 and burst values by the Drunken stacks at the trigger', () => {
    const reload = skillValueOf(MAST, 'skill2', 3) / 100;
    const attack = skillValueOf(MAST, 'burst', 5) / 100;
    const s2 = piecesOf(plan).filter(
      (p) => p.sourceSlotIndex === MAST_SLOT && p.effect.source.skill === 'skill2' && p.effect.stat === 'reloadSpeed',
    );
    const burst = piecesOf(plan).filter(
      (p) =>
        p.sourceSlotIndex === MAST_SLOT &&
        p.effect.source.skill === 'burst' &&
        p.effect.stat === 'attack' &&
        p.effect.scaling === 'casterAttack',
    );
    for (const [pieces, unit] of [
      [s2, reload],
      [burst, attack],
    ] as const) {
      expect(pieces.length).toBeGreaterThan(0);
      for (const p of pieces) expect(close(p.effect.value, unit * levelAt(p.start))).toBe(true);
    }
    // 1 スタックの回と 3 スタックの回がある
    const stacks = new Set(s2.map((p) => Math.round(p.effect.value / reload)));
    expect(stacks.has(1) && stacks.has(3)).toBe(true);
    expect([...stacks].every((n) => n >= 1 && n <= 3)).toBe(true);
  });

  it('removes Drunken and stuns her for 10 s when Full Burst ends at full stacks', () => {
    expect(hangover.length).toBeGreaterThan(0);
    const shots = plan.shots[MAST_SLOT]!.frames;
    const mine = plan.schedule!.activations.filter((a) => a.slotIndex === MAST_SLOT);
    for (const h of hangover) {
      expect(levelAt(h.start)).toBe(3);
      expect(levelAt(h.start + 2)).toBe(0);
      expect(shots.some((f) => f > h.start && f <= h.start + STUN_FRAMES)).toBe(false);
      expect(mine.some((a) => a.frame > h.start && a.frame <= h.start + STUN_FRAMES)).toBe(false);
    }
  });
});

// timed の perCount は condition が無くても読み込みを通る。スタック数 0 の発火は出さないので、条件 selfState（ほろ酔い）を外しても同じ件になる
describe('condition の無い timed の perCount', () => {
  it('runs the first pass and gives the same pieces as with the selfState condition', () => {
    const raw = structuredClone(
      rawDefinition<{ skills: Record<string, { effects: Record<string, unknown>[] }> }>(MAST),
    );
    let removed = 0;
    for (const entry of Object.values(raw.skills))
      for (const effect of entry.effects) if (effect.perCount !== undefined && delete effect.condition) removed++;
    expect(removed).toBeGreaterThan(0);
    const base = team([82, MAST, 308]);
    const input: TeamInput = {
      ...base,
      slots: base.slots.map((s, i) => (i === MAST_SLOT ? fixedSlot(MAST, { definition: raw }) : s)),
    };
    const perCountPieces = (t: TeamInput) =>
      piecesOf(planTeamRun(t))
        .filter((p) => p.sourceSlotIndex === MAST_SLOT && p.effect.source.skill !== 'skill1')
        .map((p) => ({ slot: p.slotIndex, start: p.start, end: p.end, stat: p.effect.stat, value: p.effect.value }));
    const expected = perCountPieces(base);
    expect(expected.length).toBeGreaterThan(0);
    expect(perCountPieces(input)).toEqual(expected);
  });
});

// plan/design-maids.md 8 節（C-1734・C-0975）: 条件が自動の枠で射撃場の的なら、ほろ酔いの区間のコア命中率・弾丸命中率は的の▼の表の値
describe('ほろ酔いの命中率▼（的の▼の表）', () => {
  const base = team([304, MAST]);
  const input: TeamInput = {
    ...base,
    slots: base.slots.map((s) => (s === null ? null : { ...s, conditionMode: 'auto' as const })),
    enemy: {
      ...base.enemy,
      events: enemyEventsOf(ENEMY_PRESETS, ['range-3min-jump'], 180),
      target: RANGE_BIGARMS,
      landings: enemyLandingsOf(ENEMY_PRESETS, ['range-3min-jump'], 180, RANGE_BIGARMS),
    },
  };
  const result = runSimulation(input);
  const slot = result.slots[MAST_SLOT]!;
  const table = RANGE_BIGARMS.hitRateDown!.MG!;

  it('uses the landing base × the stack ratio for the core hit rate, and the table rows for the bullet hit rate', () => {
    const seen = new Set<number>();
    for (const s of slot.segments) {
      const n = s.buffs.hitRate;
      const span = result.landings.find((l) => l.start <= s.start && s.start < l.end);
      const band = span?.band;
      if (n >= 0 || s.trigger.hitRate === 0 || band == null || span?.landing == null) continue;
      // 配分の区間（近の A・B）は、着地点ごとの値（id → 帯の順）を重みで平均した値（C-1734）
      const baseRow = table.core!.base!;
      const coreBase = landingMix(RANGE_BIGARMS, span.landing).reduce(
        (sum, { landing, weight }) => sum + weight * (baseRow[landing.id] ?? baseRow[landing.band])!,
        0,
      );
      const key = Object.keys(table.core!.ratio).find((k) => close(Number(k), n))!;
      seen.add(Math.round(-n / 0.2));
      const core = s.trigger.boost.core / (slot.character.shot.coreDamageRate - 1 + s.buffs.coreDamage);
      expect(core).toBeCloseTo(coreBase * table.core!.ratio[key]!, 9);
      const bullet = table.bullet![key]?.[band];
      if (bullet !== undefined) expect(s.trigger.hitRate).toBeCloseTo(bullet, 9);
    }
    expect([...seen].sort()).toEqual([1, 2, 3]);
  });

  // 10 節（C-1828・C-1829）: 常時の命中率▲ +20%（OL）を持たせても、ほろ酔いの区間は▲の無いときと同じ▼の側の値になる（1 スタックは和が 0）
  it('keeps the decrease-only values under a constant Hit Rate increase (both passes)', () => {
    const up: BuildEffect = {
      source: { kind: 'overload', name: { ja: '', en: '' }, level: 15 },
      stat: 'hitRate',
      value: 0.2,
    };
    const withUp = (target: typeof RANGE_BIGARMS): TeamInput => ({
      ...input,
      slots: input.slots.map((s, i) => (s === null || i !== MAST_SLOT ? s : { ...s, buildEffects: [up] })),
      enemy: { ...input.enemy, target },
    });
    const { hitRateDown: _, ...noTable } = RANGE_BIGARMS;
    const on = runSimulation(withUp(RANGE_BIGARMS));
    const seen = new Set<number>();
    for (const s of on.slots[MAST_SLOT]!.segments) {
      const span = on.landings.find((l) => l.start <= s.start && s.start < l.end);
      if (s.trigger.hitRate === 0 || span?.landing == null) continue;
      const stacks = Math.round((0.2 - s.buffs.hitRate) / 0.2);
      if (stacks === 0) continue;
      seen.add(stacks);
      const core = s.trigger.boost.core / (slot.character.shot.coreDamageRate - 1 + s.buffs.coreDamage);
      const rate = landingMix(RANGE_BIGARMS, span.landing).reduce((sum, { landing, weight }) => {
        const row = table.core!.base! as Record<string, number>;
        return sum + weight * (row[landing.id] ?? row[landing.band]!) * table.core!.ratio[`-0.${stacks * 2}`]!;
      }, 0);
      expect(core).toBeCloseTo(rate, 9);
    }
    expect([...seen].sort()).toEqual([1, 2, 3]);
    // 遠の弾丸命中率の行は 1 パス目のゲージにも入る
    expect(on.shotGauges).not.toEqual(runSimulation(withUp(noTable)).shotGauges);
  });
});

// 課題 2-59（plan/design-debuff-removal.md 2 節。C-0976・C-0978〜C-0980）: ココアのデバフ解除（バーストと S1）はほろ酔いをスタックごと外す
describe('ココアのデバフ解除（removeDebuff）', () => {
  const COCOA = 311;
  const input = team([COCOA, MAST]);
  const plan = planTeamRun(input);
  const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === MAST_SLOT);
  const cocoaBursts = plan.schedule!.activations.filter((a) => a.slotIndex === 0);

  it('closes Drunken on the frame after the burst effect (20f after the I mark) when she has it', () => {
    let closed = 0;
    for (const a of cocoaBursts) {
      const at = effectFrameOf(a);
      expect(at - a.frame).toBeGreaterThanOrEqual(20);
      const active = drunken.filter((s) => s.start <= at && at < s.end);
      for (const s of active) expect(s.end).toBe(at + 1);
      closed += active.length;
    }
    expect(closed).toBeGreaterThan(0);
  });

  it('never stacks Drunken above 1 (every Burst stage 1 entry is followed by her burst or S1)', () => {
    expect(Math.max(...drunken.map((s) => s.stack ?? 1))).toBe(1);
  });

  it('keeps Drunken stacking up to 3 without a debuff remover (I-DOLL Flower)', () => {
    const other = stateItemsOf(planTeamRun(team([304, MAST]))).filter(
      (s) => s.state === 'drunken' && s.slotIndex === MAST_SLOT,
    );
    expect(Math.max(...other.map((s) => s.stack ?? 1))).toBe(3);
  });
});

// 遅れのあるデバフ解除（ココアの S1 の delayFrames）は、効くフレームの時点で対象を選ぶ（発火のフレームで先読みすると、遅れの間に付いた
// 状態が漏れる）。遅れを 400f に広げた作った定義で、撮影 B の編成（フラワーが撃ち、ほろ酔いは S1 でだけ外れる）
describe('遅れのあるデバフ解除の対象', () => {
  const COCOA = 311;
  const DELAY = 400;
  const S1_PERIOD = 883;
  const SLOT = 2;
  const raw = rawDefinition<{ skills: { skill1: { effects: Record<string, unknown>[] } } }>(COCOA);
  const s1 = raw.skills.skill1.effects.find((e) => e['kind'] === 'removeDebuff')!;
  s1['delayFrames'] = DELAY;
  const input: TeamInput = {
    ...team([]),
    slots: [fixedSlot(304), fixedSlot(COCOA, { definition: raw }), fixedSlot(MAST)],
    controlledSlot: SLOT,
  };
  const plan = planTeamRun(input);
  const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === SLOT);
  const removals: number[] = [];
  for (let f = S1_PERIOD; f + DELAY < plan.frames; f += S1_PERIOD) removals.push(f + DELAY);

  it('closes Drunken applied during the delay on the frame after the removal', () => {
    let late = 0;
    for (const at of removals) {
      // 外すフレームちょうどに付いた件は外れない（付与が勝つ。下のテスト）
      for (const s of drunken.filter((x) => x.start < at && at < x.end)) {
        expect(s.end).toBe(at + 1);
        if (s.start > at - DELAY) late++;
      }
    }
    expect(late).toBeGreaterThan(0);
  });

  it('reads the same Drunken stacks inside the first pass (S2 reload × stacks) as the history items', () => {
    const reload = skillValueOf(MAST, 'skill2', 3) / 100;
    const levelAt = (f: number) =>
      Math.max(0, ...drunken.filter((s) => s.start < f && f < s.end).map((s) => s.stack ?? 1));
    const s2 = piecesOf(plan).filter(
      (p) => p.sourceSlotIndex === SLOT && p.effect.source.skill === 'skill2' && p.effect.stat === 'reloadSpeed',
    );
    expect(s2.length).toBeGreaterThan(0);
    for (const p of s2) expect(close(p.effect.value, reload * levelAt(p.start))).toBe(true);
  });
});

// ココアの S1（デバフのかかった味方からランダムに 2 機）で、デバフのかかった味方が 2 機より多い時は、選び方を確かめていないので注記を出す。
// 今の使い手（ほろ酔いはマスト：RM 自身にだけ付く）では起きないので、ほろ酔いを味方全体に付ける作った定義で起こす
describe('デバフ解除の決め打ちの注記', () => {
  const COCOA = 311;
  const removalNotes = (input: TeamInput) =>
    runSimulation(input).slots.map((s) => (s?.notes ?? []).filter((n) => n.code.startsWith('remove-debuff-')));

  it('notes on her slot when more allies than 2 are debuffed', () => {
    const raw = rawDefinition<{ skills: { skill1: { effects: Record<string, unknown>[] } } }>(MAST);
    const grant = raw.skills.skill1.effects.find((e) => e['state'] === 'drunken')!;
    grant['target'] = 'allies';
    const notes = removalNotes({
      ...team([]),
      slots: [fixedSlot(304), fixedSlot(COCOA), fixedSlot(MAST, { definition: raw })],
      controlledSlot: 2,
    });
    expect(notes[1]!.map((n) => [n.level, n.code])).toEqual([['approx', 'remove-debuff-targets']]);
    expect(notes[0]).toEqual([]);
    expect(notes[2]).toEqual([]);
  });

  it('notes that the earliest debuffs are removed when an ally has more debuffs than the count', () => {
    const effect = {
      effectIndex: 0,
      source: { resourceId: COCOA, skill: 'skill1', name: { ja: '解除', en: 'Cleanse' } },
    };
    const record = { frame: 10, sourceSlotIndex: 1, effect, guess: 'states', limit: 1 };
    const history = { removeDebuffGuesses: [record, { ...record, frame: 20 }] } as unknown as TeamPlan['history'];
    expect(removeDebuffNotes(history, 0)).toEqual([]);
    expect(removeDebuffNotes(history, 1)).toEqual([
      {
        level: 'approx',
        code: 'remove-debuff-states',
        message: {
          ja: 'デバフ解除（解除）で、デバフが 1 個より多く付いた味方がいた時が 2 回あった。ゲーム内の説明どおり、先に付いた順に 1 個を外した。同じ時に付いたデバフどうしの順と、解除と同時に付いたデバフの扱いは確かめていない',
          en: 'Debuff removal (Cleanse) found an ally with more than 1 debuffs 2 time(s). As the in-game description says, the model removes the 1 earliest. The order of debuffs applied at the same time, and debuffs applied at the same time as the removal, are unverified',
        },
      },
    ]);
  });

  it('does not note with the current definitions', () => {
    expect(removalNotes(team([304, COCOA, MAST])).flat()).toEqual([]);
  });
});

// 課題 2-105（plan/design-maids.md 9 節。V-1057）: アンカー：イノセントメイドの S1 は、3 回目からのフルバーストの始まりに、ほろ酔いを 1 個減らす
// （最後の 1 段は残す）。録画 1693 の編成
describe('アンカー：イノセントメイドのスタック可能デバフのスタック量▼', () => {
  const ANCHOR = 355;
  const SLOT = 2;
  const run = (ids: readonly number[], definition?: unknown) => {
    const base = team(ids);
    const plan = planTeamRun({
      ...base,
      controlledSlot: SLOT,
      slots: base.slots.map((s, i) => (i === 1 && definition !== undefined ? fixedSlot(ids[1]!, { definition }) : s)),
    });
    const drunken = stateItemsOf(plan).filter((s) => s.state === 'drunken' && s.slotIndex === SLOT);
    const levelAt = (f: number) =>
      Math.max(0, ...drunken.filter((s) => s.start < f && f <= s.end).map((s) => s.stack ?? 1));
    return {
      windows: plan.schedule!.fullBurstWindows.map((w) => ({
        before: levelAt(w.start),
        after: levelAt(w.start + 2),
        end: levelAt(w.end),
      })),
      hangovers: stateItemsOf(plan).filter((s) => s.state === 'hangover').length,
    };
  };

  it('takes one stack at each Full Burst start from the third', () => {
    const { windows, hangovers } = run([82, ANCHOR, MAST, 308]);
    expect(windows.length).toBeGreaterThanOrEqual(5);
    windows.forEach(({ before, after, end }, n) => {
      expect(after).toBe(n < 2 ? before : before - 1);
      expect(end).toBe(after);
    });
    // 3 から減った回があり、二日酔いは 3 のまま終わった 1・2 回目の分だけ
    expect(windows.slice(2).some((w) => w.before === 3)).toBe(true);
    expect(hangovers).toBe(windows.slice(0, 2).filter((w) => w.end === 3).length);
  });

  it('also takes one stack of an unnamed debuff (Modernia max ammo, C-1881), but not of her buff', () => {
    const plan = planTeamRun({ ...team([82, ANCHOR, 260]), controlledSlot: SLOT });
    const levelAt = (stat: 'maxAmmo' | 'critDamage', f: number) =>
      Math.max(
        0,
        ...itemsOf(plan.history, { holder: SLOT, stat })
          .filter((i) => i.sourceSlotIndex === SLOT && i.start < f && f <= i.end)
          .map((i) => i.stack ?? 1),
      );
    const starts = plan.schedule!.fullBurstWindows.map((w) => w.start);
    expect(starts.length).toBeGreaterThanOrEqual(5);
    starts.slice(1).forEach((s, n) => {
      expect(levelAt('maxAmmo', s)).toBe(5);
      expect(levelAt('maxAmmo', s + 2)).toBe(n < 1 ? 5 : 4);
      expect(levelAt('critDamage', s + 2)).toBe(5);
    });
  });

  it('keeps the last stack (the first Full Burst starts at one stack; the trigger changed to every Full Burst)', () => {
    const raw = rawDefinition<{ skills: { skill1: { effects: Record<string, unknown>[] } } }>(ANCHOR);
    const change = raw.skills.skill1.effects.find((e) => e['kind'] === 'stackChange')!;
    change['trigger'] = { count: 'fullBurstStart', atLeast: 1 };
    expect(run([82, ANCHOR, MAST, 308], raw).windows[0]).toEqual({ before: 1, after: 1, end: 1 });
  });

  it('changes nothing without a stackable debuff on the team (the effect removed from the definition)', () => {
    const raw = rawDefinition<{ skills: { skill1: { effects: Record<string, unknown>[] } } }>(ANCHOR);
    raw.skills.skill1.effects = raw.skills.skill1.effects.filter((e) => e['kind'] !== 'stackChange');
    const base = team([82, ANCHOR, 308]);
    const without = {
      ...base,
      slots: base.slots.map((s, i) => (i === 1 ? fixedSlot(ANCHOR, { definition: raw }) : s)),
    };
    expect(runSimulation(without).totalDamage).toBe(runSimulation(base).totalDamage);
  });
});
