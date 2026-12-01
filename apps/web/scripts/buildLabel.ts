// 画面の左下に出す版の表記（App.tsx の .build-label）。vite.config.ts がビルドのときに git から作り、import.meta.env.VITE_BUILD_LABEL に埋め込む。
// 表記は「コミットの日時（日本時間） · コミットの短い番号」（例: 2026-12-01 14:52 · ce4f530a）。手で番号を上げずに、どのコードかを 1 つに決める。
// 作業ブランチから作った版（main と中身が違う）と、commit していない変更を含む版は、番号の後に「+」を付けて見分ける。
// 中身が main の先頭と同じなら（squash でマージした直後の作業ブランチなど）、main の先頭のコミットを出す。
// git が無い・読めないときは空（表記を出さない）
import { spawnSync } from 'node:child_process';

/** 短い番号の桁数 */
const SHORT_HASH_LENGTH = 8;

/** コミットの日時（ISO 8601）を日本時間の「YYYY-MM-DD HH:mm」にする */
export function formatJst(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
}

/** 版の表記。modified: main と中身が違うか、commit していない変更がある */
export function buildLabel(commit: { hash: string; date: string }, modified: boolean): string {
  return `${formatJst(commit.date)} · ${commit.hash.slice(0, SHORT_HASH_LENGTH)}${modified ? '+' : ''}`;
}

/** cwd の git から版の表記を作る。git が無い・読めないときは空 */
export function readBuildLabel(cwd: string): string {
  const git = (args: string[]) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const commitOf = (ref: string) => {
    const line = git(['log', '-1', '--format=%H%x09%cI', ref]);
    if (line === null || line === '') return null;
    const [hash, date] = line.split('\t') as [string, string];
    return { hash, date };
  };
  const head = commitOf('HEAD');
  if (head === null) return '';
  // git に足していない新しいファイルも数える（生成物は .gitignore で除いてある）。status が読めないときは変更なしとみる
  const status = git(['status', '--porcelain']);
  const dirty = status !== null && status !== '';
  // main の先頭（取ってあれば）と中身が同じなら、その commit を出す。取っていない（GitHub Pages の浅い checkout など）ときは HEAD のまま
  const main = commitOf('origin/main');
  if (main === null) return buildLabel(head, dirty);
  const headTree = git(['rev-parse', 'HEAD^{tree}']);
  const sameTree = headTree !== null && headTree === git(['rev-parse', 'origin/main^{tree}']);
  if (sameTree) return buildLabel(main, dirty);
  const onMain = spawnSync('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], { cwd }).status === 0;
  return buildLabel(head, dirty || !onMain);
}
