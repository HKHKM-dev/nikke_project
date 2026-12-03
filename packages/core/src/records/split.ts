// 生成物の一覧を、入口と中身のファイルに分ける（plan/design-generated-split.md 4 節）。中身は入口と同じ名前のフォルダに置き、
// 番号の順に決まった件数ずつ分ける（番号は消えず末尾に足されるので、前のファイルの切れ目は動かない）。

/** 生成物の 1 ファイルの大きさの目安（バイト。plan/design-generated-split.md 3 節）。超えたら records:check が知らせる */
export const GENERATED_DOC_LIMIT = 200_000;

/** 中身の 1 ファイル。file は中身のフォルダの中の名前 */
export interface DocPart {
  file: string;
  body: string;
}

/** 分けた一覧。index は入口（plan/claims.md など）の全文 */
export interface SplitDoc {
  index: string;
  parts: DocPart[];
}

/** items を size 件ずつに分ける */
export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 中身のファイルの名前（`skill-01.md`・`01.md`）。n は 1 始まり */
export function partFile(n: number, prefix = ''): string {
  return `${prefix}${String(n).padStart(2, '0')}.md`;
}

/** 範囲の表記（`C-0003〜C-0412`。1 件なら 1 つ） */
export function rangeText(first: string, last: string): string {
  return first === last ? first : `${first}〜${last}`;
}

/**
 * 中身のファイルの冒頭。決まりと目次は入口に 1 か所に置き、ここには何の一覧のどこかと入口へのリンクだけを書く。
 * indexName は入口のファイル名（`claims.md`）。中身は入口と同じ名前のフォルダにあるので、入口は 1 つ上
 */
export function partHeader(title: string, indexName: string, range: string): string {
  return `# ${title}\n\n- **このファイルは生成する（手で書かない）**。[${indexName}](../${indexName}) の中身のうち、${range}。決まりと目次は入口にある。`;
}

/** 入口から中身のファイルへのリンク（入口と同じ名前のフォルダ） */
export function partLink(indexName: string, file: string): string {
  return `[${file.replace(/\.md$/, '')}](${indexName.replace(/\.md$/, '')}/${file})`;
}

/** 入口と中身をつないだ全文（テストで中身を探すため） */
export function docText(doc: SplitDoc): string {
  return [doc.index, ...doc.parts.map((p) => p.body)].join('\n');
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Markdown の表 */
export function mdTable(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [row(header), row(header.map(() => '---')), ...rows.map(row)].join('\n');
}
