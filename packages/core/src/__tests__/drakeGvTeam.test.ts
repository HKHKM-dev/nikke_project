// ドレイク：グレイトヴィラン編（plan/design-drake-gv.md）: ドレイク：グレイトヴィラン（104）を含む編成で、S1 の使用武器変更（オーバーオーバードライブ）が
// フルバーストの始まりに付いて撃ち切りで終わり（的のジャンプでハイドしても込め直さない）、終わるフレームに残弾数 100% 低下が元の SG に起きること、S2 の最大HP のみ▲ が
// フルバーストの終わりごとに 1 スタック足されて 4 で止まり、遅刻の攻撃力▲がその最終最大HP を追うこと、バーストスキルダメージが 1 ヒットで
// 出ることを見る（C-1427〜C-1430）。
import { describe, expect, it } from 'vitest';
import { hitFramesOf } from '../sim/burst/schedule.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { firingParams } from '../sim/frame/firing.ts';
import {
  drainAmmo,
  initialShooter,
  refillAmmo,
  resumeKeptShooter,
  type ShooterState,
  stepShooter,
} from '../sim/frame/shooter.ts';
import { runSimulation } from '../sim/engine.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import type { TeamInput, TeamSlotInput } from '../team.ts';
import { DEFAULT_WEAPON_MODEL } from '../weapons.ts';
import { fixedSlot, fixedTeam, rangeEnemyWithEvents, rawDefinition } from './teamHelpers.ts';

const DRAKE_GV = 104;
const SHOTS = 6;
const MAX_HP_ONLY = 0.105;
const LATE = 0.0623;

/** 撮影の編成。ドレイク：グレイトヴィランは 3 枠目（操作） */
function rangeTeam(ids: readonly number[]): TeamInput {
  const slots = ids.map((id): TeamSlotInput => fixedSlot(id, { conditionMode: 'auto' }));
  return fixedTeam(slots, 2, { enemy: rangeEnemyWithEvents() });
}

const TEAMS: Record<string, TeamInput> = {
  '撮影の編成（ココア + ソルジャーF.A. + ドレイク：グレイトヴィラン）': rangeTeam([311, 301, DRAKE_GV]),
  '実戦寄り（リター + クラウン + ドレイク：グレイトヴィラン + 紅蓮 + ソルジャーE.G.）': fixedTeam(
    [82, 330, DRAKE_GV, 222, 300],
    2,
  ),
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const d = input.slots.findIndex((s) => s?.character.resourceId === DRAKE_GV);
  const plan = planTeamRun(input);
  const windows = plan.schedule!.fullBurstWindows;
  const changeShots = plan.shots[d]!.weaponChangeShotFrames ?? [];
  const ends = (plan.shots[d]!.weaponChangeEnds ?? []).filter((f) => f < plan.frames);
  // 変更ごとの発（前の変更の終わりから、その変更の終わりまで）
  const runs = ends.map((e, k) => changeShots.filter((f) => f >= (ends[k - 1] ?? 0) && f < e));

  it('switches to Over Overdrive at each Full Burst start and returns after the last shot', () => {
    expect(windows.length).toBeGreaterThanOrEqual(2);
    expect(runs.length).toBeGreaterThanOrEqual(2);
    runs.forEach((run, k) => {
      // 最初の発は、持ち替えの時の元の SG の状態で武器が空くフレームから 99f（firstShotAfterSwapFrames）。窓の始まりからは、リロード中
      // （構え解除の明けた後）の 100f から、撃っている途中（構え解除 1 回分の後）の 113f まで（C-1566）。戻るのは最後の発の次のフレーム
      const start = windows.filter((w) => w.start <= run[0]!).at(-1)!.start;
      expect(run[0]! - start).toBeGreaterThanOrEqual(100);
      expect(run[0]! - start).toBeLessThanOrEqual(113);
      // 撮った編成（V-0818）の 1 回目は、元の SG を撃っている途中で持ち替える（1295-22）
      if (_name.startsWith('撮影の編成') && k === 0) expect(run[0]! - start).toBe(113);
      expect(ends[k]).toBe(run.at(-1)! + 1);
      // 味方の最大装弾数▲が無ければ 6 発（的のジャンプでハイドしても込め直さない）
      if (input.slots.every((s) => s === null || [311, 301, DRAKE_GV].includes(s.character.resourceId)))
        expect(run).toHaveLength(SHOTS);
      else expect(run.length).toBeGreaterThanOrEqual(SHOTS);
    });
  });

  it('empties the base SG on the frame the change ends', () => {
    const decreases = plan.instants
      .filter((a) => a.slotIndex === d && a.effect.kind === 'ammoDecrease')
      .map((a) => a.frame);
    expect(decreases).toEqual(ends);
  });

  it('adds one max HP only stack at each Full Burst end up to four, and the Late ATK increase follows', () => {
    const stacks = itemsOf(plan.history, {
      holder: d,
      kind: 'timed',
      named: false,
      skill: 'skill2',
      stat: 'maxHpOnly',
    });
    const fbEnds = windows.map((w) => w.end).filter((f) => f < plan.frames);
    expect(stacks.length).toBeGreaterThan(0);
    expect([...new Set(stacks.map((w) => w.start))].sort((a, b) => a - b)).toEqual(fbEnds.slice(0, 4));
    const sim = runSimulation(input);
    const lateAt = (f: number) =>
      sim.slots[d]!.segments.find((g) => g.start <= f && f < g.end)!.buffs.attackParts.find(
        (x) => x.source === '104.skill2',
      )!.flat;
    // 1 スタックごとの上がり幅は、ドレイク：グレイトヴィランのバフ前の最大HP × 最大HP のみ▲ × 遅刻（味方のほかの最大HP▲によらない）
    const steps = fbEnds.slice(0, 4).map((f) => lateAt(f + 1) - lateAt(f - 1));
    const hp = steps[0]! / (MAX_HP_ONLY * LATE);
    expect(hp).toBeGreaterThan(1_000_000);
    for (const step of steps) expect(step).toBeCloseTo(hp * MAX_HP_ONLY * LATE, 3);
  });

  it('hits the Burst skill damage once per Burst', () => {
    const mine = plan.schedule!.activations.filter((a) => a.slotIndex === d);
    expect(mine.length).toBeGreaterThan(0);
    for (const a of mine) expect(hitFramesOf(a)).toHaveLength(1);
  });
});

