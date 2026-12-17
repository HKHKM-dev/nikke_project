// 別解の一覧の 1 行に出す、1 位との違い（plan/design-optimal-party-build-stage3.md 2.1 節）。React を知らない
import type { BuildView } from './buildStore.ts';

/** 並びに依らない、編成の顔ぶれの鍵 */
function crewKey(members: readonly (number | null)[]): string {
  return members
    .filter((id) => id !== null)
    .sort((a, b) => a - b)
    .join(',');
}

export type AlternativeDiff = {
  /** 1 位の合計との差（1 位の合計に対する割合。0 以上） */
  gap: number;
  /** 1 位に同じ顔ぶれの編成が無い、組み直す編成の数 */
  teams: number;
  /** 1 位の組にいなくて、この組にいるニケと、その逆（組み直す編成のニケ。どちらも空なら、顔ぶれは同じ） */
  entering: number[];
  leaving: number[];
};

/** 組 view の、1 位の組 top との違い */
export function alternativeDiff(top: BuildView, view: BuildView): AlternativeDiff {
  const built = (v: BuildView) => v.rows.filter((row) => !row.fixed).map((row) => row.members);
  const idsOf = (teams: readonly (readonly (number | null)[])[]) =>
    teams.flat().filter((id): id is number => id !== null);
  const topTeams = built(top);
  const teams = built(view);
  const topCrews = new Set(topTeams.map(crewKey));
  const topIds = new Set(idsOf(topTeams));
  const ids = new Set(idsOf(teams));
  return {
    gap: top.total > 0 ? Math.max(0, 1 - view.total / top.total) : 0,
    teams: teams.filter((members) => !topCrews.has(crewKey(members))).length,
    entering: [...ids].filter((id) => !topIds.has(id)),
    leaving: [...topIds].filter((id) => !ids.has(id)),
  };
}
