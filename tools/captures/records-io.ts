// 録画の台帳と観測値のファイルの読み書き（read.ts と records:new observation が使う）。
// - 録画の実体は records/recordings/<録画 id>.json から引く（このリポジトリの録画は置き場所の <folder>/<file>、旧の録画は path）。
// - 観測値の id は次の空き番号。どれかのブランチ（手元か origin。main を含む）がこの録画に足したことのある番号を避ける
//   （並行する読み取りが同じ番号を取らない。plan/design-investigation-review.md 4.3 節）。
// - 同じ道具・同じ kind・同じ説明の観測値が既にあれば、同じ値なら足さず、違えば差を出して止まる（人が invalid を付けるか、版を上げる）。
// - 足した観測値の録画は、source の検証記録の冒頭の「録画」に足す（plan/design-workflow-simplification-21.md 1 節）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addToVerificationHeader, observationIdsInBranches } from '../../packages/core/scripts/records-data.ts';
import { V_ID } from '../../packages/core/src/records/ids.ts';
import type { JsonValue, Observation, ObservationDraft } from '../../packages/core/src/records/observations/types.ts';
import { isLegacy, type RecordingEntry } from '../../packages/core/src/records/recordings.ts';
import { capturesDir, legacyVideoPath } from './dirs.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RECORDINGS_DIR = `${ROOT}records/recordings/`;
const OBSERVATIONS_DIR = `${ROOT}records/observations/`;

export function loadRecording(recordingId: string): RecordingEntry {
  const path = `${RECORDINGS_DIR}${recordingId}.json`;
  if (!existsSync(path)) throw new Error(`records/recordings/${recordingId}.json が無い`);
  return JSON.parse(readFileSync(path, 'utf8')) as RecordingEntry;
}

export function videoOf(entry: RecordingEntry): string {
  return isLegacy(entry) ? legacyVideoPath(entry.path) : join(capturesDir(), entry.folder, entry.file);
}

/** 録画の実体のパス。無ければ止まる */
export function existingVideoOf(entry: RecordingEntry): string {
  const video = videoOf(entry);
  if (!existsSync(video))
    throw new Error(`録画の実体が無い: ${video}（クラウド環境では tools/captures/fetch.ts で取り寄せる）`);
  return video;
}

export function loadObservations(recordingId: string): Observation[] {
  const path = `${OBSERVATIONS_DIR}${recordingId}.json`;
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Observation[]) : [];
}

function nextId(recordingId: string, existing: readonly Observation[], taken: ReadonlySet<string>): string {
  const used = new Set([...existing.map((o) => o.id), ...taken]);
  for (let n = 1; ; n++) {
    const candidate = `${recordingId}-${String(n).padStart(2, '0')}`;
    if (!used.has(candidate)) return candidate;
  }
}

function sameValue(a: JsonValue, b: JsonValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * 下書きに id・recording・source・readAt を付ける。既にある同じ道具の値は足さない（違えば process.exitCode = 2）。
 * 同じ道具かは、下書きと既存の観測値の method.tool で見る
 */
export function prepareObservations(
  recordingId: string,
  produced: readonly ObservationDraft[],
  opts: { source: string; readAt: string },
): { existing: Observation[]; finished: Observation[] } {
  const existing = loadObservations(recordingId);
  const branches = observationIdsInBranches(recordingId);
  if (branches.note !== '') console.error(`注意: ${branches.note}`);
  const taken = new Set(branches.ids);
  const finished: Observation[] = [];
  for (const p of produced) {
    const prior = existing.find(
      (o) =>
        o.invalid === undefined &&
        o.method?.tool === p.method?.tool &&
        o.kind === p.kind &&
        o.description === p.description,
    );
    if (prior) {
      if (sameValue(prior.value, p.value)) {
        console.error(`${prior.id}: 同じ道具の同じ値がある（足さない）`);
        continue;
      }
      console.error(
        `${prior.id}: 同じ道具の値が違う。前 ${JSON.stringify(prior.value)} → 今 ${JSON.stringify(p.value)}`,
      );
      process.exitCode = 2;
      continue;
    }
    finished.push({
      id: nextId(recordingId, [...existing, ...finished], taken),
      recording: recordingId,
      ...p,
      source: opts.source,
      readAt: opts.readAt,
    });
  }
  const ownFirst = nextId(recordingId, existing, new Set());
  if (finished.length > 0 && finished[0]!.id !== ownFirst)
    console.error(`${ownFirst} はほかのブランチ（か main）が使ったので、${finished[0]!.id} から振った`);
  return { existing, finished };
}

/** records/observations/<録画 id>.json に足して prettier で整え、録画を source の検証記録の冒頭の「録画」に足す */
export function writeObservations(
  recordingId: string,
  existing: readonly Observation[],
  finished: readonly Observation[],
): void {
  if (finished.length === 0) return;
  const path = saveObservations(recordingId, [...existing, ...finished]);
  console.error(`${path} に ${finished.length} 件を足した（${finished.map((o) => o.id).join('・')}）`);
  const bySource = new Map<string, string[]>();
  for (const o of finished)
    if (V_ID.test(o.source))
      bySource.set(o.source, [...(bySource.get(o.source) ?? []), ...(o.recordings ?? [o.recording])]);
  for (const [source, ids] of bySource) {
    const added = addToVerificationHeader(source, '録画', ids);
    if (added.length > 0) console.error(`${source} の「録画」に ${added.join('・')} を足した`);
  }
}

/**
 * records/observations/<録画 id>.json を list で書き直して prettier で整える。format: false なら整えない（呼ぶ側がほかのファイルと
 * まとめて整える。records:new observation の --replace・--invalidate）。書いたパス
 */
export function saveObservations(
  recordingId: string,
  list: readonly Observation[],
  opts: { format?: boolean } = {},
): string {
  const path = `${OBSERVATIONS_DIR}${recordingId}.json`;
  writeFileSync(path, `${JSON.stringify(list, null, 2)}\n`);
  if (opts.format !== false)
    spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['prettier', '--write', path], { stdio: 'inherit' });
  return path;
}
