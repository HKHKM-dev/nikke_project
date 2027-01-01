// 録画の取り込み（plan/design-records-automation.md 3.3 節）: 命名規約でリネームして置き場所に移し、素性（長さ・フレーム数・fps・
// 大きさ・sha256）を取り、records/recordings/<録画 id>.json を書く。編成・的・条件は引数で受け、無ければ空で出す（人が埋める）。
//   node tools/captures/intake.ts <元ファイル>... --name <識別子>[,<識別子>...] [--id NNNN] [--folder range] [--date YYYY-MM-DD]
//        [--rid 271,-,870] [--controlled 1] [--treasure 2:3] [--target BigArms --element Fire --level 1] [--mode range-3min]
//        [--fixed-spec on|off] [--build-snapshot <名前>|-] [--auto-fire on|off] [--auto-burst on|off] [--note "..."]... [--copy]
//        [--no-backup] [--no-push] [--unfinished]
// 1 回の撮影の録画をまとめて取り込む（plan/design-workflow-simplification-2.md 1 節）。--name は元ファイルと同じ数を , で並べ、--note は
// 1 つ（全部に同じ）か元ファイルと同じ数を繰り返す。--rid・--controlled・--treasure は ; で区切って録画ごとに書ける（区切らなければ
// 全部に同じ。plan/design-workflow-simplification-17.md 9 節）。ほかの引数は全部の録画に同じものを使う。番号は --id から順に、--id が無ければ
// どのブランチも使っていない次の番号から順に取る。1 本ずつ子のプロセスで取り込み、失敗したらそこで止める。終わりに npm run records:table
// を回し、書いた録画の JSON と一覧だけを commit して push する（番号を押さえる。packages/core/scripts/reserve.ts。--no-push でしない）。
// 宝物を持つキャラの枠の段階は、撮った日以前でいちばん新しい育成のスナップショット（スペック固定 OFF なら buildSnapshot）から埋める
// （C-0744。plan/design-workflow-simplification-6.md 3 節）。--treasure <枠>:<段階>,... はそれより優先する（0 は宝物なし）。
// スナップショットで段階が決まらない枠（スナップショットが無い・キャラが無い・Lv 0）は、オーナーに確かめて --treasure で書く（無ければ止める）。
// スペック固定 OFF（--fixed-spec off）の録画は、読むのに使う育成のスナップショット（private/builds/<名前>.json）を台帳の buildSnapshot に
// 書く（plan/design-build-snapshot.md 6 節）。--build-snapshot が無ければ、撮った日以前でいちばん新しいものを既定にして聞く（端末でなければ
// 聞かずに既定を書く。- は書かない。まとめて取り込むときは、初めの録画で決めたものを残りにも書く）。撮った日に取ったものが無ければ知らせる。private/builds/ が無い環境では聞かない（人が埋める）。
// 命名規約は plan/captures/index.md「命名規約」（<YYYYMMDD>-<番号 4 桁>_<識別子>.mp4。識別子は英小文字・数字・-・_・+）。
// 日付は --date、無ければ元のファイル名の YYYY-MM-DD、無ければファイルの更新日時。既定は移動（--copy で元を残す）。
// 最後に、移した録画を Google Drive の nikke_project_captures の同じ種別フォルダに置き、Drive の SHA256 を台帳の sha256 と突き合わせる
// （plan/captures/storage.md「バックアップ」。plan/design-cloud-environment.md 4.4 節）。取り込み元の写しが Drive の
// 「マイ コンピュータ/record」にあれば（Drive for desktop が上げている。フォルダ ID は NIKKE_DRIVE_RECORD_FOLDER_ID）、Drive の中で
// コピーして上げ直さない。無ければ E: から上げる。rclone の準備が無い環境・--no-backup では置かない（クラウド環境は下の drive: で取り込む）。
// 置けなかったら終了コード 1。置けたら録画の JSON に backup（日時・経路・一致したハッシュ）を書き足す（backup-log.md には書かない。
// plan/design-workflow-simplification.md 2 節）。JSON は置く前に書くので、backup の無い JSON は置けたと確かめていない。
// クラウド環境では、元ファイルを drive:<record の中の相対パス> で指す（plan/design-cloud-environment.md 6.3 節）。サービスアカウントで
// record から取り寄せ（Drive の sha256 と突き合わせる。下見の fetch.ts drive: で落とした、大きさとハッシュが record の写しと同じものが
// あれば、落とし直さずにそれを使う）、撮影を終えた版かを確かめる: OBS は撮影中は断片の形（moof の並び）で書き、
// 終えると 1 つの moov に直す（ffmpeg.ts の mp4Finished）。Drive for desktop は撮影の途中から上げるので、途中までの版なら、版が替わるのを
// 待って取り寄せ直し、上限（intake-lib.ts の waitFinished）で、何も移さず・書かずに止まる。途中で切れたまま終わった録画（0717・1378）は
// --unfinished で取り込む（オーナーに確かめてから。record から移すので、上がっていない終わりまでの版は上がらなくなりうる）。その後、受け口の
// move で種別フォルダへ規約名で移す（移せなければコピーと元のごみ箱への移動）、移した後も同じ版かをハッシュで確かめる。PC を付けると Drive for desktop が F:/record の写しを消し、
// bisync が E: に降ろす。--copy は使えない。record の一覧は --list-record。
// 環境変数: NIKKE_DRIVE_SA_KEY・NIKKE_DRIVE_RECORD_FOLDER_ID・NIKKE_DRIVE_FOLDER_ID（drive.ts・fetch.ts）と受け口（gateway.ts）。
// --rid は枠の順に rid を並べ、空枠は - で書く（台帳の team には埋まった枠だけを、その枠の番号で書く）。--controlled・--treasure の枠も
// 枠の番号（空枠を数える）。
// 取り込んだ後は、キャラの確かめに node tools/captures/probe-result.ts <動画> --list。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type BackupVia,
  RECORDING_FOLDERS,
  RECORDING_MODES,
  type ProjectRecording,
  type RecordingBackup,
  type RecordingFolder,
  type RecordingMode,
} from '../../packages/core/src/records/recordings.ts';
import { todayInJapan } from '../../packages/core/src/records/priority.ts';
import type { CharacterData, Element } from '../../packages/core/src/types.ts';
import { recordingIdsInBranches } from '../../packages/core/scripts/records-data.ts';
import { reserve } from '../../packages/core/scripts/reserve.ts';
import { buildsDir, readSnapshot, snapshotNames } from '../builds/dirs.ts';
import { jstDate, parseSnapshotAnswer, snapshotForRecording, treasureForSlots } from '../builds/import-lib.ts';
import { gatewayUrl, move } from '../drive/gateway.ts';
import { driveCaptures, driveHash, driveUnavailable, lsjson, rclone, remoteName } from '../drive/rclone.ts';
import { relUnder, splitRel } from '../drive/sync-lib.ts';
import { capturesDir, driveRecordPath, fetchedRecord, recordDir } from './dirs.ts';
import {
  batchNamesAndNotes,
  checkRecordingId,
  childArgs,
  type Fetched,
  INTAKE_OPTIONS,
  isRecordingName,
  nextRecordingIds,
  parseControlledArg,
  parseOnOff,
  parseRidArg,
  moveSameVersion,
  parseTreasureArg,
  perRecording,
  PER_RECORDING_FLAGS,
  reservedLabel,
  sequentialRecordingIds,
  waitFinished,
} from './intake-lib.ts';
import { Drive, DRIVE_CALL_MS, isTransientDriveError, type DriveFile } from './drive.ts';
import { ffprobe, mp4Finished, sha256 } from './ffmpeg.ts';
import { cliArgs, fail, orFail } from '../../packages/core/scripts/cli.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ELEMENTS: readonly Element[] = ['Fire', 'Water', 'Wind', 'Electronic', 'Iron'];

