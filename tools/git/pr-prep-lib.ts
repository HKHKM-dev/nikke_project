// PR の前のリベースの決まりごと（plan/design-workflow-simplification-4.md 2 節）。git を呼ぶ部分（pr-prep.ts）と分けてテストする。
import { isGenerated } from '../../packages/core/scripts/generated-paths.ts';
import { parseSource } from '../code/import-cycles.ts';
import { functionComplexities, isTestFile, type FunctionComplexity } from '../code/survey-lib.ts';
import { idsInPaths, nextId } from '../../packages/core/src/records/drafts.ts';
import { ID_DIGITS, ID_RECORD_DIRS } from '../../packages/core/src/records/ids.ts';
import {
  backlogNameOfPath,
  backlogNumber,
  isIssueSection,
  type BacklogFile,
} from '../../packages/core/src/records/backlog.ts';

/** ファイルを生成物とほかに分ける */
export function splitGenerated(
  paths: readonly string[],
  generated: readonly string[],
): { generated: string[]; other: string[] } {
  const out: { generated: string[]; other: string[] } = { generated: [], other: [] };
  for (const p of paths) (isGenerated(p, generated) ? out.generated : out.other).push(p);
  return out;
}

/**
 * git rebase origin/main の後の様子。0 以外で終わってもリベースの途中なら衝突で止まっただけ（続きはループで解く）。途中でもなければ、
 * リベースは始まらなかった（追跡していないファイルが main のファイルと重なったなど）ので、取り込まずに先へ進んではいけない
 */
export function rebaseOutcome(status: number, rebasing: boolean): 'clean' | 'conflicted' | 'notStarted' {
  if (status === 0) return 'clean';
  return rebasing ? 'conflicted' : 'notStarted';
}

/** リベースを続けるのに使う git の操作（本物は git-rebase.ts の gitRebaseIo） */
export type RebaseIo = {
  rebasing: () => boolean;
  /** 衝突しているファイル */
  conflicted: () => string[];
  /** 衝突したファイルを main の版にして git add する */
  takeMain: (paths: readonly string[]) => void;
  /** 衝突したファイルを、両方が足した行を両方残して直し（mergeAppends）、直せたものを git add して返す */
  keepBothAppends: (paths: readonly string[]) => string[];
  /** git rebase --continue・--skip（エディタを開かない）。終了コード */
  rebase: (step: '--continue' | '--skip') => number;
  /** index に変更が無い（git diff --cached --quiet が 0） */
  nothingStaged: () => boolean;
};

/**
 * 両方が行を足しただけの衝突を直してよいファイル。設計書（並行の PR が「経過」の末尾に 1 行ずつ足す）・状態の目録（states.ts。
 * スキル定義の PR が状態を足す）・手引きと言い回しの表（plan/*-guide.md・plan/skill-phrases.md。表に行を足す）。両方残して壊れたら、PR の前の pr:prep の確かめと CI が
 * 見つける（フックの取り込みは確かめずにトピックブランチへ push する）
 * （plan/design-workflow-simplification-14.md 5 節・-15.md 8 節・-16.md 1 節）
 */
export const isAppendMergeable = (path: string): boolean =>
  /^plan\/(?:design-[^/]+|[^/]+-guide|skill-phrases)\.md$/.test(path) || path === 'packages/core/src/skills/states.ts';

/**
 * diff3 の形の衝突の印（git checkout --conflict=diff3）のあるファイルの中身で、どの衝突も基の側が空（両方が同じ所に行を足しただけ）
 * なら、main の行（ours）・ブランチの行（theirs）の順に両方残した中身を返す。ほかの衝突が 1 つでもあれば null
 */
