// デスクトップと Google Drive の同期の決まりごと（plan/design-cloud-environment.md 4 節）。rclone を呼ぶ部分（rclone.ts・sync.ts）と
// 分けて、テストできるようにする。
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** rclone bisync の対。Path1 がローカル、Path2 が Drive */
export type Pair = {
  name: string;
  local: string;
  remote: string;
  /** フィルタのファイル（リポジトリの中。変えたら、その対だけ --resync が要る） */
  filters: string;
  /**
   * 両側の根に目印（SYNC_MARKER）を置き、ドライブが外れていて全部消えたと見なす事故を防ぐ。変わらないファイルが 1 つあるので、
   * ファイルの少ない対で全部が変わったと見なす安全停止にも当たらない
   */
  checkAccess: boolean;
};

/** bisync の --check-access の目印（rclone の既定の RCLONE_TEST は試しのファイルと間違えるので、名前で役目を示す） */
export const SYNC_MARKER = 'SYNC_MARKER_DO_NOT_DELETE.txt';

/** 目印の中身（両側で同じなら何でもよい。開いた人に役目を伝える） */
export const SYNC_MARKER_TEXT =
  'rclone bisync の目印（npm run drive:sync の --check-access が両側の根にあるかを見る）。\n' +
  '消すと同期が止まる。plan/design-cloud-environment.md 4.2 節。\n';

/** デスクトップの同期が衝突のときに付ける名前（Path1 = ローカル、Path2 = Drive の順）。拡張子は保つ */
export const CONFLICT_SUFFIXES = ['conflict-desktop', 'conflict-drive'] as const;

/** 衝突で別名にしたファイルか（例: owner.conflict-desktop.md。クラウドの受け口の conflict-cloud も含む。番号が付くこともある） */
export function isConflictName(name: string): boolean {
  return /\.conflict-(desktop|drive|cloud)\d*(\.[^.]+)?$/.test(name);
}

/** ローカルで消すものの退避先（同じドライブの nikke_sync_trash/<対の名前>。移すだけで済み、Path1 と重ならない） */
export function trashDir(pair: Pair): string {
  return join(dirname(resolve(pair.local)), 'nikke_sync_trash', pair.name);
}

export function bisyncArgs(
  pair: Pair,
  opts: { resync: boolean; dryRun: boolean; checkAccess: boolean; verbose: boolean },
): string[] {
  const args = [
    'bisync',
    pair.local,
    pair.remote,
    '--filters-file',
    pair.filters,
    // 中断・電源断からの復旧（次の回で直す）
    '--resilient',
    '--recover',
    // ロックは録画（数百 MB）の上げより長く持ち、残っても 2 時間で失効させる
    '--max-lock',
    '2h',
    // 衝突は両方を残し、名前に側を付ける（設計書 11.1 節の項目 7）
    '--conflict-resolve',
    'none',
    '--conflict-loser',
    'pathname',
    '--conflict-suffix',
    CONFLICT_SUFFIXES.join(','),
    '--suffix-keep-extension',
    // ローカルで消すものは退避フォルダへ（Drive 側はごみ箱へ。rclone の既定）
    '--backup-dir1',
    trashDir(pair),
    // 半分を超える削除は止める（rclone の既定。書いておく）
    '--max-delete',
    '50',
    '--drive-skip-gdocs',
    '--fast-list',
  ];
  if (opts.checkAccess) args.push('--check-access', '--check-filename', SYNC_MARKER);
  if (opts.resync) args.push('--resync');
  if (opts.dryRun) args.push('--dry-run');
  if (opts.verbose) args.push('-v');
  return args;
}

