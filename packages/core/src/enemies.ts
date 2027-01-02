// 敵のプリセット（data/enemies.json）の検証と、計算の入力（EnemyInput）への変換（plan/design-stage12.md 5.2 節）。
// 画面（射撃場の敵の属性）と CLI（--enemy）がプリセットを選ぶ。
// 敵の出来事のセット（eventSets）は周期で書き、戦闘時間ぶんの EnemyEvent に展開する（plan/design-stage16.md 9.2 節）。
// 的の条件の表（targetProfiles）と、出来事のセットの区間ごとの着地点（landings）も持つ（plan/design-stage18.md 12.2 節）。
import type { EnemyEvent, EnemyInput, LandingSpan } from './inputTypes.ts';
import { ELEMENTS } from './element.ts';
import type {
  Element,
  EnemyContent,
  EnemyDowntime,
  EnemyEventSet,
  EnemyEventSpec,
  EnemyPreset,
  EnemyPresetMaster,
  EnemyPresetNote,
  EnemyPresetNoteLevel,
  CoreHitRateTable,
  RateTableWithWeaponChanges,
  FlightFramesTable,
  HitRateDownTable,
  LandingBand,
  LandingPoint,
  TargetProfile,
  TargetRateByProjectile,
  TargetRateRow,
  TargetRateTable,
  WeaponType,
} from './types.ts';

export const ENEMY_CONTENTS = [
  'range',
  'interception',
  'soloRaid',
  'unionRaid',
  'coop',
] as const satisfies readonly EnemyContent[];

export const ENEMY_PRESET_NOTE_LEVELS = ['outOfScope', 'assumed'] as const satisfies readonly EnemyPresetNoteLevel[];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseEnemyNote(v: unknown, path: string): EnemyPresetNote {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  if (!(ENEMY_PRESET_NOTE_LEVELS as readonly unknown[]).includes(v.level)) {
    throw new TypeError(`${path}.level: unknown ${String(v.level)}`);
  }
  if (typeof v.ja !== 'string' || v.ja === '') throw new TypeError(`${path}.ja: must be a non-empty string`);
  return { level: v.level as EnemyPresetNoteLevel, ja: v.ja };
}

function parseDowntime(v: unknown, path: string): EnemyDowntime {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const int = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min;
  const { kind, start, seconds, passes, percent } = v;
  if (!int(start, 0) || !int(seconds, 1)) throw new TypeError(`${path}: start and seconds must be integers`);
  if (kind === 'untargetable' || kind === 'invulnerable') return { start, seconds, kind };
  if (kind === 'barrier' && (ELEMENTS as readonly unknown[]).includes(passes))
    return { start, seconds, kind, passes: passes as Element };
  if (kind === 'damageReduction' && int(percent, 1) && percent <= 99) return { start, seconds, kind, percent };
  throw new TypeError(`${path}: unknown downtime ${String(kind)}`);
}

function parseDefaultConditions(v: unknown, path: string): NonNullable<EnemyPreset['defaultConditions']> {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const conditions: NonNullable<EnemyPreset['defaultConditions']> = {};
  for (const [weapon, c] of Object.entries(v)) {
    if (!(WEAPON_TYPES as readonly string[]).includes(weapon))
      throw new TypeError(`${path}.${weapon}: unknown weapon type`);
    if (!isRecord(c) || !isRate(c.coreHitRate) || typeof c.distanceBonus !== 'boolean')
      throw new TypeError(`${path}.${weapon}: must be { coreHitRate: 0..1, distanceBonus: boolean }`);
    conditions[weapon as WeaponType] = { coreHitRate: c.coreHitRate, distanceBonus: c.distanceBonus };
  }
  return conditions;
}