export function mergeAppends(text: string): string | null {
  const out: string[] = [];
  let part: 'none' | 'ours' | 'base' | 'theirs' = 'none';
  let ours: string[] = [];
  let theirs: string[] = [];
  let baseEmpty = true;
  let found = false;
  for (const line of text.split('\n')) {
    if (part === 'none' && line.startsWith('<<<<<<<')) {
      part = 'ours';
      ours = [];
      theirs = [];
      baseEmpty = true;
      found = true;
    } else if (part === 'ours' && line.startsWith('|||||||')) part = 'base';
    else if (part === 'ours' && line.startsWith('======='))
      return null; // diff3 の形でない
    else if (part === 'base' && line.startsWith('=======')) part = 'theirs';
    else if (part === 'theirs' && line.startsWith('>>>>>>>')) {
      if (!baseEmpty) return null;
      out.push(...ours, ...theirs);
      part = 'none';
    } else if (part === 'ours') ours.push(line);
    else if (part === 'base') baseEmpty = false;
    else if (part === 'theirs') theirs.push(line);
    else out.push(line);
  }
  return found && part === 'none' ? out.join('\n') : null;
}

/**
 * リベースの途中（衝突で止まった）なら、生成物の衝突を main の版で解いて最後まで続ける（生成物だけのコミットは main の版を取ると空に
 * なるので飛ばす）。設計書などの、両方が行を足しただけの衝突は両方残す（isAppendMergeable・mergeAppends）。ほかのファイルが衝突したら、
 * そこで止めて conflict を返す（リベースの途中のまま）
 */
export function finishRebase(
  io: RebaseIo,
  generatedPaths: readonly string[],
): { kind: 'done' } | { kind: 'conflict'; files: string[] } | { kind: 'error'; message: string } {
  while (io.rebasing()) {
    const { generated, other: hand } = splitGenerated(io.conflicted(), generatedPaths);
    const mergeable = hand.filter(isAppendMergeable);
    const merged = new Set(mergeable.length > 0 ? io.keepBothAppends(mergeable) : []);
    const other = hand.filter((p) => !merged.has(p));
    if (other.length > 0) return { kind: 'conflict', files: other };
    if (generated.length > 0) io.takeMain(generated);
    if (io.rebase('--continue') === 0 || !io.rebasing()) continue;
    // 次のコミットが衝突したなら、次の回で解く
    if (io.conflicted().length > 0) continue;
    if (!io.nothingStaged())
      return { kind: 'error', message: 'git rebase --continue が衝突のほかの理由で落ちた（リベースの途中のまま）' };
    if (io.rebase('--skip') !== 0 && io.rebasing() && io.conflicted().length === 0)
      return { kind: 'error', message: 'git rebase --skip が落ちた（リベースの途中のまま）' };
  }
  return { kind: 'done' };
}

export type Collision = { id: string; suggestion?: string };

/**
 * ブランチで足した検証記録・結論・録画の ID と課題の番号（records/backlog/2-NN.json）のうち、main も足したもの。suggestion は振り直しの
 * 番号の案（V・C と課題の番号だけ。課題は同じ節の最大の次。taken はほかのブランチが使った ID も含めた、避ける ID）
 */
export function collisions(
  branchAdded: readonly string[],
  mainFiles: readonly string[],
  taken: readonly string[],
): Collision[] {
  const own = [...idsInPaths(branchAdded.join('\n')), ...recordingIds(branchAdded), ...backlogIds(branchAdded)];
  const main = new Set([...idsInPaths(mainFiles.join('\n')), ...recordingIds(mainFiles), ...backlogIds(mainFiles)]);
  const avoid = [...main, ...own, ...taken];
  const out: Collision[] = [];
  for (const id of own) {
    if (!main.has(id)) continue;
    const prefix = id.slice(0, 1);
    const b = backlogNumber(id);
    const suggestion =
      prefix === 'V' || prefix === 'C'
        ? nextId(prefix, avoid)
        : b !== undefined
          ? nextBacklogId(b.section, avoid)
          : undefined;
    if (suggestion !== undefined) avoid.push(suggestion);
    out.push(suggestion === undefined ? { id } : { id, suggestion });
  }
  return out;
}

/**
 * ブランチ（origin/main...HEAD）で足した ID のうち main も足したもの（collisions）と、main の記録のファイルの一覧。gitPaths は git を
 * 引数で呼んでパスの一覧を返すもの。taken はほかのブランチが使った ID（振り直しの案で避ける）
 */
