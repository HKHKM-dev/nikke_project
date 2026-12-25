// デスクトップと Google Drive の双方向同期（plan/design-cloud-environment.md 4 節）。rclone bisync で対ごとに回す。
//   npm run drive:sync [-- --pair captures] [--resync] [--dry-run]
//   npm run drive:conflicts                  衝突で別名にしたファイル（*.conflict-*）の一覧（両側）
//   node tools/drive/sync.ts --hook          SessionStart フックから（PC を付けてから 30 分以内に回っていれば・回っている途中なら飛ばす）
//   node tools/drive/sync.ts --stop          Stop フックから（private・scratch・claude だけ。毎回回す。回っている途中なら「もう一度」の
//                                            印を残し、回っている側が終わった後にもう一度回す。4.5 節）
//   --hook と --stop は、rclone の準備が無い環境とクラウド環境では何もしない。失敗しても終了コード 0。
// 回すのは、デスクトップのセッションの始め（全部の対）・応答の終わり（小さい 3 つの対）・道具の終わり（扱ったファイルだけ）・手。
// 初回は --resync --dry-run で送られるものを見てから --resync（4.3 節）。フィルタを変えたら、その対だけ --resync する。
// 記録は NIKKE_SYNC_STATE_DIR（無ければホームの下の .nikke-sync。追跡しない）の sync.log に 1 回 1 行、rclone の出力は
// last-<対>.log に残す。
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, uptime } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capturesDir } from '../captures/dirs.ts';
import { mainCheckout } from '../git/main-checkout.ts';
import { driveCaptures, driveSync, driveUnavailable, lsjson, rclone } from './rclone.ts';
import {
  alive,
  bisyncArgs,
  consumesRerunMark,
  isConflictName,
  type Lock,
  lockPolicy,
  lockIsLive,
  type Pair,
  rerunAfterRelease,
  type RunKind,
  runShouldSkip,
  STOP_PAIRS,
  SYNC_MARKER,
  SYNC_MARKER_TEXT,
} from './sync-lib.ts';
import { cliArgs } from '../../packages/core/scripts/cli.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const { values } = cliArgs(import.meta.url, {
  options: {
    pair: { type: 'string' },
    resync: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    hook: { type: 'boolean', default: false },
    stop: { type: 'boolean', default: false },
    conflicts: { type: 'boolean', default: false },
  },
});
const kind: RunKind = values.stop ? 'stop' : values.hook ? 'session' : 'manual';
const hook = kind !== 'manual';

const main = mainCheckout();
const claudeDir = process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude');

// 対の定義。フィルタは中身で持ち、回すときに記録の場所へ写す（bisync が隣に指紋を書くため）
type PairDef = Omit<Pair, 'filters'> & { filterText: string };
const PAIRS: PairDef[] = [
  {
    name: 'captures',
    local: capturesDir(),
    remote: driveCaptures(),
    filterText: readFileSync(join(ROOT, 'tools/drive/filters/captures.txt'), 'utf8'),
    checkAccess: true,
  },
  // 段 ②: private/・scratch/・Claude の全体の指示（設計書 4.1 節。Drive の nikke_sync/ の下）
  {
    name: 'private',
    local: join(main, 'private'),
    remote: `${driveSync()}/private`,
    // 直下の *.json（サービスアカウントの鍵と、build:fetch の手元のパスの設定）だけを外す。builds/ の *.json は上げる
    filterText: '# 直下の *.json は同期しない（設計書 4.1 節）\n- /*.json\n',
    // ファイルが owner.md だけなので、目印が無いとクラウドで追記するたびに全部が変わったと見なして止まる（設計書 4.2 節）
    checkAccess: true,
  },
  {
    name: 'scratch',
    local: join(main, 'scratch'),
    remote: `${driveSync()}/scratch`,
    filterText: '- desktop.ini\n',
    checkAccess: false,
  },
  {
    name: 'claude',
    local: claudeDir,
    remote: `${driveSync()}/claude`,
    // メモリは Claude のアカウントにあり、手元に無い（設計書 4.6 節）
    filterText: `# 全体の CLAUDE.md と目印だけ（設計書 4.1 節）\n+ /CLAUDE.md\n+ /${SYNC_MARKER}\n- **\n`,
    // ファイルが 1 つだけなので、private と同じ理由で目印が要る
    checkAccess: true,
  },
];

const stateDir = process.env['NIKKE_SYNC_STATE_DIR'] ?? join(homedir(), '.nikke-sync');
const lockPath = join(stateDir, 'sync.lock');
const lastOkPath = join(stateDir, 'last-ok.json');
// Stop が「もう一度」を頼む印（ロックを持つ側が、外した後に見る）
const rerunPath = join(stateDir, 'stop-rerun');