const { values, positionals } = cliArgs(import.meta.url, { allowPositionals: true, options: INTAKE_OPTIONS });

function envId(name: string): string {
  const v = process.env[name];
  if (!v) fail(`環境変数 ${name} が無い（plan/cloud-guide.md「準備」）`);
  return v;
}

if (values['list-record']) {
  const drive = await Drive.connect(DRIVE_CALL_MS);
  const files = await drive.tree(envId('NIKKE_DRIVE_RECORD_FOLDER_ID'));
  for (const f of files)
    console.log(`${f.path}\t${(Number(f.size ?? 0) / 1024 / 1024).toFixed(1)}MB\t${f.modifiedTime ?? ''}`);
  if (files.length === 0) console.log('record は空');
  process.exit(0);
}

const recordPathOf = (id: string) => `${ROOT}records/recordings/${id}.json`;

/** どのブランチ（手元か origin。main を含む）も足したことのない、手元の最大の次の番号から n 個 */
function freeRecordingIds(n: number, branchIds: readonly string[]): string[] {
  return nextRecordingIds(n, [
    ...readdirSync(`${ROOT}records/recordings`).map((f) => f.replace(/\.json$/, '')),
    ...branchIds,
  ]);
}

if (!values.child) {
  // 切れていると確かめた録画にだけ付ける（ほかの録画の確かめを外さない）
  if (values.unfinished && positionals.length > 1) fail('--unfinished は 1 本ずつ付ける');
  // まとめて取り込む（冒頭の説明）: 1 本ずつ子のプロセスで回し、終わりに一覧を作り直して番号を押さえる
  if (positionals.length === 0 || !values.name) fail('元ファイル・--name が要る');
  const { names, notes } = orFail(() => batchNamesAndNotes(positionals.length, values.name!, values.note));
  // 録画ごとに書ける引数（--rid・--controlled・--treasure）の、録画ごとの値
  const perRec = PER_RECORDING_FLAGS.map((k) => orFail(() => perRecording(`--${k}`, values[k], positionals.length)));
  const rids = perRec[0]!;
  if (rids.length > 1 && rids[0] !== undefined && new Set(rids).size === 1 && new Set(names).size > 1) {
    console.error(
      `注意: --rid ${values.rid} を ${positionals.length} 本の全部に書く（録画ごとに編成が違うなら ; で区切って録画ごとに書く）`,
    );
  }
  let ids: string[];
  if (values.id !== undefined) ids = orFail(() => sequentialRecordingIds(values.id!, positionals.length));
  else {
    const branches = recordingIdsInBranches();
    if (branches.note !== '') console.error(`注意: ${branches.note}`);
    ids = freeRecordingIds(positionals.length, branches.ids);
  }
  const shared: [string, string | undefined][] = [
    ['--folder', values.folder],
    ['--date', values.date],
    ['--target', values.target],
    ['--level', values.level],
    ['--element', values.element],
    ['--mode', values.mode],
    ['--fixed-spec', values['fixed-spec']],
    ['--auto-fire', values['auto-fire']],
    ['--auto-burst', values['auto-burst']],
  ];
  const flags = (['copy', 'no-backup', 'unfinished'] as const).filter((k) => values[k]).map((k) => `--${k}`);
  // 育成のスナップショットは 1 回の撮影で同じなので、初めの録画で決めたものを残りに渡す（聞くのは 1 回）
  let snapshot = values['build-snapshot'];
  const written: string[] = [];
  let status = 0;
  for (const [i, src] of positionals.entries()) {
    const note = notes[i];
    if (positionals.length > 1) console.log(`--- ${i + 1}/${positionals.length}: ${src} → 録画 ${ids[i]}`);
    const existed = existsSync(recordPathOf(ids[i]!));
    const r = spawnSync(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        ...childArgs({
          src,
          id: ids[i]!,
          name: names[i]!,
          note,
          shared: [
            ...shared,
            ...PER_RECORDING_FLAGS.map((k, j) => [`--${k}`, perRec[j]![i]] as const),
            ['--build-snapshot', snapshot],
          ],
          flags,
        }),
      ],
      { stdio: 'inherit' },
    );
    // Drive に置けずに止まっても JSON は書いてある（番号は使った）ので、押さえる方に入れる
    if (!existed && existsSync(recordPathOf(ids[i]!))) written.push(ids[i]!);
    status = r.status ?? 1;
    if (status !== 0) {
      const rest = positionals.slice(i + 1);
      if (rest.length > 0) console.error(`ここで止めた。取り込んでいない元ファイル: ${rest.join(' ')}`);
      break;
    }
    if (snapshot === undefined && values['fixed-spec'] === 'off' && snapshotNames() !== null)
      snapshot = (JSON.parse(readFileSync(recordPathOf(ids[i]!), 'utf8')) as ProjectRecording).buildSnapshot ?? '-';
  }
  if (written.length > 0) {
    const table = spawnSync('npm run records:table', { cwd: ROOT, stdio: 'inherit', shell: true });
    if (table.status !== 0) status ||= table.status ?? 1;
    reserve(
      [...written.map(recordPathOf), `${ROOT}plan/captures/recordings.md`],
      reservedLabel(written),
      !values['no-push'] && table.status === 0,
    );
  }
  process.exit(status);
}

