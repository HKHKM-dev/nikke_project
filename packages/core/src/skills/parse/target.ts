// スキル定義の読み込みの検査のうち、対象（target と、武器種・属性・クラス・分隊・機数などの絞り込み）の読み込み。型は ../types/target.ts
import { ELEMENTS } from '../../element.ts';
import type { Element, NikkeClass, WeaponType } from '../../types.ts';
import { WEAPON_TYPES } from '../../weapons.ts';
import type { NamedStateId } from '../states.ts';
import {
  BASIC_BURST_STEPS,
  type BasicBurstStep,
  type BuffStat,
  type BuffTarget,
  BURST_USERS_TRIGGERS,
  burstUsersEventOf,
  type CoverHealEffect,
  type RemoveDebuffEffect,
  type EffectTrigger,
  isAttackRanked,
  isCountedTarget,
  isEnemyHeldStat,
  NIKKE_CLASSES,
  TARGET_SQUADS,
  type TargetCountFields,
  type TargetAdjacent,
  type TargetSquad,
} from '../types.ts';
import { fail, type Json, oneOf, parseNamedStateId, parsePositiveInt, parseRef } from './common.ts';

/** targetSquad は target が allies のときだけ */
export function parseTargetSquad(v: Record<string, Json>, target: BuffTarget, path: string): TargetSquad | undefined {
  if (v.targetSquad === undefined) return undefined;
  const squad = oneOf(TARGET_SQUADS, v.targetSquad, `${path}.targetSquad`);
  if (target !== 'allies') fail(`${path}.targetSquad`, `only allowed with target "allies", got "${target}"`);
  return squad;
}

/**
 * 「自分の王」「自分のアイドル」（plan/design-chime.md 2.1 節）。キャラの resourceId（正の整数）で、target が allies のときだけ
 */
export function parseTargetCharacter(v: Record<string, Json>, target: BuffTarget, path: string): number | undefined {
  if (v.targetCharacter === undefined) return undefined;
  const rid = parsePositiveInt(v.targetCharacter, `${path}.targetCharacter`);
  if (target !== 'allies') fail(`${path}.targetCharacter`, `only allowed with target "allies", got "${target}"`);
  return rid;
}

/** 編成の枠で決まる対象の絞り込み（〈状態〉の味方・自分と・両隣・基本バースト段階） */
export type PersonaTargetFields = {
  targetState?: NamedStateId;
  includeSelf?: true;
  targetAdjacent?: TargetAdjacent;
  targetBurstStep?: BasicBurstStep;
};

/**
 * targetState・targetAdjacent・targetBurstStep は target が allies のときだけ（targetBurstStep は burstUsers と順位の対象も）。
 * targetAdjacent は targetState・targetBurstStep・targetSquad・excludeSelf と組まない（使い手がいない。plan/design-rouge.md 2.1 節）
 */
export function parsePersonaTargetFields(
  v: Record<string, Json>,
  target: BuffTarget,
  path: string,
): PersonaTargetFields {
  const out: PersonaTargetFields = {};
  if (v.targetState !== undefined) out.targetState = parseNamedStateId(v.targetState, `${path}.targetState`, 'ally');
  // 「両隣の味方」（plan/design-rouge.md 2.1 節）・「右隣の味方 1 機」（plan/design-belorta-pw.md 2.1 節）
  if (v.targetAdjacent !== undefined) {
    if (v.targetAdjacent !== true && v.targetAdjacent !== 'right')
      fail(`${path}.targetAdjacent`, 'must be true or "right"');
    if (target !== 'allies') fail(`${path}.targetAdjacent`, `only allowed with target "allies", got "${target}"`);
    for (const key of ['targetState', 'targetBurstStep', 'targetSquad', 'targetCharacter', 'excludeSelf'] as const) {
      if (v[key] !== undefined) fail(`${path}.targetAdjacent`, `cannot be combined with ${key}`);
    }
    out.targetAdjacent = v.targetAdjacent;
  }
  // 「自分と〈状態〉の味方」（plan/design-new-chars-1029.md 5.1 節）・「自分と両隣」
  if (v.includeSelf !== undefined) {
    if (v.includeSelf !== true) fail(`${path}.includeSelf`, 'must be true');
    if (out.targetState === undefined && out.targetAdjacent === undefined)
      fail(`${path}.includeSelf`, 'only allowed with targetState or targetAdjacent');
    if (out.targetAdjacent === 'right') fail(`${path}.includeSelf`, 'cannot be combined with targetAdjacent "right"');
    out.includeSelf = true;
  }
  const step = parseTargetBurstStep(v, target, path);
  if (step !== undefined) out.targetBurstStep = step;
  if (out.targetState !== undefined && target !== 'allies') {
    fail(`${path}.targetState`, `only allowed with target "allies", got "${target}"`);
  }
  return out;
}

