// マージ済みの PR の後片付け。Claude Code のフック（.claude/settings.json の SessionStart・UserPromptSubmit・Stop）から呼ぶ。
//   node tools/git/sync-after-merge.ts [--prune-branches] [--wait-merge] [--catch-up <SessionStart|UserPromptSubmit>]
//     --prune-branches は SessionStart だけ、--wait-merge は Stop だけ、--catch-up は SessionStart と UserPromptSubmit で付ける
//
// スカッシュマージでは、ブランチのコミットと main 上のコミットが別物になるので、放っておくと差分の表示に
// マージ済みの変更が残る。そこで次の 2 つ（--prune-branches なら 3 つ）を行う。
//   1. メインのチェックアウトが main なら、origin/main へ早送りする。作業中の変更（追跡していないファイルを含む）が、中身が全部
//      origin/main と同じ（メインのチェックアウトで編集したものを PR でマージした）なら、それを index に入れてから早送りする
//      （中身は origin/main にあるので失うものは無い）。origin/main と違う変更や、stage した版が作業ツリーと違うパスがあれば
//      早送りしない。失敗したら index を入れる前に戻す（sync-after-merge-lib.ts の fastForward）
//   2. いまのブランチの PR がマージ済みで（リモートのブランチは自動で消える）、PR の最後のコミットが HEAD と同じで、
//      作業中の変更が無ければ、ブランチを origin/main に揃え、見直しの印（review-flow.ts）を消す（中身はマージ済みなので失うものは無い）。origin/main にあって中身の
//      違う、追跡していないファイルがあれば、揃えると上書きされるので揃えずに知らせる（同じ中身なら失うものは無い。mergedEdits）
//   3. デスクトップ（CLAUDE_CODE_REMOTE でない）で、origin のエージェントのブランチ（agent-branches.ts）のうち、最後のコミットと手元が今の先端を
//      見た時刻（リモートの追跡ブランチの reflog）の両方から 1 日以上たち、開いている PR の head でも base でもなく、main に
//      合わせても木が変わらない（中身が全部 main に入っている）ものを、判定した先端へのリースを付けて origin から消す
//      （PR を出さずに作業を移したブランチや、main に揃えて push したブランチが残るため。
//      plan/design-workflow-simplification-10.md 2 節）。クラウドでは削除が安全確認で止まるので行わない。PR の一覧が取れなければ
//      消さない
//   4. --catch-up なら、fetch できたときに catch-up.ts でトピックブランチを origin/main へ取り込む（plan/design-workflow-simplification-13.md 2 節）
// どれも条件に合わなければ何もしない。ただし 1 の main が origin/main より遅れたまま早送りできないとき
// （origin/main と違う作業中の変更がある・早送りに失敗した）は、黙っていると気づかれないので知らせる。早送りは Windows で途中で
// 失敗すると、作業ツリーのファイルだけが書き換わり HEAD と index が残ることがある（2026-09-28、#54 の早送り）。
// 失敗してもフックを止めない（常に終了コード 0）。
//
// --wait-merge: 応答の終わりには、自動マージを予約した PR はたいてい CI を待っていてまだマージされていない。そこで、いまの
// ブランチの PR が shouldWaitMerge に合えば、マージと main の CI（生成物の commit）の終わりを待って 1・2 を行う裏の処理
// （--wait-pr <番号>）を、切り離して起こす（次の発言を待たずに揃えるため。plan/design-sync-wait-merge.md）。同じ PR を待つ
// 裏の処理が動いていれば起こさない。裏の処理の結果は知らせられない（次のフックは、もう揃っているので何も言わない）。
import { execFileSync, spawn } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { alive, type Lock, lockIsLive } from '../drive/sync-lib.ts';
import { readText } from './pr-prep-lock.ts';
import { FLOW_FILE } from './review-flow-lib.ts';
import {
  bringsNothing,
  ciSettled,
  deleteArgs,
  fastForward,
  mergedEdits,
  mergeWaitState,
  openPrBranches,
  parseJson,
  parseRemoteBranches,
  prunableBranches,
  seenAt,
  shouldWaitMerge,
  WAIT_CI_MS,
  type PrView,
} from './sync-after-merge-lib.ts';

/**
 * 成功したら標準出力（前後の空白を除く）、失敗したら null。windowsHide: 切り離した --wait-pr はコンソールを持たないので、
 * 付けないと Windows では gh・git を起こすたびにコンソールの窓が一瞬開く
 */
