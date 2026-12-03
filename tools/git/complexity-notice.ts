// 分岐の多い関数が PR で増えたら pr:prep が知らせる（plan/design-complexity-notice.md）。typescript を読むので、フックからも読む
// pr-prep-lib.ts と分け、pr-prep.ts だけが読む。
import { parseSource } from '../code/import-cycles.ts';
import { functionComplexities, isTestFile, type FunctionComplexity } from '../code/survey-lib.ts';
import { nulPaths } from './pr-prep-lib.ts';

/** 分岐の多さ（循環的複雑度）の目安と、目安を超えた関数が 1 つのブランチで増えたら知らせる幅（plan/design-complexity-notice.md 3.3・3.4 節） */
export const COMPLEXITY_LIMIT = 40;
export const COMPLEXITY_JUMP = 5;

/** 知らせる関数（before は基点の複雑度。基点に対応する関数が無ければ undefined） */
export type ComplexityNotice = { file: string; name: string; line: number; before: number | undefined; after: number };

/** 関数の対応の鍵（名前と、同じファイルで同じ名前の関数の中の順。plan/design-complexity-notice.md 3.2 節） */
function complexityKeys(fns: readonly FunctionComplexity[]): [string, FunctionComplexity][] {
  const seen = new Map<string, number>();
  return fns.map((fn) => {
    const index = seen.get(fn.name) ?? 0;
    seen.set(fn.name, index + 1);
    return [`${fn.name}\0${index}`, fn];
  });
}

/**
 * 1 つのファイルの基点（before）と HEAD（after）の関数のうち、目安を新しく超えたもの（基点で目安以下か、基点に無い）と、基点で超えていて
 * COMPLEXITY_JUMP 以上増えたもの（plan/design-complexity-notice.md 3.3 節）
 */
export function complexityNotices(
  before: readonly FunctionComplexity[],
  after: readonly FunctionComplexity[],
): ComplexityNotice[] {
  const base = new Map(complexityKeys(before).map(([key, fn]) => [key, fn.complexity]));
  return complexityKeys(after).flatMap(([key, fn]) => {
    const was = base.get(key);
    if (fn.complexity <= COMPLEXITY_LIMIT) return [];
    if (was !== undefined && was > COMPLEXITY_LIMIT && fn.complexity - was < COMPLEXITY_JUMP) return [];
    return [{ file: fn.file, name: fn.name, line: fn.line, before: was, after: fn.complexity }];
  });
}

/** 分岐の多さを見るファイル（code:survey と同じ packages・apps・tools の .ts・.tsx。.d.ts とテストを除く） */
export const isComplexityTarget = (path: string): boolean =>
  /^(packages|apps|tools)\/.+\.tsx?$/.test(path) && !path.endsWith('.d.ts') && !isTestFile(path);

/**
 * ブランチ（base...HEAD）で足した・変えた・名前を変えたファイルを、マージの基点と HEAD で数えて complexityNotices で決める。run は git を
 * 引数で呼んで標準出力を返すもの。名前を変えたファイルは基点の古いパスと比べる
 */
export function branchComplexityNotices(base: string, run: (args: readonly string[]) => string): ComplexityNotice[] {
  const fields = nulPaths(run(['diff', '-z', '--name-status', '-M', '--diff-filter=AMR', `${base}...HEAD`]));
  const changed: { from: string | undefined; to: string }[] = [];
  // -z の --name-status は「状態 NUL パス」、名前の変更は「R<似ている度> NUL 古いパス NUL 新しいパス」
  for (let i = 0; i < fields.length;) {
    const status = fields[i]!;
    if (status.startsWith('R')) {
      changed.push({ from: fields[i + 1], to: fields[i + 2]! });
      i += 3;
    } else {
      changed.push({ from: status === 'A' ? undefined : fields[i + 1], to: fields[i + 1]! });
      i += 2;
    }
  }
  const targets = changed.filter(({ to }) => isComplexityTarget(to));
  if (targets.length === 0) return [];
  const mergeBase = run(['merge-base', base, 'HEAD']).trim();
  const count = (rev: string, path: string, file: string) =>
    functionComplexities(file, parseSource(path, run(['show', `${rev}:${path}`])));
  return targets.flatMap(({ from, to }) =>
    complexityNotices(from === undefined ? [] : count(mergeBase, from, to), count('HEAD', to, to)),
  );
}
