// 生成物のパスの決まり（records-data.ts の GENERATED_PATHS）。`/` で終わるものはフォルダで、中のファイルが全部生成物（数は変わる。
// plan/design-generated-split.md 5 節）。読むのは records-data.ts・generated.ts と tools/git の道具。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** path（ROOT からの相対パス）が生成物か */
export function isGenerated(path: string, generated: readonly string[]): boolean {
  return generated.some((g) => (g.endsWith('/') ? path.startsWith(g) : path === g));
}

/** 生成物のファイル（フォルダは base にある中のファイルに広げる。base に無いフォルダは空） */
export function generatedFiles(base: string, generated: readonly string[]): string[] {
  return generated.flatMap((p) =>
    !p.endsWith('/')
      ? [p]
      : existsSync(join(base, p))
        ? readdirSync(join(base, p), { withFileTypes: true })
            .filter((e) => e.isFile())
            .map((e) => `${p}${e.name}`)
        : [],
  );
}