it.each([
  [2, 2.5],
  [0, 1],
])(
  'gives an Over Overdrive shot 15 pellets of gauge, times 2.5 only when controlled (操作の枠 %i、V-1020)',
  (controlled, full) => {
    const { character, ...slot } = fixedSlot(DRAKE_GV, { conditionMode: 'auto' });
    const slots = [fixedSlot(311), fixedSlot(301), { character, ...slot }];
    const r = runSimulation(fixedTeam(slots, controlled, { enemy: rangeEnemyWithEvents() }));
    const log = r.shots[2]!;
    const gaugePerPellet = (f: number) =>
      r.shotGauges.find((g) => g.slotIndex === 2 && g.shotFrame === f)!.energy /
      log.pelletHits![log.frames.indexOf(f)]!;
    expect(gaugePerPellet(log.frames[0]!)).toBeCloseTo(4000, 6);
    // pelletHits は変更前の武器の 10 ペレットで数えた当たりなので、15 ペレットの発は 1.5 倍になる
    expect(gaugePerPellet(log.weaponChangeShotFrames![0]!)).toBeCloseTo(4000 * 1.5 * full, 6);
    // 的のジャンプの始まりにチャージの途中でも撃たない（C-1814）
    expect(log.partialShots).toBeUndefined();
  },
);

it('counts pellet count increases once on Over Overdrive shots (V-1020)', () => {
  // レオナ（382）のペレット数▲ 5 個は 10 秒、イサベル（231）のフルバーストは 5 秒
  const r = runSimulation(
    fixedTeam(
      [82, 382, 231, DRAKE_GV].map((id) => fixedSlot(id)),
      3,
    ),
  );
  const log = r.shots[3]!;
  const ratios = log.weaponChangeShotFrames!.map((f) => {
    const energy = r.shotGauges.find((g) => g.slotIndex === 3 && g.shotFrame === f)!.energy;
    return energy / log.pelletHits![log.frames.indexOf(f)]!;
  });
  // pelletHits は▲を入れた基礎の武器の 15 ペレットで数えた当たり。変更後は 15 + 5 = 20 ペレット
  expect(ratios.length).toBeGreaterThan(0);
  for (const x of ratios) expect(x).toBeCloseTo((4000 * 2.5 * 20) / 15, 6);
});

