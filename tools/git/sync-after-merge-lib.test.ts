// 中身が main に入った origin のブランチの見分け（plan/design-workflow-simplification-10.md 2 節）。木の比べは一時のリポジトリで git を呼ぶ。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bringsNothing,
  catchUpMessage,
  ciSettled,
  deleteArgs,
  fastForward,
  mergedEdits,
  mergeWaitState,
  openPrBranches,
  parseJson,
  parseReflogTime,
  parseRemoteBranches,
  PRUNE_AGE_MS,
  prunableBranches,
  seenAt,
  shouldCatchUp,
  shouldWaitMerge,
  WAIT_CI_MS,
  type GitRun,
} from './sync-after-merge-lib.ts';

/** 一時のリポジトリ cwd で git を呼ぶ（失敗したら null） */
const gitAt =
  (cwd: string): GitRun =>
  (args) => {
    try {
      return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };
/** テストのコミットの作者 */
const AUTHOR = ['-c', 'user.name=t', '-c', 'user.email=t@t'];

describe('parseRemoteBranches', () => {
  it('reads the branches of the agents with their tip and commit time, and skips the others', () => {
    expect(
      parseRemoteBranches(
        'HEAD\th\t100\nmain\tm\t200\nclaude/a\ta1\t300\nantigrav/b\tb1\t400\nfeature/c\tc1\t500\ncodex/d\td1\t600\ncursor/e\te1\t700\n',
      ),
    ).toEqual([
      { name: 'claude/a', sha: 'a1', committedAt: 300_000 },
      { name: 'antigrav/b', sha: 'b1', committedAt: 400_000 },
      { name: 'codex/d', sha: 'd1', committedAt: 600_000 },
      { name: 'cursor/e', sha: 'e1', committedAt: 700_000 },
    ]);
  });
});

describe('parseJson・openPrBranches・parseReflogTime', () => {
  it('returns null for what is not JSON (gh printing an error), so the hook does not stop', () => {
    expect(parseJson('[{"a":1}]')).toEqual([{ a: 1 }]);
    expect(parseJson('error: not logged in')).toBeNull();
    expect(parseJson(null)).toBeNull();
  });

  it('keeps both the head and the base of open PRs (deleting the base of a stacked PR closes it)', () => {
    expect(
      openPrBranches(
        '[{"head":{"ref":"claude/top"},"base":{"ref":"claude/base"}},{"head":{"ref":"claude/x"},"base":{"ref":"main"}}]',
        100,
      ),
    ).toEqual(new Set(['claude/top', 'claude/base', 'claude/x', 'main']));
    expect(openPrBranches('[]', 100)).toEqual(new Set());
    // 1 ページで満ちたら続きを見落とすかもしれないので、何も消さない
    expect(openPrBranches('[{"head":{"ref":"claude/a"}},{"head":{"ref":"claude/b"}}]', 2)).toBeNull();
  });

  it('gives null (delete nothing) when the PR list cannot be read', () => {
    expect(openPrBranches(null, 100)).toBeNull();
    expect(openPrBranches('HTTP 502', 100)).toBeNull();
    expect(openPrBranches('{"message":"Bad credentials"}', 100)).toBeNull();
  });

  it('reads the time of the last reflog entry of the remote-tracking branch', () => {
    expect(parseReflogTime('origin/claude/a@{1794145172}')).toBe(1_794_145_172_000);
    expect(parseReflogTime('')).toBeNull();
    expect(parseReflogTime(null)).toBeNull();
  });
});

describe('prunableBranches', () => {
  const now = 10 * PRUNE_AGE_MS;
  const old = now - PRUNE_AGE_MS;
  const branches = [
    { name: 'claude/old-merged', sha: '1', committedAt: old },
    { name: 'claude/new-merged', sha: '2', committedAt: now - PRUNE_AGE_MS + 1 },
    { name: 'claude/old-open', sha: '3', committedAt: old },
    { name: 'claude/old-base', sha: '4', committedAt: old },
    { name: 'claude/old-work', sha: '5', committedAt: old },
    { name: 'claude/just-pushed', sha: '6', committedAt: old },
  ];
  const seen: Record<string, number> = { 'claude/old-merged': old, 'claude/just-pushed': now - 60_000 };
  const keep = new Set(['claude/old-open', 'claude/old-base']);

  it('takes old branches not kept by an open PR whose content is all in main, and asks git only for those', () => {
    const askedSeen: string[] = [];
    const askedTree: string[] = [];
    const seenAt = (name: string) => {
      askedSeen.push(name);
      return seen[name] ?? null;
    };
    const nothingNew = (name: string) => {
      askedTree.push(name);
      return name !== 'claude/old-work';
    };
    expect(prunableBranches(branches, keep, now, seenAt, nothingNew).map((b) => b.name)).toEqual(['claude/old-merged']);
    expect(askedSeen).toEqual(['claude/old-merged', 'claude/old-work', 'claude/just-pushed']);
    expect(askedTree).toEqual(['claude/old-merged', 'claude/old-work']);
  });

  it('does not take a branch made from an old main and pushed just now (its tip commit is old, but the push is new)', () => {
    const pruned = prunableBranches(
      branches,
      keep,
      now,
      (n) => seen[n] ?? null,
      () => true,
    ).map((b) => b.name);
    expect(pruned).not.toContain('claude/just-pushed');
    // reflog の無い（読めない）ものは、コミットの時刻だけで決める
    expect(pruned).toContain('claude/old-work');
  });
});

describe('mergedEdits・fastForward', () => {
  /** base の上に、a を変え・b を消し・c を足した target を作り、HEAD を base に戻したリポジトリ */
  const repo = () => {
    const dir = mkdtempSync(join(tmpdir(), 'sync-after-merge-'));
    const git = gitAt(dir);
    git(['init', '--quiet', '-b', 'main']);
    writeFileSync(join(dir, 'a.txt'), 'a\n');
    writeFileSync(join(dir, 'b.txt'), 'b\n');
    git(['add', '.']);
    git([...AUTHOR, 'commit', '--quiet', '-m', 'base']);
    git(['checkout', '--quiet', '-b', 'target']);
    writeFileSync(join(dir, 'a.txt'), 'a2\n');
    git(['rm', '--quiet', 'b.txt']);
    writeFileSync(join(dir, 'c.txt'), 'c\n');
    git(['add', '.']);
    git([...AUTHOR, 'commit', '--quiet', '-m', 'merged']);
    git(['checkout', '--quiet', 'main']);
    return { dir, git };
  };
  /** target と同じ編集を作業ツリーに置く（メインのチェックアウトで編集して、PR でマージした形） */
  const editLikeTarget = (dir: string) => {
    writeFileSync(join(dir, 'a.txt'), 'a2\n');
    rmSync(join(dir, 'b.txt'));
    writeFileSync(join(dir, 'c.txt'), 'c\n');
  };

  it('returns nothing to put away when there is no work in progress', () => {
    const { git } = repo();
    expect(mergedEdits(git, 'target')).toEqual([]);
  });

  it('returns the edits that equal target, and the fast-forward then succeeds without losing them', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    // target に無い追跡していないファイルは数えず、残す
    writeFileSync(join(dir, 'note.txt'), 'n\n');
    const edits = mergedEdits(git, 'target');
    expect(edits?.sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(git(['add', '-A', '--', ...edits!])).not.toBeNull();
    expect(git(['merge', '--ff-only', '--quiet', 'target'])).not.toBeNull();
    expect(git(['status', '--porcelain'])).toBe('?? note.txt');
  });

  it('keeps everything when a tracked change differs from target', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    writeFileSync(join(dir, 'a.txt'), 'a3\n');
    expect(mergedEdits(git, 'target')).toBeNull();
  });

  it('keeps everything when an untracked file that target has differs from it', () => {
    const { dir, git } = repo();
    writeFileSync(join(dir, 'c.txt'), 'other\n');
    expect(mergedEdits(git, 'target')).toBeNull();
  });

  it('keeps everything when a staged version differs from the work tree (adding it again would lose the staged version)', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    writeFileSync(join(dir, 'a.txt'), 'staged\n');
    git(['add', 'a.txt']);
    writeFileSync(join(dir, 'a.txt'), 'a2\n');
    expect(mergedEdits(git, 'target')).toBeNull();
  });

  it('keeps everything when a file was only taken out of the index and stays in the work tree', () => {
    const { dir, git } = repo();
    writeFileSync(join(dir, 'a.txt'), 'a2\n');
    writeFileSync(join(dir, 'c.txt'), 'c\n');
    git(['rm', '--quiet', '--cached', 'b.txt']);
    expect(mergedEdits(git, 'target')).toBeNull();
  });

  it('takes staged edits whose staged version equals the work tree', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    git(['add', 'a.txt', 'c.txt']);
    expect(mergedEdits(git, 'target')?.sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  it('does not hash untracked things that target does not have (a nested repository cannot be hashed)', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    mkdirSync(join(dir, 'nested'));
    gitAt(join(dir, 'nested'))(['init', '--quiet']);
    expect(mergedEdits(git, 'target')?.sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
  });

  it('fastForward puts the edits away and fast-forwards, keeping what target does not have', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    writeFileSync(join(dir, 'note.txt'), 'n\n');
    expect(fastForward(git, 'target')).toEqual({ kind: 'forwarded', cleaned: 3 });
    expect(git(['rev-parse', 'HEAD'])).toBe(git(['rev-parse', 'target']));
    expect(git(['status', '--porcelain'])).toBe('?? note.txt');
  });

  it('fastForward reads paths literally, not as globs', () => {
    const { dir, git } = repo();
    git(['checkout', '--quiet', 'target']);
    writeFileSync(join(dir, '[xy].txt'), 'g\n');
    git(['add', '[xy].txt']);
    git([...AUTHOR, 'commit', '--quiet', '-m', 'glob']);
    git(['checkout', '--quiet', 'main']);
    editLikeTarget(dir);
    writeFileSync(join(dir, '[xy].txt'), 'g\n');
    // glob としての [xy].txt に当たる、target に無い追跡していないファイル
    writeFileSync(join(dir, 'x.txt'), 'x\n');
    expect(fastForward(git, 'target')).toEqual({ kind: 'forwarded', cleaned: 4 });
    expect(git(['status', '--porcelain'])).toBe('?? x.txt');
  });

  it('fastForward leaves the work in progress and the index as they were when something differs', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    writeFileSync(join(dir, 'a.txt'), 'staged\n');
    git(['add', 'a.txt']);
    writeFileSync(join(dir, 'a.txt'), 'a2\n');
    const before = git(['status', '--porcelain']);
    expect(fastForward(git, 'target')).toEqual({ kind: 'differs' });
    expect(git(['status', '--porcelain'])).toBe(before);
    expect(git(['show', ':a.txt'])).toBe('staged');
  });

  it('fastForward puts the index back when the fast-forward fails', () => {
    const { dir, git } = repo();
    // main だけにあるコミット（target へ早送りできない）
    writeFileSync(join(dir, 'd.txt'), 'd\n');
    git(['add', 'd.txt']);
    git([...AUTHOR, 'commit', '--quiet', '-m', 'side']);
    editLikeTarget(dir);
    git(['add', 'c.txt']);
    // 片付けと関係ないパスの index の印は残す
    git(['update-index', '--skip-worktree', 'd.txt']);
    const before = git(['status', '--porcelain']);
    expect(fastForward(git, 'target')).toEqual({ kind: 'failed' });
    expect(git(['status', '--porcelain'])).toBe(before);
    expect(git(['ls-files', '-v', 'd.txt'])).toBe('S d.txt');
  });

  it('fastForward takes a deletion already staged with git rm', () => {
    const { dir, git } = repo();
    editLikeTarget(dir);
    git(['rm', '--quiet', '--cached', 'b.txt']);
    expect(fastForward(git, 'target')).toEqual({ kind: 'forwarded', cleaned: 3 });
    expect(git(['status', '--porcelain'])).toBe('');
  });
});

