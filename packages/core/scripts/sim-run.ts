// ヘッドレスの実行口。編成を runSimulation → simTeamResult で計算し、枠別・区間別の内訳を表で出す。
// 枠ごとに、効果層（OL・キューブ・コレクション）、CT 短縮・弾丸チャージ（即時効果）の記録、バフ状態ごとの区間表を出す。
//   node scripts/sim-run.ts --ids 271,870 [オプション]（オプションの一覧は --help、説明は下の cliArgs の定義）
// 育成値は、--build に無いキャラは Lv200・3 凸・コア 0。スキル定義は data/skills/ にあるものを読む（無ければ定義なし = 通常攻撃のみ、
// 味方のバフは受ける）。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { emptyBuild, type BuildInput } from '../src/build.ts';
import { buildOverridesOf, resolveBuildEffects } from '../src/buildEffects.ts';
import {
  cliSnapshotNotices,
  isBuildSnapshotShaped,
  readBuildSnapshotValue,
  type SnapshotTreasure,
} from '../src/buildSnapshot.ts';
import {
  computeFixedSpecAttack,
  computeFixedSpecDefence,
  computeFixedSpecHp,
  fixedSpecGrowth,
} from '../src/fixedSpec.ts';
import {
  enemyEventsOf,
  enemyInputOf,
  enemyLandingsOf,
  enemyPresetById,
  parseEnemyPresets,
  rangeEnemyPreset,
  targetProfileOf,
} from '../src/enemies.ts';
import {
  jumpWindowsOf,
  manualBurstsOf,
  FAR_LANDINGS,
  landingFixed,
  MID_FAR_LANDINGS,
  NEAR_LANDINGS,
  type FarLanding,
  type MidFarLanding,
  type NearLanding,
} from '../src/records/observations/setup.ts';
import { ENEMY_PRESETS_PATH, MASTER_FILES } from '../src/load.ts';
import type { GrowthInput } from '../src/stats.ts';
import type { BurstOrder } from '../src/sim/burst/controller.ts';
import { runSimulation } from '../src/sim/engine.ts';
import type { SimEvent } from '../src/sim/traceEvents.ts';
import { simTeamResult } from '../src/sim/teamResult.ts';
import { MAX_SKILL_LEVELS, type SkillLevels } from '../src/skills/resolve.ts';
import type { TreasurePhase } from '../src/skills/treasure.ts';
import { parseSkillDefinition } from '../src/skills/parse/definition.ts';
import { TEAM_SIZE, type TeamSlotInput } from '../src/team.ts';
import { ELEMENTS } from '../src/element.ts';
import type { BuildMasters, CharacterData, CharacterIndex, Element, EnemyPreset } from '../src/types.ts';
import type { EnemyInput } from '../src/sim/damage.ts';
import { gameSecondsToFrame } from '../src/time.ts';
import { cliArgs, fail } from './cli.ts';
import { definedSkillIds } from './defined-skills.ts';
import {
  activationRows,
  AUTO_CONDITION_TITLE,
  autoConditionRows,
  buildAttackLine,
  buildEffectsLine,
  burstSummaryLine,
  chainTimeoutsLine,
  COMPOSITION_TITLE,
  compositionRows,
  conditionNotesText,
  conditionSkipsLine,
  cycleReport,
  delayedHitLines,
  dotLines,
  enemyEventsLine,
  fullBurstIntervalsLine,
  headerLine,
  INSTANT_TITLE,
  instantRows,
  landingsLine,
  RANKING_TITLE,
  rankingRows,
  segmentRows,
  segmentsTitle,
  summaryRows,
  totalLine,
  type RunSettings,
} from './sim-run/tables.ts';
import { parseTraceKinds, TRACE_KINDS, traceLines } from './sim-run/trace.ts';

const DATA_DIR = join(import.meta.dirname, '../data');
const OBSERVATIONS_DIR = join(import.meta.dirname, '../../../records/observations');