// 発の critPellets ÷ 会心率 ÷ pelletHits（基礎の武器のペレットの当たり）= 変更後と基礎のペレットの数の比。レオナ（382）のペレット数▲ 5 個は、
// 変更後と基礎のそれぞれに足す。固定（どちらも 1 個）は使用武器変更を持つキャラに無いので、S1 に書き足した定義で見る
const ZWEI = 390;
it.each<[string, number, readonly number[], boolean, number]>([
  ['ドレイク：グレイトヴィラン、▲なし', DRAKE_GV, [82, 330, 231], false, 15 / 10],
  ['ドレイク：グレイトヴィラン、▲5', DRAKE_GV, [82, 382, 231], false, 20 / 15],
  ['ドレイク：グレイトヴィラン、固定', DRAKE_GV, [82, 330, 231], true, 1],
  ['ドレイク：グレイトヴィラン、▲5 と固定', DRAKE_GV, [82, 382, 231], true, 1],
  ['ツバイ、▲なし', ZWEI, [330, 231], false, 1 / 5],
])('counts critical pellets of a changed weapon by its own pellet count (%s)', (_name, id, allies, single, ratio) => {
  const changer = fixedSlot(id, {
    edit: (raw) => {
      if (single)
        raw.skills.skill1!.effects.push({
          kind: 'timed',
          trigger: 'battleStart',
          target: 'self',
          buffType: 'buff',
          stat: 'singlePellet',
          durationSeconds: 180,
        });
    },
  });
  const r = runSimulation(fixedTeam([...allies.map((a) => fixedSlot(a)), changer], allies.length));
  const log = r.shots[allies.length]!;
  const ratios = log.weaponChangeShotFrames!.map((f) => {
    const k = log.frames.indexOf(f);
    return log.critPellets![k]! / (log.critHits![k]! / log.hits![k]!) / log.pelletHits![k]!;
  });
  expect(ratios.length).toBeGreaterThan(0);
  for (const x of ratios) expect(x).toBeCloseTo(ratio, 9);
});

it('counts the ally gauge of Over Overdrive shots by 15 pellets (C-0627)', () => {
  // アニス：スター（17）の味方のゲージは、SG の味方の当たったペレットごとに足す。バースト II は
  // アルカナ：フォーチュンメイト（583。ペレット数▲は自分だけ）
  const r = runSimulation(
    fixedTeam(
      [82, 17, 583, DRAKE_GV].map((id) => fixedSlot(id)),
      2,
    ),
  );
  const log = r.shots[3]!;
  const changed = new Set(log.weaponChangeShotFrames);
  // 味方のゲージは着弾のフレームに足す
  const perPellet = (f: number) => {
    const at = r.shotGauges.find((x) => x.slotIndex === 3 && x.shotFrame === f)?.frame;
    const g = r.allyGauges.find((x) => x.slotIndex === 3 && x.frame === at);
    return g === undefined ? [] : [g.energy / log.pelletHits![log.frames.indexOf(f)]!];
  };
  const base = log.frames.filter((f) => !changed.has(f)).flatMap(perPellet);
  const over = [...changed].flatMap(perPellet);
  expect(base.length).toBeGreaterThan(0);
  expect(over.length).toBeGreaterThan(0);
  // 最初の数発は、アニス：スターの最初の発が着く前の量（C-0620）なので、最後の発を基準にする
  for (const x of over) expect(x / base.at(-1)!).toBeCloseTo(1.5, 6);
});

