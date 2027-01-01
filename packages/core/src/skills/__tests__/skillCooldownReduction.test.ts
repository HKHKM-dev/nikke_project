// センチ編（plan/design-centi.md 2 節）: 即時の「スキル N のクールタイム X%▼」（skillCooldownReduction）・きっかけ「スキル N を発動した時」
// （{ skillFired }）・timed のクールタイムの印（cooldown）の読み込みと、減らす操作（cooldownTimer の cut）、1 パス目の発動と timed の窓。
// sim は、センチ（80）の基礎版の説明文の値でインラインの定義を組んで回す（周期の秒は仕組みを見るための仮の値で、実測ではない）
import { describe, expect, it } from 'vitest';
import { fixedTeam, fixedSlot, effectWindows } from '../../__tests__/teamHelpers.ts';
import { runSimulation } from '../../sim/engine.ts';
import { gameSecondsToFirstFrame, gameSecondsToFrames } from '../../time.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { cooldownTimer } from '../../sim/effects/triggerFrames.ts';

const CENTI = 80;
type Effect = Record<string, unknown>;
const none = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
const entry = (effects: Effect[]) => (effects.length > 0 ? { effects } : none);
const def = (skill1: Effect[], skill2: Effect[] = []) => ({
  formatVersion: 1,
  resourceId: CENTI,
  checkedAt: '2026-11-14',
  skills: { skill1: entry(skill1), skill2: entry(skill2), burst: none },
});

/** 仕組みを見るための仮の周期（秒） */
const PERIOD = 10;
const s2Attack: Effect = {
  kind: 'timed',
  trigger: { everySeconds: PERIOD, cooldown: true },
  target: 'allies',
  buffType: 'buff',
  stat: 'attack',
  ref: 1,
  durationRef: 2,
};
const cut: Effect = {
  kind: 'skillCooldownReduction',
  trigger: { count: 'fullChargeShot' },
  target: 'self',
  slot: 'skill2',
  percentRef: 1,
};
const onS2: Effect = {
  kind: 'timed',
  trigger: { skillFired: 'skill2' },
  target: 'self',
  buffType: 'buff',
  stat: 'attackDamage',
  ref: 1,
  durationSeconds: 1,
};

describe('読み込み', () => {
  const fails = (skill1: Effect[], skill2: Effect[], re: RegExp) =>
    expect(() => parseSkillDefinition(def(skill1, skill2))).toThrow(re);

  it('parses the reduction, the skillFired trigger and the cooldown mark on timed', () => {
    const parsed = parseSkillDefinition(def([cut, onS2], [s2Attack]));
    expect(parsed.skills.skill1.effects[0]).toEqual(cut);
    expect(parsed.skills.skill1.effects[1]).toMatchObject({ trigger: { skillFired: 'skill2' } });
    expect(parsed.skills.skill2.effects[0]).toMatchObject({ trigger: { everySeconds: PERIOD, cooldown: true } });
  });

  it('needs a cooldown timer in the slot it reads', () => {
    fails([cut], [], /skill2 needs a cooldown timer/);
    fails([onS2], [], /skill2 needs a cooldown timer/);
    fails([cut], [{ ...s2Attack, trigger: { everySeconds: PERIOD } }], /skill2 needs a cooldown timer/);
  });

  it('rejects malformed reductions', () => {
    fails([{ ...cut, target: 'allies' }], [s2Attack], /must target "self"/);
    fails([{ ...cut, slot: 'burst' }], [s2Attack], /slot/);
    fails([{ ...cut, percentRef: undefined }], [s2Attack], /percentRef/);
    fails([{ ...cut, ref: 1 }], [s2Attack], /unknown field/);
    fails([{ ...cut, trigger: 'burstUse' }], [s2Attack], /needs a shot count trigger/);
    fails([{ ...cut, trigger: { count: 'fullChargeShot', chance: 50 } }], [s2Attack], /chance/);
    fails([{ ...cut, trigger: { count: 'fullChargeShot', stacksRef: 1 } }], [s2Attack], /only takes count, every/);
  });

  it('keeps skillFired to timed without a delay, and the cooldown timed delay off first-pass stats', () => {
    fails(
      [{ kind: 'damage', trigger: { skillFired: 'skill2' }, ref: 1, damageType: 'skill' }],
      [s2Attack],
      /only allowed in timed/,
    );
    fails([{ ...onS2, trigger: { skillFired: 'burst' } }], [s2Attack], /skillFired/);
    fails([{ ...onS2, delayFrames: 3 }], [s2Attack], /delayFrames needs a shot count trigger/);
    fails([], [{ ...s2Attack, delayFrames: 3 }], /tracked inside the first pass/);
    expect(
      parseSkillDefinition(def([], [{ ...s2Attack, stat: 'attackDamage', delayFrames: 3 }])).skills.skill2.effects[0],
    ).toMatchObject({
      delayFrames: 3,
    });
    expect(() =>
      parseSkillDefinition({ ...def([], []), skills: { ...def([], []).skills, burst: { effects: [s2Attack] } } }),
    ).toThrow(/only allowed in skill1 and skill2/);
    fails([], [{ ...s2Attack, trigger: { everySeconds: PERIOD, cooldown: true, atStart: true } }], /carry or atStart/);
  });
});