const { values } = cliArgs(import.meta.url, {
  options: {
    // 編成（resourceId をカンマ区切り。1〜5 体）
    ids: { type: 'string' },
    // 射撃場の「スペック固定」の育成値にする（fixedSpec.ts。--build は使わない）
    'fixed-spec': { type: 'boolean', default: false },
    // 戦闘時間（秒）
    duration: { type: 'string', default: '180' },
    // バーストを回さない
    'no-burst': { type: 'boolean', default: false },
    // バーストを固定 20 秒サイクルにする（既定は動的サイクル: ゲージ・CT・チェーン）
    'fixed-cycle': { type: 'boolean', default: false },
    // 操作キャラの枠（1 始まり）。省略は全員 AI 扱い（SR / RL のフルチャージ倍率がゲージに乗らない）
    controlled: { type: 'string' },
    // 操作キャラがフルチャージを保つ（TeamInput.holdCharge。ミルク：ブルーミングバニーの羞恥心）
    'hold-charge': { type: 'boolean' },
    // --enemy を省いたときの敵。--defence も省くと射撃場の敵（属性は --element。省略は属性なし）。--defence を書くと、
    // プリセットなしの敵（防御力と属性だけ。的の条件の表も出来事も無い。plan/design-union-raid.md 8.3 節）
    defence: { type: 'string' },
    element: { type: 'string' },
    // 手入力のコア命中率（省略 1）。指定すると条件は manual
    'core-hit-rate': { type: 'string' },
    // 宝物の段階（resourceId:段階 をカンマ区切り。省略は --build のスナップショットの段階、それも無ければ 0）
    treasure: { type: 'string' },
    // resourceId → 育成入力（BuildInput の各項目と任意の growth。gear の OL 装備に overload（[{ option, level }]、最大 3 行））の
    // JSON。育成データのスナップショット（npm run build:import が private/builds/ に書くもの）もそのまま渡せ、1 件に skillLevels が
    // あればスキル Lv の既定にする（--skill-levels が優先。plan/design-build-snapshot.md 3 節）
    build: { type: 'string' },
    // 手入力の命中率（射撃場 = 1 の相対値。全枠共通。省略 1）。指定すると条件は manual
    'hit-rate': { type: 'string' },
    // 敵のプリセット（data/enemies.json の id）。fixedLevel を持つプリセットでは、ニケの Lv をその値にする（--fixed-spec を除く）。一緒に書いた --defence・--element がプリセットの値と違えば止まる
    enemy: { type: 'string' },
    // 出来事のセット（data/enemies.json。カンマ区切り）。敵のプリセット（--enemy か、射撃場の敵のプリセット）が持つものだけ効く。
    // 省略は、そのプリセットの出来事のセットを全部入れる（射撃場の敵ではジャンプあり。画面の既定と同じ。
    // plan/design-ui-rebuild.md 5.2 節）
    events: { type: 'string' },
    // 出来事を入れない
    'no-jump': { type: 'boolean', default: false },
    // 条件の決め方（auto | manual）。既定は auto（射撃場の表と着地点の時間割りでコア命中率・距離ボーナス・弾丸命中率を決める。
    // 的の条件の表を持つプリセット（射撃場の敵）で効く。ほかの敵では手入力の値と注記）。--core-hit-rate か
    // --hit-rate を指定したら manual（距離ボーナスあり・フルチャージ）。自動の枠は、使った条件の発数平均を出す
    condition: { type: 'string' },
    // 着地点の固定（録画と比べるとき用）。中遠は A | B | C の 1 か所（省略は 3 か所の配分）、近（C-0155）・遠（C-1715）は
    // 1 回目・2 回目を A,B で（省略は 2 か所の配分）
    'mid-far': { type: 'string' },
    near: { type: 'string' },
    far: { type: 'string' },
    // スキル Lv（resourceId:slot=Lv をカンマ区切り。slot は skill1・skill2・burst。例 191:skill2=4,260:burst=4）。省略は全部 Lv10
    // （実ビルドの録画と比べるとき用。V-0065）
    'skill-levels': { type: 'string' },
    // 出来事のセットの狙えない窓と着地点の区間の切れ目を、録画で読んだ窓に置き換える（V-0088。照合の setup.jumpWindows と同じ）。
    // 観測値の id（例 0056-11）か、[始まり, 終わり, …] の秒をカンマ区切りで渡す。--events に狙えない窓を持つ出来事のセットが要る
    'jump-windows': { type: 'string' },
    // 手で撃ったチェーンの始まり（I の本当の発動）のフレームの並び（照合の setup.manualBursts と同じ。TeamInput.manualBursts）。
    // 観測値の id か、昇順のフレームをカンマ区切りで渡す。動的サイクルだけ
    'manual-bursts': { type: 'string' },
    // 段ごとの撃つ順（TeamInput.burstOrder）。段=resourceId,… を / 区切り（例 2=330,330,354/3=191,16）。最後まで行ったら初めに戻る。動的サイクルだけ
    'burst-order': { type: 'string' },
    // 出来事の列だけを短く出す（区間の表は出さない。plan/design-workflow-simplification-15.md 6 節）。種類をカンマ区切りで:
    // shots（通常射撃。枠ごとの発の番号つき）・bursts（バーストのヒット・フルバースト・ゲージ・チェーン切れ）・buffs（区間に効く値の
    // 付き始めと切れ目）・hits（倍率ダメージ）・instants（即時効果）。all で全部
    trace: { type: 'string' },
    // --trace で出す範囲（ゲームの秒。省略は始めから・終わりまで）
    from: { type: 'string' },
    to: { type: 'string' },
  },
});

