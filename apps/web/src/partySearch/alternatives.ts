// 別解の一覧の 1 行に出す、1 位との違い（plan/design-optimal-party-build-stage3.md 2.1 節）。React を知らない
import type { BuildRow, BuildView } from './buildStore.ts';
import { crewKey } from './search.ts';

export type AlternativeDiff = {
  /** 1 位の合計との差（1 位の合計に対する割合。0 以上） */
  gap: number;
  /** 1 位に、同じ顔ぶれで同じ敵の編成が無い、組み直す編成の数（敵の間で入れ替えた編成は、違う編成に数える） */
  teams: number;
  /** 1 位の組にいなくて、この組にいるニケと、その逆（組み直す編成のニケ。どちらも空なら、顔ぶれは同じ） */
  entering: number[];
  leaving: number[];
};

/** 組 view の、1 位の組 top との違い */
export function alternativeDiff(top: BuildView, view: BuildView): AlternativeDiff {
  const built = (v: BuildView) => v.rows.filter((row) => !row.fixed);
  const idsOf = (rows: readonly BuildRow[]) =>
    rows.flatMap((row) => row.members).filter((id): id is number => id !== null);
  const keyOf = (row: BuildRow) => `${row.enemyKey}|${crewKey(row.members)}`;
  const topTeams = built(top);
  const teams = built(view);
  const topCrews = new Set(topTeams.map(keyOf));
  const topIds = new Set(idsOf(topTeams));
  const ids = new Set(idsOf(teams));
  return {
    gap: top.total > 0 ? Math.max(0, 1 - view.total / top.total) : 0,
    teams: teams.filter((row) => !topCrews.has(keyOf(row))).length,
    entering: [...ids].filter((id) => !topIds.has(id)),
    leaving: [...topIds].filter((id) => !ids.has(id)),
  };
}
