// PR の前に main を取り込み、生成物を作り直して CI と同じ確認を回す（plan/design-workflow-simplification-4.md 2 節。AGENTS.md「コミット手順」）。
// 生成物は PR に入れない（main の版に戻して push する。マージの後に GitHub の CI が main で作り直して commit する。plan/design-pr-conflicts.md 3.1 節）。
//   npm run pr:prep [-- --push] [--no-ci] [--allow-progress] [--skip-review]
// 1. 作業中の変更が無いこと（生成物だけの変更は HEAD の版へ戻して進む）と、main の上でないことを確かめ、git fetch origin。
//    origin の同じ名前のブランチを、自動マージを待つ PR の衝突を直す Actions が直していたら止める（plan/design-auto-conflict-fix.md）。
//    Claude Code から回したときは、コードを 10 行を超えて変えたブランチに見直しの印（review-flow.ts が付ける）が無ければ止める
//    （--skip-review で通す。plan/design-review-steps.md 6.3 節）。
// 2. ブランチで足した検証記録・結論・録画の ID が main と重なっていたら、リベースの前に止めて records:renumber のコマンドを出す。
//    課題のファイルで足した 2 節の番号（records/backlog/2-NN.json）が main と重なっていたら、止めて空いた番号を出す。
//    8 節・8.2 節の課題のファイル（records/backlog/）・段の一覧の経過・設計書の「状態」の行に進み具合を書き写していたら、止めて行を
//    出す（--allow-progress で通す。plan/design-workflow-simplification-6.md 2 節・plan/design-backlog-files.md 2.8 節）。
//    plan/backlog.md（生成物）を手で直していたら（足した行も消した行も）、止めて行を出す（直しは生成物を main の版に戻すと消えるので。
//    同 2.11 節）。
// 3. ブランチの途中の commit で足して HEAD には無いファイル（振り直す前の番号のファイルなど）が main にあれば、ブランチを 1 つの commit に
//    まとめる（足した commit を当て直すと main のファイルと衝突するので。題名は最初の commit のもの。plan/design-auto-conflict-fix.md 8 節）。
//    git rebase origin/main。衝突したファイルが全部生成物（records-data.ts の GENERATED_PATHS）なら main の版を取って続ける。
//    設計書（plan/design-*.md）・手引き（plan/*-guide.md）・状態の目録（packages/core/src/skills/states.ts）の、両方が同じ所に行を
//    足しただけの衝突は、main の行・ブランチの行の順に両方残して続ける（plan/design-workflow-simplification-14.md 5 節・-15.md 8 節）。
//    生成物でないファイルが 1 つでもあれば、そこで止めてファイルを出す（人が直して git add し、もう一度 npm run pr:prep を回すと続きから）。
// 4. 生成物を 1 回だけ作り直す（records:minimal。感度は変わった組だけ計算し直し、records:check も回る）。作り直しで生成物でない
//    ファイル（開いている検証記録の予測との比べの表・手で書いた records/ の JSON の整形）が変わったら、「records:check の書き換え」の
//    commit を足す。バッジを元（apps/web/badges-src）から書き出し（npm run badges:build）、書き出しが変わったら「バッジの書き出し」の
//    commit を足す。
// 5. CI と同じ確認（--no-ci で省く）。書式（prettier）と lint（eslint）は、ブランチで変えたファイルだけを見る（全部は GitHub の CI が
//    見る。設定を変えたブランチは全部。plan/design-workflow-simplification-8.md 1 節）。npm run ci のほかの段（型・テスト・ビルド）は
//    全部。確認は作り直した生成物の上で回す（GitHub の CI も作り直してから回す）。
// 6. 生成物を main の版に戻し、ブランチが変えていたら「生成物を main の版に戻す」の commit を足す（スカッシュマージなので、途中の
//    コミットの生成物は合っていなくてよい）。作業ツリーの生成物も main の版になる。
//    --push なら git push --force-with-lease -u origin HEAD。
// 7. push の前に、ブランチで変えた手書きの .md が大きさの目安（50KB。検証記録は 30KB）を超えていたら知らせる（止めない。
//    plan/design-workflow-simplification-10.md 1 節）。撮影と読み取りの手引き（plan/captures/guide.md と plan/captures/guide/）で足すか変えた項目が 600 バイトを
//    超えていたら知らせる（止めない。plan/design-workflow-simplification-11.md 2 節）。ブランチで変えた .ts・.tsx（テストを除く）の関数の
//    分岐の多さが目安（40）を新しく超えたか、超えていて 5 以上増えたら知らせる（止めない。plan/design-complexity-notice.md 3 節）。
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  BACKLOG_PATH,
  GENERATED_PATHS,
  ROOT,
  idsInBranches,
  renderBacklogOfData,
} from '../../packages/core/scripts/records-data.ts';
import {
  backlogNameOfPath,
  backlogNumber,
  withoutTierCell,
  type BacklogFile,
} from '../../packages/core/src/records/backlog.ts';
import {
  addedLines,
  backlogProgressCopy,
  branchChangedChecks,
  branchOversizedDocs,
  GUIDE_ITEM_LIMIT,
  branchLongGuideItems,
  handEditedLines,
  handRemovedLines,
  checkSteps,
  branchCollisions,
  branchStaleAdds,
  squashBranch,
  fixedByAutoRebase,
  AUTO_REBASE_ENV,
  finishRebase,
  needsReview,
  nulPaths,
  pathListArgs,
  PROGRESS_PATHS,
  progressCopies,
  REVIEW_LINE_LIMIT,
  removedLines,
  short,
  splitGenerated,
} from './pr-prep-lib.ts';
import { branchComplexityNotices, COMPLEXITY_JUMP, COMPLEXITY_LIMIT } from './complexity-notice.ts';
import { gitRebaseIo, isRebasing, startRebase } from './git-rebase.ts';
import { holdPrPrepLock, readText } from './pr-prep-lock.ts';
import { FLOW_FILE, isReviewed, parseFlowState } from './review-flow-lib.ts';
import { cliArgs } from '../../packages/core/scripts/cli.ts';
import { resetGeneratedTo, restoreGenerated } from '../../packages/core/scripts/generated.ts';

