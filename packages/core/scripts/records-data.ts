// records/ と packages/core/data を Node で読む（records-table.ts・records-check.ts・テストで共有）。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnemyPresets } from '../src/enemies.ts';
import { MASTER_FILES } from '../src/load.ts';
import {
  backlogNameOfPath,
  backlogNumber,
  renderBacklog,
  type BacklogContext,
  type BacklogFile,
  type BacklogItem,
} from '../src/records/backlog.ts';
import { toClaims, type Claim, type ClaimFile } from '../src/records/claims.ts';
import { V_ID } from '../src/ids.ts';
import { isMeasured, type Observation } from '../src/records/observations/types.ts';
import type { RecordsData } from '../src/records/observations/teamInput.ts';
import { validateObservations } from '../src/records/observations/validate.ts';
import { sortRecordings, type RecordingEntry, type RecordingsFile } from '../src/records/recordings.ts';
import { sensitivityId, type SensitivityEntry } from '../src/records/relevance.ts';
import type { ImpactEntry, ImpactFile } from '../src/records/priorityImpact.ts';
import type { DefinedCharacter } from '../src/records/skills.ts';
import type { PredictionFile } from '../src/records/predictions.ts';
import { idsInPaths } from '../src/records/drafts.ts';
import { GENERATED_DOC_LIMIT, type SplitDoc } from '../src/records/split.ts';
import { addHeaderIds, parseVerification, sortVerifications, type Verification } from '../src/records/verifications.ts';
import { buildSkillSupportIndex } from '../src/skills/support.ts';
import { TREASURE_PHASE_MAX, treasureSlots } from '../src/skills/treasure.ts';
import { parseSkillDefinition } from '../src/skills/parse/definition.ts';
import type { SkillDefinition, SkillSupportIndex } from '../src/skills/types.ts';
import type { BuildMasters, CharacterData, CharacterIndex } from '../src/types.ts';
import type { CharacterRef } from '../src/records/priority.ts';
import { definedSkillIds, resourceIdsIn } from './defined-skills.ts';
import { generatedFiles } from './generated-paths.ts';

export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DATA = `${ROOT}packages/core/data/`;
const OBSERVATIONS_DIR = `${ROOT}records/observations/`;
export const CLAIMS_DIR = `${ROOT}records/claims/`;
const RECORDINGS_DIR = `${ROOT}records/recordings/`;
/** 録画の一覧（生成物） */
export const RECORDINGS_DOC_PATH = `${ROOT}plan/captures/recordings.md`;
export const RESIDUALS_PATH = `${ROOT}plan/residuals.md`;
/** 結論の一覧（生成物） */
export const CLAIMS_PATH = `${ROOT}plan/claims.md`;
const VERIFICATIONS_DIR = `${ROOT}records/verifications/`;
/** 予測ファイル（plan/design-records-automation.md 3.2 節） */
export const PREDICTIONS_DIR = `${ROOT}records/predictions/`;
/** 検証記録の一覧（生成物） */
export const VERIFICATIONS_PATH = `${ROOT}plan/verifications.md`;
/** スキル定義の対応状況の一覧（生成物。plan/skills-guide.md 3 節） */
export const SKILLS_DOC_PATH = `${ROOT}plan/skills.md`;
/** スキル定義の対応状況の索引（生成物。画面のキャラの選択肢の印。skills/support.ts） */
export const SKILL_SUPPORT_PATH = `${DATA}skills/support.json`;
/** 最小構成の検査の一覧（生成物。plan/design-minimal-relevance.md 5 節） */
export const MINIMAL_PATH = `${ROOT}plan/minimal.md`;
/** スキルの効果の分類の一覧（生成物。plan/design-skill-catalog.md の論点 2） */
export const SKILL_CATALOG_PATH = `${ROOT}plan/skill-catalog.md`;
/** 最小構成の検査の感度の結果（records:minimal が書く。plan/design-minimal-relevance.md 10.6 節） */
export const SENSITIVITY_PATH = `${ROOT}records/minimal/sensitivity.json`;
/** 課題のファイル（1 件 1 ファイル）と雛形の置き場所（plan/design-backlog-files.md） */
const BACKLOG_DIR = `${ROOT}records/backlog/`;
const BACKLOG_TEMPLATE_PATH = `${BACKLOG_DIR}template.md`;
/** 残っている仕事の一覧（生成物。plan/design-backlog-files.md） */
export const BACKLOG_PATH = `${ROOT}plan/backlog.md`;
/** 優先度の一覧（生成物）と、手で書く境の値・結論の上書きの表（plan/design-priority.md 3・4 節） */
export const PRIORITY_PATH = `${ROOT}plan/priority.md`;
const PRIORITY_CONFIG_PATH = `${ROOT}records/priority/config.json`;
const PRIORITY_CLAIMS_PATH = `${ROOT}records/priority/claims.json`;
/** 優先度の第 2 段の sim の差（records:minimal が書く。plan/design-priority.md 5.4 節） */
export const IMPACT_PATH = `${ROOT}records/priority/impact.json`;
/** 入口と中身に分けた生成物の一覧（中身は入口と同じ名前のフォルダ。plan/design-generated-split.md 4.2 節） */
const SPLIT_DOC_PATHS = [CLAIMS_PATH, VERIFICATIONS_PATH, RECORDINGS_DOC_PATH, SKILLS_DOC_PATH] as const;

