// Lv の範囲と、ref を Lv の値に引く関数、維持の長さ。resolve/ のほかのファイルが読む。
import type { SkillRaw, CharacterData } from '../../types.ts';
import type { SkillSlot, BuffStat, BuffScaling } from '../types.ts';

/**
 * 「戦闘の終わりまで」（durationUntil: battleEnd）の維持フレーム（plan/design-persona.md 3.4 節）。どの戦闘時間より長い値で、
 * 窓の終わりは戦闘時間（frames）で切られる
 */
export const BATTLE_END_FRAMES = Number.MAX_SAFE_INTEGER;

export const SKILL_LEVEL_MIN = 1;
export const SKILL_LEVEL_MAX = 10;

/** 各スキルの Lv（1..10） */
export type SkillLevels = Record<SkillSlot, number>;

export const MAX_SKILL_LEVELS: Readonly<SkillLevels> = Object.freeze({
  skill1: SKILL_LEVEL_MAX,
  skill2: SKILL_LEVEL_MAX,
  burst: SKILL_LEVEL_MAX,
});

export function validateSkillLevel(level: number): void {
  if (!Number.isInteger(level) || level < SKILL_LEVEL_MIN || level > SKILL_LEVEL_MAX) {
    throw new RangeError(`skill level must be an integer in [${SKILL_LEVEL_MIN}, ${SKILL_LEVEL_MAX}], got ${level}`);
  }
}

/**
 * values[ref-1][level-1] を Number() した生の値を返す（"20.1" → 20.1）。単位変換はしない。
 * 段階 B 以降で「秒」「発」を参照するときもこの関数を使う。無ければ RangeError
 */
export function skillValue(skill: SkillRaw, ref: number, level: number): number {
  validateSkillLevel(level);
  if (!Number.isInteger(ref) || ref < 1 || ref > skill.values.length) {
    throw new RangeError(`skill ${skill.id}: ref must be in [1, ${skill.values.length}], got ${ref}`);
  }
  const entry = skill.values[ref - 1];
  if (entry === null || entry === undefined)
    throw new RangeError(`skill ${skill.id}: description_value_${ref} is empty`);
  const text = entry[level - 1];
  if (text === undefined) throw new RangeError(`skill ${skill.id}: description_value_${ref} has no level ${level}`);
  const value = Number(text);
  if (!Number.isFinite(value))
    throw new RangeError(`skill ${skill.id}: description_value_${ref} is not numeric: ${text}`);
  return value;
}

/**
 * % 表記の値を比率にする。flat（発数・秒・個）はそのまま。
 * casterChargeTime は 発動者の基礎チャージ時間 × 比率 の秒数にする。
 * decrease（「▼」）なら符号を反転する。
 * fixedChargeTime（チャージ時間の固定）は秒のまま
 */
export function scaledValue(
  raw: number,
  stat: BuffStat,
  scaling: BuffScaling | undefined,
  caster: CharacterData,
  decrease: boolean | undefined,
): number {
  const sign = decrease ? -1 : 1;
  if (stat === 'fixedChargeTime') return raw;
  if (scaling === 'flat') return sign * raw;
  if (scaling === 'casterChargeTime') return (raw / 100) * caster.shot.chargeTime;
  return (sign * raw) / 100;
}

/** スタック量・カウンタの増減の数（即値の amount か、description_value_NN の amountRef を整数に丸めたもの） */
export function amountOf(effect: { amount?: number; amountRef?: number }, skill: SkillRaw, level: number): number {
  return effect.amount ?? Math.round(skillValue(skill, effect.amountRef!, level));
}

export function durationSecondsOf(
  effect: { durationRef?: number; durationSeconds?: number },
  skill: SkillRaw,
  level: number,
): number {
  const seconds =
    effect.durationRef === undefined ? (effect.durationSeconds ?? 0) : skillValue(skill, effect.durationRef, level);
  if (seconds < 0) throw new RangeError(`skill ${skill.id}: duration must be >= 0, got ${seconds}`);
  return seconds;
}