const { values } = cliArgs(import.meta.url, {
  options: {
    push: { type: 'boolean', default: false },
    'no-ci': { type: 'boolean', default: false },
    'allow-progress': { type: 'boolean', default: false },
    'skip-review': { type: 'boolean', default: false },
  },
});

/** 成功したら標準出力。失敗したら投げる */
function gitRaw(args: readonly string[]): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** 成功したら標準出力（前後の空白を除く）。失敗したら投げる */
function git(args: readonly string[]): string {
  return gitRaw(args).trim();
}

/** パスの一覧（-z で読む。ASCII でないパスも、そのままの形で） */
function gitPaths(args: readonly string[]): string[] {
  return nulPaths(gitRaw(pathListArgs(args)));
}

/** 失敗しても投げない git（終了コードを返す） */
function tryGit(args: readonly string[], env?: NodeJS.ProcessEnv): number {
  return spawnSync('git', args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1;
}

function npm(script: string): void {
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', script], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) fail(`npm run ${script} が落ちた`);
}

/** node_modules の道具を、package.json の bin から node で回す（npx を通さない。Windows でも同じ。eslint は bin を exports に出していない） */
function bin(pkg: string, args: readonly string[]): void {
  const manifest = createRequire(import.meta.url).resolve(`${pkg}/package.json`);
  const field = (JSON.parse(readFileSync(manifest, 'utf8')) as { bin: string | Record<string, string> }).bin;
  const entry = join(dirname(manifest), typeof field === 'string' ? field : field[pkg]!);
  const r = spawnSync(process.execPath, [entry, ...args], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) fail(`${pkg} が落ちた`);
}

function fail(message: string): never {
  console.error(`pr:prep: ${message}`);
  process.exit(1);
}

const gitDir = git(['rev-parse', '--absolute-git-dir']);
const rebasing = () => isRebasing(gitDir);
holdPrPrepLock(gitDir);

const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);