const source = positionals[0];
if (!source || !values.id || !values.name) fail('元ファイル・--id・--name が要る');
// drive:<相対パス> なら、Drive の record から取り込む（クラウド環境。冒頭の説明）
const fromDrive = driveRecordPath(source);
if (fromDrive === null && !existsSync(source)) fail(`${source} が無い`);
if (fromDrive === null && values.unfinished) fail('--unfinished は drive: から取り込むときだけ使う');
if (fromDrive !== null) {
  if (fromDrive === '') fail('drive: の後に record の中のパスが要る（--list-record で一覧）');
  if (values.copy) fail('drive: から取り込むときは --copy を使えない（record の写しは移す）');
  if (gatewayUrl() === null) fail('環境変数 NIKKE_DRIVE_GATEWAY_URL が無い（Drive の中で移すのに受け口を使う）');
}
// 番号は 4 桁だけ（plan/design-recording-id-4digit.md 6 節）
orFail(() => checkRecordingId(values.id!));
if (!isRecordingName(values.name)) fail('--name は英小文字・数字・-・_・+');
// 命名規約では編成をファイル名に入れない（plan/captures/index.md「命名規約」。録画 0400〜0402・0407。plan/design-investigation-review.md 5 節）
if (values.name.includes('+'))
  console.log(
    '注意: 識別子に + が入っている。命名規約では編成をファイル名に入れず、測定対象を 1 体だけ書く（編成は records/recordings/<録画 id>.json の team）',
  );