export function branchCollisions(
  gitPaths: (args: readonly string[]) => string[],
  taken: readonly string[],
): { found: Collision[]; mainFiles: string[] } {
  const added = gitPaths(['diff', '--name-only', '--diff-filter=AR', 'origin/main...HEAD', '--', 'records']);
  const mainFiles = gitPaths(['ls-tree', '-r', '--name-only', 'origin/main', '--', ...ID_RECORD_DIRS]);
  return { found: collisions(added, mainFiles, taken), mainFiles };
}

/**
 * ブランチの途中の commit で足し、HEAD には無く、main にはあるパス（振り直す前の番号のファイルなど）。リベースは足した commit を
 * 当て直すので、main の同じパスのファイルと衝突する（add/add。plan/design-auto-conflict-fix.md 8 節）。gitPaths は branchCollisions と同じ
 */
export function branchStaleAdds(gitPaths: (args: readonly string[]) => string[]): string[] {
  const added = new Set(
    gitPaths(['log', '--format=', '--name-only', '--no-renames', '--diff-filter=A', 'origin/main..HEAD']),
  );
  if (added.size === 0) return [];
  return gitPaths(['diff', '--name-only', '--no-renames', '--diff-filter=A', 'HEAD', 'origin/main']).filter((p) =>
    added.has(p),
  );
}

/**
 * ブランチ（main との分かれ目から HEAD まで）を、index に入れた変更も含めて 1 つの commit にまとめる（作業ツリーは add しない。
 * 追跡していないファイルを入れないため）。メッセージは題名・まとめたわけと、元の commit のメッセージ（帰属の行を含む。rewrite で
 * 書き換えられる）。差分が無くなっても commit を作る（commit が落ちてブランチが分かれ目に残らないように）。git は引数で git を呼んで
 * 標準出力（前後の空白を除く）を返すもの。pr:prep と、自動マージを待つ PR の衝突の直し（auto-rebase.ts）が使う
 */
export function squashBranch(
  git: (args: readonly string[]) => string,
  title: string,
  why: string,
  rewrite: (text: string) => string = (t) => t,
): void {
  const base = git(['merge-base', 'origin/main', 'HEAD']);
  const messages = rewrite(git(['log', '--format=%B', `${base}..HEAD`]));
  git(['reset', '--quiet', '--soft', base]);
  git(['commit', '--quiet', '--allow-empty', '-m', `${title}\n\n${why}\n\n${messages}`]);
}

/** 自動マージを待つ PR の衝突を直す GitHub Actions（tools/git/auto-rebase.ts）が commit に使う身元 */
export const AUTO_REBASE_COMMITTER = { name: 'nikke-auto-rebase', email: 'auto-rebase@nikke-project.invalid' };

/** auto-rebase.ts が子の pr:prep に渡す環境変数（1 なら fixedByAutoRebase の確かめを省く。古い pr:prep でも落ちないよう、引数でなく環境変数） */
export const AUTO_REBASE_ENV = 'NIKKE_AUTO_REBASE';

/**
 * origin のブランチを、自動マージを待つ PR の衝突を直す Actions が書き換えたか（plan/design-auto-conflict-fix.md 4 節の 3）。
 * 手元に入っていない（originInHead が false）origin の先頭の commit の committer が Actions の身元なら true。このまま
 * --force-with-lease で push すると、fetch で進んだ追跡先を期待値にして Actions の直しを上書きする
 */
export function fixedByAutoRebase(originInHead: boolean, originCommitterEmail: string | undefined): boolean {
  return !originInHead && originCommitterEmail === AUTO_REBASE_COMMITTER.email;
}

/**
 * 手で直した生成物の行（plan/design-backlog-files.md 2.11 節）: ブランチで足した行のうち、作り直した版に無いもの。
 * 空の行は見ない
 */
export function handEditedLines(addedLines: readonly string[], generated: string): string[] {
  const lines = new Set(generated.split('\n'));
  return addedLines.filter((l) => l.trim() !== '' && !lines.has(l));
}

/**
 * 手で消した生成物の行: ブランチで消した行のうち、作り直した版にまだあり（元のデータに残っている）、ブランチの版（branch）に無いもの
 * （動かしただけの行は除く）。空の行は見ない
 */
export function handRemovedLines(removedLines: readonly string[], generated: string, branch: string): string[] {
  const lines = new Set(generated.split('\n'));
  const kept = new Set(branch.split('\n'));
  return removedLines.filter((l) => l.trim() !== '' && lines.has(l) && !kept.has(l));
}

