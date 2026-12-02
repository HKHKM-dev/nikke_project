// main への push の CI で生成物を commit して push する決まりごと。git は呼ばず、コマンドごとの結果を決めた偽物で分かれ道を見る。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  commitGenerated,
  DEPLOY_KEY_SECRET,
  exportGenerated,
  isNotFastForward,
  type GitRun,
  restoreGenerated,
} from './ci-generated-lib.ts';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const ok = (stdout = ''): GitRun => ({ status: 0, stdout, stderr: '' });
const REJECTED_FETCH_FIRST = [
  'To github.com:o/r.git',
  ' ! [rejected]        HEAD -> main (fetch first)',
  "error: failed to push some refs to 'github.com:o/r.git'",
].join('\n');

type Command = 'ls-remote' | 'dry-run' | 'add' | 'commit' | 'push';

/** git のコマンド（最初の引数。-c の後は commit、--dry-run つきの push は dry-run）ごとの結果を返す偽物と、呼んだコマンドの列 */
function fakeGit(results: Partial<Record<Command, GitRun>>) {
  const calls: Command[] = [];
  const git = (args: readonly string[]): GitRun => {
    const command: Command =
      args[0] === '-c' ? 'commit' : args.includes('--dry-run') ? 'dry-run' : (args[0] as Command);
    calls.push(command);
    return results[command as keyof typeof results] ?? ok();
  };
  return { calls, git };
}

function input(
  git: (args: readonly string[]) => GitRun,
  over: Partial<Parameters<typeof commitGenerated>[0]> = {},
): Parameters<typeof commitGenerated>[0] {
  return {
    generated: ['plan/claims.md'],
    sha: SHA,
    repo: 'o/r',
    key: 'KEY',
    sshEnv: () => ({ GIT_SSH_COMMAND: 'ssh' }),
    git,
    ...over,
  };
}

describe('commitGenerated', () => {
  it('checks that the deploy key can read and write origin even when nothing changed', () => {
    const { calls, git } = fakeGit({ 'ls-remote': ok(`${SHA}\trefs/heads/main\n`) });
    expect(commitGenerated(input(git, { generated: [] }))).toMatch('生成物は合っている');
    expect(calls).toEqual(['ls-remote', 'dry-run']);
  });

  it('fails naming the secret when the key can read but not write, even with no diff', () => {
    const { git } = fakeGit({
      'ls-remote': ok(`${SHA}\trefs/heads/main\n`),
      'dry-run': {
        status: 128,
        stdout: '',
        stderr: 'ERROR: The key you are authenticating with has been marked as read only.',
      },
    });
    expect(() => commitGenerated(input(git, { generated: [] }))).toThrow(
      new RegExp(`${DEPLOY_KEY_SECRET}[\\s\\S]*read only`),
    );
  });

  it('lets the dry run through when it was refused only because main moved', () => {
    const { calls, git } = fakeGit({
      'ls-remote': ok(`${OTHER}\trefs/heads/main\n`),
      'dry-run': { status: 1, stdout: '', stderr: REJECTED_FETCH_FIRST },
    });
    expect(commitGenerated(input(git))).toMatch('origin/main が進んでいる');
    expect(calls).toEqual(['ls-remote', 'dry-run']);
  });

  it('fails naming the secret when the key is missing, before calling git', () => {
    const { calls, git } = fakeGit({});
    expect(() => commitGenerated(input(git, { generated: [], key: '' }))).toThrow(DEPLOY_KEY_SECRET);
    expect(calls).toEqual([]);
  });

  it('fails naming the secret when the key cannot reach origin, even with no diff', () => {
    const { git } = fakeGit({
      'ls-remote': { status: 128, stdout: '', stderr: 'git@github.com: Permission denied (publickey).' },
    });
    expect(() => commitGenerated(input(git, { generated: [] }))).toThrow(
      new RegExp(`${DEPLOY_KEY_SECRET}[\\s\\S]*Permission denied`),
    );
  });

  it('does not commit when origin/main has moved past this commit', () => {
    const { calls, git } = fakeGit({ 'ls-remote': ok(`${OTHER}\trefs/heads/main\n`) });
    expect(commitGenerated(input(git))).toMatch('origin/main が進んでいる（bbbbbbbb）');
    expect(calls).toEqual(['ls-remote', 'dry-run']);
  });

  it('commits and pushes the generated files', () => {
    const { calls, git } = fakeGit({ 'ls-remote': ok(`${SHA}\trefs/heads/main\n`) });
    expect(commitGenerated(input(git))).toBe('生成物を作り直して main に push した: plan/claims.md');
    expect(calls).toEqual(['ls-remote', 'dry-run', 'add', 'commit', 'push']);
  });

  it('gives up quietly when main moved between ls-remote and push', () => {
    const { git } = fakeGit({
      'ls-remote': ok(`${SHA}\trefs/heads/main\n`),
      push: { status: 1, stdout: '', stderr: REJECTED_FETCH_FIRST },
    });
    expect(commitGenerated(input(git))).toMatch('push が断られた');
  });

  it('fails on any other push error', () => {
    const { git } = fakeGit({
      'ls-remote': ok(`${SHA}\trefs/heads/main\n`),
      push: {
        status: 1,
        stdout: '',
        stderr: ' ! [remote rejected] HEAD -> main (push declined due to repository rule violations)',
      },
    });
    expect(() => commitGenerated(input(git))).toThrow('git push が 1 で終わった');
  });
});