describe('元の SG の残弾（returnKeepsAmmo。C-1807）', () => {
  const shot = fixedSlot(DRAKE_GV).character.shot;
  const params = { ...firingParams(shot), maxAmmo: 13 };
  const WAIT = 23;
  /** 持ち替えの時の残弾 ammo と、次の発までの進み acc で戻し、同じフレームに 100% 引く。次の発までのフレーム（リロードなら null） */
  const back = (ammo: number, acc: number) => {
    const state: ShooterState = {
      ...initialShooter(shot),
      phase: 'ready',
      ammo,
      acc,
      shotsInMagazine: 3,
      spunShots: 3,
      wait: 0,
    };
    resumeKeptShooter(state, shot, DEFAULT_WEAPON_MODEL, params, WAIT);
    stepShooter(state, shot, DEFAULT_WEAPON_MODEL, params);
    drainAmmo(state, params.maxAmmo, shot, DEFAULT_WEAPON_MODEL, params);
    const left = state.ammo;
    if (state.phase === 'reloading') return { left, wait: null };
    let wait = 1;
    while (stepShooter(state, shot, DEFAULT_WEAPON_MODEL, params) === 0) wait += 1;
    return { left, wait };
  };

  it('takes 100% of the max ammo off the rounds kept at the switch, and reloads only when none are left', () => {
    expect([9, 13, 14, 17, 20].map((ammo) => back(ammo, 0.5).left)).toEqual([0, 0, 1, 4, 7]);
    expect(back(13, 0.5).wait).toBeNull();
    expect(back(14, 0.5).wait).not.toBeNull();
  });

  it('fires after the longer of the wait and the time left to the next shot', () => {
    expect(back(17, 0.95).wait).toBe(WAIT);
    expect(back(17, 0.5).wait).toBe(WAIT);
    // 撃った直後の持ち替えは、90rpm の 1 発分が残る
    expect(back(17, 0).wait).toBeGreaterThanOrEqual(38);
    expect(back(17, 0).wait).toBeLessThanOrEqual(40);
  });

  it('keeps firing without a reload in the recorded team when an ammo buff expires during the change', () => {
    const slots = [82, 195, 514, DRAKE_GV, 103].map((id): TeamSlotInput => fixedSlot(id, { conditionMode: 'auto' }));
    const plan = planTeamRun(fixedTeam(slots, 2, { enemy: rangeEnemyWithEvents() }));
    const log = plan.shots[3]!;
    const gaps = log.weaponChangeEnds!.map((e) => log.frames.find((f) => f >= e)! - e).filter((g) => g >= 0);
    expect(gaps.some((g) => g < 45)).toBe(true);
    expect(gaps.some((g) => g > 80)).toBe(true);
  });

  it('keeps the rounds of the base SG when an ally refills ammo during the change', () => {
    const slots = [82, 72, DRAKE_GV, 103, 195].map((id): TeamSlotInput => fixedSlot(id, { conditionMode: 'auto' }));
    const plan = planTeamRun(fixedTeam(slots, 2, { enemy: rangeEnemyWithEvents() }));
    const log = plan.shots[2]!;
    const changed = log.weaponChangeShotFrames!;
    const runs = log.weaponChangeEnds!.map((end, k, ends) => ({
      start: changed.find((f) => f >= (ends[k - 1] ?? 0))!,
      end,
    }));
    const refills = plan.instants.filter((a) => a.slotIndex === 2 && a.effect.kind === 'ammoRefill' && a.amount !== 0);
    expect(refills.length).toBeGreaterThan(0);
    expect(refills.filter((a) => runs.some((r) => a.frame >= r.start && a.frame < r.end))).toEqual([]);
    // ディーゼルの弾丸チャージが変更の途中に来る回も、残弾が残ってリロードせずに撃つ
    const gaps = runs.map((r) => log.frames.find((f) => f >= r.end)! - r.end);
    expect(gaps.some((g) => g < 45)).toBe(true);
  });

  it('fires a charge weapon after the wait alone, without the charge held before the switch (Laplace. C-1830, C-1831)', () => {
    const slots = [82, 600, 271, DRAKE_GV, 103].map((id): TeamSlotInput => fixedSlot(id, { conditionMode: 'auto' }));
    const log = planTeamRun(fixedTeam(slots, 2, { enemy: rangeEnemyWithEvents() })).shots[4]!;
    const changed = log.weaponChangeShotFrames!;
    const gaps = log.weaponChangeEnds!.flatMap((end) => {
      const next = log.frames.find((f) => f >= end);
      return next === undefined ? [] : [next - changed.filter((f) => f < end).at(-1)!];
    });
    // 残弾が 0 になった回はリロードする
    expect(gaps.some((g) => g > 200)).toBe(true);
    expect(Math.min(...gaps)).toBe(82);
  });

  it('does not lose the kept rounds to a refill on the frame the change ends', () => {
    const state: ShooterState = { ...initialShooter(shot), phase: 'ready', ammo: 17, acc: 0.5, wait: 0 };
    resumeKeptShooter(state, shot, DEFAULT_WEAPON_MODEL, params, WAIT);
    refillAmmo(state, 3, shot, DEFAULT_WEAPON_MODEL, params);
    drainAmmo(state, params.maxAmmo, shot, DEFAULT_WEAPON_MODEL, params);
    expect(state.ammo).toBe(4);
    // 残弾数減少の後の弾丸チャージは、ふだんどおり入る
    refillAmmo(state, 3, shot, DEFAULT_WEAPON_MODEL, params);
    expect(state.ammo).toBe(7);
  });

  it('accepts the field only with returnFirstShotFrames', () => {
    const raw = structuredClone(rawDefinition(DRAKE_GV)) as {
      skills: { skill1: { effects: Record<string, unknown>[] } };
    };
    expect(() => parseSkillDefinition(raw)).not.toThrow();
    delete raw.skills.skill1.effects[0]!.returnFirstShotFrames;
    expect(() => parseSkillDefinition(raw)).toThrow(/returnKeepsAmmo needs returnFirstShotFrames/);
  });
});