describe('bringsNothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sync-after-merge-'));
  const git = gitAt(dir);
  const commit = (file: string, text: string, message: string) => {
    writeFileSync(join(dir, file), text);
    git(['add', file]);
    git([...AUTHOR, 'commit', '--quiet', '-m', message]);
  };

  git(['init', '--quiet', '-b', 'main']);
  commit('a.txt', 'a\n', 'base');
  git(['branch', 'ancestor']);
  // スカッシュマージされたブランチ: main には同じ中身の別のコミットと、その後の変更がある
  git(['checkout', '--quiet', '-b', 'squashed']);
  commit('b.txt', 'b\n', 'work 1');
  commit('b.txt', 'b2\n', 'work 2');
  git(['checkout', '--quiet', 'main']);
  commit('b.txt', 'b2\n', 'squash');
  commit('c.txt', 'c\n', 'later');
  // main に入っていない変更があるブランチ
  git(['checkout', '--quiet', '-b', 'work', 'ancestor']);
  commit('d.txt', 'd\n', 'work');
  // 後で直された形で main に入ったブランチ（合わせると衝突する）
  git(['checkout', '--quiet', '-b', 'edited', 'ancestor']);
  commit('c.txt', 'c-old\n', 'old');
  git(['checkout', '--quiet', 'main']);

  it('is true for a branch merged by squash and for an ancestor of main', () => {
    expect(bringsNothing(git, 'main', 'squashed')).toBe(true);
    expect(bringsNothing(git, 'main', 'ancestor')).toBe(true);
  });

  it('is false for a branch with a change main does not have, or one that conflicts with main', () => {
    expect(bringsNothing(git, 'main', 'work')).toBe(false);
    expect(bringsNothing(git, 'main', 'edited')).toBe(false);
  });

  it('is false for a branch with no common ancestor with main', () => {
    git(['checkout', '--quiet', '--orphan', 'orphan']);
    git(['rm', '-r', '--quiet', '--cached', '.']);
    commit('a.txt', 'a\n', 'unrelated');
    git(['checkout', '--quiet', '-f', 'main']);
    expect(bringsNothing(git, 'main', 'orphan')).toBe(false);
  });
});

