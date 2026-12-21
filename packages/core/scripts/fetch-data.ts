// Blablalink 公開 CDN からキャラ一覧と roledata（ja/en）、SSR の宝物（ja/en）を取得し、正規化して data/characters に書き出す。
// 育成のマスタ（好感度・キューブ・R/SR のコレクション・リサイクルルーム）も取得して data/masters に書き出し、
// 手書きの装備マスタ（data/masters/gear.json）の Lv0 が CDN の ItemEquipTable と一致することを確かめる。
// 手書きの OL の表（data/masters/overload.json）のオプションが CDN の equip_option_table_v2 と一致することを確かめる。
//   node scripts/fetch-data.ts [--limit N] [--refresh] [--concurrency N]
// --limit は動作の確かめ用。全キャラをまとめる index.json と 2 つの表は書かない（一部のキャラで上書きしないため）。
// 生 JSON は .cache/ に保存し、--refresh を付けない限りキャッシュを優先する。
// CDN の項目が無いと（改名など）正規化が止める（normalize.ts の assertComplete）。取得・正規化が 1 つでも失敗したら、data/ には何も書かない。
// 取り直した後の手順は plan/design-cdn-refresh.md 4 節
// （差分は npm run fetch-data:diff で分けて出す）。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCdnJson, mapWithConcurrency } from './blablalink/client.ts';
import {
  attractiveLevelTablePath,
  cubePath,
  equipOptionTablePath,
  favoritePath,
  favoriteRareMapPath,
  itemEquipTablePath,
  nikkeListPath,
  recycleResearchStatTablePath,
  roleDataPath,
} from './blablalink/path.ts';
import { formatJson } from './format-json.ts';
import {
  checkGearMaster,
  checkOverloadMaster,
  findTreasureOwner,
  toAffectionMaster,
  toCharacterData,
  toCollectionData,
  toCubeData,
  toIndexEntry,
  toRecycleRoomMaster,
  toTreasureData,
  toTreasurePower,
  toTreasureStats,
  type RawAttractiveTable,
  type RawCollection,
  type RawCube,
  type RawEquipOption,
  type RawEquipTable,
  type RawFavorite,
  type RawFavoriteRareMap,
  type RawListEntry,
  type RawRecycleTable,
  type RawRoleData,
} from './normalize.ts';
import { COMBAT_TABLE_FILE, buildCombatPowerTable } from '../src/combatTable.ts';
import { FILTER_TABLE_FILE } from '../src/filterTable.ts';
import { buildFilterTable } from '../src/filterTableBuild.ts';
import { MASTER_FILES } from '../src/load.ts';
import type {
  BuildMasters,
  CharacterData,
  CharacterIndex,
  CollectionMaster,
  CubeMaster,
  GearMaster,
  OverloadMaster,
  TreasureData,
} from '../src/types.ts';
import { cliArgs, fail } from './cli.ts';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(PACKAGE_ROOT, '.cache');
const DATA_DIR = path.join(PACKAGE_ROOT, 'data', 'characters');
const MASTERS_DIR = path.join(PACKAGE_ROOT, 'data', 'masters');
/** キューブの ID は 1000301 から連番。404 で探索を止める */
const CUBE_FIRST_ID = 1000301;
const CUBE_MAX_COUNT = 100;

const { values: args } = cliArgs(import.meta.url, {
  options: {
    limit: { type: 'string' },
    refresh: { type: 'boolean', default: false },
    concurrency: { type: 'string', default: '6' },
  },
});
const limit = args.limit === undefined ? undefined : Number(args.limit);
if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) fail(`--limit は 1 以上の整数: ${args.limit}`);
const concurrency = Number(args.concurrency);

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function cachedJson<T>(cacheKey: string, logicalPath: string): Promise<T> {
  const file = path.join(CACHE_DIR, cacheKey);
  if (!args.refresh) {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as T;
    } catch {
      // キャッシュなし → 取得
    }
  }
  const data = await fetchCdnJson<T>(logicalPath, {
    fetchImpl: async (url, init) => {
      const res = await fetch(url, init);
      // 404 は再試行しても変わらないので、そのまま投げる（キューブの探索の終端）
      if (res.status === 404) throw new HttpError(404, `GET ${logicalPath} -> HTTP 404`);
      return res;
    },
  });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data), 'utf8');
  return data;
}

async function writeData(dir: string, name: string, value: unknown): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), `${formatJson(value)}\n`, 'utf8');
}