/** 出す行を 80 字で切る */
export function short(line: string): string {
  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

/** 課題の節の次の番号（avoid の中の同じ節の最大の次） */
function nextBacklogId(section: string, avoid: readonly string[]): string {
  const used = avoid.flatMap((id) => {
    const b = backlogNumber(id);
    return b?.section === section ? [b.n] : [];
  });
  return `${section}-${Math.max(0, ...used) + 1}`;
}

/** records/backlog/<番号>.json の番号（2-NN。名前の課題は重ならないので除く） */
function backlogIds(paths: readonly string[]): string[] {
  return paths.flatMap((p) => {
    const name = backlogNameOfPath(p);
    return name !== undefined && backlogNumber(name) !== undefined ? [name] : [];
  });
}

/** records/recordings/<id>.json の id（README などは除く） */
function recordingIds(paths: readonly string[]): string[] {
  return paths
    .map((p) => /^records\/recordings\/(\d{3,})\.json$/.exec(p.trim())?.[1])
    .filter((x): x is string => x !== undefined);
}

/** git diff -U0 の出力から、ファイルごとに足した（変えた）行の番号（ブランチの版の 1 始まり） */
export function addedLines(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  let lines: Set<number> | undefined;
  for (const l of diff.split('\n')) {
    const file = /^\+\+\+ b\/(.+)$/.exec(l)?.[1];
    if (file !== undefined) {
      lines = new Set();
      out.set(file, lines);
      continue;
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (hunk === null || lines === undefined) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let n = start; n < start + count; n++) lines.add(n);
  }
  return out;
}

/**
 * git diff -U0 の出力から、ファイルごとに消した（変えた）行の文（main の版のパスで引く）。ファイルの頭（--- a/…）は、次の
 * diff --git までの最初の @@ の前にだけあるので、「--」で始まる行を消したものと取り違えない
 */
export function removedLines(diff: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let lines: string[] | undefined;
  let inHunk = false;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) {
      lines = undefined;
      inHunk = false;
      continue;
    }
    if (l.startsWith('@@ ')) {
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      const file = /^--- a\/(.+)$/.exec(l)?.[1];
      if (file !== undefined) {
        lines = [];
        out.set(file, lines);
      }
      continue;
    }
    if (l.startsWith('-')) lines?.push(l.slice(1));
  }
  return out;
}

/** 進み具合の書き写しを見るファイル（git の pathspec） */
export const PROGRESS_PATHS = ['plan/design-*.md'];

/** 進み具合の書き写しの印（検証記録・結論の ID か「PR N を実装」） */
const PROGRESS = new RegExp(`(?<![A-Za-z0-9_-])[CV]-${ID_DIGITS}(?![0-9A-Za-z_-])|PR ?\\d+ ?(?:を|は)?(?:実装|出し)`);

/**
 * 進み具合を書き写した行（AGENTS.md「文書の書き方」: 進み具合は、その仕事の設計書の経過にだけ書く）。見るのは段の一覧の経過と、
 * 設計書の冒頭の「状態」の行で、ブランチで足した行のうち検証記録・結論の ID か「PR N を実装」を含むもの（8 節の課題は
 * backlogProgressCopy）
 */
export function progressCopies(path: string, text: string, added: ReadonlySet<number>): string[] {
  // 節は題名で見る（番号は節を消すと変わる）
  const watch: (line: string, heading: string) => boolean =
    path === 'plan/design-skill-stages.md'
      ? (line, heading) => line.startsWith('- 状態:') || heading === '## 経過'
      : (line) => line.startsWith('- 状態:');
  const out: string[] = [];
  let heading = '';
  text.split('\n').forEach((line, i) => {
    if (line.startsWith('## ')) heading = line;
    if (added.has(i + 1) && PROGRESS.test(line) && watch(line, heading)) out.push(`${path}:${i + 1}: ${short(line)}`);
  });
  return out;
}

/**
 * 8 節（8.2 節を含む）の課題のファイルに書き写した進み具合（plan/design-backlog-files.md 2.8 節）: ブランチの版の text が検証記録・
 * 結論の ID か「PR N を実装」を含み、main の版（無ければ undefined）と違うもの
 */