if (!values.ids) {
  fail();
}
const ids = values.ids.split(',').map((s) => Number(s.trim()));
if (ids.length < 1 || ids.length > TEAM_SIZE || ids.some((id) => !Number.isInteger(id) || id < 1)) {
  console.error(`--ids must list 1..${TEAM_SIZE} resource ids`);
  process.exit(2);
}
// 戦闘時間（数でない値（NaN）を計算に渡すと、メモリを使い切って落ちる）
const durationSeconds = seconds(values.duration, '--duration', true);
// --trace で出す種類と範囲のフレーム（計算の前に検査する）
const traceKinds = values.trace === undefined ? undefined : traceKindsArg(values.trace);
const traceStart = values.from === undefined ? 0 : gameSecondsToFrame(seconds(values.from, '--from'));
const traceEnd = values.to === undefined ? Infinity : gameSecondsToFrame(seconds(values.to, '--to'));

const treasurePhases = new Map<number, number>();
for (const entry of values.treasure?.split(',') ?? []) {
  const [id, phase] = entry.split(':').map((v) => Number(v.trim()));
  if (!ids.includes(id!) || !Number.isInteger(phase)) {
    console.error(`--treasure expects resourceId:phase for ids in --ids, got "${entry}"`);
    process.exit(2);
  }
  treasurePhases.set(id!, phase!);
}

// スキル Lv（省略した枠・スロットは --build の skillLevels、それも無ければ Lv10。範囲は runSimulation が検証する）
const skillLevelsById = new Map<number, Partial<SkillLevels>>();
for (const entry of values['skill-levels']?.split(',') ?? []) {
  const m = /^\s*(\d+):(skill1|skill2|burst)=(\d+)\s*$/.exec(entry);
  if (m === null || !ids.includes(Number(m[1]))) {
    console.error(
      `--skill-levels expects resourceId:slot=Lv (slot: skill1, skill2, burst) for ids in --ids, got "${entry}"`,
    );
    process.exit(2);
  }
  const id = Number(m[1]);
  const levels = skillLevelsById.get(id) ?? {};
  levels[m[2] as keyof SkillLevels] = Number(m[3]);
  skillLevelsById.set(id, levels);
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}
const definedIds = new Set(definedSkillIds());
const fixedSpec = values['fixed-spec'];

