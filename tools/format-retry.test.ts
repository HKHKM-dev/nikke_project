// prettier の覚え（--cache --cache-strategy content）が、CI で持ち越しても崩れたファイルを見落とさないことと、
// format-retry.ts が構文エラーのファイルを繰り返しで通さないことと、出力の先のパイプが閉じていても整え終えること（pipeOutput）を、
// 使い捨てのフォルダで確かめる（plan/design-ci-speed.md 3.1 節）。
// 覚えのファイルは確かめるフォルダの外に置く（中に置くと、覚えのファイル自体も --check の対象になる）。
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

describe('tryWrite', () => {
  it('ノンブロッキングのパイプが詰まっても、全部を書き切る', () => {
    // process.stdout に触れて fd 1 をノンブロッキングにした子が 1MB を書き、読む側は 0.3 秒おいてから読む
    const script = join(root, 'write.ts');
    writeFileSync(
      script,
      `import { tryWrite } from ${JSON.stringify(fileURLToPath(new URL('./format-retry-lib.ts', import.meta.url)))};\n` +
        `process.stdout.on('error', () => {});\ntryWrite(1, 'x'.repeat(1 << 20));\n`,
    );
    const r = spawnSync('bash', ['-c', `"${process.execPath}" "${script}" | (sleep 0.3; wc -c)`], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe(String(1 << 20));
  });
});

describe('formatRetry の出力の先が閉じているとき', () => {
  const lib = fileURLToPath(new URL('./format-retry-lib.ts', import.meta.url));
  const files = Array.from({ length: 30 }, (_, i) => `c${i}.json`);

  /** 整えていないファイルを置き、出力をすぐ閉じるパイプ（`| true`）につないで formatRetry を回す。整え残したファイルを返す */
  function runIntoClosedPipe(pipeOutput: boolean): string[] {
    for (const f of files) write(f, '{"c":1}\n');
    const script = join(root, 'run.ts');
    writeFileSync(
      script,
      `import { formatRetry } from ${JSON.stringify(lib)};\n` +
        `formatRetry(${JSON.stringify(files)}, { cache: ${JSON.stringify(cache)}, attempts: 1, waitMs: 0, cwd: ${JSON.stringify(dir)}, pipeOutput: ${pipeOutput} });\n`,
    );
    spawnSync('bash', ['-c', `"${process.execPath}" "${script}" | true`], { stdio: 'ignore' });
    return files.filter((f) => readFileSync(join(dir, f), 'utf8') !== '{ "c": 1 }\n');
  }

  it('pipeOutput なら、全部を整える', () => {
    expect(runIntoClosedPipe(true)).toEqual([]);
  });

  // 対照: 上のテストが閉じたパイプを本当に作れていることを、prettier が落ちる側で確かめる
  it('pipeOutput なしでは、prettier が書いた所で落ち、整え残す', () => {
    expect(runIntoClosedPipe(false)).not.toEqual([]);
  });
});