/** 分けた一覧の中身のフォルダ（絶対パス。`/` で終わる） */
export const splitDocDir = (indexPath: string): string => indexPath.replace(/\.md$/, '/');

/**
 * records:check（と records:minimal）が丸ごと書く生成物（ROOT からの相対パス。tools/git/pr-prep.ts が衝突を main の版で解く）。
 * `/` で終わるものはフォルダ（中のファイルが全部生成物。数は変わる）
 */
export const GENERATED_PATHS: readonly string[] = [
  RECORDINGS_DOC_PATH,
  RESIDUALS_PATH,
  CLAIMS_PATH,
  VERIFICATIONS_PATH,
  SKILLS_DOC_PATH,
  SKILL_SUPPORT_PATH,
  MINIMAL_PATH,
  SKILL_CATALOG_PATH,
  SENSITIVITY_PATH,
  IMPACT_PATH,
  BACKLOG_PATH,
  PRIORITY_PATH,
  ...SPLIT_DOC_PATHS.map(splitDocDir),
].map((p) => p.slice(ROOT.length));

/**
 * 分けた一覧を書く。中身はフォルダに書き、今回書かなかった .md はフォルダから消す（1 ファイルの件数を変えてファイルが減っても、
 * 古いファイルが残らない）
 */
export function writeSplitDoc(indexPath: string, doc: SplitDoc): void {
  const dir = splitDocDir(indexPath);
  mkdirSync(dir, { recursive: true });
  const written = new Set(doc.parts.map((p) => p.file));
  for (const name of readdirSync(dir)) if (name.endsWith('.md') && !written.has(name)) rmSync(`${dir}${name}`);
  for (const part of doc.parts) writeFileSync(`${dir}${part.file}`, part.body);
  writeFileSync(indexPath, doc.index);
}

/** 生成物の Markdown のうち、1 ファイルの大きさの目安（GENERATED_DOC_LIMIT）を超えたもの（ROOT からの相対パスとバイト数） */
export function oversizedGenerated(): { path: string; size: number }[] {
  return generatedFiles(ROOT, GENERATED_PATHS)
    .filter((p) => p.endsWith('.md'))
    .flatMap((path) => {
      const size = statSync(`${ROOT}${path}`, { throwIfNoEntry: false })?.size;
      return size !== undefined && size > GENERATED_DOC_LIMIT ? [{ path, size }] : [];
    });
}

/** 検証記録のファイルの絶対パス */
export function verificationPath(v: Pick<Verification, 'file'>): string {
  return `${VERIFICATIONS_DIR}${v.file}`;
}

/**
 * 検証記録の冒頭の「録画」か「結論」に、まだ無い ID を足して書く（plan/design-workflow-simplification-21.md 1 節）。足した ID。
 * 検証記録が無いか、いまの行が書式に合わなければ書かない（書式は知らせて続ける。呼ぶ側の番号の commit を止めない）
 */
export function addToVerificationHeader(id: string, name: '録画' | '結論', ids: readonly string[]): string[] {
  const file = readdirSync(VERIFICATIONS_DIR).find((n) => n.startsWith(`${id}-`) && n.endsWith('.md'));
  if (file === undefined) return [];
  const path = `${VERIFICATIONS_DIR}${file}`;
  try {
    const { markdown, added } = addHeaderIds(readFileSync(path, 'utf8'), name, ids);
    if (added.length > 0) writeFileSync(path, markdown);
    return added;
  } catch (e) {
    console.error(
      `注意: ${id} の「${name}」に ${ids.join('・')} を足せなかった（${(e as Error).message}）。直して手で足す`,
    );
    return [];
  }
}