// 育成入力。ファイルは { "<resourceId>": { growth?, affectionRank?, gear?, cube?, collection?, recycleRoom?, extraAttack? } }
// か、育成データのスナップショット（npm run build:import が書く。characters の 1 件は skillLevels と treasure も持つ。
// plan/design-build-snapshot.md 3 節）
type BuildFile = Record<
  string,
  Partial<BuildInput> & { growth?: GrowthInput; skillLevels?: SkillLevels; treasure?: SnapshotTreasure | null }
>;
function readBuildFile(path: string): BuildFile {
  const json: unknown = readJson(path);
  if (!isBuildSnapshotShaped(json)) return json as BuildFile;
  // スナップショットは画面の育成状況の読み込みと同じ検査を通す（plan/design-combat-power-sort.md 5.3 節）
  const index = (readJson(join(DATA_DIR, 'characters/index.json')) as CharacterIndex).characters;
  const read = readBuildSnapshotValue(json, index);
  if (!read.ok) {
    console.error(`--build ${path} を読めない:`);
    for (const e of read.errors) console.error(`  ${e}`);
    process.exit(1);
  }
  for (const n of cliSnapshotNotices(read)) console.warn(`--build: ${n}`);
  return read.snapshot.characters;
}
const buildFile = values.build === undefined ? {} : readBuildFile(values.build);
if (values.build !== undefined && fixedSpec) console.warn('--build is ignored under --fixed-spec');
const masters = Object.fromEntries(
  Object.entries(MASTER_FILES).map(([name, file]) => [name, readJson(join(DATA_DIR, 'masters', file))]),
) as BuildMasters;
const DEFAULT_GROWTH: GrowthInput = { level: 200, grade: 3, core: 0 };
// 条件の決め方。既定は auto。コア命中率・弾丸命中率を指定したら手入力
const conditionMode =
  values.condition ?? (values['core-hit-rate'] !== undefined || values['hit-rate'] !== undefined ? 'manual' : 'auto');
if (conditionMode !== 'auto' && conditionMode !== 'manual') {
  console.error(`--condition must be auto or manual, got ${conditionMode}`);
  process.exit(2);
}
if (conditionMode === 'auto' && (values['core-hit-rate'] !== undefined || values['hit-rate'] !== undefined)) {
  console.error('--core-hit-rate / --hit-rate are manual conditions; drop them or use --condition manual');
  process.exit(2);
}
const midFar = values['mid-far'] as MidFarLanding | undefined;
if (midFar !== undefined && (!MID_FAR_LANDINGS.includes(midFar) || conditionMode !== 'auto')) {
  console.error('--mid-far takes A, B or C and needs --condition auto');
  process.exit(2);
}
const near = values.near?.split(',') as NearLanding[] | undefined;
if (near !== undefined && (!near.every((n) => NEAR_LANDINGS.includes(n)) || conditionMode !== 'auto')) {
  console.error('--near takes A or B per near span (e.g. A,B) and needs --condition auto');
  process.exit(2);
}
const far = values.far?.split(',') as FarLanding[] | undefined;
if (far !== undefined && (!far.every((n) => FAR_LANDINGS.includes(n)) || conditionMode !== 'auto')) {
  console.error('--far takes A or B per far span (e.g. A,B) and needs --condition auto');
  process.exit(2);
}
const condition = {
  coreHitRate: Number(values['core-hit-rate'] ?? '1'),
  distanceBonus: true,
  hitRate: Number(values['hit-rate'] ?? '1'),
};
const modeOf = conditionMode === 'auto' ? { conditionMode: 'auto' as const } : {};
// 敵のプリセット
const enemyPresets = parseEnemyPresets(readJson(join(DATA_DIR, ENEMY_PRESETS_PATH)));
if (values.element !== undefined && !(ELEMENTS as readonly string[]).includes(values.element)) {
  console.error(`--element must be one of ${ELEMENTS.join(', ')}, got ${values.element}`);
  process.exit(2);
}
const enemyElement = (values.element as Element | undefined) ?? null;
if (values.defence !== undefined && (values.defence.trim() === '' || !Number.isFinite(Number(values.defence)))) {
  console.error(`--defence must be a number, got ${values.defence}`);
  process.exit(2);
}
/**
 * 敵の値と、的の条件の表・出来事のセットを引くプリセット（無ければプリセットなしの敵）、頭書きに出す名前。
 * --enemy はそのプリセット。--enemy も --defence も無ければ射撃場の敵（プリセットからは表と出来事を引くだけで、属性は --element のまま。
 * 属性なしの名前は range）。--defence を書いたらプリセットなしの敵
 */