export function backlogProgressCopy(
  path: string,
  branch: BacklogFile,
  main: BacklogFile | undefined,
): string | undefined {
  const text = branch.text;
  if (!isIssueSection(branch.section) || text === undefined || text === main?.text || !PROGRESS.test(text))
    return undefined;
  return `${path}: ${short(text)}`;
}

/**
 * 書式と lint の結果を、変えていないファイルでも変えうる設定（これを変えたブランチは全部のファイルを見る）。prettier の設定と ignore、
 * prettier が読む .editorconfig、eslint の設定は、どの階層にあっても効くので名前の形で見る。package.json は道具の版と prettier の欄、
 * package-lock.json は道具の版
 */
const CHECK_SETTING =
  /(?:^|\/)(?:\.prettierrc(?:\.[^/]+)?|prettier\.config\.[^/]+|\.prettierignore|\.editorconfig|eslint\.config\.[^/]+|package\.json)$|^package-lock\.json$/;

export function isCheckSetting(path: string): boolean {
  return CHECK_SETTING.test(path);
}
/** eslint が見る拡張子（eslint.config.js と、typescript-eslint の recommended の files） */
const LINT_FILE = /\.(?:[cm]?[jt]s|tsx)$/;
/** これより多く変えたら全部を見る（コマンドラインの長さの上限を避ける。Windows は約 32,000 字） */
export const MAX_CHANGED_FILES = 300;

export type ChangedChecks = { full: true; reason: string } | { full: false; format: string[]; lint: string[] };

/**
 * pr:prep の書式（prettier）と lint（eslint）で見るファイル（plan/design-workflow-simplification-8.md 1 節）。main は CI を通っていて、
 * 書式と lint はファイルごとに決まる（eslint は型を使う規則を入れていない）ので、ブランチで変えた（消していない）ファイルだけを見る。
 * 設定を変えたか、変えたファイルが多すぎるときは全部を見る
 */
export function changedChecks(changed: readonly string[], exists: (path: string) => boolean): ChangedChecks {
  const config = changed.find(isCheckSetting);
  if (config !== undefined) return { full: true, reason: `${config} を変えた` };
  const format = changed.filter(exists);
  if (format.length > MAX_CHANGED_FILES) return { full: true, reason: `変えたファイルが ${format.length} 件ある` };
  return { full: false, format, lint: format.filter((p) => LINT_FILE.test(p)) };
}

/**
 * ブランチ（base...HEAD）で変えたファイルを git で読んで、changedChecks で決める。run は git を引数で呼んで標準出力を返すもの。
 * --no-renames で、名前を変えたファイルは前のパスも出す（.prettierignore や package.json の名前を変えたブランチも、isCheckSetting で
 * 全部のファイルを見る）
 */
export function branchChangedChecks(
  base: string,
  run: (args: readonly string[]) => string,
  exists: (path: string) => boolean,
): ChangedChecks {
  return changedChecks(nulPaths(run(pathListArgs(['diff', '--name-only', '--no-renames', `${base}...HEAD`]))), exists);
}

/**
 * パスの一覧を出す git のコマンド（diff --name-only・ls-tree --name-only）に -z を足す。既定の core.quotePath では ASCII でないパスが
 * "\343…" の形に包まれ、ファイルとして見つからなくなる。-z なら包まず、NUL で区切る（nulPaths で読む）
 */
export function pathListArgs(args: readonly string[]): string[] {
  const [command, ...rest] = args;
  return [command!, '-z', ...rest];
}

/** -z の出力のパス */
export function nulPaths(stdout: string): string[] {
  return stdout.split('\0').filter((p) => p !== '');
}

/** pr:prep が変えたファイルだけで見る段（npm run ci の段のうち、これを除いたものを全部回す） */
const CHANGED_ONLY_STEPS = ['format:check', 'lint'];

/**
 * npm run ci（package.json）の段のうち、書式と lint を除いたもの（npm run の名前）。ci に段を足せば pr:prep も回す。npm run <名前> か
 * npm test でない段や、書式か lint の段が無いときは止める（pr:prep が ci と違う確認になるので）
 */
