// prettier の覚え（--cache --cache-strategy content）が、CI で持ち越しても崩れたファイルを見落とさないことと、
// format-retry.ts が構文エラーのファイルを繰り返しで通さないことを、使い捨てのフォルダで確かめる（plan/design-ci-speed.md 3.1 節）。
// 覚えのファイルは確かめるフォルダの外に置く（中に置くと、覚えのファイル自体も --check の対象になる）。
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRetry } from './format-retry-lib.ts';

const prettier = createRequire(import.meta.url).resolve('prettier/bin/prettier.cjs');

let root: string;
let dir: string;
let cache: string;

/** dir の全部を、覚えつきの prettier --check で確かめた終了コード */
function check(): number {
  return (
    spawnSync(
      process.execPath,
      [prettier, '--check', '.', '--cache', '--cache-strategy', 'content', '--cache-location', cache],
      { cwd: dir, stdio: 'ignore' },
    ).status ?? 1
  );
}

/** ファイルを書き、時刻を毎回進める（CI の checkout のように、中身と別に時刻が変わる） */
let clock = 1_700_000_000;
function write(name: string, text: string): void {
  const path = join(dir, name);
  writeFileSync(path, text);
  clock += 100;
  utimesSync(path, clock, clock);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'format-retry-'));
  dir = join(root, 'work');
  cache = join(root, 'prettier-cache');
  mkdirSync(dir);
  write('.prettierrc.json', '{ "printWidth": 120 }\n');
  write('a.json', '{ "a": 1, "b": [1, 2, 3] }\n');
  expect(check()).toBe(0);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('prettier の覚え（content）', () => {
  it('覚えたファイルの中身を崩すと、時刻にかかわらず落ちる', () => {
    write('a.json', '{"a":1,\n"b":[1,2,3]}\n');
    expect(check()).toBe(1);
  });

  it('中身が同じなら、時刻だけ変わっても通る', () => {
    write('a.json', '{ "a": 1, "b": [1, 2, 3] }\n');
    expect(check()).toBe(0);
  });

  it('設定が変わると、覚えたファイルも見直す', () => {
    write('.prettierrc.json', '{ "printWidth": 20 }\n');
    expect(check()).toBe(1);
  });
});

describe('formatRetry', () => {
  it('覚えたファイルが構文エラーなら、繰り返しても通さず、その後の --check も落ちる', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    write('a.json', '{ a: }\n');
    expect(formatRetry([join(dir, 'a.json')], { cache, waitMs: 0 })).not.toBe(0);
    expect(check()).not.toBe(0);
  });

  it('整えたファイルを覚え、次の --check で通す', () => {
    write('b.json', '{"b":1}\n');
    expect(formatRetry([join(dir, 'b.json')], { cache, waitMs: 0 })).toBe(0);
    expect(check()).toBe(0);
  });
});
