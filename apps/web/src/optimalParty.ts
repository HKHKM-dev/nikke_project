// 最適編成計算（全部の編成を組む）の候補の決まりと、フルバーストの判定。候補の絞り方は buildCandidatePool
import {
  assignBurstSteps,
  burstStepInTeam,
  SKILL_LEVEL_MAX,
  SKILL_LEVEL_MIN,
  SKILL_SLOTS,
  type BuildSnapshot,
  type BuildInput,
  type CharacterData,
  type CharacterIndexEntry,
  type SkillDefinition,
  type SkillLevels,
} from '@nikke/core';
import { filterByFavorites, type FavoriteMark, type Favorites } from './favorites.ts';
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
 * 必ず候補に残すニケの、3 つのスキル（スキル 1・スキル 2・バースト）のレベルの合計の下限（設定の「候補のスキルレベルの合計」）の、
 * 選べる範囲と既定。範囲の下端（どれも 1）は、育成状況にいるニケは全員
 */
export const MIN_SKILL_TOTAL_RANGE = {
  min: SKILL_SLOTS.length * SKILL_LEVEL_MIN,
  max: SKILL_SLOTS.length * SKILL_LEVEL_MAX,
} as const;
/** 3 つとも 7（必要な素材が増える境）まで上げた合計 */
export const DEFAULT_MIN_SKILL_TOTAL = 21;

/** 3 つのスキルのレベルの合計 */
function skillTotal(levels: SkillLevels): number {
  return SKILL_SLOTS.reduce((sum, slot) => sum + levels[slot], 0);
}

/** オーバーロードの装備を、1 つでも付けているか */
function hasOverload(build: BuildInput): boolean {
  return Object.values(build.gear).some((g) => g?.type === 'OL');
}

/** ニケの名前（一覧に無いニケと、空きは ''） */
export function nikkeName(index: readonly CharacterIndexEntry[], id: number | null): string {
  return index.find((c) => c.resourceId === id)?.name.ja ?? '';
}

/** ニケの名前（一覧に無いニケは、ID） */
export function nikkeLabel(index: readonly CharacterIndexEntry[], id: number): string {
  return nikkeName(index, id) || `ID ${id}`;
}

/** 候補の決まり（設定の「最適編成計算」の欄と、お気に入りのバッジ） */
export type CandidateRules = {
  /** 必ず残すニケの、3 つのスキルのレベルの合計の下限 */
  minSkillTotal: number;
  /** 候補から除くニケ */
  excluded: ReadonlySet<number>;
  /** R・SR を外す */
  ssrOnly: boolean;
  /** オーバーロードの装備が 1 つも無いニケを外す */
  overloadedOnly: boolean;
  /** このバッジのどれかが付いたニケだけにする（空なら、絞らない） */
  favoriteMarks: readonly FavoriteMark[];
  favorites: Favorites;
};

/**
 * 全部の編成を組む探索の候補（entries。一覧の順のまま）と、そのうち必ず残すニケ（sure）。ほかの候補は、探索が、1 編成を組んでみて
 * 上位に入ったものだけ残す（plan/design-optimal-candidate-rating.md 6 節）。teams: 全部の編成。
 * - 「候補から除くニケ」（excluded）は、どこにいても候補にしない。ほかの決まりは、編成にいるニケを外さない（必ず残す）
 * - 育成状況にいないニケは候補にしない。3 つのスキルのレベルの合計が minSkillTotal 以上なら、必ず残す
 * - お気に入りで絞るときは、スキルレベルを見ずに、必ず残す
 * - スペック固定のとき（どのニケもスキルレベル 10/10/10 で計算する）と、育成状況が無いとき（育成したかが分からない）は、スキルレベルと
 *   オーバーロードを見ない
 */
export function buildCandidatePool(
  index: readonly CharacterIndexEntry[],
  teams: readonly TeamState[],
  roster: BuildSnapshot | null,
  rules: CandidateRules,
): { entries: CharacterIndexEntry[]; sure: ReadonlySet<number> } {
  const { favoriteMarks, favorites } = rules;
  const builds = roster === null || teams.some((t) => t.fixedSpec) ? null : roster.characters;
  const placed = new Set(teams.flatMap((t) => t.slots.map((s) => s.resourceId)));
  const entries: CharacterIndexEntry[] = [];
  const sure = new Set<number>();
  for (const c of index) {
    const id = c.resourceId;
    if (rules.excluded.has(id)) continue;
    const build = builds?.[String(id)];
    if (!placed.has(id)) {
      if (rules.ssrOnly && c.rarity !== 'SSR') continue;
      if (filterByFavorites([c], favorites, favoriteMarks).length === 0) continue;
      if (builds !== null && build === undefined) continue;
      if (rules.overloadedOnly && build !== undefined && !hasOverload(build)) continue;
    }
    entries.push(c);
    const trained = build === undefined || skillTotal(build.skillLevels) >= rules.minSkillTotal;
    if (placed.has(id) || favoriteMarks.length > 0 || trained) sure.add(id);
  }
  return { entries, sure };
}