/**
 * 「基本バースト段階が N の」。対象は allies と burstUsers（「直前に
 * バーストスキルを使用した基本バースト段階が N の味方全体」。エイダの S1。plan/design-skill-stage15.md 2.3 節）と、
 * 順位の対象（「最終攻撃力が一番低い基本バースト段階が N の味方」。順位は段階の合う枠だけで並べる。plan/design-lowest-attack.md 2.2 節）
 */
export function parseTargetBurstStep(
  v: Record<string, Json>,
  target: BuffTarget,
  path: string,
): BasicBurstStep | undefined {
  if (v.targetBurstStep === undefined) return undefined;
  if (target !== 'allies' && target !== 'burstUsers' && !isAttackRanked(target))
    fail(
      `${path}.targetBurstStep`,
      `only allowed with target "allies", "burstUsers", "topAttack" or "lowestAttack", got "${target}"`,
    );
  return oneOf(BASIC_BURST_STEPS, v.targetBurstStep, `${path}.targetBurstStep`);
}

/**
 * damageTaken（敵の受けるダメージ▲）は敵へのデバフなので、味方全体（target 'allies'）にだけ書ける。
 * 武器種・属性で絞ることもできない（敵 1 体の前提で、敵が受ける全ダメージに掛かる）。
 * 敵の件なので、持ち主ごとに違いうる絞り込み（自分を除く・状態・
 * バースト段階）と維持（持ち主の発数）も書けない（plan/design-holder-effects.md 2.8 節）
 */
export function validateDamageTaken(stat: BuffStat, target: BuffTarget, v: Record<string, Json>, path: string): void {
  if (!isEnemyHeldStat(stat)) return;
  if (target !== 'allies') fail(`${path}.target`, `${stat} must target "allies" (an enemy debuff), got "${target}"`);
  if (
    v.targetWeapon !== undefined ||
    v.targetElement !== undefined ||
    v.targetClass !== undefined ||
    v.targetSquad !== undefined
  )
    fail(path, `${stat} cannot narrow its target by weapon, element, class or squad (an enemy debuff)`);
  for (const key of [
    'excludeSelf',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'targetCharacter',
    'durationShots',
    'durationShotsRef',
  ] as const) {
    if (v[key] !== undefined) fail(`${path}.${key}`, `${stat} is held by the enemy, so it cannot have ${key}`);
  }
}

/** targetWeapon は target が self 以外のときだけ（burstUsers・topAttack も） */
export function parseTargetWeapon(v: Record<string, Json>, target: BuffTarget, path: string): WeaponType | undefined {
  if (v.targetWeapon === undefined) return undefined;
  const weapon = oneOf(WEAPON_TYPES, v.targetWeapon, `${path}.targetWeapon`);
  if (target === 'self')
    fail(`${path}.targetWeapon`, `only allowed with target "allies", "burstUsers" or "topAttack", got "${target}"`);
  return weapon;
}

/** アスカ: targetElement は targetWeapon と同じく target が self 以外のときだけ */
export function parseTargetElement(v: Record<string, Json>, target: BuffTarget, path: string): Element | undefined {
  if (v.targetElement === undefined) return undefined;
  const element = oneOf(ELEMENTS, v.targetElement, `${path}.targetElement`);
  if (target === 'self')
    fail(`${path}.targetElement`, `only allowed with target "allies", "burstUsers" or "topAttack", got "${target}"`);
  return element;
}

