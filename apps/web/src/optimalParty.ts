// 最適編成計算（全部の編成を組む）の候補の決まりと、フルバーストの判定。候補は、育成状況があれば、育成したニケ
// （スキルレベルの合計が設定の値以上）だけ（スペック固定のときは絞らない）
import {
  assignBurstSteps,
  burstStepInTeam,
  SKILL_LEVEL_MAX,
  SKILL_LEVEL_MIN,
  SKILL_SLOTS,
  type BuildSnapshot,
  type CharacterData,
  type CharacterIndexEntry,
  type SkillDefinition,
  type SkillLevels,
} from '@nikke/core';
import type { TeamState } from './team.ts';

/** 編成の 1 枠（読み込んだキャラと、そのスキル定義。定義が無い・読めないときは null） */
export type BurstMember = { character: CharacterData; definition: SkillDefinition | null };

/**
 * バースト I・II・III がそろう（フルバーストが起きる）か。各枠の段は、計算と同じ編成での段（burstStepInTeam。
 * 編成の条件で付くバースト段階の変更の後）。全段階（AllStep）のニケは、足りない段階に充てる（assignBurstSteps）
 */
export function canFullBurst(members: readonly (BurstMember | null)[]): boolean {
  const characters = members.map((m) => m?.character ?? null);
  const a = assignBurstSteps(
    members.map((m, i) =>
      m === null ? null : { burstStep: burstStepInTeam(m.character, m.definition, characters, i) },
    ),
  );
  return a.Step1 !== null && a.Step2 !== null && a.Step3 !== null;
}

/**
 * 候補にするニケの、3 つのスキル（スキル 1・スキル 2・バースト）のレベルの合計の下限（設定の「候補のスキルレベルの合計」）の、
 * 選べる範囲と既定。範囲の下端（どれも 1）は、育成状況にいるニケは全員（plan/design-optimal-party-trained-candidates.md 6 節）
 */
export const MIN_SKILL_TOTAL_RANGE = {
  min: SKILL_SLOTS.length * SKILL_LEVEL_MIN,
  max: SKILL_SLOTS.length * SKILL_LEVEL_MAX,
} as const;
export const DEFAULT_MIN_SKILL_TOTAL = 15;

/** 3 つのスキルのレベルの合計 */
function skillTotal(levels: SkillLevels): number {
  return SKILL_SLOTS.reduce((sum, slot) => sum + levels[slot], 0);
}

/** ニケの名前（一覧に無いニケと、空きは ''） */
export function nikkeName(index: readonly CharacterIndexEntry[], id: number | null): string {
  return index.find((c) => c.resourceId === id)?.name.ja ?? '';
}

/** ニケの名前（一覧に無いニケは、ID） */
export function nikkeLabel(index: readonly CharacterIndexEntry[], id: number): string {
  return nikkeName(index, id) || `ID ${id}`;
}

/**
 * 全部の編成を組む探索の候補（一覧の順のまま。plan/design-optimal-party-build-stage2.md 2.2 節）。teams: 全部の編成。
 * 設定の「候補から除くニケ」（excluded）は、どこにいても入れない。育成状況があれば、そこにいて、3 つのスキルのレベルの合計が
 * minSkillTotal 以上のニケと、編成にいるニケだけにする（育成していないニケは計算しない）。スペック固定のとき（どのニケもスキルレベル
 * 10/10/10 で計算する。plan/design-optimal-party-trained-candidates.md 7 節）と、育成状況が無いとき（育成したかが分からない）は絞らない
 */
export function buildCandidatePool(
  index: readonly CharacterIndexEntry[],
  teams: readonly TeamState[],
  roster: BuildSnapshot | null,
  minSkillTotal: number,
  excluded: ReadonlySet<number>,
): CharacterIndexEntry[] {
  const free = index.filter((c) => !excluded.has(c.resourceId));
  if (roster === null || teams.some((t) => t.fixedSpec)) return free;
  const kept = new Set(teams.flatMap((t) => t.slots.map((s) => s.resourceId)));
  return free.filter((c) => {
    if (kept.has(c.resourceId)) return true;
    const entry = roster.characters[String(c.resourceId)];
    return entry !== undefined && skillTotal(entry.skillLevels) >= minSkillTotal;
  });
}