if (!(RECORDING_FOLDERS as readonly string[]).includes(values.folder))
  fail(`--folder は ${RECORDING_FOLDERS.join(' / ')}`);
const folder = values.folder as RecordingFolder;
if (values.mode !== undefined && !(RECORDING_MODES as readonly string[]).includes(values.mode)) {
  fail(`--mode は ${RECORDING_MODES.join(' / ')}`);
}
if (values.element !== undefined && !(ELEMENTS as readonly string[]).includes(values.element)) {
  fail(`--element は ${ELEMENTS.join(' / ')}`);
}
const onOff = (v: string | undefined, flag: string): boolean | null => orFail(() => parseOnOff(v, flag));
const level = values.level === undefined ? undefined : Number(values.level);
if (level !== undefined && !(Number.isInteger(level) && level >= 1)) fail('--level は 1 以上の整数');
// 枠の順の rid（空枠は null）
const rids = orFail(() => parseRidArg(values.rid));
const controlled = orFail(() => parseControlledArg(values.controlled, rids));
// 宝物を持つ枠の段階の指定（--treasure <枠>:<段階>,...。0 は宝物なし）。録画を動かす前に確かめる
const givenTreasure = orFail(() =>
  parseTreasureArg(values.treasure, rids, (rid) => characterOf(rid).treasure !== null),
);

const recordPath = recordPathOf(values.id);
if (existsSync(recordPath)) fail(`${recordPath} が既にある`);
// どれかのブランチ（手元か origin。main を含む）が足したことのある番号は使わない（並行する取り込みが同じ番号を取らない。
// plan/design-investigation-review.md 4.3 節）
const branches = recordingIdsInBranches();
if (branches.note !== '') console.error(`注意: ${branches.note}`);
if (branches.ids.some((x) => /^\d+$/.test(x) && Number(x) === Number(values.id))) {
  fail(
    `録画 ${values.id} はほかのブランチ（か main）が records/recordings/ に足している。次の空き番号は ${freeRecordingIds(1, branches.ids)[0]}（--id を省くと道具が選ぶ）`,
  );
}

// Drive の record の取り込み元（drive: のとき）
const drive = fromDrive === null ? null : await Drive.connect(DRIVE_CALL_MS);
let driveSource: DriveFile | null = null;
if (drive !== null) {
  try {
    driveSource = await drive.resolve(envId('NIKKE_DRIVE_RECORD_FOLDER_ID'), fromDrive!);
  } catch (e) {
    fail(`${(e as Error).message}（--list-record で一覧）`);
  }
  if (drive.isFolder(driveSource)) fail(`drive:${fromDrive} はフォルダ`);
}