/** CDN から作る育成のマスタ（装備・OL の表は手書きで、突き合わせるだけ） */
type FetchedMasters = Pick<BuildMasters, 'affection' | 'recycleRoom' | 'cubes' | 'collections'>;

/** 育成のマスタを取って正規化する（書くのは呼ぶ側。キャラと合わせて、どれかが失敗したら何も書かない） */
async function fetchMasters(rareMap: RawFavoriteRareMap): Promise<FetchedMasters> {
  // 装備: 手書きのマスタの Lv0 を CDN と突き合わせる（Lv1〜5 は CDN に無い）
  const gear = JSON.parse(await readFile(path.join(MASTERS_DIR, 'gear.json'), 'utf8')) as GearMaster;
  const equipTable = await cachedJson<RawEquipTable>('ItemEquipTable-ja.json', itemEquipTablePath('ja'));
  const gearProblems = checkGearMaster(gear, equipTable);
  if (gearProblems.length > 0) {
    throw new Error(`gear master (data/masters/gear.json) differs from CDN at Lv0:\n  ${gearProblems.join('\n  ')}`);
  }
  console.log(`gear: master Lv0 matches CDN (${equipTable.records.length} records)`);

  // OL の表はオプションの一覧だけ CDN と突き合わせる（Lv 別の数値は CDN に無い）
  const overload = JSON.parse(await readFile(path.join(MASTERS_DIR, 'overload.json'), 'utf8')) as OverloadMaster;
  const optionTable = await cachedJson<RawEquipOption[]>('equip_option_table_v2-ja.json', equipOptionTablePath('ja'));
  const overloadProblems = checkOverloadMaster(overload, optionTable);
  if (overloadProblems.length > 0) {
    throw new Error(
      `overload master (data/masters/overload.json) differs from CDN:\n  ${overloadProblems.join('\n  ')}`,
    );
  }
  console.log(`overload: master options match CDN (${overload.options.length} options)`);

  const affection = toAffectionMaster(
    await cachedJson<RawAttractiveTable>('AttractiveLevelTable.json', attractiveLevelTablePath()),
  );
  console.log(`affection: ${affection.ranks.length} ranks`);

  const recycleRoom = toRecycleRoomMaster(
    await cachedJson<RawRecycleTable>('RecycleResearchStatTable.json', recycleResearchStatTablePath()),
  );
  console.log(`recycle room: ${Object.keys(recycleRoom.corporation).length} corporations`);

  const cubes: CubeMaster = { formatVersion: 1, cubes: [] };
  for (let id = CUBE_FIRST_ID; id < CUBE_FIRST_ID + CUBE_MAX_COUNT; id++) {
    let en: RawCube;
    try {
      en = await cachedJson<RawCube>(`en/cube-${id}.json`, cubePath(id, 'en'));
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) break;
      throw error;
    }
    const ja = await cachedJson<RawCube>(`ja/cube-${id}.json`, cubePath(id, 'ja'));
    cubes.cubes.push(toCubeData(en, ja));
  }
  if (cubes.cubes.length === 0) throw new Error('no cubes found');
  console.log(`cubes: ${cubes.cubes.length}`);

  const collectionIds = [...(rareMap.R ?? []), ...(rareMap.SR ?? [])];
  const collections = await mapWithConcurrency(collectionIds, concurrency, async (id) => {
    const en = await cachedJson<RawCollection>(`en/favorite-${id}.json`, favoritePath(id, 'en'));
    const ja = await cachedJson<RawCollection>(`ja/favorite-${id}.json`, favoritePath(id, 'ja'));
    return toCollectionData(en, ja);
  });
  const ssrId = rareMap.SSR?.[0];
  if (ssrId === undefined) throw new Error('no SSR favorite for treasure stats');
  const ssr = await cachedJson<RawCollection>(`en/favorite-${ssrId}.json`, favoritePath(ssrId, 'en'));
  const master: CollectionMaster = {
    formatVersion: 1,
    collections,
    treasureStats: toTreasureStats(ssr),
    treasurePower: toTreasurePower(ssr),
  };
  console.log(`collections: ${collections.length} (R ${rareMap.R?.length ?? 0}, SR ${rareMap.SR?.length ?? 0})`);
  return { affection, recycleRoom, cubes, collections: master };
}

