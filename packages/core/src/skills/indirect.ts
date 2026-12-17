// 間接の notes（plan/design-indirect-notes.md 1 節）の、読む側。間接の notes は、経路（HP・防御力・バリアなど）の値を動かすだけで、
// その経路を読む効果・notes（reads）が編成にいるときだけ、与ダメージに効く。読む側の印の導き方は、最小構成の検査
// （records/relevance.ts）と、画面の未対応の一覧（plan/design-optimal-party-build-stage2b.md 3.2 節）で同じにする
import type { Element } from '../types.ts';
import { compositionAllows, type CompositionCharacter } from './composition.ts';
import { namedStateIsDebuff } from './states.ts';
import { SKILL_SLOTS, isAllyDecrease, type IndirectPath, type SkillDefinition, type SkillEffect } from './types.ts';

/**
 * 効果の読む側の印。書いた reads に、デバフの印の付いた状態の付与（目録の印から導く）と、味方に付く timed の▼
 * （plan/design-debuff-removal-timed.md 2.6 節）は debuff を足す
 */
export function effectReads(e: SkillEffect): IndirectPath[] {
  const reads = new Set(e.reads ?? []);
  if (e.kind === 'state' && namedStateIsDebuff(e.state)) reads.add('debuff');
  if (e.kind === 'timed' && isAllyDecrease(e)) reads.add('debuff');
  return [...reads];
}

/** 編成の 1 枠（definition は、宝物版に差し替えた後のスキル定義。定義の無いニケは null） */
export type IndirectMember = { character: CompositionCharacter; definition: SkillDefinition | null };

/**
 * 編成の誰かの効果か notes が読む経路。編成の条件で外れる効果（compositionAllows）は数えない。自己状態で選び分ける効果は、
 * どの状態のものも数える。notes は、計算に無関係のものと、効果を指すもの（refers）を数えない（効果の側で数える）
 */
export function teamReadPaths(
  members: readonly (IndirectMember | null)[],
  enemyElement: Element | null,
): Set<IndirectPath> {
  const characters = members.map((m) => m?.character ?? null);
  const paths = new Set<IndirectPath>();
  members.forEach((member, i) => {
    if (member === null || member.definition === null) return;
    for (const slot of SKILL_SLOTS) {
      const entry = member.definition.skills[slot];
      if (!entry) continue;
      for (const e of entry.effects) {
        if (!compositionAllows(e, characters, i, enemyElement)) continue;
        for (const path of effectReads(e)) paths.add(path);
      }
      for (const n of entry.notes ?? []) {
        if (n.kind === 'noDamage' || n.refers !== undefined) continue;
        for (const path of n.reads ?? []) paths.add(path);
      }
    }
  });
  return paths;
}
