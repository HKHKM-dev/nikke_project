// テストの編成と育成状況を作る道具
import {
  BUILD_SNAPSHOT_FORMAT_VERSION,
  emptyBuild,
  enemyPresetById,
  parseEnemyPresets,
  type BuildSnapshot,
  type EnemyInput,
  type EnemyPresetMaster,
} from '@nikke/core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { enemyBossOf, initialTeamState, teamReducer, type TeamState } from '../team.ts';

/** スロットの順にニケを入れた編成（null の枠は空のまま） */
export function withCharacters(ids: readonly (number | null)[]): TeamState {
  return ids.reduce(
    (state, id, i) =>
      id === null ? state : teamReducer(state, { type: 'selectCharacter', index: i, resourceId: id, allowSame: true }),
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
  const preset = enemyPresetById(master.enemies, id);
  if (preset === undefined) throw new Error(`no enemy preset ${id}`);
  return teamReducer(team, { type: 'selectBoss', boss: enemyBossOf(preset) });
}

/** 敵をカスタムにして、値を入れた編成 */
export function withCustomEnemy(team: TeamState, enemy: EnemyInput): TeamState {
  return teamReducer(teamReducer(team, { type: 'setEnemyKind', enemyKind: 'custom' }), { type: 'setEnemy', enemy });
}

/** 育成状況（resourceId → スキル 1・スキル 2・バーストのレベル。ほかの育成は既定） */
export function rosterOf(levels: Record<number, readonly [number, number, number]>): BuildSnapshot {
  const characters = Object.fromEntries(
    Object.entries(levels).map(([id, [skill1, skill2, burst]]) => [
      id,
      {
        ...emptyBuild(),
        growth: { level: 1, grade: 0, core: 0 },
        skillLevels: { skill1, skill2, burst },
        treasure: null,
      },
    ]),
  );
  return {
    formatVersion: BUILD_SNAPSHOT_FORMAT_VERSION,
    fetchedAt: '2026-12-16T00:00:00.000Z',
    synchroLevel: 1,
    recycleRoom: {},
    characters,
    unmapped: [],
  };
}
