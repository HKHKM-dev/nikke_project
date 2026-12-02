// 生成物（records-data.ts の GENERATED_PATHS）を HEAD の版へ戻す（plan/design-workflow-simplification-15.md 4 節）。生成物は PR に
// 入れないので、残すとコミットしていない変更として検査に止められる。records:check・records:close が終わりに呼ぶ。
// GENERATED_PATHS の `/` で終わるものはフォルダで、中のファイルの数が変わる（plan/design-generated-split.md 5 節）。そこに新しく
// できたファイルは追跡していないので、git checkout では消えない。ここで消す
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { GENERATED_PATHS, ROOT } from './records-data.ts';

const git = (args: readonly string[]) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
const paths = (out: { status: number | null; stdout: string }) =>
  out.status === 0 ? out.stdout.split('\0').filter((p) => p !== '') : [];

/** 生成物のフォルダにある、追跡していないファイル（git diff に出ない）。git が落ちたら投げる */
export function untrackedGenerated(): string[] {
  const r = git(['ls-files', '-z', '--others', '--exclude-standard', '--', ...GENERATED_PATHS]);
  if (r.status !== 0) throw new Error(`git ls-files が ${r.status} で終わった: ${r.stderr.trim()}`);
  return paths(r);
}

/** HEAD から書き換わっている生成物（追跡しているもの）と、生成物のフォルダに新しくできたファイル */
function changedGenerated(): { tracked: string[]; untracked: string[] } {
  return {
    tracked: paths(git(['diff', '-z', '--name-only', 'HEAD', '--', ...GENERATED_PATHS])),
    untracked: untrackedGenerated(),
  };
}

/** HEAD から書き換わっている生成物（生成物のフォルダに新しくできたファイルを含む） */
export function dirtyGenerated(): Set<string> {
  const { tracked, untracked } = changedGenerated();
  return new Set([...tracked, ...untracked]);
}

/** 書き換わった生成物を HEAD の版へ戻す（keep は戻さない。回す前から書き換わっていたもの）。失敗したら誤りを出して false */
export function restoreGenerated(keep: ReadonlySet<string> = new Set()): boolean {
  const { tracked: dirty, untracked: added } = changedGenerated();
  const tracked = dirty.filter((p) => !keep.has(p));
  const untracked = added.filter((p) => !keep.has(p));
  if (tracked.length + untracked.length === 0) return true;
  for (const p of untracked) rmSync(`${ROOT}${p}`, { force: true });
  const restored = tracked.length > 0 ? git(['checkout', 'HEAD', '--', ...tracked]) : undefined;
  if (restored !== undefined && restored.status !== 0) {
    console.error(`生成物を HEAD の版に戻せなかった: ${restored.stderr.trim()}`);
    return false;
  }
  console.log(
    `生成物 ${tracked.length + untracked.length} 件を HEAD の版に戻した（PR に入れないため。中身を見るなら --keep-generated か npm run records:minimal）`,
  );
  return true;
}

/**
 * 生成物を ref の版にして index にも入れる（pr-prep が main の版に戻すのに使う）。ref に無いファイル（生成物のフォルダに新しく
 * できたもの・ref に無いフォルダ）は、index と作業ツリーから消す。失敗したら投げる
 */
export function resetGeneratedTo(ref: string): void {
  const run = (args: readonly string[]) => {
    const r = git(args);
    if (r.status !== 0)
      throw new Error(`git ${args.slice(0, 2).join(' ')} が ${r.status} で終わった: ${r.stderr.trim()}`);
    return r;
  };
  const inRef = paths(run(['ls-tree', '-r', '-z', '--name-only', ref, '--', ...GENERATED_PATHS]));
  const keep = new Set(inRef);
  const here = paths(run(['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...GENERATED_PATHS]));
  const extra = here.filter((p) => !keep.has(p));
  if (extra.length > 0) {
    run(['rm', '-q', '--cached', '--ignore-unmatch', '--', ...extra]);
    for (const p of extra) rmSync(`${ROOT}${p}`, { force: true });
  }
  if (inRef.length > 0) run(['checkout', ref, '--', ...inRef]);
}