function parseEnemy(v: unknown, path: string): EnemyPreset {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const str = (key: string): string => {
    const value = v[key];
    if (typeof value !== 'string' || value === '') throw new TypeError(`${path}.${key}: must be a non-empty string`);
    return value;
  };
  const name = v.name;
  if (!isRecord(name) || typeof name.ja !== 'string' || typeof name.en !== 'string') {
    throw new TypeError(`${path}.name: must be { ja, en }`);
  }
  const content = v.content;
  if (!(ENEMY_CONTENTS as readonly unknown[]).includes(content))
    throw new TypeError(`${path}.content: unknown ${String(content)}`);
  const element = v.element;
  if (element !== null && !(ELEMENTS as readonly unknown[]).includes(element)) {
    throw new TypeError(`${path}.element: unknown ${String(element)}`);
  }
  if (typeof v.hasCore !== 'boolean') throw new TypeError(`${path}.hasCore: must be a boolean`);
  const defence = v.defence;
  if (typeof defence !== 'number' || !Number.isFinite(defence) || defence < 0) {
    throw new TypeError(`${path}.defence: must be a non-negative number (measured values only)`);
  }
  const level = v.level;
  if (level !== null && !(typeof level === 'number' && Number.isInteger(level) && level > 0)) {
    throw new TypeError(`${path}.level: must be a positive integer or null`);
  }
  const fixedLevel = v.fixedLevel;
  if (fixedLevel !== undefined && !(typeof fixedLevel === 'number' && Number.isInteger(fixedLevel) && fixedLevel > 0)) {
    throw new TypeError(`${path}.fixedLevel: must be a positive integer`);
  }
  const measuredAt = str('measuredAt');
  if (!DATE.test(measuredAt)) throw new TypeError(`${path}.measuredAt: must be YYYY-MM-DD`);
  const eventSets = v.eventSets ?? [];
  if (!Array.isArray(eventSets) || !eventSets.every((id) => typeof id === 'string' && id !== '')) {
    throw new TypeError(`${path}.eventSets: must be an array of ids`);
  }
  const targetProfile = v.targetProfile;
  if (targetProfile !== undefined && (typeof targetProfile !== 'string' || targetProfile === '')) {
    throw new TypeError(`${path}.targetProfile: must be a non-empty string`);
  }
  const preset: EnemyPreset = {
    id: str('id'),
    name: { ja: name.ja, en: name.en },
    content: content as EnemyContent,
    element: element as EnemyPreset['element'],
    hasCore: v.hasCore,
    defence,
    level: level as number | null,
    measuredAt,
    source: str('source'),
    eventSets: eventSets as string[],
  };
  if (fixedLevel !== undefined) preset.fixedLevel = fixedLevel;
  if (targetProfile !== undefined) preset.targetProfile = targetProfile;
  if (v.defaultDowntimes !== undefined) {
    if (!Array.isArray(v.defaultDowntimes)) throw new TypeError(`${path}.defaultDowntimes: must be an array`);
    preset.defaultDowntimes = v.defaultDowntimes.map((d, i) => parseDowntime(d, `${path}.defaultDowntimes[${i}]`));
  }
  if (v.defaultConditions !== undefined)
    preset.defaultConditions = parseDefaultConditions(v.defaultConditions, `${path}.defaultConditions`);
  if (v.notes !== undefined) {
    if (!Array.isArray(v.notes) || v.notes.length === 0)
      throw new TypeError(`${path}.notes: must be a non-empty array`);
    preset.notes = v.notes.map((n, i) => parseEnemyNote(n, `${path}.notes[${i}]`));
  }
  return preset;
}

function positive(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function parseEventSpec(v: unknown, path: string): EnemyEventSpec {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  if (v.kind !== 'untargetable') {
    throw new TypeError(`${path}.kind: unknown ${String(v.kind)}`);
  }
  if (typeof v.first !== 'number' || !Number.isFinite(v.first) || v.first < 0) {
    throw new TypeError(`${path}.first: must be a non-negative number (seconds)`);
  }
  if (!positive(v.duration)) throw new TypeError(`${path}.duration: must be a positive number (seconds)`);
  const spec: EnemyEventSpec = { kind: v.kind, first: v.first, duration: v.duration };
  if (v.every !== undefined) {
    const intervals = Array.isArray(v.every) ? v.every : [v.every];
    if (intervals.length === 0 || !intervals.every((x) => positive(x) && x > (v.duration as number))) {
      throw new TypeError(`${path}.every: must be longer than duration (seconds), or a non-empty list of them`);
    }
    spec.every = Array.isArray(v.every) ? (intervals as number[]) : (v.every as number);
  }
  return spec;
}

function parseEventSet(v: unknown, path: string): EnemyEventSet {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const name = v.name;
  if (typeof v.id !== 'string' || v.id === '') throw new TypeError(`${path}.id: must be a non-empty string`);
  if (!isRecord(name) || typeof name.ja !== 'string' || typeof name.en !== 'string') {
    throw new TypeError(`${path}.name: must be { ja, en }`);
  }
  if (!Array.isArray(v.events) || v.events.length === 0)
    throw new TypeError(`${path}.events: must be a non-empty array`);
  if (typeof v.source !== 'string' || v.source === '')
    throw new TypeError(`${path}.source: must be a non-empty string`);
  const set: EnemyEventSet = {
    id: v.id,
    name: { ja: name.ja, en: name.en },
    events: v.events.map((e, i) => parseEventSpec(e, `${path}.events[${i}]`)),
    source: v.source,
  };
  if (v.landings !== undefined) {
    const landings = v.landings;
    if (
      !Array.isArray(landings) ||
      landings.length === 0 ||
      !landings.every((id) => typeof id === 'string' && id !== '')
    ) {
      throw new TypeError(`${path}.landings: must be a non-empty array of ids`);
    }
    set.landings = landings as string[];
  }
  return set;
}

export const LANDING_BANDS = ['near', 'midNear', 'midFar', 'far'] as const satisfies readonly LandingBand[];

export const LANDING_BAND_LABEL: Record<LandingBand, { ja: string; en: string }> = {
  near: { ja: '近', en: 'Near' },
  midNear: { ja: '中近', en: 'Mid-near' },
  midFar: { ja: '中遠', en: 'Mid-far' },
  far: { ja: '遠', en: 'Far' },
};

const WEAPON_TYPES = ['AR', 'SMG', 'SR', 'RL', 'SG', 'MG'] as const satisfies readonly WeaponType[];

/** 表の値 0..1 */
function isRate(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
}

function parseLanding(v: unknown, path: string): LandingPoint {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  if (typeof v.id !== 'string' || v.id === '') throw new TypeError(`${path}.id: must be a non-empty string`);
  if (!(LANDING_BANDS as readonly unknown[]).includes(v.band)) {
    throw new TypeError(`${path}.band: unknown ${String(v.band)}`);
  }
  const range: unknown = v.range;
  if (
    !Array.isArray(range) ||
    range.length !== 2 ||
    !range.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0) ||
    range[0] >= range[1]
  ) {
    throw new TypeError(`${path}.range: must be [min, max] (m, min < max)`);
  }
  // 代表の距離は必須（無いと適正最小射程距離▲が黙って効かなくなる。plan/design-agent-bunny.md 2.1 節）
  if (typeof v.distance !== 'number' || !Number.isFinite(v.distance) || v.distance < range[0] || v.distance > range[1])
    throw new TypeError(`${path}.distance: must be a number in range (m)`);
  return {
    id: v.id,
    band: v.band as LandingBand,
    range: [range[0] as number, range[1] as number],
    distance: v.distance,
  };
}