function run(cmd: string, args: readonly string[], cwd?: string): string | null {
  try {
    return execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20_000,
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

const git = (args: readonly string[], cwd?: string) => run('git', args, cwd);
/** 追跡中のファイルに作業中の変更が無い */
const isClean = (cwd?: string) => git(['status', '--porcelain', '--untracked-files=no'], cwd) === '';
/** GitHub の REST を読む（{owner}・{repo} は gh が origin から置き換える）。GraphQL の gh pr はクラウドで通らないので使わない */
const api = (path: string) => run('gh', ['api', `repos/{owner}/{repo}/${path}`]);
/** ブランチ branch を head にした PR（新しい順） */
function branchPulls(branch: string, state: 'all' | 'closed'): PrView[] | null {
  const prs = parseJson<PrView[]>(api(`pulls?state=${state}&head={owner}:${encodeURIComponent(branch)}&per_page=10`));
  return Array.isArray(prs) ? prs : null;
}
/** 開いている PR を 1 回で読む件数（REST の上限） */
const OPEN_PULLS_PAGE = 100;
const pull = (n: number) => parseJson<PrView>(api(`pulls/${n}`));

/** 1・2（prune なら 3 も）を行い、知らせることを返す。origin を fetch できなければ null */
function syncAfterMerge(prune: boolean): string[] | null {
  const done: string[] = [];
  if (git(['fetch', '--quiet', '--prune', 'origin']) === null) return null;

  // 1. メインのチェックアウト（git worktree list の先頭）
  const list = git(['worktree', 'list', '--porcelain']) ?? '';
  const main = /^worktree (.+)\nHEAD [0-9a-f]+\nbranch refs\/heads\/main$/m.exec(list.split('\n\n')[0] ?? '');
  const behind = main?.[1] ? git(['rev-list', '--count', 'main..origin/main'], main[1]) : null;
  if (main?.[1] && behind !== null && behind !== '0') {
    const status = `git -C "${main[1]}" status`;
    const at = main[1];
    const r = fastForward((args) => git(args, at), 'origin/main');
    const lag = `${behind} コミット遅れ。${status} で確かめる`;
    done.push(
      r.kind === 'forwarded'
        ? r.cleaned > 0
          ? `メインのチェックアウトの、マージで main に入った作業中の変更（${r.cleaned} 件）を片付けて、main を早送りした`
          : 'メインのチェックアウトの main を早送りした'
        : r.kind === 'differs'
          ? `メインのチェックアウトの main に origin/main と違う作業中の変更があり、早送りできない（${lag}）`
          : r.kind === 'stageFailed'
            ? `メインのチェックアウトの、マージで main に入った作業中の変更を index に入れられず、早送りできない（${lag}）`
            : `メインのチェックアウトの main を origin/main へ早送りできなかった（${lag}。作業ツリーだけが書き換わっていることがある）`,
    );
  }

  // 2. いまのブランチ
  const branch = git(['symbolic-ref', '--short', '-q', 'HEAD']);
  const gone = branch && git(['for-each-ref', '--format=%(upstream:track)', `refs/heads/${branch}`]) === '[gone]';
  if (branch && branch !== 'main' && gone && isClean()) {
    const head = git(['rev-parse', 'HEAD']);
    const prHead = branchPulls(branch, 'closed')?.find((p) => p.merged_at)?.head?.sha;
    if (head && prHead === head) {
      if (mergedEdits(git, 'origin/main') === null)
        done.push(
          `マージ済みの ${branch} を origin/main に揃えていない（追跡していないファイルに、origin/main の同じパスと中身の違うものがあり、揃えると上書きされる。git status で確かめ、別の場所に移す）`,
        );
      else if (git(['reset', '--hard', '--quiet', 'origin/main']) !== null) {
        git(['branch', '--unset-upstream']);
        // 同じ名前のブランチで続ける次の仕事が、前の PR の見直しの印で pr:prep を通らないように
        const gitDir = git(['rev-parse', '--absolute-git-dir']);
        if (gitDir) rmSync(join(gitDir, FLOW_FILE), { force: true });
        done.push(`マージ済みの ${branch} を origin/main に揃えた`);
      }
    }
  }

  // 3. 中身が main に入った origin のブランチ
  if (prune && process.env['CLAUDE_CODE_REMOTE'] !== 'true') {
    const keep = openPrBranches(api(`pulls?state=open&per_page=${OPEN_PULLS_PAGE}`), OPEN_PULLS_PAGE);
    if (keep !== null) {
      const branches = parseRemoteBranches(
        git([
          'for-each-ref',
          '--format=%(refname:lstrip=3)%09%(objectname)%09%(committerdate:unix)',
          'refs/remotes/origin',
        ]) ?? '',
      );
      const pruned = prunableBranches(
        branches,
        keep,
        Date.now(),
        (n) => seenAt(git, `origin/${n}`),
        (n) => bringsNothing(git, 'origin/main', `origin/${n}`),
      );
      for (const b of pruned)
        if (git(deleteArgs(b)) !== null) done.push(`中身が main に入った origin の ${b.name} を消した`);
    }
  }
  return done;
}

/** マージを待つ長さ（plan/design-sync-wait-merge.md） */
const WAIT_MERGE_MS = 3 * 60 * 60 * 1000;
/** PR と CI を見る間隔 */
const WAIT_POLL_MS = 60 * 1000;

/** PR 番号 n を待つ裏の処理の印（Lock）。worktree どうしで共有する .git に置く */
function waitLock(n: number): string | null {
  const dir = git(['rev-parse', '--git-common-dir']);
  return dir === null ? null : resolve(dir, `sync-after-merge-wait-${n}.json`);
}

/** いまのブランチが push してある（追跡先がある）なら、その名前。main・ブランチの外・push していないブランチは null */
function pushedBranch(): string | null {
  const branch = git(['symbolic-ref', '--short', '-q', 'HEAD']);
  if (!branch || branch === 'main') return null;
  return git(['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`]) ? branch : null;
}

/** ブランチ branch の PR を待つ裏の処理を、要るなら切り離して起こす */
function startWaiter(branch: string): void {
  const pr = branchPulls(branch, 'all')?.[0] ?? null;
  const n = pr?.number;
  if (n === undefined || !shouldWaitMerge(pr, Date.now())) return;
  const lock = waitLock(n);
  if (lock === null || lockIsLive(parseJson<Lock>(readText(lock)), Date.now(), alive, WAIT_MERGE_MS + WAIT_CI_MS))
    return;
  spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--wait-pr', String(n)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
    .on('error', () => {})
    .unref();
}

/** PR n のマージ（WAIT_MERGE_MS まで）と、マージのコミットの CI の終わり（マージから WAIT_CI_MS まで）を待って 1・2 を行う */
async function waitPr(n: number): Promise<void> {
  const lock = Number.isInteger(n) ? waitLock(n) : null;
  if (lock === null) return;
  writeFileSync(lock, JSON.stringify({ pid: process.pid, time: Date.now() } satisfies Lock));
  try {
    const start = Date.now();
    let pr = pull(n);
    for (let state = mergeWaitState(pr); state !== 'merged'; state = mergeWaitState(pr)) {
      if (state === 'stop' || Date.now() - start > WAIT_MERGE_MS) return;
      await sleep(WAIT_POLL_MS);
      pr = pull(n);
    }
    syncAfterMerge(false);
    const mergedAt = pr?.merged_at ? Date.parse(pr.merged_at) : Date.now();
    const sha = pr?.merge_commit_sha;
    while (
      sha &&
      Date.now() - mergedAt < WAIT_CI_MS &&
      !ciSettled(run('gh', ['run', 'list', '--commit', sha, '--json', 'status']))
    )
      await sleep(WAIT_POLL_MS);
    syncAfterMerge(false);
  } finally {
    rmSync(lock, { force: true });
  }
}

const waitArg = process.argv.indexOf('--wait-pr');
if (waitArg >= 0) {
  await waitPr(Number(process.argv[waitArg + 1]));
} else {
  // 追跡先は、2 でマージ済みのブランチを揃えると外れるので、その前に見る（マージの直後でも main の CI を待つため）
  const branch = process.argv.includes('--wait-merge') ? pushedBranch() : null;
  const done = syncAfterMerge(process.argv.includes('--prune-branches'));
  if (branch) startWaiter(branch);
  // --catch-up <フックの出来事の名前>（SessionStart・UserPromptSubmit）: fetch できたら catch-up.ts で取り込み、エージェントに知らせる
  const at = process.argv.indexOf('--catch-up');
  const event = at >= 0 ? process.argv[at + 1] : undefined;
  const caughtUp = event && done !== null ? await (await import('./catch-up.ts')).catchUp() : null;
  const messages = [
    ...(done !== null && done.length > 0 ? [`後片付け: ${done.join('。')}`] : []),
    ...(caughtUp !== null ? [`取り込み: ${caughtUp}`] : []),
  ];
  if (messages.length > 0)
    console.log(
      JSON.stringify({
        systemMessage: messages.join('\n'),
        ...(caughtUp !== null ? { hookSpecificOutput: { hookEventName: event, additionalContext: caughtUp } } : {}),
      }),
    );
}