if (!rebasing()) {
  if (branch === 'main' || branch === 'HEAD') fail('トピックブランチで回す（main の上か、ブランチが無い）');
  // 生成物だけの変更は PR に入れないので、HEAD の版へ戻して進む（plan/design-workflow-simplification-15.md 4 節）
  const dirty = splitGenerated(gitPaths(['diff', '--name-only', 'HEAD']), GENERATED_PATHS);
  if (dirty.other.length > 0) fail(`作業中の変更がある。commit してから回す: ${dirty.other.join('・')}`);
  if (!restoreGenerated()) fail('作業中の生成物の変更を HEAD の版に戻せなかった');
  if (tryGit(['fetch', '--quiet', 'origin']) !== 0) fail('git fetch origin が落ちた');
  const upstream = `origin/${branch}`;
  // Actions の中（auto-rebase.ts）は自分の直しの上に直すので見ない
  if (
    process.env[AUTO_REBASE_ENV] !== '1' &&
    spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/remotes/${upstream}`], { cwd: ROOT }).status === 0
  ) {
    const inHead = tryGit(['merge-base', '--is-ancestor', upstream, 'HEAD']) === 0;
    if (fixedByAutoRebase(inHead, git(['log', '-1', '--format=%ce', upstream])))
      fail(
        `${upstream} は、自動マージを待つ PR の衝突を直す Actions が直して push した（plan/design-auto-conflict-fix.md）。手元の変更が push 済みなら git reset --hard ${upstream} で取ってから回し直す（push していない commit があれば、取った上に cherry-pick する）`,
      );
  }

  if (
    !values['skip-review'] &&
    needsReview('origin/main', gitRaw, process.env) &&
    !isReviewed(parseFlowState(readText(join(gitDir, FLOW_FILE)) ?? ''), { branch, now: Date.now() })
  )
    fail(
      `コードを ${REVIEW_LINE_LIMIT} 行を超えて変えたのに、このブランチの見直しの印が無い（6 時間より古い印は数えない）。plan/pr-guide.md「見直し」のとおり、エージェント 1 本に /ponytail-review branch を回させ、指摘を確かめて直してから回し直す。見直しが要らないか、済んでいるのに印が無いなら --skip-review を付け、理由を PR の本文に書く`,
    );

  const { found, mainFiles } = branchCollisions(gitPaths, idsInBranches().ids);
  if (found.length > 0) {
    console.error(
      'ブランチで足した番号が main と重なっている。振り直して commit してから、もう一度回す（振り直す前の番号のファイルを足した commit は、もう一度回したときに、リベースの前にブランチを 1 つの commit にまとめて消す）:',
    );
    for (const c of found)
      console.error(
        backlogNumber(c.id) === undefined
          ? `  npm run records:renumber -- ${c.id} ${c.suggestion ?? '<空いている録画の番号>'}`
          : // 課題の番号は文の中の目印が無いので道具では振り直さない（plan/design-backlog-files.md 2.2 節）
            `  git mv records/backlog/${c.id}.json records/backlog/${c.suggestion}.json（自分のブランチの中の参照の「${c.id}」も直す）`,
      );
    process.exit(1);
  }

  const backlogPath = BACKLOG_PATH.slice(ROOT.length);
  const backlogDiff = git(['diff', '-U0', 'origin/main...HEAD', '--', backlogPath]);
  const editedLines = addedLines(backlogDiff).get(backlogPath) ?? new Set<number>();
  const removed = removedLines(backlogDiff).get(backlogPath) ?? [];
  if (editedLines.size > 0 || removed.length > 0) {
    // 作業中の変更が無いことは確かめたので、作業ツリーのファイルがブランチの版
    // 段の列は作り直しのたびに変わりうる（優先度。plan/design-priority.md 4.5 節）ので、除いた行どうしで比べる
    const strip = (t: string) => t.split('\n').map(withoutTierCell).join('\n');
    const branchText = strip(readFileSync(BACKLOG_PATH, 'utf8'));
    const text = branchText.split('\n');
    const generated = strip(renderBacklogOfData());
    const edited = handEditedLines(
      [...editedLines].map((n) => text[n - 1] ?? ''),
      generated,
    );
    const dropped = handRemovedLines(removed.map(withoutTierCell), generated, branchText);
    if (edited.length > 0 || dropped.length > 0) {
      // 戻す先は分かれ目の版。この検査はリベースの前に回り、差分は分かれ目から取るので、進んだ origin/main の版に戻すと、
      // main で足した・閉じた課題の行が手の直しに見えて止まり続ける
      const base = git(['merge-base', 'origin/main', 'HEAD']).slice(0, 12);
      console.error(
        `${backlogPath} は生成物で、手で直しても PR に入らない（pr:prep は main の版に戻す）。足した行（+）は課題のファイル（records/backlog/）に移し、消した行（-）はその課題のファイルを消すか直してから、git checkout ${base} -- ${backlogPath}（main から分かれた時の版）で戻して commit し、もう一度回す（作り直しを commit した後に課題のファイルを直しただけなら、戻して commit するだけでよい）:`,
      );
      for (const l of edited) console.error(`  + ${short(l)}`);
      for (const l of dropped) console.error(`  - ${short(l)}`);
      process.exit(1);
    }
  }

  if (!values['allow-progress']) {
    const diff = git(['diff', '-U0', 'origin/main...HEAD', '--', ...PROGRESS_PATHS]);
    // 作業中の変更が無いことは確かめたので、作業ツリーのファイルがブランチの版
    const copies = [...addedLines(diff)].flatMap(([path, added]) =>
      added.size === 0 ? [] : progressCopies(path, readFileSync(join(ROOT, path), 'utf8'), added),
    );
    for (const path of gitPaths([
      'diff',
      '--name-only',
      '--diff-filter=AMR',
      'origin/main...HEAD',
      '--',
      'records/backlog',
    ])) {
      if (backlogNameOfPath(path) === undefined) continue;
      const branchFile = JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as BacklogFile;
      const mainFile = mainFiles.includes(path)
        ? (JSON.parse(gitRaw(['show', `origin/main:${path}`])) as BacklogFile)
        : undefined;
      const copy = backlogProgressCopy(path, branchFile, mainFile);
      if (copy !== undefined) copies.push(copy);
    }
    if (copies.length > 0) {
      console.error(
        '進み具合を書き写した行がある（AGENTS.md「文書の書き方」の進み具合の行）。直して commit してから、もう一度回す（段の出来事などで要る行なら --allow-progress）:',
      );
      for (const c of copies) console.error(`  ${c}`);
      process.exit(1);
    }
  }

  const behind = git(['rev-list', '--count', 'HEAD..origin/main']);
  if (behind !== '0') {
    console.log(`origin/main が ${behind} 件進んでいる。リベースする`);
    const stale = branchStaleAdds(gitPaths);
    if (stale.length > 0) {
      const first = git(['log', '--reverse', '--format=%s', 'origin/main..HEAD']).split('\n')[0]!;
      squashBranch(
        git,
        first,
        `pr:prep で、main を取り込む前に 1 つにまとめた（途中の commit で足して後で消したファイルが main にあり、リベースで衝突するので: ${stale.join('・')}）`,
      );
      console.log(
        `途中の commit で足して後で消したファイルが main にあるので、ブランチを 1 つの commit にまとめた: ${stale.join('・')}（題名は最初の commit のもの。振り直す前の番号が題名にあれば、PR の題名で直す）`,
      );
    }
    const outcome = startRebase(ROOT, gitDir, true);
    if (outcome === 'clean') console.log('衝突なしで取り込んだ');
    else if (outcome === 'notStarted')
      fail(
        'git rebase origin/main が始まらなかった（追跡していないファイルが main のファイルと重なったなど。上の git の出力を見る）',
      );
  } else console.log('origin/main は取り込み済み');
}

// リベースの途中（衝突で止まったか、前の回で人が直している途中）なら、生成物の衝突を解いて続ける
const io = gitRebaseIo(ROOT, gitDir, true);
const rebased = finishRebase(
  {
    ...io,
    takeMain: (paths) => {
      console.log(`生成物の衝突は main の版を取る（終わりに作り直す）: ${paths.join('・')}`);
      io.takeMain(paths);
    },
    keepBothAppends: (paths) => {
      const merged = io.keepBothAppends(paths);
      if (merged.length > 0) console.log(`両方が行を足しただけの衝突は両方残す: ${merged.join('・')}`);
      return merged;
    },
  },
  GENERATED_PATHS,
);
if (rebased.kind === 'conflict') {
  console.error('生成物でないファイルが衝突した。直して git add し、もう一度 npm run pr:prep を回す:');
  for (const p of rebased.files) console.error(`  ${p}`);
  process.exit(1);
}
if (rebased.kind === 'error') fail(rebased.message);

console.log('生成物を作り直す（npm run records:minimal）');
npm('records:minimal');
const rewritten = splitGenerated(gitPaths(['diff', '--name-only']), GENERATED_PATHS).other;
if (rewritten.length > 0) {
  git(['add', '--', ...rewritten]);
  git(['commit', '--quiet', '-m', 'records:check の書き換え']);
  console.log(`records:check が書き換えた生成物でないファイルを commit した: ${rewritten.join('・')}`);
}

// バッジの書き出しは元（apps/web/badges-src）から決まるので、合っていなければ書き出して commit する
// （plan/design-workflow-simplification-18.md 3 節）
const BADGE_OUT = 'apps/web/src/assets/badges'; // apps/web/scripts/badges.ts の BADGE_OUT_DIR
npm('badges:build');
git(['add', '--all', '--', BADGE_OUT]);
const badgeOutputs = gitPaths(['diff', '--cached', '--name-only', '--', BADGE_OUT]);
if (badgeOutputs.length > 0) {
  git(['commit', '--quiet', '-m', 'バッジの書き出し']);
  console.log(`バッジを書き出して commit した: ${badgeOutputs.length} 件`);
}

if (!values['no-ci']) {
  const checks = branchChangedChecks('origin/main', gitRaw, (p) => existsSync(join(ROOT, p)));
  if (checks.full) {
    console.log(`書式と lint も全部のファイルで見る（${checks.reason}）`);
    npm('ci');
  } else {
    console.log(
      `書式と lint は、ブランチで変えたファイル ${checks.format.length} 件だけを見る（全部は GitHub の CI が見る）`,
    );
    if (checks.format.length > 0) bin('prettier', ['--check', '--ignore-unknown', ...checks.format]);
    if (checks.lint.length > 0) bin('eslint', ['--no-warn-ignored', ...checks.lint]);
    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    for (const script of checkSteps(manifest.scripts['ci'])) npm(script);
  }
}

resetGeneratedTo('origin/main');
if (tryGit(['diff', '--cached', '--quiet']) !== 0) {
  git(['commit', '--quiet', '-m', '生成物を main の版に戻す']);
  console.log('生成物を main の版に戻した（マージの後に CI が main で作り直す）');
}

const oversized = branchOversizedDocs('origin/main', gitRaw, GENERATED_PATHS, (p) =>
  existsSync(join(ROOT, p)) ? statSync(join(ROOT, p)).size : undefined,
);
if (oversized.length > 0) {
  console.warn(
    '大きさの目安を超えた手書きの文書がある（AGENTS.md「文書の書き方」。分けるか、書き写しや長い項目を縮める）:',
  );
  for (const o of oversized) console.warn(`  ${o.path}: ${Math.round(o.size / 1000)}KB（目安 ${o.limit / 1000}KB）`);
}
const longItems = branchLongGuideItems('origin/main', gitRaw, (p) => readFileSync(join(ROOT, p), 'utf8'));
if (longItems.length > 0) {
  console.warn(
    `撮影と読み取りの手引きに、1 項目の目安（${GUIDE_ITEM_LIMIT} バイト）を超えた項目を足すか伸ばした（索引は 1〜2 行の要約と ID。細部は指す先に置く）:`,
  );
  for (const l of longItems) console.warn(`  ${l}`);
}
const complex = branchComplexityNotices('origin/main', gitRaw);
if (complex.length > 0) {
  console.warn(
    `分岐の多さ（循環的複雑度）が目安（${COMPLEXITY_LIMIT}）を新しく超えたか、超えていて ${COMPLEXITY_JUMP} 以上増えた関数がある。その PR では分けず、そのままにするか課題に起票するかを PR の本文に 1 行で書く（plan/pr-guide.md「PR を出す」）:`,
  );
  for (const c of complex)
    console.warn(`  ${c.file}:${c.line} ${c.name}: ${c.before ?? '（main に無い）'} → ${c.after}`);
}

if (values.push) {
  if (tryGit(['push', '--force-with-lease', '-u', 'origin', 'HEAD']) !== 0) fail('push が落ちた');
} else console.log('通った。push は git push --force-with-lease -u origin HEAD（か npm run pr:prep -- --push）');