/** 表のキー（着地点の id・帯・all）と値（0..1 か、行ごと null）を確かめる */
/** 表の値の検査。割合（[0, 1]）か、V-0119 の 1 発のヒット数（1 以上） */
type RateValue = { check: (v: unknown) => v is number; message: string };
const RATE: RateValue = { check: isRate, message: 'must be in [0, 1]' };
const HITS: RateValue = {
  check: (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 1,
  message: 'must be a number >= 1',
};

function parseRateTable(v: unknown, path: string, keys: ReadonlySet<string>, value: RateValue = RATE): TargetRateTable {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const table: TargetRateTable = {};
  for (const [weapon, row] of Object.entries(v)) {
    if (!(WEAPON_TYPES as readonly string[]).includes(weapon)) {
      throw new TypeError(`${path}.${weapon}: unknown weapon type`);
    }
    if (row === null) {
      table[weapon as WeaponType] = null;
      continue;
    }
    if (isRecord(row) && 'byProjectile' in row) {
      table[weapon as WeaponType] = parseRateByProjectile(row, `${path}.${weapon}`, keys, value);
      continue;
    }
    table[weapon as WeaponType] = parseRateRow(row, `${path}.${weapon}`, keys, value);
  }
  return table;
}

function parseRateRow(row: unknown, path: string, keys: ReadonlySet<string>, check: RateValue): TargetRateRow {
  if (!isRecord(row) || Object.keys(row).length === 0) {
    throw new TypeError(`${path}: must be a non-empty object or null`);
  }
  for (const [key, value] of Object.entries(row)) {
    if (!keys.has(key)) throw new TypeError(`${path}.${key}: not a landing, band or all`);
    if (!check.check(value)) throw new TypeError(`${path}.${key}: ${check.message}`);
  }
  return { ...(row as Record<string, number>) };
}

/** 弾の種類のキー `<fireType>:<弾速>`（plan/design-rl-core-by-projectile.md 3.1 節）。V-0119: 爆発の範囲まで書いた `<fireType>:<弾速>:<爆発の範囲>` も */
const PROJECTILE_KEY = /^[A-Za-z]+:\d+(\.\d+)?(:\d+(\.\d+)?)?$/;

function parseRateByProjectile(
  row: Record<string, unknown>,
  path: string,
  keys: ReadonlySet<string>,
  value: RateValue,
): TargetRateByProjectile {
  if (Object.keys(row).length !== 1) throw new TypeError(`${path}: byProjectile must be the only key`);
  const by = row.byProjectile;
  if (!isRecord(by) || Object.keys(by).length === 0) {
    throw new TypeError(`${path}.byProjectile: must be a non-empty object`);
  }
  const rows: Record<string, TargetRateRow | null> = {};
  for (const [key, r] of Object.entries(by)) {
    const at = `${path}.byProjectile.${key}`;
    if (!PROJECTILE_KEY.test(key)) throw new TypeError(`${at}: key must be <fireType>:<speed>[:<explosionRange>]`);
    rows[key] = r === null ? null : parseRateRow(r, at, keys, value);
  }
  return { byProjectile: rows };
}

/** 配分の重みの和の許容誤差 */
const MIX_WEIGHT_EPSILON = 1e-9;

function parseMixes(v: unknown, path: string, landingIds: ReadonlySet<string>): Record<string, [string, number][]> {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const mixes: Record<string, [string, number][]> = {};
  for (const [id, parts] of Object.entries(v)) {
    const at = `${path}.${id}`;
    if (landingIds.has(id)) throw new TypeError(`${at}: the id is also a landing id`);
    if (!Array.isArray(parts) || parts.length === 0) throw new TypeError(`${at}: must be a non-empty array`);
    const list = parts.map((p: unknown, i): [string, number] => {
      if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || !landingIds.has(p[0]) || !positive(p[1])) {
        throw new TypeError(`${at}[${i}]: must be [landing id, positive weight]`);
      }
      return [p[0], p[1]];
    });
    const sum = list.reduce((a, [, w]) => a + w, 0);
    if (Math.abs(sum - 1) > MIX_WEIGHT_EPSILON) throw new TypeError(`${at}: weights must sum to 1, got ${sum}`);
    mixes[id] = list;
  }
  return mixes;
}

