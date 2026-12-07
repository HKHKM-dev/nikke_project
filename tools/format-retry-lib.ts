// prettier --write を、失敗したらキャッシュを消して繰り返す（tools/format-retry.ts の中身。テストから呼ぶ）。
// Windows では、書いた直後のファイルを別のプロセス（ウイルス対策・索引など）が一時的に開いていて、prettier が
// 「UNKNOWN: unknown error, open」で書けないことがある。records:check などは生成物を書いてから prettier で整えるので、
// そこで止まると整形されていない生成物が残る。そのための繰り返し。
// --cache で、前に整えてから中身の変わっていないファイルを飛ばす（手書きの検証記録を毎回整え直すと 20 秒近くかかる。
// plan/design-workflow-simplification-5.md 7.3 節）。キャッシュは、リポジトリの直下で prettier を覚えつきで回したときと同じ
// node_modules/.cache/prettier/.prettier-cache に置き、追跡しない（CI は format:check と分け合って持ち越す）。
// 繰り返す前にキャッシュを消す。prettier は、覚えたファイルが構文エラーになると、失敗した回にその中身を「整形済み」と
// 覚えてしまい、次の回で通す（plan/design-ci-speed.md 3.1.2 節）。
// pipeOutput では、出力の先が端末でないとき、prettier の出力をいったん受け取ってから書き、書けなくても続ける。出力の先のパイプが
// 閉じている（`records:check | head` で head が先に終わった）と、prettier は書いた所で EPIPE で落ち、残りのファイルを整えない。
import { spawnSync } from 'node:child_process';
import { rmSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isatty } from 'node:tty';
import { fileURLToPath } from 'node:url';

const prettier = createRequire(import.meta.url).resolve('prettier/bin/prettier.cjs');
/** リポジトリの直下から覚えつきで回した prettier が使う、既定のキャッシュのファイル */
export const DEFAULT_CACHE = fileURLToPath(new URL('../node_modules/.cache/prettier/.prettier-cache', import.meta.url));

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * fd に text を書き切る。fd がノンブロッキング（process.stdout に触れたプロセスのパイプ）だと 1 回で書けるのは一部で、詰まると
 * EAGAIN になるので、待って続きを書く。ほかのエラー（読む側のいない EPIPE など）では残りを捨てる
 */
export function tryWrite(fd: number, text: string): void {
  let rest = Buffer.from(text);
  while (rest.length > 0) {
    try {
      rest = rest.subarray(writeSync(fd, rest));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') return;
      sleep(10);
    }
  }
}

/**
 * paths を prettier --write で整える。失敗したらキャッシュを消して waitMs おき、attempts 回まで繰り返す。終了コードを返す。
 * pipeOutput で、出力の先が端末でなければ prettier の出力を受け取ってから書く（出力の先が閉じていても整え終える）。cwd は prettier を回すディレクトリ（paths の
 * 相対パスの起点。覚えのファイルの鍵も相対パスになり、リポジトリの直下から回した format:check と分け合える）
 */
export function formatRetry(
  paths: readonly string[],
  {
    cache = DEFAULT_CACHE,
    attempts = 3,
    waitMs = 1000,
    pipeOutput = false,
    cwd,
  }: { cache?: string; attempts?: number; waitMs?: number; pipeOutput?: boolean; cwd?: string } = {},
): number {
  const piped = pipeOutput && !isatty(1);
  for (let attempt = 1; ; attempt++) {
    // 無いパス（records:minimal を回す前の生成物など）は飛ばす（prettier は一致するファイルが無いと落ちる）
    const args = [
      prettier,
      '--write',
      '--no-error-on-unmatched-pattern',
      '--cache',
      '--cache-strategy',
      'content',
      '--cache-location',
      cache,
      ...paths,
    ];
    const result = piped
      ? spawnSync(process.execPath, args, {
          cwd,
          stdio: ['ignore', 'pipe', 'pipe'],
          encoding: 'utf8',
          maxBuffer: 1 << 28,
        })
      : spawnSync(process.execPath, args, { cwd, stdio: 'inherit' });
    if (piped) {
      tryWrite(1, String(result.stdout ?? ''));
      tryWrite(2, String(result.stderr ?? ''));
    }
    if (result.status === 0) return 0;
    if (attempt >= attempts) return result.status ?? 1;
    rmSync(cache, { force: true });
    tryWrite(2, `prettier が失敗した（${attempt} 回目）。キャッシュを消し、${waitMs / 1000} 秒おいて繰り返す\n`);
    if (waitMs > 0) sleep(waitMs);
  }
}