describe('減らす操作（cooldownTimer の keep）', () => {
  /** keeps（フレーム → 残りに掛ける割合）を当てて、1 から frames − 1 まで回した発動 */
  const run = (long: number, keeps: Record<number, number>, frames: number) => {
    const tick = cooldownTimer(long);
    const out: number[] = [];
    for (let f = 1; f < frames; f++) if (tick(f, undefined, () => undefined, keeps[f])) out.push(f);
    return out;
  };

  it('repeats the period without reductions', () => {
    expect(run(589, {}, 2000)).toEqual([589, 1178, 1767]);
  });

  it('multiplies the remaining, and counts the next period from the earlier fire', () => {
    // 100 で残り 489 を 0.9 倍 → 440.1。発動は 540.1 に達した最初のフレーム 541。その次は 541 + 589
    expect(run(589, { 100: 0.9 }, 1200)).toEqual([541, 1130]);
  });

  it('keeps the fraction of the remaining across reductions, and applies after the fire of the same frame', () => {
    // 100 と 200 で 0.5 倍 → 100 + 244.5 = 344.5、200 で残り 144.5 → 72.25 → 272.25。発動は 273
    expect(run(589, { 100: 0.5, 200: 0.5 }, 800)).toEqual([273]);
    // 589 の発動の後に掛ける（次は 589 + 589 × 0.5 = 883.5 → 884）
    expect(run(589, { 589: 0.5 }, 1000)).toEqual([589, 884]);
  });
});

describe('1 パス目の発動と窓（センチの単騎・仮の周期）', () => {
  const teamOf = (skill1: Effect[]) =>
    fixedTeam([], 0, { slots: [fixedSlot(CENTI, { definition: def(skill1, [s2Attack]) })] });
  const s2Starts = (sim: ReturnType<typeof runSimulation>) =>
    effectWindows(sim, 0, { resourceId: CENTI, skill: 'skill2', stat: 'attack' }).map((w) => w.start);
  const long = gameSecondsToFirstFrame(PERIOD);

  it('fires the cooldown timed on the period without reductions, from the frame after the fire', () => {
    const sim = runSimulation(teamOf([onS2]));
    const fires = Array.from({ length: Math.floor((sim.frames - 2) / long) }, (_, k) => (k + 1) * long);
    // 維持（5 秒）は周期より短いので窓は切れる
    expect(s2Starts(sim)).toEqual(fires.map((f) => f + 1));
    // S2 を発動した時の timed も同じフレームから 1 秒
    expect(effectWindows(sim, 0, { resourceId: CENTI, skill: 'skill1', stat: 'attackDamage' })).toEqual(
      fires.map((f) => ({ start: f + 1, end: f + 1 + gameSecondsToFrames(1) })),
    );
  });

  it('starts the delayed cooldown timed delayFrames after the fire, and drops windows past the battle end', () => {
    const plain = runSimulation(teamOf([]));
    const fires = Array.from({ length: Math.floor((plain.frames - 2) / long) }, (_, k) => (k + 1) * long);
    const startsWith = (delayFrames: number) =>
      effectWindows(
        runSimulation(
          fixedTeam([], 0, {
            slots: [fixedSlot(CENTI, { definition: def([], [{ ...s2Attack, stat: 'attackDamage', delayFrames }]) })],
          }),
        ),
        0,
        { resourceId: CENTI, skill: 'skill2', stat: 'attackDamage' },
      ).map((w) => w.start);
    // 遅れ 1 は遅れ無しと同じ（発動の次のフレーム）
    expect(startsWith(1)).toEqual(fires.map((f) => f + 1));
    // 最後の発動の遅れの後が戦闘の外になる遅れ
    const late = plain.frames - fires.at(-1)! + 5;
    expect(late).toBeLessThan(long);
    expect(startsWith(late)).toEqual(fires.slice(0, -1).map((f) => f + late));
  });

  it('multiplies the remaining by (1 − 9.16%) on every full charge shot', () => {
    const sim = runSimulation(teamOf([cut, onS2]));
    const shots = new Set(sim.shots[0]!.frames);
    const tick = cooldownTimer(long);
    const fires: number[] = [];
    for (let f = 1; f < sim.frames - 1; f++)
      if (tick(f, undefined, () => undefined, shots.has(f) ? 1 - 9.16 / 100 : undefined)) fires.push(f);
    expect(fires.length).toBeGreaterThan(Math.floor(sim.frames / long));
    expect(s2Starts(sim)).toEqual(fires.map((f) => f + 1));
  });
});

describe('発動の待ち（cooldownTimer の hold。plan/design-snow-white.md 8.3 節の論点 7）', () => {
  /** [from, to) のフレームを待たせて、1 から frames − 1 まで回した発動 */
  const run = (long: number, from: number, to: number, frames: number) => {
    const tick = cooldownTimer(long);
    const out: number[] = [];
    for (let f = 1; f < frames; f++)
      if (tick(f, undefined, () => undefined, undefined, from <= f && f < to)) out.push(f);
    return out;
  };

  it('fires on the first frame after the wait and counts the next period from there', () => {
    expect(run(589, 500, 650, 1500)).toEqual([650, 1239]);
  });

  it('leaves the schedule as it is when no fire falls in the wait', () => {
    expect(run(589, 600, 700, 1500)).toEqual([589, 1178]);
  });
});