/** 飛ぶ時間（フレーム。0 以上の整数） */
const FRAMES: RateValue = {
  check: (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0,
  message: 'must be a non-negative integer (frames)',
};

/** 自動攻撃の行のキー `<resourceId>:<スキルのスロット>` */
const AUTO_ATTACK_KEY = /^\d+:(skill1|skill2|burst)$/;

/** コア命中率の、使用武器の変更の行のキー（自動攻撃と同じ形か、その後ろに AI の枠の行の印 `:ai`。sim/frame/landing.ts の AI_ROW_SUFFIX） */
const CORE_WEAPON_CHANGE_KEY = {
  pattern: /^\d+:(skill1|skill2|burst)(:ai)?$/,
  label: '<resourceId>:<skill slot>[:ai]',
};

/** 自動攻撃の行（キー `<resourceId>:<スキルのスロット>` → 行か null） */
function parseAutoAttackRows(
  v: unknown,
  path: string,
  keys: ReadonlySet<string>,
  check: RateValue,
  key: { pattern: RegExp; label: string } = { pattern: AUTO_ATTACK_KEY, label: '<resourceId>:<skill slot>' },
): Record<string, TargetRateRow | null> {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const rows: Record<string, TargetRateRow | null> = {};
  for (const [name, row] of Object.entries(v)) {
    const at = `${path}.${name}`;
    if (!key.pattern.test(name)) throw new TypeError(`${at}: key must be ${key.label}`);
    rows[name] = row === null ? null : parseRateRow(row, at, keys, check);
  }
  return rows;
}

/** 武器種の行と使用武器の変更の行 weaponChanges の表（キーは changeKey） */
function parseRateTableWithWeaponChanges(
  v: unknown,
  path: string,
  keys: ReadonlySet<string>,
  changeKey?: { pattern: RegExp; label: string },
): RateTableWithWeaponChanges {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const { weaponChanges, shrinkingSg, ...weapons } = v;
  const table: RateTableWithWeaponChanges = parseRateTable(weapons, path, keys);
  if (weaponChanges !== undefined)
    table.weaponChanges = parseAutoAttackRows(weaponChanges, `${path}.weaponChanges`, keys, RATE, changeKey);
  if (shrinkingSg !== undefined) table.shrinkingSg = parseRateRow(shrinkingSg, `${path}.shrinkingSg`, keys, RATE);
  return table;
}

/** コア命中率の表（武器種の行・使用武器の変更の行と、自動攻撃の行 autoAttacks。plan/design-anis-star-core-path.md 3.2 節） */
function parseCoreHitRateTable(v: unknown, path: string, keys: ReadonlySet<string>): CoreHitRateTable {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const { autoAttacks, fireTypes, dualWield, ...rest } = v;
  const table: CoreHitRateTable = parseRateTableWithWeaponChanges(rest, path, keys, CORE_WEAPON_CHANGE_KEY);
  if (autoAttacks !== undefined)
    table.autoAttacks = parseAutoAttackRows(autoAttacks, `${path}.autoAttacks`, keys, RATE);
  // 弾の種類（fire_type）ごとの行（plan/design-new-chars-1029.md 12.2 節の a）
  if (fireTypes !== undefined)
    table.fireTypes = parseAutoAttackRows(fireTypes, `${path}.fireTypes`, keys, RATE, FIRE_TYPE_KEY);
  // 二丁持ちの武器種ごとの行（未測定の null は書かない。plan/design-quency-eq.md 2 節の論点 1）
  if (dualWield !== undefined) {
    if (!isRecord(dualWield)) throw new TypeError(`${path}.dualWield: must be an object`);
    const rows: Partial<Record<WeaponType, TargetRateRow>> = {};
    for (const [weapon, row] of Object.entries(dualWield)) {
      const at = `${path}.dualWield.${weapon}`;
      // 二丁持ちの行を測ったのは SMG だけ（二丁持ちの RL は武器種の行を使う。V-0706）。ほかの武器種の行はまだ書かせない
      if (weapon !== 'SMG') throw new TypeError(`${at}: only SMG is supported`);
      rows[weapon as WeaponType] = parseRateRow(row, at, keys, RATE);
    }
    table.dualWield = rows;
  }
  return table;
}

/** 弾の種類の行のキー（CDN の fire_type の生値） */
const FIRE_TYPE_KEY = { pattern: /^[A-Za-z]+$/, label: 'a fire type' };

function parseFlightFrames(v: unknown, path: string, keys: ReadonlySet<string>): FlightFramesTable {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  for (const key of Object.keys(v)) {
    if (key !== 'shots' && key !== 'autoAttacks' && key !== 'weaponChanges') {
      throw new TypeError(`${path}.${key}: unknown key`);
    }
  }
  const table: FlightFramesTable = {};
  if (v.shots !== undefined) table.shots = parseRateTable(v.shots, `${path}.shots`, keys, FRAMES);
  if (v.autoAttacks !== undefined) {
    table.autoAttacks = parseAutoAttackRows(v.autoAttacks, `${path}.autoAttacks`, keys, FRAMES);
  }
  if (v.weaponChanges !== undefined) {
    table.weaponChanges = parseAutoAttackRows(v.weaponChanges, `${path}.weaponChanges`, keys, FRAMES);
  }
  return table;
}

/** 命中率の和 N のキー（負の数の文字列） */
function parseHitRateKey(key: string, path: string): void {
  const n = Number(key);
  if (key.trim() === '' || !Number.isFinite(n) || n >= 0)
    throw new TypeError(`${path}.${key}: key must be a negative number`);
}

/** 命中率▼の表（types.ts の HitRateDownTable） */
function parseHitRateDown(v: unknown, path: string, keys: ReadonlySet<string>): HitRateDownTable {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const table: HitRateDownTable = {};
  for (const [weapon, entry] of Object.entries(v)) {
    const at = `${path}.${weapon}`;
    if (!(WEAPON_TYPES as readonly string[]).includes(weapon)) throw new TypeError(`${at}: unknown weapon type`);
    if (!isRecord(entry)) throw new TypeError(`${at}: must be an object`);
    for (const key of Object.keys(entry)) {
      if (key !== 'core' && key !== 'bullet') throw new TypeError(`${at}.${key}: unknown key`);
    }
    const out: NonNullable<HitRateDownTable[WeaponType]> = {};
    if (entry.core !== undefined) {
      const core = entry.core;
      if (!isRecord(core) || !isRecord(core.ratio) || Object.keys(core).some((k) => k !== 'base' && k !== 'ratio')) {
        throw new TypeError(`${at}.core: must be { base?, ratio }`);
      }
      const ratio: Record<string, number> = {};
      for (const [key, r] of Object.entries(core.ratio)) {
        parseHitRateKey(key, `${at}.core.ratio`);
        if (!isRate(r)) throw new TypeError(`${at}.core.ratio.${key}: must be in [0, 1]`);
        ratio[key] = r;
      }
      out.core =
        core.base === undefined ? { ratio } : { base: parseRateRow(core.base, `${at}.core.base`, keys, RATE), ratio };
    }
    if (entry.bullet !== undefined) {
      if (!isRecord(entry.bullet)) throw new TypeError(`${at}.bullet: must be an object`);
      const bullet: Record<string, TargetRateRow> = {};
      for (const [key, row] of Object.entries(entry.bullet)) {
        parseHitRateKey(key, `${at}.bullet`);
        bullet[key] = parseRateRow(row, `${at}.bullet.${key}`, keys, RATE);
      }
      out.bullet = bullet;
    }
    table[weapon as WeaponType] = out;
  }
  return table;
}

/** startBodyRatios・startMissRatios: 武器種 → 撃ち始めの順の割合（[0, 1] の空でない列。和は 0 より大きい） */
function parseStartRatios(v: unknown, path: string): Readonly<Partial<Record<WeaponType, readonly number[]>>> {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const table: Partial<Record<WeaponType, readonly number[]>> = {};
  for (const [weapon, row] of Object.entries(v)) {
    const at = `${path}.${weapon}`;
    if (!(WEAPON_TYPES as readonly string[]).includes(weapon)) throw new TypeError(`${at}: unknown weapon type`);
    if (!Array.isArray(row) || row.length === 0 || !row.every(isRate) || !row.some((r) => r > 0)) {
      throw new TypeError(`${at}: must be a non-empty array of rates in [0, 1] with a positive one`);
    }
    table[weapon as WeaponType] = row as number[];
  }
  return table;
}

function parseTargetProfile(v: unknown, path: string): TargetProfile {
  if (!isRecord(v)) throw new TypeError(`${path}: must be an object`);
  const name = v.name;
  if (typeof v.id !== 'string' || v.id === '') throw new TypeError(`${path}.id: must be a non-empty string`);
  if (!isRecord(name) || typeof name.ja !== 'string' || typeof name.en !== 'string') {
    throw new TypeError(`${path}.name: must be { ja, en }`);
  }
  if (!Array.isArray(v.landings) || v.landings.length === 0) {
    throw new TypeError(`${path}.landings: must be a non-empty array`);
  }
  const landings = v.landings.map((x, i) => parseLanding(x, `${path}.landings[${i}]`));
  const landingIds = new Set<string>();
  for (const l of landings) {
    if (landingIds.has(l.id)) throw new TypeError(`${path}: duplicate landing id ${l.id}`);
    landingIds.add(l.id);
  }
  const mixes = parseMixes(v.mixes ?? {}, `${path}.mixes`, landingIds);
  const initialLanding = v.initialLanding;
  if (typeof initialLanding !== 'string' || !(landingIds.has(initialLanding) || initialLanding in mixes)) {
    throw new TypeError(`${path}.initialLanding: must be a landing or mix id`);
  }
  if (typeof v.source !== 'string' || v.source === '') {
    throw new TypeError(`${path}.source: must be a non-empty string`);
  }
  const keys = new Set<string>([...landingIds, ...LANDING_BANDS, 'all']);
  return {
    id: v.id,
    name: { ja: name.ja, en: name.en },
    initialLanding,
    landings,
    mixes,
    coreHitRate: parseCoreHitRateTable(v.coreHitRate, `${path}.coreHitRate`, keys),
    bulletHitRate: parseRateTableWithWeaponChanges(v.bulletHitRate, `${path}.bulletHitRate`, keys),
    ...(v.hitsPerShot === undefined
      ? {}
      : { hitsPerShot: parseRateTable(v.hitsPerShot, `${path}.hitsPerShot`, keys, HITS) }),
    ...(v.flightFrames === undefined
      ? {}
      : { flightFrames: parseFlightFrames(v.flightFrames, `${path}.flightFrames`, keys) }),
    ...(v.weaponChangeFirstHitFrames === undefined
      ? {}
      : {
          weaponChangeFirstHitFrames: parseAutoAttackRows(
            v.weaponChangeFirstHitFrames,
            `${path}.weaponChangeFirstHitFrames`,
            keys,
            FRAMES,
          ),
        }),
    ...(v.aiFullBurstCoreHitRate === undefined
      ? {}
      : {
          aiFullBurstCoreHitRate: parseRateTable(v.aiFullBurstCoreHitRate, `${path}.aiFullBurstCoreHitRate`, keys),
        }),
    ...(v.hitRateDown === undefined
      ? {}
      : { hitRateDown: parseHitRateDown(v.hitRateDown, `${path}.hitRateDown`, keys) }),
    ...(v.startBodyRatios === undefined
      ? {}
      : { startBodyRatios: parseStartRatios(v.startBodyRatios, `${path}.startBodyRatios`) }),
    ...(v.startMissRatios === undefined
      ? {}
      : { startMissRatios: parseStartRatios(v.startMissRatios, `${path}.startMissRatios`) }),
    source: v.source,
  };
}

/** 着地点か配分の id が、その表にあるか */
export function isLandingOf(profile: Pick<TargetProfile, 'landings' | 'mixes'>, id: string): boolean {
  return profile.landings.some((l) => l.id === id) || id in profile.mixes;
}

/** data/enemies.json を検証する。形が合わない・id の重複は TypeError */
export function parseEnemyPresets(raw: unknown): EnemyPresetMaster {
  if (!isRecord(raw) || raw.formatVersion !== 1) throw new TypeError('enemies: formatVersion must be 1');
  if (typeof raw.source !== 'string') throw new TypeError('enemies.source: must be a string');
  if (!Array.isArray(raw.enemies)) throw new TypeError('enemies.enemies: must be an array');
  const rawSets = raw.eventSets ?? [];
  if (!Array.isArray(rawSets)) throw new TypeError('enemies.eventSets: must be an array');
  const eventSets = rawSets.map((e, i) => parseEventSet(e, `eventSets[${i}]`));
  const rawProfiles = raw.targetProfiles ?? [];
  if (!Array.isArray(rawProfiles)) throw new TypeError('enemies.targetProfiles: must be an array');
  const targetProfiles = rawProfiles.map((p, i) => parseTargetProfile(p, `targetProfiles[${i}]`));
  const profileIds = new Set<string>();
  for (const p of targetProfiles) {
    if (profileIds.has(p.id)) throw new TypeError(`enemies: duplicate target profile id ${p.id}`);
    profileIds.add(p.id);
  }
  const setIds = new Set<string>();
  for (const set of eventSets) {
    if (setIds.has(set.id)) throw new TypeError(`enemies: duplicate event set id ${set.id}`);
    setIds.add(set.id);
  }
  const enemies = raw.enemies.map((e, i) => parseEnemy(e, `enemies[${i}]`));
  const ids = new Set<string>();
  for (const e of enemies) {
    if (ids.has(e.id)) throw new TypeError(`enemies: duplicate id ${e.id}`);
    ids.add(e.id);
  }
  for (const e of enemies) {
    for (const id of e.eventSets) {
      if (!setIds.has(id)) throw new TypeError(`enemies: ${e.id} refers to unknown event set ${id}`);
    }
    if (e.targetProfile === undefined) continue;
    const profile = targetProfiles.find((p) => p.id === e.targetProfile);
    if (profile === undefined) {
      throw new TypeError(`enemies: ${e.id} refers to unknown target profile ${e.targetProfile}`);
    }
    // 出来事のセットの着地点は、その敵の表にあるものだけ
    for (const set of eventSets.filter((s) => e.eventSets.includes(s.id))) {
      for (const id of set.landings ?? []) {
        if (!isLandingOf(profile, id)) {
          throw new TypeError(`enemies: event set ${set.id} lands on ${id}, which ${profile.id} does not have`);
        }
      }
    }
  }
  return { formatVersion: 1, source: raw.source, eventSets, targetProfiles, enemies };
}

/**
 * 周期で書いた出来事を、戦闘時間 durationSeconds ぶんの EnemyEvent（開始順）に展開する。
 * 戦闘時間より後に始まるものは出さず、終わりは戦闘時間で切る
 */
export function expandEnemyEvents(specs: readonly EnemyEventSpec[], durationSeconds: number): EnemyEvent[] {
  const events: EnemyEvent[] = [];
  for (const spec of specs) {
    // 間隔の並び（every が配列）なら、k 回目 → k + 1 回目は並びの k 番目。使い切った後は最後の間隔を繰り返す
    const intervals = spec.every === undefined ? [] : Array.isArray(spec.every) ? spec.every : [spec.every];
    let start = spec.first;
    for (let k = 0; ; k++) {
      if (start >= durationSeconds || (k > 0 && intervals.length === 0)) break;
      events.push({ kind: spec.kind, start, end: Math.min(start + spec.duration, durationSeconds) });
      start += intervals[Math.min(k, intervals.length - 1)] ?? 0;
    }
  }
  return events.sort((a, b) => a.start - b.start);
}

/** 選んだ出来事のセット（id）を展開した出来事。master に無い id は無視する */
export function enemyEventsOf(
  master: Pick<EnemyPresetMaster, 'eventSets'>,
  setIds: readonly string[],
  durationSeconds: number,
  untargetable?: readonly FrameSpanSeconds[],
): EnemyEvent[] {
  const specs = master.eventSets.filter((set) => setIds.includes(set.id)).flatMap((set) => set.events);
  if (untargetable === undefined) return expandEnemyEvents(specs, durationSeconds);
  // V-0086: 録画で読んだ狙えない窓で、出来事のセットの狙えない窓を置き換える
  return untargetableEvents(untargetable, durationSeconds).sort((a, b) => a.start - b.start);
}

/** 秒の窓 [start, end)（録画で読んだ的のジャンプの窓など） */
export type FrameSpanSeconds = { start: number; end: number };

function untargetableEvents(windows: readonly FrameSpanSeconds[], durationSeconds: number): EnemyEvent[] {
  return windows
    .filter((w) => w.start < durationSeconds)
    .map((w) => ({ kind: 'untargetable' as const, start: w.start, end: Math.min(w.end, durationSeconds) }));
}

/**
 * 着地点の時間割り（秒。plan/design-stage18.md 12.2・12.3 節）。選んだ出来事のセットのうち、着地点の並び（landings）を
 * 持つ最初のものについて、その狙えない窓（untargetable）の終わり = 着地で区間を切り、k 番目の区間に並びの k 番目を当てる
 * （1 つ目は最初の窓より前 = 初期位置。窓の間は誰も撃たないので、窓はその前の区間に入れる）。並びより区間が多ければ、残りは null
 * （着地点が未測定）。並びを持つセットを選んでいなければ、戦闘時間全体を初期位置にする。
 * untargetable を渡すと、出来事のセットの狙えない窓の代わりにそれで区間を切る（録画で読んだ窓。V-0086）。
 * fixed は配分の id → 着地点の id（中遠などを 1 か所に固定する。録画と比べるとき用）。配列なら、並びの中でその配分が k 回目に
 * 出た区間を k 番目の着地点に固定する（近の 1 回目と 2 回目。配列より後の回は配分のまま。C-0155）
 */
export function enemyLandingsOf(
  master: Pick<EnemyPresetMaster, 'eventSets'>,
  setIds: readonly string[],
  durationSeconds: number,
  profile: Pick<TargetProfile, 'initialLanding' | 'landings' | 'mixes'>,
  fixed: Readonly<Record<string, string | readonly string[]>> = {},
  untargetable?: readonly FrameSpanSeconds[],
): LandingSpan[] {
  for (const [id, to] of Object.entries(fixed)) {
    for (const landing of typeof to === 'string' ? [to] : to) {
      if (!profile.mixes[id]?.some(([part]) => part === landing)) {
        throw new RangeError(`landing ${landing} is not part of mix ${id}`);
      }
    }
  }
  const seen = new Map<string, number>();
  const resolve = (id: string | null): string | null => {
    if (id === null) return null;
    const to = fixed[id];
    if (to === undefined) return id;
    if (typeof to === 'string') return to;
    const k = seen.get(id) ?? 0;
    seen.set(id, k + 1);
    return to[k] ?? id;
  };
  if (durationSeconds <= 0) return [];
  const set = master.eventSets.find((s) => setIds.includes(s.id) && s.landings !== undefined);
  if (set === undefined) return [{ start: 0, end: durationSeconds, landing: resolve(profile.initialLanding) }];
  const order = set.landings!;
  const cuts = (
    untargetable === undefined
      ? expandEnemyEvents(set.events, durationSeconds)
      : untargetableEvents(untargetable, durationSeconds)
  ).map((e) => e.end);
  const spans: LandingSpan[] = [];
  let start = 0;
  for (const [k, end] of [...cuts, durationSeconds].entries()) {
    if (end <= start) continue;
    spans.push({ start, end, landing: resolve(order[k] ?? null) });
    start = end;
  }
  return spans;
}

/** プリセットの的の条件の表（無ければ undefined） */
export function targetProfileOf(
  master: Pick<EnemyPresetMaster, 'targetProfiles'>,
  preset: Pick<EnemyPreset, 'targetProfile'>,
): TargetProfile | undefined {
  if (preset.targetProfile === undefined) return undefined;
  return master.targetProfiles.find((p) => p.id === preset.targetProfile);
}

/** id のプリセット。無ければ undefined（呼び出し側は、手元の値をプリセットなしの敵として計算する） */
export function enemyPresetById(presets: readonly EnemyPreset[], id: string): EnemyPreset | undefined {
  return presets.find((p) => p.id === id);
}

/**
 * 射撃場の敵のプリセットを属性から選ぶ。プリセットは的の条件の表と出来事のセットを引くためのもので、計算に使う値
 * （防御力・属性・コアの有無）は EnemyInput が持つ（plan/design-union-raid.md 8.3 節）。
 * 属性なし（属性有利の無い射撃場の的。画面の既定の敵）は、射撃場のプリセットがどれも同じ表と出来事のセットを指すときに、
 * その先頭を返す（表と出来事だけを借りる。敵の属性は空のまま）。無ければ undefined
 */
export function rangeEnemyPreset(presets: readonly EnemyPreset[], element: Element | null): EnemyPreset | undefined {
  const range = presets.filter((p) => p.content === 'range');
  if (element !== null) return range.find((p) => p.element === element);
  const first = range[0];
  if (first === undefined || first.targetProfile === undefined) return undefined;
  const same = range.every(
    (p) =>
      p.targetProfile === first.targetProfile &&
      p.eventSets.length === first.eventSets.length &&
      p.eventSets.every((id) => first.eventSets.includes(id)),
  );
  return same ? first : undefined;
}

/** プリセットの計算の入力 */
export function enemyInputOf(preset: EnemyPreset): EnemyInput {
  return { defence: preset.defence, element: preset.element, hasCore: preset.hasCore };
}