export function checkSteps(ci: string | undefined): string[] {
  if (ci === undefined) throw new Error('package.json に npm run ci の段が無い（pr:prep は ci の段から確認を組む）');
  const steps = ci.split('&&').map((step) => {
    const m = /^npm (?:run (\S+)|(test))$/.exec(step.trim());
    if (m === null) throw new Error(`npm run ci の段「${step.trim()}」が npm run <名前> の形でない`);
    return (m[1] ?? m[2])!;
  });
  for (const s of CHANGED_ONLY_STEPS)
    if (!steps.includes(s)) throw new Error(`npm run ci に ${s} の段が無い（pr:prep の絞り込みを見直す）`);
  return steps.filter((s) => !CHANGED_ONLY_STEPS.includes(s));
}

/** 手書きの文書の大きさの目安（バイト。AGENTS.md「文書の書き方」）。検証記録は 30KB、ほかは 50KB */
export const DOC_SIZE_LIMIT = 50_000;
export const VERIFICATION_SIZE_LIMIT = 30_000;

/**
 * ブランチで変えた手書きの .md のうち、大きさの目安を超えたもの（plan/design-workflow-simplification-10.md 1 節）。生成物は見ない。
 * 凍結の文書はブランチで変えないので、変えたファイルだけを見れば入らない。sizeOf はファイルのバイト数（消したファイルは undefined）
 */
export function oversizedDocs(
  changed: readonly string[],
  generated: readonly string[],
  sizeOf: (path: string) => number | undefined,
): { path: string; size: number; limit: number }[] {
  return changed.flatMap((path) => {
    if (!path.endsWith('.md') || isGenerated(path, generated)) return [];
    const size = sizeOf(path);
    const limit = /^records\/verifications\/V-[^/]+\.md$/.test(path) ? VERIFICATION_SIZE_LIMIT : DOC_SIZE_LIMIT;
    return size !== undefined && size > limit ? [{ path, size, limit }] : [];
  });
}

/** 撮影と読み取りの手引き（索引）と、その 1 項目の長さの目安（バイト。「1〜2 行の要約と ID」の近似） */
export const CAPTURE_GUIDE = 'plan/captures/guide.md';
export const GUIDE_ITEM_LIMIT = 600;

/**
 * 索引の本文（最初の "## " の見出しより後）の項目（行頭の "- "）のうち、ブランチで足した（変えた）行（added。1 始まりの行の番号）で
 * 目安を超えるもの（plan/design-workflow-simplification-11.md 2 節）。前からある長い項目は出さない
 */
export function longNewGuideItems(text: string, added: ReadonlySet<number>): string[] {
  const out: string[] = [];
  let body = false;
  // 改行は CRLF でも数えない（Windows の autocrlf のチェックアウト）
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.startsWith('## ')) body = true;
    const size = Buffer.byteLength(line);
    if (body && added.has(i + 1) && line.startsWith('- ') && size > GUIDE_ITEM_LIMIT)
      out.push(`${CAPTURE_GUIDE}:${i + 1}: ${short(line)}（${size} バイト）`);
  });
  return out;
}

/**
 * ブランチ（base...HEAD）で足した・変えた guide.md の行を git で読んで、longNewGuideItems で決める。run は git を引数で呼んで標準出力を
 * 返すもの、read は作業ツリーのファイルの中身。ブランチが guide.md を変えていない・消したなら出さない
 */
export function branchLongGuideItems(
  base: string,
  run: (args: readonly string[]) => string,
  read: (path: string) => string,
): string[] {
  const added = addedLines(run(['diff', '-U0', `${base}...HEAD`, '--', CAPTURE_GUIDE])).get(CAPTURE_GUIDE);
  return added === undefined ? [] : longNewGuideItems(read(CAPTURE_GUIDE), added);
}

/**
 * ブランチ（base...HEAD）で足した・変えた・名前を変えたファイルを git で読んで、oversizedDocs で決める。run は git を引数で呼んで標準出力を
 * 返すもの。名前を変えた文書は新しいパスで見る（消したファイルは入れない）
 */