function dateOf(): string {
  if (values.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) fail('--date は YYYY-MM-DD');
    return values.date;
  }
  const m = /(\d{4})[-_]?(\d{2})[-_]?(\d{2})/.exec(basename(fromDrive ?? source!));
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // クラウドの時計は UTC なので、撮った場所（日本）の日付にする
  if (driveSource?.modifiedTime) return jstDate(driveSource.modifiedTime);
  return todayInJapan(statSync(source!).mtime);
}

function characterOf(rid: number): CharacterData {
  const path = `${ROOT}packages/core/data/characters/${rid}.json`;
  if (!existsSync(path)) fail(`rid ${rid} のキャラのデータが無い（${path}）`);
  return JSON.parse(readFileSync(path, 'utf8')) as CharacterData;
}
const characterName = (rid: number): string => characterOf(rid).name.ja;

const date = dateOf();
const fixedSpec = onOff(values['fixed-spec'], '--fixed-spec');
const buildSnapshot = await chooseSnapshot();
const treasure = treasurePhases();

/** 宝物を持つ枠の段階（冒頭の説明）。録画を動かす前に決める */
function treasurePhases(): Map<number, number> {
  const slots = rids.flatMap((rid, i) => {
    if (rid === null) return [];
    const c = characterOf(rid);
    return c.treasure === null ? [] : [{ slot: i + 1, rid, name: c.name.ja }];
  });
  if (slots.length === 0) return new Map();
  const name =
    typeof buildSnapshot === 'string' ? buildSnapshot : snapshotForRecording(snapshotNames() ?? [], date).name;
  const read = name === null ? null : readSnapshot(name);
  const snapshot = read === null ? null : { name: name!, characters: read.characters };
  const { phases, notices, missing } = treasureForSlots(slots, givenTreasure, snapshot);
  for (const n of notices) console.log(n);
  if (missing.length > 0)
    fail(
      `宝物の段階が決まらない枠がある。オーナーに確かめて --treasure <枠>:<段階>（宝物なしは 0）で書く:\n  ${missing.join('\n  ')}`,
    );
  return phases;
}

/**
 * 台帳の buildSnapshot（冒頭の説明）。録画を動かす前に決める。書かないなら null、private/builds/ が無くて聞けなければ undefined
 */
async function chooseSnapshot(): Promise<string | null | undefined> {
  const given = values['build-snapshot'];
  if (given !== undefined) {
    const name = parseSnapshotAnswer(given, null);
    if (name === undefined) fail('--build-snapshot は YYYY-MM-DD か YYYY-MM-DD-<枝番>（書かないなら -）');
    if (name !== null && fixedSpec === true) fail('--build-snapshot はスペック固定 OFF の録画にだけ書く');
    if (name !== null && snapshotNames()?.includes(name) === false)
      console.log(`注意: ${buildsDir()} に ${name}.json が無い`);
    return name;
  }
  if (fixedSpec !== false) return null;
  const names = snapshotNames();
  if (names === null) {
    console.log(`${buildsDir()} が無いので、育成のスナップショットを聞かない（--build-snapshot で書ける）`);
    return undefined;
  }
  const { name, notice } = snapshotForRecording(names, date);
  if (notice !== null) console.log(`注意: ${notice}`);
  if (!process.stdin.isTTY) {
    console.log(`育成のスナップショット: ${name ?? 'なし'}（既定。端末でないので聞かない。違えば --build-snapshot）`);
    return name;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const answer = parseSnapshotAnswer(
        await rl.question(`育成のスナップショット（Enter で ${name ?? '書かない'}、書かないなら -）: `),
        name,
      );
      if (answer !== undefined) return answer;
      console.log('YYYY-MM-DD か YYYY-MM-DD-<枝番> で答える');
    }
  } finally {
    rl.close();
  }
}
const file = `${date.replace(/-/g, '')}-${values.id}_${values.name}.mp4`;
const dir = join(capturesDir(), folder);
const dest = join(dir, file);
if (existsSync(dest)) fail(`${dest} が既にある`);

