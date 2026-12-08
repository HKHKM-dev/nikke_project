// テストの編成を作る道具
import type { EnemyInput } from '@nikke/core';
import { initialTeamState, teamReducer, type TeamState } from '../team.ts';

/** スロットの順にニケを入れた編成（null の枠は空のまま） */
export function withCharacters(ids: readonly (number | null)[]): TeamState {
  return ids.reduce(
    (state, id, i) => (id === null ? state : teamReducer(state, { type: 'selectCharacter', index: i, resourceId: id })),
    initialTeamState(),
  );
}

/** 敵をカスタムにして、値を入れた編成 */
export function withCustomEnemy(team: TeamState, enemy: EnemyInput): TeamState {
  return teamReducer(teamReducer(team, { type: 'setEnemyKind', enemyKind: 'custom' }), { type: 'setEnemy', enemy });
}
