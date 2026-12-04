// prettier --write を、失敗したら 1 秒おいて 3 回まで繰り返す。
//   node tools/format-retry.ts <ファイルやフォルダ>...
//
// Windows では、書いた直後のファイルを別のプロセス（ウイルス対策・索引など）が一時的に開いていて、prettier が
// 「UNKNOWN: unknown error, open」で書けないことがある。records:check などは生成物を書いてから prettier で整えるので、
// そこで止まると整形されていない生成物が残る。そのための繰り返し。
// --cache で、前に整えてから中身の変わっていないファイルを飛ばす（手書きの検証記録を毎回整え直すと 20 秒近くかかる。
// plan/design-workflow-simplification-5.md 7.3 節）。キャッシュは、リポジトリの直下で prettier を覚えつきで回したときと同じ
// node_modules/.cache/prettier/.prettier-cache に置き、追跡しない（CI は format:check と分け合って持ち越す）。
// 繰り返す前にキャッシュを消す。prettier は、覚えたファイルが構文エラーになると、失敗した回にその中身を「整形済み」と
// 覚えてしまい、次の回で通す（plan/design-ci-speed.md 3.1.2 節）。
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const prettier = createRequire(import.meta.url).resolve('prettier/bin/prettier.cjs');
/** リポジトリの直下から覚えつきで回した prettier が使う、既定のキャッシュのファイル */
export const DEFAULT_CACHE = fileURLToPath(new URL('../node_modules/.cache/prettier/.prettier-cache', import.meta.url));

/** paths を prettier --write で整える。失敗したらキャッシュを消して waitMs おき、attempts 回まで繰り返す。終了コードを返す */
export function formatRetry(
  paths: readonly string[],
  { cache = DEFAULT_CACHE, attempts = 3, waitMs = 1000 }: { cache?: string; attempts?: number; waitMs?: number } = {},
): number {
  for (let attempt = 1; ; attempt++) {
    const result = spawnSync(
      process.execPath,
      [prettier, '--write', '--cache', '--cache-strategy', 'content', '--cache-location', cache, ...paths],
      { stdio: 'inherit' },
    );
    if (result.status === 0) return 0;
    if (attempt >= attempts) return result.status ?? 1;
    rmSync(cache, { force: true });
    console.error(`prettier が失敗した（${attempt} 回目）。キャッシュを消し、${waitMs / 1000} 秒おいて繰り返す`);
    if (waitMs > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(formatRetry(process.argv.slice(2)));
