// 最適編成計算（クラシックの「最適編成計算」）: 選んだ 1 つのスロットのニケを、ほかのニケに入れ替えて、
// 編成のダメージがいちばん大きくなるニケの上位を出す。入れ替え先は、いまの編成にも、ほかの編成にもいないニケ
// （ソロレイドでは同じニケを 2 つの編成に入れられない）のうち、育成状況があれば、育成したニケ（スキルレベルの合計が設定の値以上）だけ
// （スペック固定のときは絞らない）。
// 育成は、育成状況にいるニケはその育成、いなければ既定（別のニケに変えたときと同じ）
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
import { ComputeCache } from './compute.ts';
import { withRosterFields } from './roster.ts';
import { teamReducer, type TeamState } from './team.ts';

/** 上位として出す人数 */
export const OPTIMAL_TOP_COUNT = 10;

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
 * 候補のうち、入れるとフルバーストが起きる（canFullBurst）ものだけを残す。membersWith: その候補を入れた編成の枠。
 * どの候補を入れても起きない編成（1 人だけの編成など）では、省くと候補が残らないので、省かずに全部を残す（noneFullBurst）
 */
export function fullBurstCandidates<T>(
  candidates: readonly T[],
  membersWith: (candidate: T) => readonly (BurstMember | null)[],
): { kept: readonly T[]; noneFullBurst: boolean } {
  const kept = candidates.filter((c) => canFullBurst(membersWith(c)));
  if (kept.length === 0 && candidates.length > 0) return { kept: candidates, noneFullBurst: true };
  return { kept, noneFullBurst: false };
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
  /** いまの編成のニケだけで組む探索（スキルレベルでは絞らない。buildCandidatePool） */
  | { kind: 'ownOnly' };

/** 候補のニケ（一覧の順のまま）と、絞り方と、設定の「候補から除くニケ」のために除いた人数 */
export type CandidatePool = { entries: CharacterIndexEntry[]; skillFilter: SkillFilter; excludedByUser: number };

/**
 * 候補にできるニケ（一覧の順のまま）。taken（入れ替え先にできないニケ）と excluded（設定の「候補から除くニケ」）を除き、
 * 育成状況があれば、そこにいて、3 つのスキルのレベルの合計が minSkillTotal 以上のニケだけにする（育成していないニケは計算しない。
 * 絞らないときは SkillFilter）。kept のニケは、スキルレベルが届かなくても残す。除くニケは、どの場合にも除く
 */
export function candidatePool(
  index: readonly CharacterIndexEntry[],
  o: {
    taken: ReadonlySet<number | null>;
    excluded: ReadonlySet<number>;
    kept?: ReadonlySet<number | null>;
    fixedSpec: boolean;
    roster: BuildSnapshot | null;
    minSkillTotal: number;
  },
): CandidatePool {
  const open = index.filter((c) => !o.taken.has(c.resourceId));
  const free = open.filter((c) => !o.excluded.has(c.resourceId));
  const excludedByUser = open.length - free.length;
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

/**
 * 入れ替え先のニケ（1 スロットの入れ替えと「この編成を組み直す」）。いまの編成のニケと、ほかの編成のニケは入れない（candidatePool）。
 * フルバーストが起きなくなるニケを省く判定（fullBurstCandidates）は、スキル定義を読んだ後に呼ぶ側がする
 */
export function candidateEntries(
  index: readonly CharacterIndexEntry[],
  team: TeamState,
  otherPartyIds: ReadonlyMap<number, unknown>,
  roster: BuildSnapshot | null,
  minSkillTotal: number,
  excluded: ReadonlySet<number>,
): CandidatePool {
  return candidatePool(index, {
    taken: new Set<number | null>([...team.slots.map((s) => s.resourceId), ...otherPartyIds.keys()]),
    excluded,
    fixedSpec: team.fixedSpec,
    roster,
    minSkillTotal,
  });
}

/** ニケの名前（一覧に無いニケと、空きは ''） */
export function nikkeName(index: readonly CharacterIndexEntry[], id: number | null): string {
  return index.find((c) => c.resourceId === id)?.name.ja ?? '';
}

/** ニケの名前（一覧に無いニケは、ID） */
export function nikkeLabel(index: readonly CharacterIndexEntry[], id: number): string {
  return nikkeName(index, id) || `ID ${id}`;
}

/** スロット slotIndex のニケを resourceId に入れ替えた編成（別のニケに変えたときと同じ。育成状況のニケはその育成を写す） */
export function swappedTeam(
  team: TeamState,
  roster: BuildSnapshot | null,
  slotIndex: number,
  resourceId: number,
): TeamState {
  return teamReducer(team, withRosterFields({ type: 'selectCharacter', index: slotIndex, resourceId }, roster));
}

/**
 * 5 つの枠に members（枠の順のニケ。空きは null）を置いた編成（「この編成を組み直す」の探索の入力。「入れる」と同じ操作。
 * team.ts の setMembers）。いまの編成のニケは自分の値を持って移り、いないニケは、育成状況にいればその育成を写す
 */
export function placedTeam(
  team: TeamState,
  roster: BuildSnapshot | null,
  members: readonly (number | null)[],
): TeamState {
  return teamReducer(team, withRosterFields({ type: 'setMembers', members }, roster));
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
  const taken = idsOf(true);
  const kept = new Set([...idsOf(false), ...required]);
  if (ownOnly) {
    const open = index.filter((c) => kept.has(c.resourceId) && !taken.has(c.resourceId));
    const entries = open.filter((c) => !excluded.has(c.resourceId));
    return { entries, skillFilter: { kind: 'ownOnly' }, excludedByUser: open.length - entries.length };
  }
  return candidatePool(index, {
    taken,
    excluded,
    kept,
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

export type OptimalRow = { resourceId: number; total: number };

/** ダメージの大きい順の上位（同じ値は元の並びのまま）。total が数でないものは除く */
export function topRows(rows: readonly OptimalRow[], count = OPTIMAL_TOP_COUNT): OptimalRow[] {
  return rows
    .filter((r) => Number.isFinite(r.total))
    .sort((a, b) => b.total - a.total)
    .slice(0, count);
}

/**
 * 最適編成計算の覚えの件数。1 編成は 5 スロットぶんの候補（1 スロット約 200 件）で約 1,100 件、それを 5 編成ぶん持つ
 * （バックグラウンドで計算するとき、編成を切り替えて戻っても計算し直さない。OptimalPartyBackground.tsx）。
 * 1 件は鍵（約 2KB）と総ダメージだけの結果なので、全部で十数 MB
 */
export const OPTIMAL_CACHE_LIMIT = 5500;

/**
 * 最適編成計算の覚え（App に 1 つ持ち、ポップアップを閉じても残す。plan/design-optimal-party-speed.md 3.1・3.2 節）。
 * results: 計算の結果（画面の計算の覚えとは分ける）。durations: 入れ替えた候補ごとの、前の計算で 1 件にかかった時間（ms。渡す順に使う）
 */
export type OptimalPartyMemory = { results: ComputeCache; durations: Map<number, number> };

export function createOptimalPartyMemory(): OptimalPartyMemory {
  return { results: new ComputeCache(OPTIMAL_CACHE_LIMIT), durations: new Map() };
}

/**
 * 計算の入力（先頭が「現在」、続いて candidates の順に入れ替えた編成）を Worker に渡す順。「現在」を先頭のままにし、
 * 前に時間を測った候補を時間の長い順に、測っていない候補をもとの順で、その後に並べる（重い件が終わりに残って待つのを避ける）
 */
export function optimalOrder(candidates: readonly number[], durations: ReadonlyMap<number, number>): number[] {
  // 測っていない候補は -1 にして後ろへ。sort は安定なので、同じ時間ともとの順は崩さない
  const ms = (at: number) => durations.get(candidates[at - 1]!) ?? -1;
  return [0, ...candidates.map((_, i) => i + 1).sort((a, b) => ms(b) - ms(a))];
}