function enemyOf(): { values: EnemyInput; preset?: EnemyPreset; label?: string } {
  if (values.enemy !== undefined) {
    const preset = enemyPresetById(enemyPresets.enemies, values.enemy);
    if (preset === undefined) {
      console.error(`--enemy: unknown preset ${values.enemy} (${enemyPresets.enemies.map((e) => e.id).join(', ')})`);
      process.exit(2);
    }
    // 黙って捨てない: プリセットの値と違う防御力・属性を一緒に書いたら止める
    if (values.defence !== undefined && Number(values.defence) !== preset.defence) {
      console.error(`--defence ${values.defence} differs from the preset ${preset.id} (${preset.defence})`);
      process.exit(2);
    }
    if (values.element !== undefined && enemyElement !== preset.element) {
      console.error(`--element ${values.element} differs from the preset ${preset.id} (${preset.element ?? 'none'})`);
      process.exit(2);
    }
    return { values: enemyInputOf(preset), preset, label: preset.id };
  }
  if (values.defence !== undefined) {
    return { values: { defence: Number(values.defence), element: enemyElement, hasCore: true } };
  }
  const preset = rangeEnemyPreset(enemyPresets.enemies, enemyElement);
  if (preset === undefined) {
    console.error(`no shooting-range preset for the element ${enemyElement ?? 'none'}; give --enemy or --defence`);
    process.exit(2);
  }
  return {
    values: { ...enemyInputOf(preset), element: enemyElement },
    preset,
    label: enemyElement === null ? 'range' : preset.id,
  };
}
const { values: plainEnemy, preset: enemyPreset, label: enemyLabel } = enemyOf();
if (enemyPreset?.fixedLevel !== undefined && !fixedSpec)
  console.warn(`--enemy ${enemyPreset.id}: ニケの Lv を ${enemyPreset.fixedLevel} に固定した`);

const slots: TeamSlotInput[] = ids.map((id) => {
  const character = readJson(join(DATA_DIR, `characters/${id}.json`)) as CharacterData;
  const definition = definedIds.has(id) ? parseSkillDefinition(readJson(join(DATA_DIR, `skills/${id}.json`))) : null;
  // 段階の範囲・宝物の有無は runSimulation が検証する（RangeError）
  const skills = {
    definition,
    levels: {
      ...MAX_SKILL_LEVELS,
      ...(fixedSpec ? {} : buildFile[String(id)]?.skillLevels),
      ...skillLevelsById.get(id),
    },
    // --treasure が無ければ、育成データのスナップショットの段階（API の Lv から決めたもの（C-0744）か、画面の編集で選んだもの）
    treasurePhase: (treasurePhases.get(id) ??
      (fixedSpec ? undefined : buildFile[String(id)]?.treasure?.phase) ??
      0) as TreasurePhase,
  };
  return fixedSpec
    ? {
        character,
        growth: fixedSpecGrowth(character),
        condition,
        ...modeOf,
        attackOverride: computeFixedSpecAttack(character).attack,
        // 最終最大HP 基準の効果（casterFinalMaxHp）のための、スペック固定の最大HP
        hpOverride: computeFixedSpecHp(character),
        // 最終防御力の比べ（targetDefense）のための、スペック固定の防御力
        defenceOverride: computeFixedSpecDefence(character),
        skills,
      }
    : { ...withBuild(character, skills, buildFile[String(id)]), ...modeOf };
});