async function main(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const list = await cachedJson<RawListEntry[]>('en/list.json', nikkeListPath('en'));
  await cachedJson<RawListEntry[]>('ja/list.json', nikkeListPath('ja'));
  const ids = list.map((entry) => entry.resource_id).sort((a, b) => a - b);
  const targets = limit === undefined ? ids : ids.slice(0, limit);
  console.log(`characters: ${targets.length} (of ${ids.length}), concurrency ${concurrency}`);

  const failures: { id: number | string; error: string }[] = [];
  const roles = await mapWithConcurrency(targets, concurrency, async (id) => {
    try {
      const en = await cachedJson<RawRoleData>(`en/roledata-${id}.json`, roleDataPath(id, 'en'));
      const ja = await cachedJson<RawRoleData>(`ja/roledata-${id}.json`, roleDataPath(id, 'ja'));
      return { id, en, ja };
    } catch (error) {
      failures.push({ id, error: messageOf(error) });
      return null;
    }
  });
  const loaded = roles.filter((r): r is { id: number; en: RawRoleData; ja: RawRoleData } => r !== null);

  // 宝物（SSR だけがスキルを差し替える）。name_code で持ち主に対応付ける。照合に失敗したら全体を止める
  const rareMap = await cachedJson<RawFavoriteRareMap>('favorite_rare_map.json', favoriteRareMapPath());
  const favoriteIds = rareMap.SSR ?? [];
  const treasures = new Map<number, TreasureData>();
  try {
    await mapWithConcurrency(favoriteIds, concurrency, async (favoriteId) => {
      const en = await cachedJson<RawFavorite>(`en/favorite-${favoriteId}.json`, favoritePath(favoriteId, 'en'));
      const ja = await cachedJson<RawFavorite>(`ja/favorite-${favoriteId}.json`, favoritePath(favoriteId, 'ja'));
      const owner = findTreasureOwner(
        en,
        loaded.map((r) => r.en),
      );
      if (owner === null) {
        console.warn(
          `  favorite ${favoriteId} (${ja.name_localkey}): no character with name_code ${en.name_code}, skipped`,
        );
        return;
      }
      if (treasures.has(owner.resource_id)) throw new Error(`character ${owner.resource_id} has several treasures`);
      treasures.set(owner.resource_id, toTreasureData(en, ja, owner));
    });
    console.log(`treasures: ${treasures.size} (of ${favoriteIds.length} SSR favorites)`);
  } catch (error) {
    failures.push({ id: 'treasures', error: messageOf(error) });
  }

  const characters: CharacterData[] = [];
  for (const { id, en, ja } of loaded) {
    try {
      characters.push(toCharacterData(en, ja, treasures.get(id) ?? null));
    } catch (error) {
      failures.push({ id, error: messageOf(error) });
    }
  }

  // 育成のマスタ
  let masters: FetchedMasters | undefined;
  try {
    masters = await fetchMasters(rareMap);
  } catch (error) {
    failures.push({ id: 'masters', error: messageOf(error) });
  }

  // 1 つでも失敗したら何も書かない（失敗したキャラが index.json から抜けて、キャラのファイルと食い違うのを防ぐ。
  // plan/design-cdn-refresh.md 3.1 節）
  if (failures.length > 0) {
    console.error(`failed: ${failures.length} (nothing written)`);
    for (const f of failures) console.error(`  ${f.id}: ${f.error}`);
    process.exitCode = 1;
    return;
  }
  const index: CharacterIndex = { formatVersion: 1, characters: characters.map(toIndexEntry) };
  await Promise.all([
    ...characters.map((data) => writeData(DATA_DIR, `${data.resourceId}.json`, data)),
    ...(limit === undefined
      ? [
          writeData(DATA_DIR, 'index.json', index),
          writeData(DATA_DIR, COMBAT_TABLE_FILE, buildCombatPowerTable(characters)),
          writeData(DATA_DIR, FILTER_TABLE_FILE, buildFilterTable(characters)),
        ]
      : []),
    ...Object.entries(masters!).map(([name, value]) =>
      writeData(MASTERS_DIR, MASTER_FILES[name as keyof FetchedMasters], value),
    ),
  ]);
  console.log(
    limit === undefined
      ? `written: ${characters.length} characters + index.json + ${COMBAT_TABLE_FILE} + ${FILTER_TABLE_FILE} -> ${DATA_DIR}`
      : `written: ${characters.length} characters -> ${DATA_DIR} (--limit: index.json and the tables are not written)`,
  );
  console.log(`written: masters -> ${MASTERS_DIR}`);
  console.log('diff: npm run fetch-data:diff (plan/design-cdn-refresh.md 4 節)');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