function done(code: number, message?: string): never {
  if (message !== undefined) {
    if (hook) console.log(JSON.stringify({ systemMessage: `Drive の同期: ${message}` }));
    else (code === 0 ? console.log : console.error)(message);
  }
  process.exit(hook ? 0 : code);
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** ロックを取る。waitMs まで待って取れなければ false */
async function takeLock(waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (!lockIsLive(readJson<Lock>(lockPath), Date.now(), alive)) rmSync(lockPath, { force: true });
    try {
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, time: Date.now() } satisfies Lock), { flag: 'wx' });
      return true;
    } catch {
      if (Date.now() >= deadline) return false;
      if (!hook) console.error('ほかの同期が回っているので待つ…');
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

function log(line: string): void {
  appendFileSync(join(stateDir, 'sync.log'), `${new Date().toISOString()} ${line}\n`);
}

function hasMarker(pair: PairDef): { local: boolean; remote: boolean } {
  const remote = lsjson(pair.remote, ['--files-only', '--max-depth', '1', '--include', SYNC_MARKER]);
  return { local: existsSync(join(pair.local, SYNC_MARKER)), remote: (remote ?? []).length > 0 };
}

/** 衝突で別名にしたファイル（ローカルを歩く。derived は見ない） */
function localConflicts(root: string, rel = ''): string[] {
  const dir = join(root, rel);
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = rel === '' ? ent.name : `${rel}/${ent.name}`;
    if (ent.isDirectory()) {
      if (p !== 'derived') out.push(...localConflicts(root, p));
    } else if (isConflictName(ent.name)) out.push(p);
  }
  return out;
}

if (values.stop && (values.pair !== undefined || values.resync || values['dry-run'] || values.hook || values.conflicts))
  done(1, '--stop はほかの引数と一緒に使わない');
const stopPairs = PAIRS.filter((p) => (STOP_PAIRS as readonly string[]).includes(p.name));
const pairs =
  kind === 'stop' ? stopPairs : values.pair === undefined ? PAIRS : PAIRS.filter((p) => p.name === values.pair);
if (pairs.length === 0) done(1, `--pair は ${PAIRS.map((p) => p.name).join(' / ')}`);

const unavailable = driveUnavailable();
if (unavailable !== null) {
  // フックは、準備の前とクラウド環境では黙って何もしない
  if (hook) process.exit(0);
  done(1, `Drive と同期できない（${unavailable}）`);
}

if (values.conflicts) {
  for (const pair of pairs) {
    const local = localConflicts(pair.local);
    const r = rclone(['lsf', '-R', '--files-only', '--include', '*.conflict-*', pair.remote]);
    const remote = r.status === 0 ? r.stdout.split(/\r?\n/).filter((l) => l !== '' && isConflictName(l)) : [];
    console.log(`${pair.name}: ローカル ${local.length} 件・Drive ${remote.length} 件`);
    for (const p of local) console.log(`  ローカル ${p}`);
    for (const p of remote) console.log(`  Drive ${p}`);
    if (r.status !== 0) console.error(`  Drive の一覧を取れなかった: ${r.stderr.trim()}`);
  }
  process.exit(0);
}

mkdirSync(stateDir, { recursive: true });
if (
  runShouldSkip(kind, readJson<{ time: number }>(lastOkPath)?.time ?? null, Date.now(), Date.now() - uptime() * 1000)
) {
  log('hook skip（前の成功から 30 分たっていない）');
  process.exit(0);
}
const policy = lockPolicy(kind);
if (!(await takeLock(policy.waitMs))) {
  if (policy.onBusy === 'give-up') done(1, 'ほかの同期が回っていて、ロックが取れなかった');
  // 印を書いてから、もう一度だけ試す（ロックを持つ側は、外した後に印を見る。4.5 節）
  writeFileSync(rerunPath, String(Date.now()));
  if (!(await takeLock(0))) {
    log('stop 印を残した（ほかの同期が回っている途中。終わった後に回す）');
    process.exit(0);
  }
}