/** 育成入力があれば戦闘中の攻撃力を buildOverridesOf で作り、attackOverride に入れる。無ければ素のステータス */
function withBuild(
  character: CharacterData,
  skills: {
    definition: ReturnType<typeof parseSkillDefinition> | null;
    levels: SkillLevels;
    treasurePhase: TreasurePhase;
  },
  entry: BuildFile[string] | undefined,
): TeamSlotInput {
  const ownGrowth = entry?.growth ?? DEFAULT_GROWTH;
  const growth = { ...ownGrowth, level: enemyPreset?.fixedLevel ?? ownGrowth.level };
  if (entry === undefined) return { character, growth, condition, skills };
  // 宝物の無いキャラの treasure（読み込みの index は宝物の有無を持たないので、ここでキャラのデータと突き合わせる）。段階が未確定（null）だと
  // 段階 0 で回り、runSimulation の検査を通ってしまう。--treasure で段階を指定したら、それに任せる
  if (entry.treasure != null && character.treasure === null && !treasurePhases.has(character.resourceId)) {
    console.error(`build ${character.name.ja}: 宝物の無いキャラに treasure がある`);
    process.exit(1);
  }
  const { growth: _growth, skillLevels: _skillLevels, treasure, ...rest } = entry;
  if (treasure != null && treasure.phase === null && !treasurePhases.has(character.resourceId))
    console.warn(
      `build ${character.name.ja}: 宝物 Lv${treasure.level} の段階は未確定（API の Lv 1・2 だけが段階 2・3 と分かっている。C-0744）。--treasure で指定する`,
    );
  // 書かれていない項目・部位は空の育成で埋める
  const empty = emptyBuild();
  const build: BuildInput = { ...empty, ...rest, gear: { ...empty.gear, ...rest.gear } };
  const options = { treasurePhase: skills.treasurePhase };
  const effects = resolveBuildEffects(character, build, masters, options);
  const { combat, overrides } = buildOverridesOf(character, growth, build, masters, options, effects);
  console.log(buildAttackLine(character.name.ja, combat));
  say(buildEffectsLine(effects));
  return { character, growth, condition, ...overrides, skills };
}

if (values.events !== undefined && values['no-jump']) {
  console.error('--events and --no-jump cannot be used together');
  process.exit(2);
}
const eventSetIds =
  values.events?.split(',').map((s) => s.trim()) ?? (values['no-jump'] ? [] : (enemyPreset?.eventSets ?? []));