/** targetClass は targetWeapon・targetElement と同じく target が self 以外のときだけ（plan/design-skill-stage9.md 1.1 節） */
export function parseTargetClass(v: Record<string, Json>, target: BuffTarget, path: string): NikkeClass | undefined {
  if (v.targetClass === undefined) return undefined;
  const nikkeClass = oneOf(NIKKE_CLASSES, v.targetClass, `${path}.targetClass`);
  if (target === 'self')
    fail(`${path}.targetClass`, `only allowed with target "allies", "burstUsers" or "topAttack", got "${target}"`);
  return nikkeClass;
}

/** burstUsers はトリガーが fullBurstStart / fullBurstEnd（とその出来事の回数のきっかけ。burstUsersEventOf）のときだけ */
export function validateBurstUsersTarget(target: BuffTarget, trigger: EffectTrigger, path: string): void {
  if (target !== 'burstUsers') return;
  if (burstUsersEventOf(trigger) !== undefined) return;
  fail(
    `${path}.target`,
    `burstUsers is only allowed with trigger ${BURST_USERS_TRIGGERS.join(' or ')} (or { count } of them), got ${JSON.stringify(trigger)}`,
  );
}

/** N 機を選ぶ対象（isCountedTarget）の N（targetCount / targetCountRef）。ちょうど片方 */
export function parseTargetCount(
  v: Record<string, Json>,
  target: BuffTarget | CoverHealEffect['target'] | RemoveDebuffEffect['target'],
  path: string,
): TargetCountFields {
  const hasCount = v.targetCount !== undefined;
  const hasRef = v.targetCountRef !== undefined;
  if (!isCountedTarget(target)) {
    if (hasCount || hasRef)
      fail(
        path,
        `targetCount / targetCountRef are only allowed with target "topAttack", "lowestAttack", "longestChargeTime", "lowestHpRatio", "lowestHp", "topDefense", "lowestCoverHp" or "debuffedRandom", got "${target}"`,
      );
    return {};
  }
  if (hasCount === hasRef)
    fail(path, `exactly one of targetCount and targetCountRef is required with target "${target}"`);
  return hasCount
    ? { targetCount: parsePositiveInt(v.targetCount, `${path}.targetCount`) }
    : { targetCountRef: parseRef(v.targetCountRef, `${path}.targetCountRef`) };
}

/**
 * timed の「〈絞り込み〉の味方 N 機」の N（target が allies のときだけ。省略可。plan/design-kiri.md 2 節）。書けばちょうど片方。
 * 部隊・特定のキャラ・〈状態〉・両隣・基本バースト段階・一番左側・自分を除く・最終防御力の比べとは組まない
 */
export function parseAlliesCount(v: Record<string, Json>, path: string): TargetCountFields {
  if (v.targetCount === undefined && v.targetCountRef === undefined) return {};
  for (const key of [
    'targetSquad',
    'targetCharacter',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'targetLeftmost',
    'excludeSelf',
    'targetDefense',
  ] as const) {
    if (v[key] !== undefined) fail(path, `targetCount / targetCountRef on "allies" cannot be combined with ${key}`);
  }
  if ((v.targetCount === undefined) === (v.targetCountRef === undefined))
    fail(path, 'exactly one of targetCount and targetCountRef is allowed with target "allies"');
  return v.targetCount !== undefined
    ? { targetCount: parsePositiveInt(v.targetCount, `${path}.targetCount`) }
    : { targetCountRef: parseRef(v.targetCountRef, `${path}.targetCountRef`) };
}

/**
 * HP の割合・値の低い順と最終防御力の高い順の対象（HEAL_ONLY_TARGETS）は、使い手のいる heal（HP の順位は timed の healTaken も）に
 * だけ書ける（plan/design-skill-stage8.md 1.1 節・plan/design-heal-target-rank.md 2.2・2.3 節・plan/design-hp-heal-over-time.md 2.4 節）
 */
export const HEAL_ONLY_TARGET = (target: string): string =>
  target === 'topDefense'
    ? `${target} is only allowed in heal`
    : `${target} is only allowed in heal and in timed with stat "healTaken"`;

/** HEAL_ONLY_TARGETS は、武器・コード・クラスの絞り込みとは組み合わせない */
export function rejectHealTargetFilters(v: Record<string, Json>, target: string, path: string): void {
  for (const key of ['targetWeapon', 'targetElement', 'targetClass'])
    if (v[key] !== undefined)
      fail(`${path}.${key}`, `${target} cannot be combined with a weapon, element or class filter`);
}
