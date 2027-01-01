// 対象の欄の解決と写し。
import type { SkillRaw } from '../../types.ts';
import type { TargetCountFields } from '../types.ts';
import type { TargetFields } from '../targets.ts';
import { skillValue } from './common.ts';

/** 「最終攻撃力が最も高い味方 N 機」の N を Lv の数値に解決する。無ければ undefined、整数でなければ RangeError */
export function resolveTargetCount(effect: TargetCountFields, skill: SkillRaw, level: number): number | undefined {
  if (effect.targetCount === undefined && effect.targetCountRef === undefined) return undefined;
  const n = effect.targetCount ?? skillValue(skill, effect.targetCountRef!, level);
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`skill ${skill.id}: target count must be a positive integer, got ${n}`);
  }
  return n;
}

/** 武器種・コード・クラスの絞り込み（対象を持つどの効果にも書ける） */
const FILTER_TARGET_KEYS = ['targetWeapon', 'targetElement', 'targetClass'] as const;

/**
 * 解決済みの効果に写す対象の絞り込みの欄（写す所ごと。並びは書く順）。元の効果に書けない欄は載せない。欄の一部だけを持つ
 * 解決済みの効果の型（ResolvedInstantEffect・ResolvedAllStackableChange）は、持つ欄をここから取る
 */
export const TARGET_KEYS = {
  /** 常時の効果（passiveValueOf） */
  passive: [...FILTER_TARGET_KEYS, 'targetSquad', 'targetCharacter', 'excludeSelf', 'fixedTargets'],
  /** timed と状態の付与（resolveItemFields）。N（targetCount）は Lv の値に解いて、この後に書く */
  item: [
    ...FILTER_TARGET_KEYS,
    'targetSquad',
    'targetCharacter',
    'excludeSelf',
    'rankTie',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'targetLeftmost',
    'targetRandom',
    'targetDefense',
    'fixedTargets',
    'targetStateHeld',
  ],
  /**
   * 状態の中身（resolveStateContents）。解決済みの付与から写す。付与に書けない欄（targetLeftmost・targetDefense）と、timed にだけ付く
   * targetStateHeld は無い
   */
  content: [
    ...FILTER_TARGET_KEYS,
    'targetCount',
    'targetSquad',
    'targetCharacter',
    'excludeSelf',
    'targetState',
    'includeSelf',
    'targetAdjacent',
    'targetBurstStep',
    'fixedTargets',
  ],
  /** スタック可能バフのスタック量の増減（resolveAllStackableChanges）と、即時効果（resolveInstant） */
  filter: FILTER_TARGET_KEYS,
  /**
   * heal だけが持つ欄（resolveInstant）: 編成で決まる対象の枠（HP の割合・値と最終防御力の順位・両隣・基本バースト段階・自分を除く。
   * skills/composition.ts が書く。plan/design-skill-stage8.md 1.1 節）と、「基本バースト段階が N の」「両隣の味方」「自分を除く」
   * （どれも、fixedTargets の無い呼び出しを skills/targets.ts が落とす印。枠は fixedTargets に入る）。対象の HP の割合の閾値
   * （targetHpAtMost）は Lv の値に解いて、この後に書く
   */
  heal: ['fixedTargets', 'targetBurstStep', 'targetAdjacent', 'excludeSelf'],
} as const satisfies Record<string, readonly (keyof TargetFields)[]>;

/**
 * from にある対象の絞り込みの欄を、keys の順に to へ写す（無い欄はキーごと書かない）。keys は、元の効果の型と解決済みの効果の型の
 * 両方が持つ欄だけ（写す所に合わない一覧を渡すと、型の検査で落ちる）
 */
export function copyTargetFields<To extends TargetFields, From extends TargetFields>(
  to: To,
  from: From,
  keys: readonly (keyof To & keyof From & keyof TargetFields)[],
): void {
  for (const key of keys) copyTargetField<keyof TargetFields>(to, from, key);
}

function copyTargetField<K extends keyof TargetFields>(to: TargetFields, from: TargetFields, key: K): void {
  const value = from[key];
  if (value !== undefined) to[key] = value;
}