describe('isNotFastForward', () => {
  it('takes only the rejections because the branch moved', () => {
    expect(isNotFastForward(REJECTED_FETCH_FIRST)).toBe(true);
    expect(isNotFastForward(' ! [rejected]        HEAD -> main (non-fast-forward)')).toBe(true);
    expect(isNotFastForward(' ! [remote rejected] HEAD -> main (protected branch hook declined)')).toBe(false);
    expect(isNotFastForward('fatal: Could not read from remote repository.')).toBe(false);
  });
});

describe('exportGenerated and restoreGenerated', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  function tree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'ci-generated-'));
    dirs.push(root);
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), text);
    }
    return root;
  }
  const PATHS = ['plan/claims.md', 'plan/captures/recordings.md'];

  it('exports every generated file, creating the folders', () => {
    const root = tree({ 'plan/claims.md': 'c', 'plan/captures/recordings.md': 'r', 'README.md': 'x' });
    const out = join(tree({}), 'generated');
    exportGenerated(root, out, PATHS);
    expect(readFileSync(join(out, 'plan/claims.md'), 'utf8')).toBe('c');
    expect(readFileSync(join(out, 'plan/captures/recordings.md'), 'utf8')).toBe('r');
    expect(existsSync(join(out, 'README.md'))).toBe(false);
  });
  it('throws when a generated file is missing, failing the job', () => {
    const root = tree({ 'plan/claims.md': 'c' });
    expect(() => exportGenerated(root, tree({}), PATHS)).toThrow();
  });
  it('restores only the generated paths, ignoring other files in the artifact', () => {
    const artifact = tree({
      'plan/claims.md': 'new',
      'README.md': 'planted',
      '.github/workflows/ci.yml': 'planted',
    });
    const root = tree({ 'plan/claims.md': 'old', 'plan/captures/recordings.md': 'r', 'README.md': 'x' });
    expect(restoreGenerated(artifact, root, PATHS)).toEqual(['plan/claims.md']);
    expect(readFileSync(join(root, 'plan/claims.md'), 'utf8')).toBe('new');
    // artifact に無い生成物は、作業ツリーの版のまま
    expect(readFileSync(join(root, 'plan/captures/recordings.md'), 'utf8')).toBe('r');
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('x');
    expect(existsSync(join(root, '.github/workflows/ci.yml'))).toBe(false);
  });
  it('exports and restores a generated folder whole, removing the files the artifact no longer has', () => {
    const paths = ['plan/claims.md', 'plan/claims/'];
    const root = tree({ 'plan/claims.md': 'i', 'plan/claims/a-01.md': '1', 'plan/claims/a-02.md': '2' });
    const out = join(tree({}), 'generated');
    exportGenerated(root, out, paths);
    expect(readFileSync(join(out, 'plan/claims/a-02.md'), 'utf8')).toBe('2');
    const artifact = tree({ 'plan/claims.md': 'j', 'plan/claims/a-01.md': '1x', 'plan/claims/b-01.md': 'b' });
    expect(restoreGenerated(artifact, root, paths).sort()).toEqual(
      ['plan/claims.md', 'plan/claims/a-01.md', 'plan/claims/a-02.md', 'plan/claims/b-01.md'].sort(),
    );
    expect(readFileSync(join(root, 'plan/claims/a-01.md'), 'utf8')).toBe('1x');
    expect(readFileSync(join(root, 'plan/claims/b-01.md'), 'utf8')).toBe('b');
    expect(existsSync(join(root, 'plan/claims/a-02.md'))).toBe(false);
  });
  it('leaves a generated folder alone when the artifact does not have it', () => {
    const root = tree({ 'plan/claims/a-01.md': '1' });
    expect(restoreGenerated(tree({ 'x.md': '' }), root, ['plan/claims/'])).toEqual([]);
    expect(existsSync(join(root, 'plan/claims/a-01.md'))).toBe(true);
  });
});