// Drive に置く準備（動かす前に確かめる）。取り込み元の写しが Drive の record にあれば、ここで Drive の中でコピーしておく
// （E: へ動かすと、Drive for desktop が record の写しを消す）
const driveSkip = values['no-backup'] ? '--no-backup' : driveUnavailable();
const remoteFile = `${driveCaptures()}/${folder}/${file}`;
let serverCopied = false;
/** クラウドで、受け口が種別フォルダへ移したか */
let movedInDrive = false;
if (drive !== null) {
  // 種別フォルダに同じ名前があれば止める（受け口の move も上書きしないが、取り寄せる前に分かる）
  const folderHit = await drive.children(envId('NIKKE_DRIVE_FOLDER_ID'), folder);
  for (const f of folderHit)
    if ((await drive.children(f.id, file)).length > 0) fail(`${remoteFile} が既にある（上書きしない）`);
} else if (driveSkip === null) {
  if ((lsjson(remoteFile) ?? []).length > 0) fail(`${remoteFile} が既にある（上書きしない）`);
  serverCopied = copyFromRecord(source);
}

/** 取り込み元が F:/record の下で、その写しが Drive の record に同じ大きさであれば、Drive の中で種別フォルダへ規約名でコピーする */
function copyFromRecord(src: string): boolean {
  const root = recordDir();
  const folderId = process.env['NIKKE_DRIVE_RECORD_FOLDER_ID'];
  const rel = root === null ? null : relUnder(root, src);
  if (rel === null || !folderId) return false;
  const { dir: relDir, name } = splitRel(rel);
  // rclone は「パソコン」のフォルダを自分では見つけられないので、フォルダ ID を指して読む
  const entries = lsjson(`${remoteName()},root_folder_id=${folderId}:${relDir}`, ['--files-only', '--max-depth', '1']);
  const hit = entries?.find((e) => e.Name === name && e.Size === statSync(src).size);
  if (hit?.ID === undefined) {
    console.log('Drive の record に取り込み元の写しが無い（まだ上がっていない）ので、E: から上げる');
    return false;
  }
  // コピー先はリモートの名前を付けて書く（付けないとローカルのパスと見なされ、手元へダウンロードされる）
  const r = rclone(['backend', 'copyid', `${remoteName()}:`, hit.ID, remoteFile]);
  if (r.status !== 0) {
    console.error(`Drive の中のコピーに失敗した（E: から上げる）: ${r.stderr.trim()}`);
    return false;
  }
  return true;
}

/** src を to へ移す（別のドライブなら複製してから消す） */
function moveFile(src: string, to: string): void {
  try {
    renameSync(src, to);
  } catch {
    copyFileSync(src, to);
    unlinkSync(src);
  }
}

/** Drive のファイルの版（持っているハッシュ。<種類>:<値>） */
async function driveVersion(fileId: string): Promise<string> {
  const { sha256: s, md5: m } = await drive!.checksums(fileId);
  if (s === undefined && m === undefined) throw new Error('Drive がハッシュを持っていないので、突き合わせられない');
  return s !== undefined ? `sha256:${s}` : `md5:${m}`;
}

/** 手元のファイルの版を、like と同じ種類のハッシュで */
async function localVersion(path: string, like: string): Promise<string> {
  return like.startsWith('md5:') ? `md5:${await md5(path)}` : `sha256:${await sha256(path)}`;
}

/** Drive のいまの版を手元に置く。下見（fetch.ts drive:）で落とした同じものがあればそれ、無ければ part に取り寄せる */
async function fetchVersion(part: string): Promise<Fetched & { path: string; preview: boolean }> {
  const id = driveSource!.id;
  const want = await driveVersion(id);
  const found = fetchedRecord(fromDrive!, (await drive!.file(id)).size);
  const preview = found !== null && (await localVersion(found, want)) === want;
  const path = preview ? found : part;
  if (!preview) await drive!.download(id, part);
  const version = await localVersion(path, want);
  // 取り寄せる間に版が替わっていれば、終えていないとみて取り寄せ直す
  const finished = version === (await driveVersion(id)) && (values.unfinished || mp4Finished(path));
  if (values.unfinished && finished) ffprobe(path); // 読めないファイルは、置き場所へ移す前に止める
  return { path, preview, version, finished };
}

