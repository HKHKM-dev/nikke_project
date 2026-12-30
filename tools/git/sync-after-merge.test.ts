// マージ済みのブランチを origin/main に揃えた後に、見直しの印を消す所（sync-after-merge.ts の 2）を、一時の bare の origin と clone で
// 回す。gh は、子のプロセスの中で決まった答えに差し替える
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { FLOW_FILE } from './review-flow-lib.ts';

const SCRIPT = fileURLToPath(new URL('./sync-after-merge.ts', import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

/** claude/x を push した後、main が進み、origin の claude/x が消えた（スカッシュマージの後の）clone。見直しの印を置く */
function setup(): { work: string; mark: string } {
  const root = mkdtempSync(join(tmpdir(), 'sync-after-merge-'));
  dirs.push(root);
  const origin = join(root, 'origin.git');
  const work = join(root, 'work');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, work);
  git(work, 'checkout', '-q', '-b', 'main');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'claude/x');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'topic');
  git(work, 'push', '-q', '-u', 'origin', 'claude/x');
  git(work, 'push', '-q', 'origin', `${git(work, 'commit-tree', '-p', 'main', '-m', 'squash', 'main^{tree}')}:main`);
  git(origin, 'branch', '-q', '-D', 'claude/x');
  const mark = join(work, '.git', FLOW_FILE);
  writeFileSync(mark, '{}');
  return { work, mark };
}

/** ブランチの PR の最後のコミットが prHead の時の、後片付け */
function sync(cwd: string, prHead: string): void {
  const pulls = JSON.stringify([{ merged_at: '2026-01-01T00:00:00Z', head: { sha: prHead } }]);
  const fakeGh = `import cp from 'node:child_process'; import { syncBuiltinESMExports } from 'node:module';
    const real = cp.execFileSync; cp.execFileSync = (cmd, ...rest) => (cmd === 'gh' ? ${JSON.stringify(pulls)} : real(cmd, ...rest));
    syncBuiltinESMExports();`;
  execFileSync(process.execPath, [`--import=data:text/javascript,${encodeURIComponent(fakeGh)}`, SCRIPT], { cwd });
}

// Windows の git は遅く、1 件で既定の 5 秒を超える
describe('見直しの印の片付け', { timeout: 30_000 }, () => {
  it('removes the review mark after resetting a merged branch to origin/main', () => {
    const { work, mark } = setup();
    sync(work, git(work, 'rev-parse', 'HEAD'));
    expect(git(work, 'rev-parse', 'HEAD')).toBe(git(work, 'rev-parse', 'origin/main'));
    expect(existsSync(mark)).toBe(false);
  });

  it('keeps the review mark when the branch has commits after the merged PR', () => {
    const { work, mark } = setup();
    const head = git(work, 'rev-parse', 'HEAD');
    sync(work, git(work, 'rev-parse', 'HEAD~1'));
    expect(git(work, 'rev-parse', 'HEAD')).toBe(head);
    expect(existsSync(mark)).toBe(true);
  });
});
