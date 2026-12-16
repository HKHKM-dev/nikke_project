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
export type SkillFilter = { kind: 'filtered'; untrained: number } | { kind: 'fixedSpec' } | { kind: 'noRoster' };

/**
 * 入れ替え先のニケ（一覧の順のまま）。いまの編成のニケと、ほかの編成のニケは入れない。育成状況があれば、そこにいて、
 * 3 つのスキルのレベルの合計が minSkillTotal 以上のニケだけにする（育成していないニケは計算しない。絞らないときは SkillFilter）。
 * フルバーストが起きなくなるニケを省く判定（fullBurstCandidates）は、スキル定義を読んだ後に呼ぶ側がする
 */
export function candidateEntries(
  index: readonly CharacterIndexEntry[],
  team: TeamState,
  otherPartyIds: ReadonlyMap<number, unknown>,
  roster: BuildSnapshot | null,
  minSkillTotal: number,
): { entries: CharacterIndexEntry[]; skillFilter: SkillFilter } {
  const used = new Set(team.slots.flatMap((s) => (s.resourceId === null ? [] : [s.resourceId])));
  const free = index.filter((c) => !used.has(c.resourceId) && !otherPartyIds.has(c.resourceId));
  if (team.fixedSpec) return { entries: free, skillFilter: { kind: 'fixedSpec' } };
  if (roster === null) return { entries: free, skillFilter: { kind: 'noRoster' } };
  const entries = free.filter((c) => {
    const entry = roster.characters[String(c.resourceId)];
    return entry !== undefined && skillTotal(entry.skillLevels) >= minSkillTotal;
  });
  return { entries, skillFilter: { kind: 'filtered', untrained: free.length - entries.length } };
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
