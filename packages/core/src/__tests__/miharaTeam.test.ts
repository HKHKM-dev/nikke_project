// 2 段目の段 1 の PR 3（plan/design-skill-stage1.md 2.3 節）: ミハラ（161）の定義。S2 のペインロード 1・2（使用回数別・下位効果の
// スタック適用）と、バーストの「ペインロード2の状態なら」の追加ダメージ。追加ダメージは同じ発動で付いたペインロード 2 を見ず、
// 3 回目のバーストから出る（V-0432）。ミハラのバースト編（plan/design-mihara-burst-hits.md）: バーストスキルダメージは 3 等分の 3 ヒット
// （C-0564・C-0575）、追加ダメージは 3 ヒットのそれぞれに出てフルバースト補正が乗る（C-0565）
import { describe, expect, it } from 'vitest';
import type { EnemyInput } from '../sim/damage.ts';
import { burstDelaysOf } from '../burstDelays.ts';
import { effectFrameOf, hitFramesOf, isInFullBurst } from '../sim/burst/schedule.ts';
import { planTeamRun } from '../sim/frame/plan.ts';
import { applyCompositionToTeam } from '../skills/composition.ts';
import { itemsOf } from '../sim/effects/holders.ts';
import { parseSkillDefinition } from '../skills/parse/definition.ts';
import { staticStatesOf } from '../skills/types.ts';
import type { TeamInput } from '../team.ts';
import { gameSecondsToFrames } from '../time.ts';
import { characterOf, rawDefinition } from './data.ts';
import { fixedEnemy, fixedSlot, fixedTeam } from './teamHelpers.ts';

const MIHARA = 161;
const definition = (id: number) => parseSkillDefinition(rawDefinition(id));
describe('ミハラ（161）の定義', () => {
  it('grants Highway to Hell 1 from the first Burst and 2 from the second, and is not static', () => {
    const def = definition(MIHARA);
    expect(
      def.skills.skill2.effects.map((e) =>
        e.kind === 'timed' && e.state !== undefined ? [e.state, e.trigger] : e.kind,
      ),
    ).toEqual([
      ['highwayToHell1', { count: 'burstUse', atLeast: 1 }],
      ['highwayToHell2', { count: 'burstUse', atLeast: 2 }],
    ]);
    expect(staticStatesOf(def)).toEqual([]);
    expect(def.skills.burst.effects[1]).toMatchObject({
      kind: 'damage',
      trigger: 'burstUse',
      damageType: 'additional',
      condition: { selfState: { state: 'highwayToHell2', present: true } },
      perBurstHit: true,
    });
    expect(burstDelaysOf(characterOf(MIHARA))).toEqual({ hitFrames: 17, effectFrames: 0, hitOffsets: [0, 10, 22] });
  });

  it('gives the additional damage from the third Burst on, not seeing Highway to Hell 2 granted by the same Burst (V-0432。ラム + デルタ + ミハラ)', () => {
    const m = 2;
    const enemy: EnemyInput = fixedEnemy({ element: 'Wind' });
    const input: TeamInput = fixedTeam([fixedSlot(822), fixedSlot(20), fixedSlot(MIHARA)], m, { enemy });
    const plan = planTeamRun(applyCompositionToTeam(input));
    const bursts = plan.schedule!.activations.filter((a) => a.slotIndex === m);
    expect(bursts.length).toBeGreaterThanOrEqual(3);
    const applied = (state: 'highwayToHell1' | 'highwayToHell2') =>
      plan.history.applications.filter((a) => a.slotIndex === m && a.state === state).map((a) => a.frame);
    const effectFrames = applied('highwayToHell1');
    expect(effectFrames).toHaveLength(bursts.length);
    expect(applied('highwayToHell2')).toEqual(effectFrames.slice(1));
    // ペインロード 2 は 45 秒で、CT 40 秒より長いので、2 回目に付いてから戦闘の終わりまで続く
    const items = itemsOf(plan.history, { holder: m, state: 'highwayToHell2' });
    expect(items.map((i) => i.start)).toEqual([effectFrames[1]]);
    expect(gameSecondsToFrames(45)).toBeGreaterThan(gameSecondsToFrames(40));
    expect(bursts.map(effectFrameOf)).toEqual(effectFrames);
    // 追加ダメージは 3 回目以降のバーストで出る。2 回目は、同じ発動で付いたペインロード 2 を見ないので出ない。
    // 1 回のバーストで、バーストスキルダメージの 3 ヒットのそれぞれと同じフレームに出て、フルバースト補正が乗る
    const additional = plan.skillHits.filter((h) => h.slotIndex === m && h.effect.source.skill === 'burst');
    expect(additional.map((h) => h.frame)).toEqual(bursts.slice(2).flatMap(hitFramesOf));
    for (const h of additional) {
      expect(isInFullBurst(plan.schedule!, h.frame)).toBe(true);
      expect(h.hit.boost.fullBurst).toBe(0.5);
      expect(h.hit.multiplier).toBeCloseTo(2.664, 6);
    }
  });

  it('rejects perBurstHit without the trigger burstUse or with delayFrames', () => {
    const def = rawDefinition<{ skills: { burst: { effects: Record<string, unknown>[] } } }>(161);
    const withEffect = (patch: Record<string, unknown>) => {
      const copy = structuredClone(def);
      copy.skills.burst.effects[1] = { ...copy.skills.burst.effects[1], ...patch };
      return () => parseSkillDefinition(copy);
    };
    expect(withEffect({})).not.toThrow();
    expect(withEffect({ trigger: 'battleStart' })).toThrow(/perBurstHit needs the trigger "burstUse"/);
    expect(withEffect({ delayFrames: 3 })).toThrow(/perBurstHit cannot be used with delayFrames/);
    expect(withEffect({ perBurstHit: false })).toThrow(/expected true/);
  });
});
