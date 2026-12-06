// ブレッディ：サンタシュトーレン編（plan/design-bready-santa-stollen.md 2 節）: 付与のスタックの数を HP が X% 以上の味方の数から取る
// stacksFrom の { allies: { hpAtLeastRef } } と、自分の状態の消去の delayFrames（バーストの遅れたヒットの後に消す）の検証と解決
import { describe, expect, it } from 'vitest';
import { characterOf, rawDefinition } from '../../__tests__/teamHelpers.ts';
import { parseSkillDefinition } from '../parse/definition.ts';
import { MAX_SKILL_LEVELS, resolveRemoveStates, resolveStateGrants } from '../resolve.ts';

type Effects = { effects: Record<string, unknown>[] };
type Raw = { skills: { skill1: Effects; skill2: Effects; burst: Effects } };
const SANTA_STOLLEN = 522;
const raw = rawDefinition<Raw>(SANTA_STOLLEN);
const character = characterOf(SANTA_STOLLEN);

const patched = (slot: keyof Raw['skills'], index: number, patch: Record<string, unknown>) => {
  const copy = structuredClone(raw);
  copy.skills[slot].effects[index] = { ...copy.skills[slot].effects[index], ...patch };
  return () => parseSkillDefinition(copy);
};
const GIFT = raw.skills.skill1.effects.findIndex((e) => e.state === 'lovelyPresent');
const SKILL1_CANCEL = raw.skills.skill1.effects.findIndex((e) => e.kind === 'cancelState');
const BURST_CANCEL = raw.skills.burst.effects.findIndex((e) => e.kind === 'cancelState');

describe('語彙の検証', () => {
  it('accepts the definition', () => {
    expect(() => parseSkillDefinition(raw)).not.toThrow();
  });

  it('takes stacksFrom { allies: { hpAtLeastRef } } and rejects other shapes', () => {
    const from = (stacksFrom: unknown) => patched('skill1', GIFT, { stacksFrom });
    expect(from({ allies: { hpAtLeastRef: 1, extra: 1 } })).toThrow(/extra/);
    expect(from({ allies: 1 })).toThrow(/expected \{ hpAtLeastRef \}/);
    expect(from({ allies: {} })).toThrow(/hpAtLeastRef/);
    expect(from({ others: 1 })).toThrow(/others/);
  });

  it('takes delayFrames on a cancel on self only with the trigger burstUse', () => {
    expect(patched('skill1', SKILL1_CANCEL, { delayFrames: 4 })).toThrow(/needs the trigger burstUse/);
    expect(patched('burst', BURST_CANCEL, { delayFrames: 0 })).toThrow(/delayFrames/);
  });
});

describe('解決', () => {
  it('resolves the HP threshold as a ratio of the slot level value', () => {
    const grants = resolveStateGrants(parseSkillDefinition(raw), character, MAX_SKILL_LEVELS).filter(
      (g) => g.state === 'lovelyPresent',
    );
    expect(grants.map((g) => g.stacksFrom)).toEqual([{ allies: { hpAtLeast: 0.5 } }, { allies: { hpAtLeast: 0.5 } }]);
    expect(grants.map((g) => g.maxStacks)).toEqual([5, 5]);
  });

  it('keeps delayFrames on the cancel of the cookies', () => {
    const cancels = resolveRemoveStates(parseSkillDefinition(raw), character, MAX_SKILL_LEVELS);
    expect(cancels.map((c) => [c.state, c.cancel, c.delayFrames])).toEqual([
      ['lovelyPresent', true, undefined],
      ['gingerbreadCookie', true, 4],
    ]);
  });
});
