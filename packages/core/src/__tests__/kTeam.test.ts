// K（41。V-0848）を含む編成で、S1 の傾く天秤（最後の弾丸ごと・1 マガジンに 1 回）と当たったペレットのクリティカルの追加ダメージ、
// S2 の正義の実現（味方全体・最後の弾丸ごとに付き直す）、フルバーストの終わりの解除、バーストの使用武器変更が意図どおりに出るか
import { describe, expect, it } from 'vitest';
import { effectiveMaxAmmo } from '../sim/frame/firing.ts';
import { runSimulation } from '../sim/engine.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { MAX_SKILL_LEVELS, resolvePassives } from '../skills/resolve.ts';
import type { TeamInput } from '../team.ts';
import { characterOf, rawDefinition } from './data.ts';
import { fixedTeam } from './teamHelpers.ts';
import { kindOf } from './kindOf.ts';

const K = 41;

describe('K の定義', () => {
  const def = parseSkillDefinition(rawDefinition(K));

  it('defines every line of S1, S2 and the Burst', () => {
    expect(def.skills.skill1.support).toBe('supported');
    expect(def.skills.skill1.effects.map(kindOf)).toEqual(['state', 'stackChange', 'damage', 'removeState']);
    expect(def.skills.skill2.support).toBe('supported');
    expect(def.skills.skill2.effects.map(kindOf)).toEqual(['state', 'removeState']);
    expect(def.skills.burst.support).toBe('supported');
    expect(def.skills.burst.effects.map(kindOf)).toEqual(['weaponChange', 'timed', 'timed']);
  });
});

const TEAMS: Record<string, TeamInput> = {
  '撮影 A の編成（K 単騎）': fixedTeam([K], 0),
  '撮影 B の編成（I-DOLL・フラワー + デルタ + K）': fixedTeam([304, 20, K], 2),
  '実戦寄り（リター + クラウン + K + アリス + ユニ）': fixedTeam([82, 330, K, 191, 160], 2),
};

describe.each(Object.entries(TEAMS))('編成: %s', (_name, input) => {
  const k = input.slots.findIndex((s) => s?.character.resourceId === K);
  const sim = runSimulation(input);
  const shots = sim.shots[k]!;
  const lastShots = shots.lastShotFrames ?? [];
  const fullBursts = sim.schedule?.fullBurstWindows ?? [];
  /** フレーム f の K の区間のバフ */
  const buffsAt = (f: number) => sim.slots[k]!.segments.find((s) => s.start <= f && f < s.end)!.trigger.buffs;
  /** フレーム f の K のクリティカル確率▲（傾く天秤の中身）の和 */
  const critUpAt = (f: number): number => buffsAt(f).critRate;

  it('stacks Tilted Scale by 30 once per magazine (not per muzzle), up to 100 (C-1498)', () => {
    expect(lastShots.length).toBeGreaterThan(3);
    // 1 本目のマガジンの最後の弾丸の前は 0、次のマガジンは 30 スタック（0.75% × 30）
    const first = lastShots[0]!;
    expect(critUpAt(first - 1)).toBe(0);
    expect(critUpAt(first + 2)).toBeCloseTo(0.225, 6);
    // バーストを使わない単騎では、2 本目の後は 60 スタック
    if (fullBursts.length === 0) expect(critUpAt(lastShots[1]! + 2)).toBeCloseTo(0.45, 6);
    for (let f = 0; f < sim.frames; f += 300) expect(critUpAt(f)).toBeLessThanOrEqual(0.75 + 1e-9);
  });

  it('gives Fulfillment of Righteousness to every ally at each last bullet, cutting K to 59 rounds (C-1497)', () => {
    for (let holder = 0; holder < input.slots.length; holder++) {
      const items = itemsOf(sim.history, { holder, state: 'fulfillmentOfRighteousness' });
      expect(items.length).toBeGreaterThan(0);
      // 付き直しで 10 秒を数え直すので、件の始まりは K の最後の弾丸のフレームの次
      for (const it of items) expect(lastShots).toContain(it.start - 1);
    }
    // ほかの味方の最大装弾数▲（リターの S1 など）が無い撮影の編成では、120 発の 51.13%▼ の四捨五入で 59 発
    const onlyK = input.slots.every((s) => s === null || [K, 304, 20].includes(s.character.resourceId));
    const maxAmmo = effectiveMaxAmmo(input.slots[k]!.character.shot.maxAmmo, buffsAt(lastShots[0]! + 2));
    if (onlyK) expect(maxAmmo).toBe(59);
    else expect(maxAmmo).toBeLessThan(120);
  });

  if (fullBursts.length === 0) {
    it('never uses the Burst (a lone Burst III), so Tilted Scale stays at 100 stacks', () => {
      expect(sim.schedule?.activations.filter((a) => a.slotIndex === k) ?? []).toEqual([]);
      expect(critUpAt(sim.frames - 1)).toBeCloseTo(0.75, 6);
    });
    return;
  }

  it('removes Tilted Scale and Fulfillment of Righteousness from every ally at the end of Full Burst (C-1502)', () => {
    for (const w of fullBursts) {
      if (w.end + 1 >= sim.frames) continue;
      for (let holder = 0; holder < input.slots.length; holder++) {
        for (const state of ['tiltedScale', 'fulfillmentOfRighteousness'] as const) {
          const held = itemsOf(sim.history, { holder, state }).some((it) => it.start <= w.end && w.end + 1 < it.end);
          // 同じフレームに付き直した件のほかは、終わりの次のフレームまでに閉じる
          if (held) expect(lastShots).toContain(w.end);
        }
      }
    }
  });

  it('deals several S1 additional damages on one weapon change shot, counting 10 pellets (C-1501)', () => {
    const changed = new Set(shots.weaponChangeShotFrames ?? []);
    const perFrame = new Map<number, number>();
    for (const h of sim.skillHits) {
      if (h.slotIndex !== k || h.effect.source.skill !== 'skill1') continue;
      perFrame.set(h.frame, (perFrame.get(h.frame) ?? 0) + 1);
    }
    // 変更後の武器の発の当たったペレットのクリティカルは、10 ペレット × 命中 × 会心率（二丁持ちの 2 を掛けない）
    shots.frames.forEach((f, i) => {
      if (!changed.has(f)) return;
      expect(shots.critPellets![i]).toBeCloseTo((shots.critHits![i]! / 2) * 10, 6);
    });
    expect(Math.max(...[...perFrame].filter(([f]) => changed.has(f)).map(([, n]) => n))).toBeGreaterThan(1);
    // 基礎の武器の発は 1 発に 1 回まで（2 ヒット × 会心率 は 4 より小さい）
    for (const [f, n] of perFrame) if (!changed.has(f)) expect(n).toBe(1);
  });
});