/** records/verifications/ の V- で始まる .md（ファイル名の形が違っても読み、問題として返す） */
export function loadVerifications(): Verification[] {
  return sortVerifications(
    readdirSync(VERIFICATIONS_DIR)
      .filter((name) => name.startsWith('V-') && name.endsWith('.md'))
      .map((name) => parseVerification(name, readFileSync(`${VERIFICATIONS_DIR}${name}`, 'utf8'))),
  );
}

/**
 * 手元のブランチと origin のブランチ（main と自分のブランチを含む）の歴史について git log を回す。origin を取り込み直してから見る
 * （取り込めなければ手元の参照で見る）。git が使えなければ out は空で、note に理由。main の歴史も見るのは、main より古いブランチでも、
 * main が後から足した番号を避けるため（plan/design-investigation-review.md 4.3 節）
 */
function logBranches(args: readonly string[], paths: readonly string[]): { out: string; note: string } {
  const git = (a: string[]): string =>
    execFileSync('git', a, {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000,
      maxBuffer: 1 << 28,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  let note = '';
  try {
    git(['fetch', '--quiet', '--prune', 'origin']);
  } catch {
    note = 'origin を取り込めなかったので、手元の参照で見た。';
  }
  try {
    return { out: git(['log', ...args, 'HEAD', '--branches', '--remotes=origin', '--', ...paths]), note };
  } catch (e) {
    return { out: '', note: `${note}ブランチの歴史を見られなかった（${(e as Error).message.split('\n')[0]}）` };
  }
}

/**
 * どれかのブランチ（手元か origin。main を含む）が足したことのある検証記録・結論の ID と課題の番号（2-NN。plan/design-backlog-files.md
 * 2.2 節）と、見た範囲の説明。並行する作業が同じ空き番号を取らないように、records:new の空き番号に含める（V-0378 の振り直し）
 */
export function idsInBranches(): { ids: string[]; note: string } {
  const { out, note } = logBranches(
    ['--format=', '--name-only', '--diff-filter=AR'],
    ['records/verifications', 'records/claims', 'records/backlog'],
  );
  const backlog = out.split('\n').flatMap((l) => {
    const name = backlogNameOfPath(l);
    return name !== undefined && backlogNumber(name) !== undefined ? [name] : [];
  });
  return { ids: [...idsInPaths(out), ...new Set(backlog)], note };
}

/**
 * どれかのブランチが records/observations/<録画>.json に足したことのある観測値の ID（read.ts の空き番号から除く。V-0394・V-0395 で
 * 手で避けた分。plan/design-investigation-review.md 4.3 節）
 */
export function observationIdsInBranches(recording: string): { ids: string[]; note: string } {
  const { out, note } = logBranches(['--format=', '-p'], [`records/observations/${recording}.json`]);
  const escaped = recording.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\+\\s*"id": "(${escaped}-\\d{2,})"`, 'gm');
  return { ids: [...new Set([...out.matchAll(re)].map((m) => m[1]!))], note };
}

/** どれかのブランチが足したことのある録画の id（records/recordings/<id>.json。intake.ts の --id の確かめ） */
export function recordingIdsInBranches(): { ids: string[]; note: string } {
  const { out, note } = logBranches(['--format=', '--name-only', '--diff-filter=AR'], ['records/recordings']);
  const ids = out
    .split('\n')
    .map((l) => /(?:^|\/)records\/recordings\/([^/]+)\.json$/.exec(l.trim())?.[1])
    .filter((x): x is string => x !== undefined);
  return { ids: [...new Set(ids)], note };
}

/** records/backlog/*.json（名前順。並びは renderBacklog が決める） */
export function loadBacklog(): BacklogItem[] {
  return readdirSync(BACKLOG_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ ...readJson<BacklogFile>(`${BACKLOG_DIR}${name}`), name: name.slice(0, -'.json'.length) }));
}

/** 境の値（records/priority/config.json）。形は validatePriority が見る */
export function loadPriorityConfig(): unknown {
  return readJson<unknown>(PRIORITY_CONFIG_PATH);
}

/** 結論の上書きの表（records/priority/claims.json）。形は validatePriority が見る */
export function loadPriorityOverrides(): unknown {
  return readJson<unknown>(PRIORITY_CLAIMS_PATH);
}

/**
 * 仮説でなくなった結論（ids。records:close が確定にしたとき）を、優先度の手で書く所から消す: 結論の上書きの表の行と、表と課題の
 * priority の dependsOn の中の参照（plan/design-priority.md 3.1・3.2 節。残すと records:check が止める）。書いたファイルを返す
 */
export function removePriorityReferences(ids: readonly string[]): string[] {
  const gone = new Set(ids);
  /** dependsOn から消したら true。欄が残らなければ、呼ぶ側が欄の組ごと消す（空の {} は検査が止める） */
  const prune = (fields: { dependsOn?: string[] } | undefined): boolean => {
    if (fields?.dependsOn === undefined || !fields.dependsOn.some((d) => gone.has(d))) return false;
    fields.dependsOn = fields.dependsOn.filter((d) => !gone.has(d));
    if (fields.dependsOn.length === 0) delete fields.dependsOn;
    return true;
  };
  const isEmpty = (fields: object | undefined) => fields !== undefined && Object.keys(fields).length === 0;
  const written: string[] = [];
  const table = loadPriorityOverrides() as Record<string, { dependsOn?: string[] }>;
  let tableChanged = false;
  for (const id of Object.keys(table)) {
    if (gone.has(id)) delete table[id];
    else if (!prune(table[id])) continue;
    else if (isEmpty(table[id])) delete table[id];
    tableChanged = true;
  }
  if (tableChanged) {
    writeFileSync(PRIORITY_CLAIMS_PATH, `${JSON.stringify(table, null, 2)}\n`);
    written.push(PRIORITY_CLAIMS_PATH);
  }
  for (const name of readdirSync(BACKLOG_DIR).filter((n) => n.endsWith('.json'))) {
    const path = `${BACKLOG_DIR}${name}`;
    const item = readJson<{ priority?: { dependsOn?: string[] } }>(path);
    if (!prune(item.priority)) continue;
    if (isEmpty(item.priority)) delete item.priority;
    writeFileSync(path, `${JSON.stringify(item, null, 2)}\n`);
    written.push(path);
  }
  formatFiles(written);
  return written;
}

/** 全キャラの名前と武器種（data/characters/index.json。優先度の関わるキャラを引く） */
export function loadCharacterRefs(): CharacterRef[] {
  return readJson<CharacterIndex>(`${DATA}characters/index.json`).characters.map((c) => ({
    rid: c.resourceId,
    name: c.name.ja,
    weaponType: c.weaponType,
  }));
}

/** plan/backlog.md の雛形（records/backlog/template.md） */
export function loadBacklogTemplate(): string {
  return readFileSync(BACKLOG_TEMPLATE_PATH, 'utf8');
}

/** 課題のファイルと雛形から作った plan/backlog.md の中身 */
export function renderBacklogOfData(): string {
  return renderBacklog(loadBacklogTemplate(), loadBacklog());
}

/** records/predictions/V-NNNN.json（番号順）。無ければ空 */
export function loadPredictions(): PredictionFile[] {
  if (!existsSync(PREDICTIONS_DIR)) return [];
  return readdirSync(PREDICTIONS_DIR)
    .filter((name) => name.endsWith('.json') && V_ID.test(name.slice(0, -'.json'.length)))
    .sort()
    .map((name) => readJson<PredictionFile>(`${PREDICTIONS_DIR}${name}`));
}

/** ファイル名（拡張子なし）と、中の verification が一致しないもの */
export function misplacedPredictions(): string[] {
  if (!existsSync(PREDICTIONS_DIR)) return [];
  return readdirSync(PREDICTIONS_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ name, id: readJson<PredictionFile>(`${PREDICTIONS_DIR}${name}`).verification }))
    .filter(({ name, id }) => `${id}.json` !== name)
    .map(({ name, id }) => `予測 ${id}: ${name} に置かれている`);
}

/** 参照の検査の対象: plan/ と records/ の下の .md と、AGENTS.md（リポジトリの根からの相対パス） */
export function documentPaths(): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(`${ROOT}${dir}`, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(`${dir}${e.name}/`) : e.name.endsWith('.md') ? [`${dir}${e.name}`] : [],
    );
  return [...walk('plan/'), ...walk('records/'), 'AGENTS.md'];
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function recordingFileNames(): string[] {
  return readdirSync(RECORDINGS_DIR).filter((name) => name.endsWith('.json'));
}

/** records/recordings/*.json（このリポジトリの録画は番号順、その後に旧の録画）。1 本 1 ファイル */
export function loadRecordingsFile(): RecordingsFile {
  return {
    recordings: sortRecordings(
      recordingFileNames().map((name) => readJson<RecordingEntry>(`${RECORDINGS_DIR}${name}`)),
    ),
  };
}

/** ファイル名（拡張子なし）と、中の録画の id が一致しないもの */
export function misplacedRecordings(): string[] {
  return recordingFileNames()
    .map((name) => ({ name, id: readJson<RecordingEntry>(`${RECORDINGS_DIR}${name}`).id }))
    .filter(({ name, id }) => `${id}.json` !== name)
    .map(({ name, id }) => `${id}: ${name} に置かれている`);
}

export function recordingMap(file: RecordingsFile): Map<string, RecordingEntry> {
  return new Map(file.recordings.map((r) => [r.id, r]));
}

/** records/observations/*.json（ファイル名の順、ファイルの中は書いた順） */
export function loadObservations(): Observation[] {
  return readdirSync(OBSERVATIONS_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .flatMap((name) => readJson<Observation[]>(`${OBSERVATIONS_DIR}${name}`));
}

/** ファイル名（拡張子なし）と、中の観測値の recording が一致しないもの */
export function misplacedObservations(): string[] {
  return readdirSync(OBSERVATIONS_DIR)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) =>
      readJson<Observation[]>(`${OBSERVATIONS_DIR}${name}`)
        .filter((o) => `${o.recording}.json` !== name)
        .map((o) => `${o.id}: ${name} に置かれている`),
    );
}

export function knownRids(): Set<number> {
  return new Set(resourceIdsIn(`${DATA}characters`));
}

/** 敵のプリセットと出来事のセット（data/enemies.json） */
export function loadEnemies(): RecordsData['enemies'] {
  return parseEnemyPresets(readJson<unknown>(`${DATA}enemies.json`));
}

/** コマンドの引数の ID の並び（, ・ 、 で区切る。バッククォートは除く） */
export function splitIds(text: string): string[] {
  return text
    .split(/[,、・]/)
    .map((s) => s.replaceAll('`', '').trim())
    .filter((s) => s !== '');
}

/** 観測値 ID・録画 id・V-NNNN（source）で観測値を選ぶ。当たらなかった鍵は missing */
export function pickObservations(
  observations: readonly Observation[],
  keys: readonly string[],
): { picked: Observation[]; missing: string[] } {
  const byId = new Set(observations.map((o) => o.id));
  const picked: Observation[] = [];
  const missing: string[] = [];
  for (const k of keys) {
    const hit = observations.filter((o) =>
      byId.has(k) ? o.id === k : V_ID.test(k) ? o.source === k : o.recording === k || (o.recordings ?? []).includes(k),
    );
    if (hit.length === 0) missing.push(k);
    for (const o of hit) if (!picked.includes(o)) picked.push(o);
  }
  return { picked, missing };
}

/**
 * 足す観測値の検査（records:check と同じ validateObservations）。いまの観測値は ID で指す先として使い、足す観測値の分のエラーだけを返す
 * （records:new observation・records:model）
 */
export function addedObservationErrors(
  added: readonly Observation[],
  recordings: ReadonlyMap<string, RecordingEntry>,
  all: readonly Observation[] = loadObservations(),
): string[] {
  const ids = new Set(added.map((o) => o.id));
  const current = all.filter((o) => !ids.has(o.id));
  return validateObservations([...current, ...added], recordings, loadEnemies()).filter((e) =>
    ids.has(e.slice(0, e.indexOf(':'))),
  );
}

/** 書いたファイルを tools/format-retry.ts（prettier）で 1 回で整える。整えられなくても書いたまま（出し直し方を出す） */
export function formatFiles(paths: readonly string[]): void {
  if (paths.length === 0) return;
  if (
    spawnSync(process.execPath, [`${ROOT}tools/format-retry.ts`, ...paths], { cwd: ROOT, stdio: 'ignore' }).status !== 0
  )
    console.error(`整えられなかった（npx prettier --write で整える）: ${paths.join(' ')}`);
}

/** 課題の検査（validateBacklog）の文脈: 指してよい ID（結論・検証記録・録画・観測値の ID の並びを渡す）と、plan/ からのパスがあるか */
export function backlogContext(...idLists: readonly Iterable<string>[]): BacklogContext {
  return {
    ids: new Set(idLists.flatMap((l) => [...l])),
    exists: (path) => existsSync(`${ROOT}plan/${path}`),
  };
}

/** 録画（と予測の編成）に出てくるキャラと、その定義・敵のプリセット */
export function loadRecordsData(file: RecordingsFile, extraRids: readonly number[] = []): RecordsData {
  const known = knownRids();
  const defined = new Set(definedSkillIds());
  const characters = new Map<number, CharacterData>();
  const skills = new Map<number, SkillDefinition>();
  const rids = [...file.recordings.flatMap((entry) => entry.team.map((m) => m.rid)), ...extraRids];
  for (const rid of rids) {
    if (!known.has(rid) || characters.has(rid)) continue;
    characters.set(rid, readJson<CharacterData>(`${DATA}characters/${rid}.json`));
    if (defined.has(rid)) skills.set(rid, parseSkillDefinition(readJson<unknown>(`${DATA}skills/${rid}.json`)));
  }
  return {
    characters,
    skills,
    enemies: loadEnemies(),
    // record の観測値は、値が数か数の配列のものだけ入れる
    observationValues: new Map(
      loadObservations()
        .filter(isMeasured)
        .map((o) => [o.id, o.value]),
    ),
    buildMasters: Object.fromEntries(
      Object.entries(MASTER_FILES).map(([name, file]) => [name, readJson<unknown>(`${DATA}masters/${file}`)]),
    ) as BuildMasters,
  };
}

/** スキルの効果の分類の入力: data/characters の全キャラと、data/skills に定義のあるキャラの resourceId */
export function loadCatalogInput(): { characters: CharacterData[]; defined: Set<number> } {
  return {
    characters: [...knownRids()].map((rid) => readJson<CharacterData>(`${DATA}characters/${rid}.json`)),
    defined: new Set(definedSkillIds()),
  };
}

/** data/skills の定義と、そのキャラデータ（resourceId の昇順） */
function loadDefinitionsWithCharacters(): { definition: SkillDefinition; character: CharacterData }[] {
  return definedSkillIds().map((rid) => ({
    definition: parseSkillDefinition(readJson<unknown>(`${DATA}skills/${rid}.json`)),
    character: readJson<CharacterData>(`${DATA}characters/${rid}.json`),
  }));
}

/** data/skills の定義と、キャラの名前（resourceId の昇順） */
export function loadSkillDefinitions(): DefinedCharacter[] {
  return loadDefinitionsWithCharacters().map(({ definition, character }) => ({
    definition,
    name: character.name,
    treasureSlots: treasureSlots(character, TREASURE_PHASE_MAX),
  }));
}

/** data/skills の定義とキャラデータから作った、対応状況の索引（records:check が書く） */
export function skillSupportIndexOfData(): SkillSupportIndex {
  return buildSkillSupportIndex(loadDefinitionsWithCharacters());
}

export function claimFileNames(): string[] {
  return readdirSync(CLAIMS_DIR).filter((name) => name.endsWith('.json'));
}

/** records/claims/*.json（番号順）。1 件 1 ファイル */
export function loadClaims(): Claim[] {
  return toClaims(claimFileNames().map((name) => readJson<ClaimFile>(`${CLAIMS_DIR}${name}`)));
}

/** ファイル名（拡張子なし）と、中の結論の id が一致しないもの */
export function misplacedClaims(): string[] {
  return claimFileNames()
    .map((name) => ({ name, id: readJson<ClaimFile>(`${CLAIMS_DIR}${name}`).id }))
    .filter(({ name, id }) => `${id}.json` !== name)
    .map(({ name, id }) => `${id}: ${name} に置かれている`);
}

/** 感度の結果のファイル（plan/design-minimal-relevance.md 10.6 節） */
export type SensitivityFile = { version: number; entries: SensitivityEntry[] };

/** 感度の結果（観測値 ID|要素の名前 → 結果）。ファイルが無ければ空 */
export function loadSensitivity(): Map<string, SensitivityEntry> {
  if (!existsSync(SENSITIVITY_PATH)) return new Map();
  const file = readJson<SensitivityFile>(SENSITIVITY_PATH);
  return new Map(file.entries.map((e) => [sensitivityId(e.observation, e.element), e]));
}

/** 優先度の影響の sim の結果（結論 ID → 結果）。ファイルが無いか版が違えば空 */
export function loadImpact(version: number): Map<string, ImpactEntry> {
  if (!existsSync(IMPACT_PATH)) return new Map();
  const file = readJson<ImpactFile>(IMPACT_PATH);
  return file.version === version ? new Map(file.entries.map((e) => [e.claim, e])) : new Map();
}
