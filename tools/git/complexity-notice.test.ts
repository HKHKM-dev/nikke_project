// 分岐の多い関数の知らせ（plan/design-complexity-notice.md）。git は、ブランチの読み方を見るところだけ一時のリポジトリで呼ぶ。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  branchComplexityNotices,
  COMPLEXITY_JUMP,
  COMPLEXITY_LIMIT,
  complexityNotices,
  isComplexityTarget,
} from './complexity-notice.ts';

/** 一時のリポジトリで回す git（名前と署名の設定を足す） */
const git = (cwd: string, args: readonly string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });

const repos: string[] = [];
afterEach(() => {
  for (const cwd of repos.splice(0)) rmSync(cwd, { recursive: true, force: true });
});

/** files（パス → 中身）を最初のコミットにした一時のリポジトリと、そのコミット */
function baseRepo(files: Record<string, string>): { cwd: string; base: string } {
  const cwd = mkdtempSync(join(tmpdir(), 'complexity-notice-'));
  repos.push(cwd);
  git(cwd, ['init', '-q']);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  git(cwd, ['add', '.']);
  git(cwd, ['commit', '-q', '-m', 'base']);
  return { cwd, base: git(cwd, ['rev-parse', 'HEAD']).trim() };
}

describe('complexityNotices', () => {
  const fn = (name: string, complexity: number, line = 1) => ({ file: 'a.ts', name, line, complexity });
  const L = COMPLEXITY_LIMIT;

  it('warns on a function newly over the limit, and on one already over that grew by the jump', () => {
    const before = [fn('crossed', L), fn('grew', L + 1), fn('crept', L + 1), fn('shrank', L + 9), fn('stays', L)];
    const after = [
      fn('crossed', L + 1),
      fn('grew', L + 1 + COMPLEXITY_JUMP),
      fn('crept', L + COMPLEXITY_JUMP),
      fn('shrank', L + 5),
      fn('stays', L),
      fn('added', L + 1, 9),
    ];
    expect(complexityNotices(before, after)).toEqual([
      { file: 'a.ts', name: 'crossed', line: 1, before: L, after: L + 1 },
      { file: 'a.ts', name: 'grew', line: 1, before: L + 1, after: L + 1 + COMPLEXITY_JUMP },
      { file: 'a.ts', name: 'added', line: 9, before: undefined, after: L + 1 },
    ]);
  });

  it('pairs functions of the same name by their order in the file', () => {
    const before = [fn('(無名)', L + 2), fn('(無名)', 3)];
    const after = [fn('(無名)', L + 3), fn('(無名)', L + 1)];
    expect(complexityNotices(before, after).map((n) => n.before)).toEqual([3]);
  });
});

describe('isComplexityTarget', () => {
  it('takes source .ts and .tsx under packages, apps and tools, but not tests or declarations', () => {
    const paths = [
      'packages/a.ts',
      'apps/b.tsx',
      'tools/c.test.ts',
      'apps/x/__tests__/h.ts',
      'packages/d.d.ts',
      'e.ts',
      'tools/f.md',
    ];
    expect(paths.filter(isComplexityTarget)).toEqual(['packages/a.ts', 'apps/b.tsx']);
  });
});

describe('branchComplexityNotices', () => {
  /** 分岐を n 個持つ関数 name（複雑度は n + 1） */
  const source = (...fns: [string, number][]) =>
    fns.map(([name, n]) => `export function ${name}(x: number) {\n${'  if (x) x++;\n'.repeat(n)}}\n`).join('');

  it('compares the merge base with HEAD, by the old path of a renamed file', () => {
    const { cwd, base } = baseRepo({
      'tools/old.ts': source(['moved', COMPLEXITY_LIMIT]),
      'tools/same.ts': source(['grew', COMPLEXITY_LIMIT - 1]),
      'tools/gone.ts': source(['gone', 1]),
      'tools/x.test.ts': '',
    });
    git(cwd, ['mv', 'tools/old.ts', 'tools/new.ts']);
    git(cwd, ['rm', '-q', 'tools/gone.ts']);
    writeFileSync(join(cwd, 'tools/same.ts'), source(['grew', COMPLEXITY_LIMIT]));
    writeFileSync(join(cwd, 'tools/added.ts'), source(['added', COMPLEXITY_LIMIT]));
    writeFileSync(join(cwd, 'tools/x.test.ts'), source(['inTest', COMPLEXITY_LIMIT]));
    git(cwd, ['add', '.']);
    git(cwd, ['commit', '-q', '-m', 'change']);
    const notices = branchComplexityNotices(base, (args) => git(cwd, args));
    expect(notices.map((n) => `${n.file} ${n.name} ${n.before} ${n.after}`).sort()).toEqual([
      `tools/added.ts added undefined ${COMPLEXITY_LIMIT + 1}`,
      `tools/same.ts grew ${COMPLEXITY_LIMIT} ${COMPLEXITY_LIMIT + 1}`,
    ]);
  });
});
