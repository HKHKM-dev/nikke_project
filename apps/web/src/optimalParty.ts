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

/**
 * スキルレベルで候補を絞ったか。絞ったときは、そのために除いた人数（育成状況にいないニケを含む）。
 * 絞らないのは、スペック固定のとき（どのニケもスキルレベル 10/10/10 で計算するので、育成状況のスキルレベルは計算に効かない。
 * plan/design-optimal-party-trained-candidates.md 7 節）と、育成状況が無いとき（育成したかが分からない）
 */
export type SkillFilter =
  | { kind: 'filtered'; untrained: number }
  | { kind: 'fixedSpec' }
  | { kind: 'noRoster' }
  /** 決まったニケだけを候補にした（いまの編成のニケだけで組む探索。スキルレベルでは絞らない） */
  | { kind: 'ownOnly' };

/** 候補のニケ（一覧の順のまま）と、絞り方と、設定の「候補から除くニケ」のために除いた人数 */
export type CandidatePool = { entries: CharacterIndexEntry[]; skillFilter: SkillFilter; excludedByUser: number };

/**
 * 候補にできるニケ（一覧の順のまま）。taken（候補にできないニケ）と excluded（設定の「候補から除くニケ」）を除き、
 * 育成状況があれば、そこにいて、3 つのスキルのレベルの合計が minSkillTotal 以上のニケだけにする（育成していないニケは計算しない。
 * 絞らないときは SkillFilter）。kept のニケは、スキルレベルが届かなくても残す。除くニケは、どの場合にも除く。
 * only があれば、そのニケだけを候補にして、スキルレベルでは絞らない
 */
export function candidatePool(
  index: readonly CharacterIndexEntry[],
  o: {
    taken: ReadonlySet<number | null>;
    excluded: ReadonlySet<number>;
    kept?: ReadonlySet<number | null>;
    only?: ReadonlySet<number | null>;
    fixedSpec: boolean;
    roster: BuildSnapshot | null;
    minSkillTotal: number;
  },
): CandidatePool {
  const { only } = o;
  const open = index.filter((c) => !o.taken.has(c.resourceId) && (only === undefined || only.has(c.resourceId)));
  const free = open.filter((c) => !o.excluded.has(c.resourceId));
  const excludedByUser = open.length - free.length;
  if (only !== undefined) return { entries: free, skillFilter: { kind: 'ownOnly' }, excludedByUser };
  if (o.fixedSpec) return { entries: free, skillFilter: { kind: 'fixedSpec' }, excludedByUser };
  const { roster } = o;
  if (roster === null) return { entries: free, skillFilter: { kind: 'noRoster' }, excludedByUser };
  const entries = free.filter((c) => {
    if (o.kept?.has(c.resourceId)) return true;
    const entry = roster.characters[String(c.resourceId)];
    return entry !== undefined && skillTotal(entry.skillLevels) >= o.minSkillTotal;
  });
  return { entries, skillFilter: { kind: 'filtered', untrained: free.length - entries.length }, excludedByUser };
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
 * 全部の編成を組む探索の候補（plan/design-optimal-party-build-stage2.md 2.2 節）。teams: 全部の編成（番号の順）。fixed: 固定する編成の番号。
 * required: 必ず入れるニケ。固定する編成のニケは入れず、組み直す編成のニケと、必ず入れるニケは、スキルレベルが届かなくても入れる
 * （候補から除くニケは、どこにいても入れない）。ownOnly（いまの編成のニケだけで組む。plan/design-optimal-party-build-stage3.md 3 節）:
 * 候補は、組み直す編成のニケと、必ず入れるニケだけ（固定する編成のニケと、候補から除くニケは入れない。スキルレベルでは絞らない）
 */
export function buildCandidatePool(
  index: readonly CharacterIndexEntry[],
  teams: readonly TeamState[],
  fixed: ReadonlySet<number>,
  required: ReadonlySet<number>,
  roster: BuildSnapshot | null,
  minSkillTotal: number,
  excluded: ReadonlySet<number>,
  ownOnly: boolean,
): CandidatePool {
  const idsOf = (isFixed: boolean) =>
    new Set(teams.flatMap((t, i) => (fixed.has(i) === isFixed ? t.slots.map((s) => s.resourceId) : [])));
  const kept = new Set([...idsOf(false), ...required]);
  return candidatePool(index, {
    taken: idsOf(true),
    excluded,
    kept,
    ...(ownOnly ? { only: kept } : {}),
    fixedSpec: teams.some((t) => t.fixedSpec),
    roster,
    minSkillTotal,
  });
}

/**
 * 必ず入れるニケに選べるニケ（plan/design-optimal-party-build-stage2b.md 2.2 節）。候補の決まりから、スキルレベルの合計の絞りを
 * 外した範囲（スペック固定か、育成状況が無ければ、一覧の全部。育成状況があれば、育成状況にいるニケ。候補から除くニケは入れない）
 */
export function requirableEntries(
  index: readonly CharacterIndexEntry[],
  teams: readonly TeamState[],
  roster: BuildSnapshot | null,
  excluded: ReadonlySet<number>,
): CharacterIndexEntry[] {
  const fixedSpec = teams.some((t) => t.fixedSpec);
  return candidatePool(index, { taken: new Set(), excluded, fixedSpec, roster, minSkillTotal: 0 }).entries;
}