describe('deleteArgs', () => {
  const root = mkdtempSync(join(tmpdir(), 'sync-after-merge-lease-'));
  const top = gitAt(root);
  top(['init', '--quiet', '--bare', '-b', 'main', 'origin.git']);
  top(['clone', '--quiet', 'origin.git', 'a']);
  top(['clone', '--quiet', 'origin.git', 'b']);
  const a = gitAt(join(root, 'a'));
  const b = gitAt(join(root, 'b'));
  a([...AUTHOR, 'commit', '--quiet', '--allow-empty', '-m', 'base']);
  a(['push', '--quiet', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/claude/x']);
  const remoteHas = () => top(['--git-dir', 'origin.git', 'rev-parse', '--verify', '--quiet', 'refs/heads/claude/x']);

  it('does not delete a branch that someone pushed to after the check, and deletes it at the tip it checked', () => {
    const checked = a(['rev-parse', 'HEAD'])!;
    b(['fetch', '--quiet', 'origin']);
    b(['checkout', '--quiet', '-b', 'claude/x', 'origin/claude/x']);
    b([...AUTHOR, 'commit', '--quiet', '--allow-empty', '-m', 'new work']);
    b(['push', '--quiet', 'origin', 'claude/x']);
    const pushed = b(['rev-parse', 'HEAD'])!;

    expect(a(deleteArgs({ name: 'claude/x', sha: checked, committedAt: 0 }))).toBeNull();
    expect(remoteHas()).toBe(pushed);

    a(['fetch', '--quiet', 'origin']);
    // reflog から、fetch で今の先端を見た時刻を読む。追跡ブランチの無い名前は null
    expect(Math.abs(seenAt(a, 'origin/claude/x')! - Date.now())).toBeLessThan(60_000);
    expect(seenAt(a, 'origin/claude/none')).toBeNull();
    expect(a(deleteArgs({ name: 'claude/x', sha: pushed, committedAt: 0 }))).not.toBeNull();
    expect(remoteHas()).toBeNull();
  });
});

describe('shouldWaitMerge', () => {
  const now = Date.parse('2026-11-10T12:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('waits for an open PR only while auto-merge is reserved', () => {
    expect(shouldWaitMerge({ number: 1, state: 'open', auto_merge: { merge_method: 'squash' } }, now)).toBe(true);
    expect(shouldWaitMerge({ number: 1, state: 'open', auto_merge: null }, now)).toBe(false);
  });

  it('waits for a merged PR while the CI on main may still be committing the generated files', () => {
    expect(shouldWaitMerge({ number: 1, state: 'closed', merged_at: ago(WAIT_CI_MS - 1000) }, now)).toBe(true);
    expect(shouldWaitMerge({ number: 1, state: 'closed', merged_at: ago(WAIT_CI_MS + 1000) }, now)).toBe(false);
  });

  it('does not wait for a closed PR, a missing PR or an unreadable answer', () => {
    expect(shouldWaitMerge({ number: 1, state: 'closed', auto_merge: {}, merged_at: null }, now)).toBe(false);
    expect(shouldWaitMerge({ state: 'open', auto_merge: {} }, now)).toBe(false);
    expect(shouldWaitMerge(null, now)).toBe(false);
  });
});

describe('mergeWaitState', () => {
  it('reads merged, waiting (also when gh failed) and stopped', () => {
    expect(mergeWaitState({ state: 'closed', merged_at: '2026-11-10T12:00:00Z', auto_merge: {} })).toBe('merged');
    expect(mergeWaitState({ state: 'open', auto_merge: {} })).toBe('wait');
    expect(mergeWaitState(null)).toBe('wait');
    expect(mergeWaitState({ state: 'open', auto_merge: null })).toBe('stop');
    expect(mergeWaitState({ state: 'closed', merged_at: null })).toBe('stop');
  });
});

describe('ciSettled', () => {
  it('is settled only when the commit has runs and all of them completed', () => {
    expect(ciSettled('[{"status":"completed"},{"status":"completed"}]')).toBe(true);
    expect(ciSettled('[{"status":"completed"},{"status":"in_progress"}]')).toBe(false);
    expect(ciSettled('[]')).toBe(false);
    expect(ciSettled(null)).toBe(false);
    expect(ciSettled('not json')).toBe(false);
  });
});

describe('shouldCatchUp', () => {
  const plan = { branch: 'claude/x', clean: true, busy: false, track: '[behind 3]', behind: 3 };
  it('catches up a clean Claude Code topic branch that main has moved past', () => {
    expect(shouldCatchUp(plan)).toBe(true);
    expect(shouldCatchUp({ ...plan, track: '' })).toBe(true);
  });
  it('leaves other branches, work in progress, a rebase or pr:prep in progress, merged branches and up-to-date branches', () => {
    expect(shouldCatchUp({ ...plan, branch: 'main' })).toBe(false);
    expect(shouldCatchUp({ ...plan, branch: 'antigrav/x' })).toBe(false);
    expect(shouldCatchUp({ ...plan, branch: null })).toBe(false);
    expect(shouldCatchUp({ ...plan, clean: false })).toBe(false);
    expect(shouldCatchUp({ ...plan, busy: true })).toBe(false);
    expect(shouldCatchUp({ ...plan, track: '[gone]' })).toBe(false);
    expect(shouldCatchUp({ ...plan, behind: 0 })).toBe(false);
  });
});

describe('catchUpMessage', () => {
  it('says what changed and what to do next', () => {
    const base = { behind: 4, oldBase: 'abc123', changed: [], push: 'pushed' as const, lockChanged: false };
    expect(catchUpMessage(base)).toBe('origin/main の 4 件をリベースで取り込んだ。ブランチは強制 push した');
    const full = catchUpMessage({ ...base, changed: ['AGENTS.md'], push: 'failed', lockChanged: true });
    expect(full).toContain('push は落ちた');
    expect(full).toContain('git diff abc123 origin/main -- AGENTS.md');
    expect(full).toContain('npm ci');
    expect(catchUpMessage({ ...base, changed: ['tools/x.ts'] })).not.toContain('AGENTS.md');
    expect(catchUpMessage({ ...base, changed: ['.claude/settings.json'] })).toContain('フックの変更は再開から効く');
  });
});