type Run = { pairs: PairDef[]; resync: boolean; dryRun: boolean; label: string };
/** 対を順に回す（ロックを持って呼ぶ）。失敗の数と、フックで知らせることを返す */
function runPairs(run: Run): { failed: number; message?: string } {
  const rerun = run.label === 'stop rerun';
  let failed = 0;
  let message: string | undefined;
  for (const pair of run.pairs) {
    const mode = `${run.label}${run.resync ? ' resync' : ''}${run.dryRun ? ' dry-run' : ''}`;
    let checkAccess = pair.checkAccess;
    if (pair.checkAccess) {
      const t = hasMarker(pair);
      if (!t.local || !t.remote) {
        if (!run.resync) {
          failed++;
          log(`${mode} ${pair.name} skipped (${SYNC_MARKER} が無い)`);
          const why = `${pair.name}: 根に ${SYNC_MARKER} が無い（${t.local ? '' : 'ローカル '}${t.remote ? '' : 'Drive'}）。初回の --resync で置く`;
          if (hook) message = why;
          else console.error(why);
          continue;
        }
        if (run.dryRun) {
          checkAccess = false;
          console.log(
            `${pair.name}: ${SYNC_MARKER} が無いので、空打ちでは --check-access を外した（本番の --resync で置く）`,
          );
        } else {
          if (!t.local) writeFileSync(join(pair.local, SYNC_MARKER), SYNC_MARKER_TEXT);
          // Drive 側はローカルのものを写す（更新時刻をそろえる。別々に作ると bisync が食い違いと見る）
          rclone(['copyto', join(pair.local, SYNC_MARKER), `${pair.remote}/${SYNC_MARKER}`]);
        }
      }
    }
    // 初めての対は Drive にフォルダが無い。空打ちでは数えるだけ、本番の --resync では作ってから回す
    if (run.resync && lsjson(pair.remote, ['--max-depth', '1']) === null) {
      if (run.dryRun) {
        console.log(`${pair.name}: Drive に ${pair.remote} がまだ無い。本番の --resync で作り、ローカルを上げる`);
        continue;
      }
      rclone(['mkdir', pair.remote]);
    }
    // bisync はフィルタの指紋（.md5）をフィルタの隣に書く。リポジトリの中だと worktree ごとに無くなるので、
    // 記録の場所に写して使う（中身が変わったときだけ書き直す。変われば --resync が要る）
    const filters = join(stateDir, `filters-${pair.name}.txt`);
    const text = pair.filterText;
    if (!existsSync(filters) || readFileSync(filters, 'utf8') !== text) writeFileSync(filters, text);
    const args = bisyncArgs(
      { ...pair, filters },
      { resync: run.resync, dryRun: run.dryRun, checkAccess, verbose: !hook || run.dryRun },
    );
    const started = Date.now();
    const r = rclone(args, !hook);
    if (hook) writeFileSync(join(stateDir, `last-${pair.name}.log`), `${r.stdout}${r.stderr}`);
    log(`${mode} ${pair.name} exit=${r.status} ${Math.round((Date.now() - started) / 1000)}s`);
    if (r.status !== 0) {
      failed++;
      const hint =
        r.status === 7
          ? `重大なエラー（終了コード 7）。npm run drive:sync -- --pair ${pair.name} --resync --dry-run で何が動くかを見てから --resync する`
          : `終了コード ${r.status}`;
      if (hook) message = `${pair.name} の同期が失敗した（${hint}。${join(stateDir, `last-${pair.name}.log`)}）`;
      else console.error(`${pair.name}: ${rerun ? '応答の終わりの分のやり直しが' : '同期が'}失敗した（${hint}）`);
    }
  }
  return { failed, message };
}

let run: Run = { pairs, resync: values.resync, dryRun: values['dry-run'], label: kind === 'session' ? 'hook' : kind };
let failed = 0;
// フックで知らせること（process.exit は finally を飛ばすので、ロックを外した後で出す）
let hookMessage: string | undefined;
for (let rounds = 0; ; rounds++) {
  try {
    if (
      consumesRerunMark(
        run.pairs.map((p) => p.name),
        run.dryRun,
      )
    )
      rmSync(rerunPath, { force: true });
    const r = runPairs(run);
    failed += r.failed;
    hookMessage = r.message ?? hookMessage;
    // 最初の回が全部の対を回して成功したときだけ、SessionStart の飛ばしの基準を進める（Stop と --pair は captures を回さないことがある）
    if (rounds === 0 && kind !== 'stop' && values.pair === undefined && r.failed === 0 && !run.dryRun)
      writeFileSync(lastOkPath, JSON.stringify({ time: Date.now() }));
  } finally {
    rmSync(lockPath, { force: true });
  }
  // ロックを外してから印を見る（印を残す側は、印を書いてからロックを試す。4.5 節）
  if (!rerunAfterRelease(existsSync(rerunPath), rounds, values['dry-run'])) break;
  if (!(await takeLock(0))) break; // ほかの同期がロックを取った。その側が外した後に印を見る
  run = { pairs: stopPairs, resync: false, dryRun: false, label: 'stop rerun' };
}

if (failed > 0) done(1, hookMessage);
if (!hook) console.log(values['dry-run'] ? '空打ちを終えた（何も変えていない）' : '同期を終えた');