mkdirSync(dir, { recursive: true });
let how = values.copy ? '複製' : '移動';
/** 取り込む版（drive: のとき） */
let sourceVersion = '';
if (drive !== null) {
  // 取り寄せは .part に書いてから名前を変える（途中で止まったものを録画と見なさない。fetch.ts と同じ）
  const part = `${dest}.part`;
  const got = await waitFinished(
    () => fetchVersion(part),
    () => driveVersion(driveSource!.id),
    { sleep, retryable: isTransientDriveError, log: (line) => console.log(line) },
  ).catch((e: unknown) => {
    rmSync(part, { force: true });
    return fail(`${fromDrive} を取り寄せられない（何も移していない・書いていない）: ${(e as Error).message}`);
  });
  if (got === null) {
    rmSync(part, { force: true });
    fail(
      `${fromDrive} は撮影の途中までの版のまま（何も移していない・書いていない）。撮影を終えたか、PC の Drive for desktop が上げ終えたかを確かめて、もう一度回す。途中で切れたまま終わった録画なら、オーナーに確かめて --unfinished を付ける`,
    );
  }
  moveFile(got.path, dest);
  sourceVersion = got.version;
  how = got.preview ? '下見で落としたものを移動' : '取り寄せ';
} else if (values.copy) copyFileSync(source, dest);
else moveFile(source, dest);
console.error(`${source} → ${dest}（${how}）`);

const probe = ffprobe(dest);
const fullDigest = await sha256(dest);
const digest = fullDigest.slice(0, 12);
const entry: ProjectRecording = {
  id: values.id,
  date,
  folder,
  file,
  original: basename(fromDrive ?? source),
  durationSec: Math.round(probe.durationSec * 10) / 10,
  frames: probe.nbFrames > 0 ? probe.nbFrames : null,
  fps: Math.round(probe.avgFps),
  sizeMB: Math.round((probe.sizeBytes / 1024 / 1024) * 10) / 10,
  sha256: digest,
  team: rids.flatMap((rid, i) =>
    rid === null
      ? []
      : [
          {
            slot: i + 1,
            rid,
            name: characterName(rid),
            controlled: controlled === null ? null : controlled === i + 1,
            ...(treasure.has(i + 1) ? { treasurePhase: treasure.get(i + 1)! } : {}),
          },
        ],
  ),
  target: {
    name: values.target ?? '',
    element: (values.element as Element | undefined) ?? null,
    ...(level === undefined ? {} : { level }),
  },
  mode: (values.mode as RecordingMode | undefined) ?? null,
  fixedSpec,
  ...(typeof buildSnapshot === 'string' ? { buildSnapshot } : {}),
  autoFire: onOff(values['auto-fire'], '--auto-fire'),
  autoBurst: onOff(values['auto-burst'], '--auto-burst'),
  conditionNote: values.note[0] ?? '',
};
writeFileSync(recordPath, `${JSON.stringify(entry, null, 2)}\n`);
console.log(
  `${recordPath} を書いた（${probe.durationSec.toFixed(1)}s・${probe.nbFrames}f・${probe.avgFps.toFixed(2)}fps・sha256 ${digest}）`,
);
const missing = [
  ...(rids.length === 0 ? ['team（--rid・--controlled）'] : []),
  ...(values.target === undefined ? ['target.name（--target）'] : []),
  ...(values.element === undefined ? ['target.element（--element）'] : []),
  ...(values.mode === undefined ? ['mode'] : []),
  ...(values['fixed-spec'] === undefined ? ['fixedSpec'] : []),
  ...(buildSnapshot === undefined ? ['buildSnapshot（--build-snapshot）'] : []),
  ...(values['auto-fire'] === undefined ? ['autoFire'] : []),
  ...(values['auto-burst'] === undefined ? ['autoBurst'] : []),
  ...(values.note.length === 0 ? ['conditionNote'] : []),
];
if (missing.length > 0) console.log(`人が埋める項目: ${missing.join('、')}`);
console.log(`キャラの確かめは node tools/captures/probe-result.ts "${dest}" --list`);

