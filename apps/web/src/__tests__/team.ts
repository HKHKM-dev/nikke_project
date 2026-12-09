// テストの編成を作る道具
import { enemyInputOf, parseEnemyPresets, type EnemyInput, type EnemyPresetMaster } from '@nikke/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initialTeamState, teamReducer, type TeamState } from '../team.ts';

/** スロットの順にニケを入れた編成（null の枠は空のまま） */
export function withCharacters(ids: readonly (number | null)[]): TeamState {
  return ids.reduce(
    (state, id, i) => (id === null ? state : teamReducer(state, { type: 'selectCharacter', index: i, resourceId: id })),
    initialTeamState(),
  );
}

/** 敵のデータ（packages/core/data/enemies.json） */
export function loadEnemyMaster(): EnemyPresetMaster {
  // DOM のテスト環境では import.meta.url がファイルの URL でないので、フォルダのパスから引く
  const path = join(import.meta.dirname, '../../../../packages/core/data/enemies.json');
  return parseEnemyPresets(JSON.parse(readFileSync(path, 'utf8')));
}

/** 敵をボスにした編成（写しは、敵のデータのプリセットの値） */
export function withBoss(team: TeamState, master: EnemyPresetMaster, id: string): TeamState {
  const preset = master.enemies.find((p) => p.id === id);
  if (preset === undefined) throw new Error(`no enemy preset ${id}`);
  return teamReducer(team, { type: 'selectBoss', boss: { id, values: enemyInputOf(preset) } });
}

/** 敵をカスタムにして、値を入れた編成 */
export function withCustomEnemy(team: TeamState, enemy: EnemyInput): TeamState {
  return teamReducer(teamReducer(team, { type: 'setEnemyKind', enemyKind: 'custom' }), { type: 'setEnemy', enemy });
}
