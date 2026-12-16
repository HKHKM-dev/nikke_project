// 戦闘力の表（data/characters/combat.json。src/combatTable.ts）と絞り込みの表（data/characters/filter.json。src/filterTable.ts）を、
// 手元のキャラのデータ（index.json に載っている分）から作り直す。npm run fetch-data も同じものを書く。キャラのデータを手で直したときや、
// 表の形を変えたときに回す。
//   npm run data:tables
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMBAT_TABLE_FILE, buildCombatPowerTable } from '../src/combatTable.ts';
import { FILTER_TABLE_FILE } from '../src/filterTable.ts';
import { buildFilterTable } from '../src/filterTableBuild.ts';
import { CHARACTER_DATA_DIR, characterDataPath, characterIndexPath } from '../src/load.ts';
import type { CharacterData, CharacterIndex } from '../src/types.ts';
import { cliArgs } from './cli.ts';
import { formatJson } from './format-json.ts';

// 引数は取らない（知らない引数では書き出さずに使い方を出す）
cliArgs(import.meta.url, {});
const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(DATA, file), 'utf8')) as T;

const characters = read<CharacterIndex>(characterIndexPath()).characters.map((c) =>
  read<CharacterData>(characterDataPath(c.resourceId)),
);
for (const [file, table] of [
  [COMBAT_TABLE_FILE, buildCombatPowerTable(characters)],
  [FILTER_TABLE_FILE, buildFilterTable(characters)],
] as const) {
  writeFileSync(path.join(DATA, CHARACTER_DATA_DIR, file), `${formatJson(table)}\n`, 'utf8');
  console.log(`written: ${file}（${characters.length} 体）`);
}