for (const id of eventSetIds) {
  if (!enemyPreset?.eventSets.includes(id)) {
    console.error(`--events: ${id} is not an event set of the enemy ${enemyLabel ?? '(no preset)'}`);
    process.exit(2);
  }
}
/** --jump-windows・--manual-bursts の値: 観測値の id（録画 id-番号）か、数をカンマ区切りで並べたもの */
function observationValueArg(flag: string, arg: string): number | number[] {
  if (/^[\d.,\s]+$/.test(arg)) return arg.split(',').map((v) => Number(v.trim()));
  const dash = arg.lastIndexOf('-');
  const recording = dash < 0 ? arg : arg.slice(0, dash);
  const path = join(OBSERVATIONS_DIR, `${recording}.json`);
  const observations = existsSync(path) ? (readJson(path) as { id: string; value: number | number[] }[]) : [];
  const value = observations.find((o) => o.id === arg)?.value;
  if (value === undefined) {
    console.error(`${flag}: observation ${arg} not found in records/observations/${recording}.json`);
    process.exit(2);
  }
  return value;
}
/** --jump-windows: 秒の並び */
function jumpWindowsArg(arg: string): { start: number; end: number }[] {
  const value = observationValueArg('--jump-windows', arg);
  const windows = jumpWindowsOf(value);
  if (windows === undefined) {
    console.error(`--jump-windows: ${arg} is not an ascending list of [start, end, …] seconds`);
    process.exit(2);
  }
  return windows;
}
const jumpWindows = values['jump-windows'] === undefined ? undefined : jumpWindowsArg(values['jump-windows']);
if (jumpWindows !== undefined && eventSetIds.length === 0) {
  console.error('--jump-windows needs an untargetable event set (e.g. range-3min-jump; drop --no-jump)');
  process.exit(2);
}
/** --manual-bursts: フレームの並び */
function manualBurstsArg(arg: string): number[] {
  const frames = manualBurstsOf(observationValueArg('--manual-bursts', arg));
  if (frames === undefined) {
    console.error(`--manual-bursts: ${arg} is not an ascending list of frames`);
    process.exit(2);
  }
  return frames;
}
const manualBursts = values['manual-bursts'] === undefined ? undefined : manualBurstsArg(values['manual-bursts']);
if (manualBursts !== undefined && (values['no-burst'] || values['fixed-cycle'])) {
  console.error('--manual-bursts needs the dynamic burst cycle (drop --no-burst and --fixed-cycle)');
  process.exit(2);
}
/** --burst-order: 段ごとの resourceId の並び */
function burstOrderArg(arg: string): BurstOrder {
  const entries = arg.split('/').map((entry) => {
    const m = /^([123])=(\d+(?:,\d+)*)$/.exec(entry.trim());
    const order = m?.[2]!.split(',').map((id) => ids.indexOf(Number(id)));
    if (order === undefined || order.includes(-1)) {
      console.error(`--burst-order expects step=resourceId,... (step 1..3, ids in --ids), got "${entry}"`);
      process.exit(2);
    }
    return [`Step${m![1]}`, order] as const;
  });
  if (new Set(entries.map(([step]) => step)).size < entries.length) {
    console.error(`--burst-order has the same step twice, got "${arg}"`);
    process.exit(2);
  }
  return Object.fromEntries(entries);
}
const burstOrder = values['burst-order'] === undefined ? undefined : burstOrderArg(values['burst-order']);
if (burstOrder !== undefined && (values['no-burst'] || values['fixed-cycle'])) {
  console.error('--burst-order needs the dynamic burst cycle (drop --no-burst and --fixed-cycle)');
  process.exit(2);
}
const enemyEvents = enemyEventsOf(enemyPresets, eventSetIds, durationSeconds, jumpWindows);
const baseEnemy: EnemyInput = { ...plainEnemy, ...(enemyEvents.length > 0 ? { events: enemyEvents } : {}) };
// 的の条件の表（自動の条件のときだけ付ける）。プリセットの表を使う（属性なしの射撃場の的も射撃場の表）。表の無い敵では、
// 自動でも手入力の値になり、注記が出る
const target =
  conditionMode === 'auto' && enemyPreset !== undefined ? targetProfileOf(enemyPresets, enemyPreset) : undefined;
if (values.condition === 'auto' && target === undefined) {
  console.warn('--condition auto: the enemy has no target profile; manual values are used');
}
const input = {
  slots,
  enemy:
    target === undefined
      ? baseEnemy
      : {
          ...baseEnemy,
          target,
          landings: enemyLandingsOf(
            enemyPresets,
            eventSetIds,
            durationSeconds,
            target,
            landingFixed(midFar, near, far),
            jumpWindows,
          ),
        },
  durationSeconds,
  burst: !values['no-burst'],
  burstModel: values['fixed-cycle'] ? ('fixed' as const) : ('dynamic' as const),
  controlledSlot: values.controlled === undefined ? null : Number(values.controlled) - 1,
  ...(manualBursts === undefined ? {} : { manualBursts }),
  ...(burstOrder === undefined ? {} : { burstOrder }),
  ...(values['hold-charge'] ? { holdCharge: true } : {}),
};
// 頭書きに出す、引数で決まること
const runSettings: RunSettings = {
  fixedSpec,
  build: values.build,
  manualBursts: values['manual-bursts'],
  burstOrder: values['burst-order'],
  enemyLabel,
  conditionMode,
  condition,
  midFar,
  near,
  far,
};
// 編成の条件の付いた効果と、この編成で効くか（効かない効果は計算に入れない）。計算が入力の誤りで止まる（終了コード 1）ときにも出るように、
// 計算の前に出す
const compositionTable = compositionRows(slots, input.enemy.element);
if (compositionTable.length > 0 && traceKinds === undefined) {
  console.log(COMPOSITION_TITLE);
  console.table(compositionTable);
}
const sim = runSimulation(traceKinds === undefined ? input : { ...input, trace: true });
// 出した後は process.exit を呼ばずに、スクリプトの終わりまで進んで終わる（標準出力をパイプで受けると、大きな出力の直後の process.exit で
// 途中までしか出ない）
if (traceKinds === undefined) printReport();
else printTrace(sim.events, traceKinds);