async function md5(path: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Drive の写しのハッシュを E: と比べる（Drive が SHA256 を持っていなければ md5）。一致したハッシュの名前、違えば null */
async function verifyDrive(): Promise<'sha256' | 'md5' | null> {
  const s = driveHash(remoteFile, 'sha256');
  if (s !== null) {
    if (s === fullDigest) return 'sha256';
    console.error(`sha256 が一致しない（${dest}: ${digest}、${remoteFile}: ${s.slice(0, 12)}）`);
    return null;
  }
  const m = driveHash(remoteFile, 'md5');
  const local = await md5(dest);
  if (m !== null && m === local) return 'md5';
  console.error(`Drive のハッシュを突き合わせられない（${remoteFile}: sha256 なし・md5 ${m ?? 'なし'}）`);
  return null;
}

/** クラウド: 移す前と後に Drive の版が取り寄せたものと同じかを確かめながら、受け口で種別フォルダへ規約名で移す */
async function moveInDrive(): Promise<boolean> {
  try {
    const { moved, other } = await moveSameVersion(
      sourceVersion,
      () => driveVersion(driveSource!.id),
      async () => {
        const r = await move('record', fromDrive!, `${folder}/${file}`);
        movedInDrive = true;
        return r;
      },
      // 移したものは同じ ID のまま、コピーしたものは別の ID になる
      async (r) => {
        for (let i = 1; ; i++) {
          try {
            const id =
              r.how === 'move'
                ? driveSource!.id
                : (await drive!.resolve(envId('NIKKE_DRIVE_FOLDER_ID'), `${folder}/${file}`)).id;
            return await driveVersion(id);
          } catch (e) {
            if (i === 3 || !isTransientDriveError(e)) throw e;
            await sleep(5_000);
          }
        }
      },
    );
    if (other !== null) {
      console.error(
        `${moved === null ? '移す前' : '移した後'}に Drive の版が替わった（取り寄せたもの: ${sourceVersion}、いま: ${other}）`,
      );
      return false;
    }
    const matched = sourceVersion.startsWith('sha256:') ? 'sha256' : 'md5';
    return moved.how === 'move'
      ? placed('クラウドで record から移した', 'cloud-move', matched)
      : placed('クラウドで record からコピーし、元をごみ箱へ移した', 'cloud-copy', matched);
  } catch (e) {
    console.error(
      `${movedInDrive ? '移した後の版を確かめられなかった' : 'Drive の中で移せなかった'}: ${(e as Error).message}`,
    );
    return false;
  }
}

// Drive の同じ種別フォルダに置き、ハッシュを突き合わせる
async function syncToDrive(): Promise<boolean> {
  if (drive !== null) return moveInDrive();
  if (driveSkip !== null) {
    console.log(`Drive には置いていない（${driveSkip}）。次の npm run drive:sync で上がる`);
    return true;
  }
  if (serverCopied) {
    const matched = await verifyDrive();
    if (matched !== null) {
      // E: の更新時刻を Drive の写しにそろえ、次の同期で同じファイルと見なさせる（上げ直さない）
      const copied = lsjson(remoteFile)?.[0];
      if (copied !== undefined) utimesSync(dest, new Date(), new Date(copied.ModTime));
      return placed('Drive の中で取り込み元の写しからコピーした', 'drive-copy', matched);
    }
    console.error('Drive の中のコピーが E: と違うので、E: から上げ直す');
  }
  const r = rclone(['copyto', dest, remoteFile]);
  if (r.status !== 0) {
    console.error(`Drive に上げられなかった: ${r.stderr.trim()}`);
    return false;
  }
  const matched = await verifyDrive();
  return matched !== null && placed('E: から上げた', 'upload', matched);
}

// 置けたら録画の JSON に backup を書き足す（plan/design-workflow-simplification.md 2 節。backup-log.md には書かない）
function placed(how: string, via: BackupVia, matched: RecordingBackup['matched']): true {
  console.log(`${remoteFile} に置いた（${how}。${matched} が一致）`);
  // 日本の時刻で書く（クラウドの時計は UTC）
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  entry.backup = { at: `${now.toISOString().slice(0, 16)}+09:00`, via, matched };
  writeFileSync(recordPath, `${JSON.stringify(entry, null, 2)}\n`);
  console.log(`${recordPath} に Drive に置いた記録（backup）を書いた`);
  return true;
}

if (!(await syncToDrive())) {
  if (drive !== null) {
    console.error(
      movedInDrive
        ? `Drive では ${remoteFile} に移してある。${dest} を消して node tools/captures/fetch.ts ${folder}/${file} で取り寄せ直し、records/recordings/${values.id}.json の長さ・フレーム数・大きさ・sha256 を実体に合わせ、ほかの録画にならって backup を書く（sha256 が台帳と同じなら、backup だけでよい）`
        : `records/recordings/${values.id}.json と ${dest} は書いたが、Drive の record の写しは移していない。原因を直したら、その 2 つを消して回し直す`,
    );
    process.exit(1);
  }
  console.error(
    '取り込み（移動と records/recordings の JSON）は済んでいる。Drive へは npm run drive:sync で上げる（plan/captures/storage.md「バックアップ」）',
  );
  process.exit(1);
}