describe('正義の実現の最大装弾数▼（同一効果は重複不可。C-1746）', () => {
  // 録画 1593 の編成: K + クラウン + リター + モダニア + プリバティ（宝物あり）
  const team = fixedTeam([K, 330, 82, 260, 170], 2);
  team.slots[4]!.skills!.treasurePhase = 3;
  const sim = runSimulation(team);
  const maxAmmoAt = (i: number, f: number) =>
    effectiveMaxAmmo(
      team.slots[i]!.character.shot.maxAmmo,
      sim.slots[i]!.segments.find((s) => s.start <= f && f < s.end)!.trigger.buffs,
    );

  it.each([
    // [枠, フルバースト中 + リターの▲, フルバースト中, フルバーストの外で K の▼が付いている間]
    ['クラウン', 1, [284, 148, 147]],
    ['モダニア（自分の▼があるので、K の▼はいつも働かない）', 3, [208, 72, 224]],
    ['プリバティ', 4, [57, 30, 29]],
  ])('%s: yields while another Max Ammo ▼ is held', (_name, i, shown) => {
    expect([2600, 2900, 3350].map((f) => maxAmmoAt(i, f))).toEqual(shown);
  });

  it('does not stack between two K (plan/design-coop-mode.md 8 節)', () => {
    const input = fixedTeam([K, 330, 82, 170, K], 2);
    const two = runSimulation({ ...input, allowSameCharacter: true });
    const segments = two.slots[1]!.segments.map((s) => ({
      buffs: s.trigger.buffs,
      applied: s.timedEffects.filter((e) => e.noOverlap).map((e) => e.appliedAmount),
    }));
    const both = segments.filter((s) => s.applied.length === 2 && s.buffs.maxAmmoDown === 0);
    expect(both.length).toBeGreaterThan(0);
    for (const s of both) {
      expect(s.buffs.maxAmmoNoOverlap).toBeCloseTo(-0.5113, 4);
      expect(s.buffs.maxAmmoParts.filter((p) => p.noOverlap)).toHaveLength(1);
      expect([...s.applied].sort((a, b) => a - b)).toEqual([expect.closeTo(-0.5113, 4), 0]);
    }
    expect(() => runSimulation(input)).toThrow(/more than one slot/);
  });

  it('shows the yielded ▼ as applied 0', () => {
    const amountAt = (f: number) =>
      sim.slots[1]!.segments.find((s) => s.start <= f && f < s.end)!.timedEffects.find(
        (e) => e.stat === 'maxAmmo' && e.source.resourceId === K,
      )?.appliedAmount;
    expect(amountAt(2530)).toBeCloseTo(-0.5113, 4);
    expect(amountAt(2560)).toBe(0);
  });

  it('keeps noOverlap in the contents of a static state', () => {
    // 使い手はいないので、正義の実現を戦闘開始時から自分に付く状態に書き換えた定義で見る
    const raw = structuredClone(rawDefinition(K)) as { skills: { skill2: { effects: Record<string, unknown>[] } } };
    const { durationRef: _duration, ...grant } = raw.skills.skill2.effects[0]!;
    raw.skills.skill2.effects = [{ ...grant, trigger: 'battleStart', target: 'self', durationUntil: 'battleEnd' }];
    const passives = resolvePassives(parseSkillDefinition(raw), characterOf(K), MAX_SKILL_LEVELS);
    expect(passives.find((e) => e.stat === 'maxAmmo')).toMatchObject({ noOverlap: true });
  });

  it('accepts noOverlap only as true on a Max Ammo ▼', () => {
    const withContent = (content: object) => {
      const raw = structuredClone(rawDefinition(K)) as { skills: { skill2: { effects: { contents?: object[] }[] } } };
      Object.assign(raw.skills.skill2.effects[0]!.contents![0]!, content);
      return () => parseSkillDefinition(raw);
    };
    expect(withContent({})).not.toThrow();
    expect(withContent({ noOverlap: false })).toThrow(/noOverlap/);
    expect(withContent({ stat: 'reloadSpeed' })).toThrow(/noOverlap is only allowed/);
  });
});