/** 文があれば 1 行出す（sim-run/tables.ts は、出すものが無いとき undefined を返す） */
function say(line: string | undefined): void {
  if (line !== undefined) console.log(line);
}

/** 頭書きと表（バースト・順位・即時効果・枠ごとの合計・条件・枠ごとの区間と内訳）を出す。見出し・行・文は sim-run/tables.ts が作る */
function printReport(): void {
  const result = simTeamResult(input, sim);
  console.log(headerLine(input, sim.frames, runSettings));
  if (target !== undefined) say(landingsLine(result.landings, target));
  if (eventSetIds.length > 0) console.log(enemyEventsLine(eventSetIds, values['jump-windows'], enemyEvents));
  if (result.schedule && result.burstSummary) {
    console.log(burstSummaryLine(result.schedule, result.burstSummary, slots));
    console.table(activationRows(result.schedule, slots));
    say(chainTimeoutsLine(result.schedule));
    console.log(fullBurstIntervalsLine(result.schedule));
  }
  if (result.history.rankings.length > 0) {
    console.log(RANKING_TITLE);
    console.table(rankingRows(result.history.rankings, slots));
  }
  if (sim.instants.length > 0) {
    console.log(INSTANT_TITLE);
    console.table(instantRows(sim.instants, slots));
  }
  console.table(summaryRows(sim, result, slots));
  console.log(totalLine(result));
  const autoRows = autoConditionRows(result, slots);
  if (autoRows.length > 0) {
    console.log(AUTO_CONDITION_TITLE);
    console.table(autoRows);
  }
  say(conditionNotesText(result));
  for (const [i, slot] of slots.entries()) {
    const c = result.slots[i];
    if (!c) continue;
    console.log(segmentsTitle(i, slot));
    console.table(segmentRows(slot, c));
    say(conditionSkipsLine(result.history.conditionSkips, i));
    const cycles = cycleReport(i, sim, result);
    if (cycles !== undefined) {
      console.log(cycles.line);
      if (cycles.rows.length > 0) console.table(cycles.rows);
    }
    for (const line of dotLines(c)) console.log(line);
    for (const line of delayedHitLines(c)) console.log(line);
  }
}

/** --duration・--from・--to の秒（数でないか、0 未満（positive なら 0 以下）なら止める） */
function seconds(text: string, name: string, positive = false): number {
  const v = Number(text);
  if (text.trim() === '' || !Number.isFinite(v) || v < 0 || (positive && v === 0)) {
    console.error(`${name} は ${positive ? '0 より大きい' : '0 以上の'}秒（数）: ${text}`);
    process.exit(2);
  }
  return v;
}

/** --trace の値を、出す種類にする（知らない種類か、種類が 1 つも無ければ止める） */
function traceKindsArg(kinds: string): ReadonlySet<string> {
  const { wanted, unknown } = parseTraceKinds(kinds);
  if (unknown.length > 0 || wanted.size === 0) {
    const head = unknown.length > 0 ? `--trace の種類が無い: ${unknown.join(',')}` : `--trace に種類が無い: "${kinds}"`;
    console.error(`${head}（${TRACE_KINDS.join('・')}・all）`);
    process.exit(2);
  }
  return wanted;
}

/** --trace: 出来事の列だけを 1 行ずつ出す（区間の表は出さない）。行は sim-run/trace.ts が作る */
function printTrace(events: readonly SimEvent[], wanted: ReadonlySet<string>): void {
  console.log(traceLines(events, wanted, traceStart, traceEnd).join('\n'));
}