export function branchOversizedDocs(
  base: string,
  run: (args: readonly string[]) => string,
  generated: readonly string[],
  sizeOf: (path: string) => number | undefined,
): { path: string; size: number; limit: number }[] {
  const changed = nulPaths(run(pathListArgs(['diff', '--name-only', '--diff-filter=AMR', `${base}...HEAD`])));
  return oversizedDocs(changed, generated, sizeOf);
}

/** 分岐の多さ（循環的複雑度）の目安と、目安を超えた関数が 1 つのブランチで増えたら知らせる幅（plan/design-complexity-notice.md 3.3・3.4 節） */
export const COMPLEXITY_LIMIT = 40;
export const COMPLEXITY_JUMP = 5;

/** 知らせる関数（before は基点の複雑度。基点に対応する関数が無ければ undefined） */
export type ComplexityNotice = { file: string; name: string; line: number; before: number | undefined; after: number };

/** 関数の対応の鍵（名前と、同じファイルで同じ名前の関数の中の順。plan/design-complexity-notice.md 3.2 節） */
function complexityKeys(fns: readonly FunctionComplexity[]): [string, FunctionComplexity][] {
  const seen = new Map<string, number>();
  return fns.map((fn) => {
    const index = seen.get(fn.name) ?? 0;
    seen.set(fn.name, index + 1);
    return [`${fn.name}\0${index}`, fn];
  });
}

/**
 * 1 つのファイルの基点（before）と HEAD（after）の関数のうち、目安を新しく超えたもの（基点で目安以下か、基点に無い）と、基点で超えていて
 * COMPLEXITY_JUMP 以上増えたもの（plan/design-complexity-notice.md 3.3 節）
 */
export function complexityNotices(
  before: readonly FunctionComplexity[],
  after: readonly FunctionComplexity[],
): ComplexityNotice[] {
  const base = new Map(complexityKeys(before).map(([key, fn]) => [key, fn.complexity]));
  return complexityKeys(after).flatMap(([key, fn]) => {
    const was = base.get(key);
    if (fn.complexity <= COMPLEXITY_LIMIT) return [];
    if (was !== undefined && was > COMPLEXITY_LIMIT && fn.complexity - was < COMPLEXITY_JUMP) return [];
    return [{ file: fn.file, name: fn.name, line: fn.line, before: was, after: fn.complexity }];
  });
}

/** 分岐の多さを見るファイル（code:survey と同じ packages・apps・tools の .ts・.tsx。.d.ts とテストを除く） */
export const isComplexityTarget = (path: string): boolean =>
  /^(packages|apps|tools)\/.+\.tsx?$/.test(path) && !path.endsWith('.d.ts') && !isTestFile(path);

/**
 * ブランチ（base...HEAD）で足した・変えた・名前を変えたファイルを、マージの基点と HEAD で数えて complexityNotices で決める。run は git を
 * 引数で呼んで標準出力を返すもの。名前を変えたファイルは基点の古いパスと比べる
 */
export function branchComplexityNotices(base: string, run: (args: readonly string[]) => string): ComplexityNotice[] {
  const fields = nulPaths(run(['diff', '-z', '--name-status', '-M', '--diff-filter=AMR', `${base}...HEAD`]));
  const changed: { from: string | undefined; to: string }[] = [];
  // -z の --name-status は「状態 NUL パス」、名前の変更は「R<似ている度> NUL 古いパス NUL 新しいパス」
  for (let i = 0; i < fields.length;) {
    const status = fields[i]!;
    if (status.startsWith('R')) {
      changed.push({ from: fields[i + 1], to: fields[i + 2]! });
      i += 3;
    } else {
      changed.push({ from: status === 'A' ? undefined : fields[i + 1], to: fields[i + 1]! });
      i += 2;
    }
  }
  const targets = changed.filter(({ to }) => isComplexityTarget(to));
  if (targets.length === 0) return [];
  const mergeBase = run(['merge-base', base, 'HEAD']).trim();
  const count = (rev: string, path: string, file: string) =>
    functionComplexities(file, parseSource(path, run(['show', `${rev}:${path}`])));
  return targets.flatMap(({ from, to }) =>
    complexityNotices(from === undefined ? [] : count(mergeBase, from, to), count('HEAD', to, to)),
  );
}