/** path が root の下にあれば、root からの相対（/ 区切り）。無ければ null */
export function relUnder(root: string, path: string): string | null {
  const rel = relative(resolve(root), resolve(path));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** 相対パスを、親のパス（根なら空）と名前に分ける */
export function splitRel(rel: string): { dir: string; name: string } {
  const i = rel.lastIndexOf('/');
  return i < 0 ? { dir: '', name: rel } : { dir: rel.slice(0, i), name: rel.slice(i + 1) };
}

/**
 * SessionStart フックの同期を飛ばすか（前の成功から minutes 分たっていない）。前の成功が PC の起動（bootAt）より前なら飛ばさない
 * （PC を切っている間にクラウドで書いたものを、付けた後の最初のセッションで降ろす。plan/design-cloud-environment-log.md 12.4 節）
 */
export function hookShouldSkip(lastOk: number | null, now: number, bootAt: number, minutes = 30): boolean {
  return lastOk !== null && lastOk >= bootAt && now >= lastOk && now - lastOk < minutes * 60_000;
}

export type Lock = { pid: number; time: number };

/** プロセス pid が動いているか（別の利用者のプロセスで調べる権限が無いときも動いているとみる） */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** ロックがまだ効いているか（持ち主のプロセスが生きていて、staleMs を過ぎていない） */
export function lockIsLive(
  lock: Lock | null,
  now: number,
  alive: (pid: number) => boolean,
  staleMs = 2 * 3600_000,
): boolean {
  return lock !== null && now - lock.time < staleMs && alive(lock.pid);
}

export type DriveRename = { from: string; to: string };

/** 録画の番号の振り直しで E: で変える名前のうち、Drive でも変えるもの（derived は同期しないので外す） */
export function driveRenames(renames: readonly { from: string; to: string; kind: string }[]): DriveRename[] {
  const seen = new Set<string>();
  const out: DriveRename[] = [];
  for (const r of renames) {
    if (r.kind === 'derived' || seen.has(r.from)) continue;
    seen.add(r.from);
    out.push({ from: r.from, to: r.to });
  }
  return out;
}

/** Drive の今の名前で仕分ける: 変えるもの・もう変えてあるもの・Drive に無いもの（次の同期で上がる）・両方ある（止める） */
export function classifyDriveRenames(
  renames: readonly DriveRename[],
  exists: (path: string) => boolean,
): { apply: DriveRename[]; done: DriveRename[]; missing: DriveRename[]; both: DriveRename[] } {
  const out = {
    apply: [] as DriveRename[],
    done: [] as DriveRename[],
    missing: [] as DriveRename[],
    both: [] as DriveRename[],
  };
  for (const r of renames) {
    const from = exists(r.from);
    const to = exists(r.to);
    if (from && to) out.both.push(r);
    else if (from) out.apply.push(r);
    else if (to) out.done.push(r);
    else out.missing.push(r);
  }
  return out;
}

/** 相対パスの一番上のフォルダ（種別フォルダか frames。根のファイルなら空） */
export function topFolder(rel: string): string {
  const i = rel.indexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

/** 自動メモリのフォルダの名前（Claude Code と同じく、チェックアウトのパスの英数字以外を - にする。D:/nikke_project → D--nikke-project） */
export function memoryProjectName(checkout: string): string {
  return checkout.replace(/[^a-zA-Z0-9]/g, '-');
}

/**
 * 同期の起こし方。manual は手（npm run drive:sync）、session はデスクトップの SessionStart フック（全部の対）、stop は Stop フック
 * （STOP_PAIRS だけ）。plan/design-cloud-environment.md 4.5 節
 */
export type RunKind = 'manual' | 'session' | 'stop';

/** 応答の終わりに回す対（小さいものだけ。録画の captures は道具の終わりとセッションの始めに回す） */
export const STOP_PAIRS = ['private', 'scratch', 'claude'] as const;

/** 回す前に飛ばすか。30 分の飛ばし（hookShouldSkip）は SessionStart だけに当て、Stop と手には当てない */
export function runShouldSkip(kind: RunKind, lastOk: number | null, now: number, bootAt: number): boolean {
  return kind === 'session' && hookShouldSkip(lastOk, now, bootAt);
}

/**
 * ロックの待ち方。手は 10 分、SessionStart は 5 分待ち（応答の終わりの同期は小さいので、たいてい待てば取れる）、取れなければ諦める。
 * Stop は待たずに「もう一度」の印を残し、もう一度だけロックを試す（取れなければ、ロックを持つ側が外した後に印を見て回す）
 */
export function lockPolicy(kind: RunKind): { waitMs: number; onBusy: 'give-up' | 'mark' } {
  if (kind === 'stop') return { waitMs: 0, onBusy: 'mark' };
  return { waitMs: (kind === 'manual' ? 10 : 5) * 60_000, onBusy: 'give-up' };
}

/**
 * ロックを外した後に、STOP_PAIRS をもう一度回すか。印があり、続けて回した回数（rounds）が上限より少なければ回す。空打ち
 * （dryRun）の後は回さない（何も変えないと約束しているため。印は残り、次の同期の後に回る）。
 * 印を残す側は「印を書く → ロックを試す」、ロックを持つ側は「ロックを外す → 印を見る」の順にするので、取りこぼさない。
 * 上限で止めたときは印が残り、次の同期（どれでも）の後に回る
 */
export function rerunAfterRelease(marked: boolean, rounds: number, dryRun: boolean, maxRounds = 3): boolean {
  return marked && !dryRun && rounds < maxRounds;
}

/** 回すたびに印を消すか（回す対が STOP_PAIRS を全部含み、本番で回すとき。消した後の変更は、次の印で回る） */
export function consumesRerunMark(pairNames: readonly string[], dryRun: boolean): boolean {
  return !dryRun && STOP_PAIRS.every((p) => pairNames.includes(p));
}
