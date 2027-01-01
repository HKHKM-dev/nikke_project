// 条件の解決。
import type { SkillRaw } from '../../types.ts';
import type { EffectCondition } from '../types.ts';
import { skillValue } from './common.ts';

/**
 * 条件の Lv で決まる値を解く（selfState の stacksRef を、スロットの Lv の
 * 説明文の値を整数に丸めた stacks にする。plan/design-skill-stage3.md 1.4 節）。解いた後の条件は stacksRef を持たない。selfHp の
 * atMostRef も、スロットの Lv の値（% 表記）の atMost にする（plan/design-scarlet.md 2.2 節）。atLeastRef も atLeast にする（damage の条件）
 */
export function resolveCondition(condition: EffectCondition, skill: SkillRaw, level: number): EffectCondition {
  let out = condition;
  const self = condition.selfState;
  if (self?.stacksRef !== undefined) {
    const { stacksRef, ...rest } = self;
    out = { ...out, selfState: { ...rest, stacks: Math.round(skillValue(skill, stacksRef, level)) } };
  }
  const hp = condition.selfHp;
  if (hp?.atMostRef !== undefined) out = { ...out, selfHp: { atMost: skillValue(skill, hp.atMostRef, level) } };
  // damage の「以上」の形も、発火のフレームで見るので値（% 表記）にする（plan/design-soline.md 2.1 節）
  if (hp?.atLeastRef !== undefined) out = { ...out, selfHp: { atLeast: skillValue(skill, hp.atLeastRef, level) } };
  return out;
}
