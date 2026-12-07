// 残っている仕事の一覧（plan/backlog.md）を、課題のファイル（records/backlog/<名前>.json。1 件 1 ファイル）と雛形
// （records/backlog/template.md）から作る（plan/design-backlog-files.md）。読む・検査・書くの純粋な部分。
import { idReferencesIn } from './references.ts';

/** 課題のファイルの中身（2.1 節） */
export type BacklogFile = {
  /** 節の番号（雛形の印にあるもの） */
  section: string;
  /** 節の中の並び（小さいほど上）。`#` の列のある節（番号順）は持たない */
  order?: number;
  /** 表の節: 列の名前 → セルの文（`#` の列は持たない。ファイル名から出す） */
  cells?: Record<string, string>;
  /** 箇条の節: 行頭の `- ` を除いた 1 行 */
  text?: string;
};

/** name はファイル名から .json を除いたもの */
export type BacklogItem = BacklogFile & { name: string };

/** 雛形の印 1 つ。columns が無ければ箇条の節 */
export type BacklogSlot = { section: string; columns?: string[] };

/** `#` の列（ファイル名の番号を出す列） */
const ID_COLUMN = '#';
/** 段の列（優先度の段を出す列。表の先頭に置く。plan/design-priority.md 4.5 節） */
const TIER_COLUMN = '段';
/** 段の無い課題の段の列のセル */
const NO_TIER = '—';
/** 生成の列（課題のファイルの cells には書かない） */
export const GENERATED_COLUMNS: readonly string[] = [ID_COLUMN, TIER_COLUMN];

const MARKER = /^<!-- backlog (\S+)(?: (\|.*\|))? -->$/;
/** 番号のない課題の名前（英小文字・数字・ハイフン） */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NUMBERED = /^(\d+(?:\.\d+)?)-(\d+)$/;

function slotOf(line: string): BacklogSlot | undefined {
  const m = MARKER.exec(line.trim());
  if (m === null) return undefined;
  if (m[2] === undefined) return { section: m[1]! };
  const columns = m[2]
    .split('|')
    .map((c) => c.trim())
    .filter((c) => c !== '');
  return { section: m[1]!, columns };
}

/** `#` の列のある節（名前が番号で、番号順に並べる） */
function isNumbered(slot: BacklogSlot): boolean {
  return slot.columns?.includes(ID_COLUMN) === true;
}

/** 雛形の印（書いた順） */
export function parseBacklogTemplate(template: string): BacklogSlot[] {
  return template.split('\n').flatMap((line) => slotOf(line) ?? []);
}

/** 節の中の並び: `#` の列のある節は番号順、ほかは order の小さい順（同じなら名前順） */
function sortItems(slot: BacklogSlot, items: readonly BacklogItem[]): BacklogItem[] {
  const numbered = isNumbered(slot);
  const num = (i: BacklogItem) => backlogNumber(i.name)?.n ?? NaN;
  return [...items].sort((a, b) =>
    numbered ? num(a) - num(b) : (a.order ?? 0) - (b.order ?? 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
}

function renderSlot(slot: BacklogSlot, items: readonly BacklogItem[], tiers: ReadonlyMap<string, string>): string[] {
  if (items.length === 0) return ['（なし）'];
  const sorted = sortItems(slot, items);
  if (slot.columns === undefined) return sorted.map((i) => `- ${i.text ?? ''}`);
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  return [
    '<!-- prettier-ignore -->',
    row(slot.columns),
    row(slot.columns.map(() => '---')),
    ...sorted.map((i) =>
      row(
        slot.columns!.map((c) =>
          c === ID_COLUMN ? i.name : c === TIER_COLUMN ? (tiers.get(i.name) ?? NO_TIER) : (i.cells?.[c] ?? ''),
        ),
      ),
    ),
  ];
}

/**
 * plan/backlog.md の中身（雛形の印を、その節の課題の表・箇条か「（なし）」に置き換える）。tiers は課題の名前 → 段（段の列に出す。
 * 無い課題は「—」）
 */
export function renderBacklog(
  template: string,
  items: readonly BacklogItem[],
  tiers: ReadonlyMap<string, string> = new Map(),
): string {
  return template
    .split('\n')
    .flatMap((line) => {
      const slot = slotOf(line);
      return slot === undefined
        ? [line]
        : renderSlot(
            slot,
            items.filter((i) => i.section === slot.section),
            tiers,
          );
    })
    .join('\n');
}

export type BacklogContext = {
  /** あるかを見る ID（検証記録・結論・録画・観測値） */
  ids: ReadonlySet<string>;
  /** plan/ からの相対パスのファイルがあるか */
  exists: (pathFromPlan: string) => boolean;
};

/** 文の中のリンクの先（外のリンクとページの中の印は除く。#… は外す） */
function relativeLinks(text: string): string[] {
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1]!)
    .filter((href) => !/^[a-z]+:/i.test(href) && !href.startsWith('#'))
    .map((href) => href.replace(/#.*$/, ''));
}

/** 課題のファイルと雛形の検査（plan/design-backlog-files.md 2.7 節）。問題の文の一覧 */
export function validateBacklog(
  slots: readonly BacklogSlot[],
  items: readonly BacklogItem[],
  ctx: BacklogContext,
): string[] {
  const errors: string[] = [];
  const bySection = new Map<string, BacklogSlot>();
  for (const s of slots) {
    if (bySection.has(s.section)) errors.push(`backlog の雛形: 節 ${s.section} の印が 2 つある`);
    // 段の列は先頭に置く（手で直した行の検査が、先頭のセルとして除く。withoutTierCell）
    if (s.columns !== undefined && s.columns.indexOf(TIER_COLUMN) > 0)
      errors.push(`backlog の雛形: 節 ${s.section} の ${TIER_COLUMN} の列は表の先頭に置く`);
    bySection.set(s.section, s);
  }
  for (const item of items) {
    const at = `records/backlog/${item.name}.json`;
    const slot = bySection.get(item.section);
    if (slot === undefined) {
      errors.push(`${at}: 節 ${item.section} が雛形（records/backlog/template.md）の印に無い`);
      continue;
    }
    const numbered = isNumbered(slot);
    const n = NUMBERED.exec(item.name);
    if (numbered && n?.[1] !== item.section)
      errors.push(`${at}: 節 ${item.section} の課題は、名前を番号（${item.section}-NN）にする`);
    if (!numbered && (n !== null || !SLUG.test(item.name)))
      errors.push(`${at}: 名前は英小文字・数字・ハイフンにし、番号（N-NN）の形にしない（番号は # の列のある節だけ）`);
    if (numbered && item.order !== undefined) errors.push(`${at}: 節 ${item.section} は番号順なので order を持たない`);
    if (!numbered && (typeof item.order !== 'number' || !Number.isFinite(item.order)))
      errors.push(`${at}: order（節の中の並び。数）が無い`);
    if (item.cells !== undefined && item.text !== undefined) errors.push(`${at}: cells と text の両方がある`);
    let texts: string[];
    if (slot.columns === undefined) {
      if (typeof item.text !== 'string' || item.text.trim() === '')
        errors.push(`${at}: 節 ${item.section} は箇条なので text が要る`);
      texts = [item.text ?? ''];
    } else {
      const want = slot.columns.filter((c) => !GENERATED_COLUMNS.includes(c));
      const got = Object.keys(item.cells ?? {});
      if (item.cells === undefined || want.join('\u0000') !== got.join('\u0000'))
        errors.push(
          `${at}: 節 ${item.section} は表なので cells の列を ${want.join('・')} の順にする（いま ${got.join('・') || 'なし'}）`,
        );
      texts = Object.values(item.cells ?? {});
      for (const t of texts)
        if (/(?<!\\)\|/.test(t)) errors.push(`${at}: セルにエスケープしていない | がある（\\| にする）`);
    }
    for (const t of texts) {
      if (typeof t !== 'string') {
        errors.push(`${at}: 文でない値がある`);
        continue;
      }
      if (/[\r\n]/.test(t)) errors.push(`${at}: 文に改行がある（1 行で書く）`);
      for (const r of idReferencesIn(t)) if (!ctx.ids.has(r.id)) errors.push(`${at}: ${r.id} が無い`);
      for (const href of relativeLinks(t))
        if (!ctx.exists(href)) errors.push(`${at}: リンクの先 ${href}（plan/ からの相対パス）が無い`);
    }
  }
  return errors;
}

/** 段の列の見出しか、段のセル（1 文字の英大文字か NO_TIER）で始まる表の行 */
const TIER_CELL = new RegExp(`^\\| (?:${TIER_COLUMN}|[A-Z]|${NO_TIER}) \\| `);

/**
 * plan/backlog.md の 1 行から、段の列（表の先頭の列）のセルを除く。段は作り直しのたびに変わりうるので、手で直した行の検査
 * （pr:prep）はこれを通した行どうしで比べる。段の列の無い表の行と、表でない行はそのまま
 */
export function withoutTierCell(line: string): string {
  return line.replace(TIER_CELL, '| ');
}

/** 番号の課題の名前（`2-44` など）。ほかは undefined */
export function backlogNumber(name: string): { section: string; n: number } | undefined {
  const m = NUMBERED.exec(name);
  return m === null ? undefined : { section: m[1]!, n: Number(m[2]) };
}

/** records/backlog/<名前>.json のパスから名前（雛形などは undefined） */
export function backlogNameOfPath(path: string): string | undefined {
  return /^records\/backlog\/([^/]+)\.json$/.exec(path.trim())?.[1];
}

/** 進み具合の書き写しを見る節（8 節と、その下の 8.2 節。plan/design-backlog-files.md 2.8 節） */
export function isIssueSection(section: string): boolean {
  return section === '8' || section.startsWith('8.');
}

/** 課題を足すときの置き場所（records:new backlog）。name はファイル名（.json を除く）、order は `#` の列の無い節だけ */
export type BacklogPlacement = { name: string; order?: number };

/**
 * 節 slot に課題を足すときの名前と order。`#` の列のある節は、その節の番号（手元の課題と、ほかのブランチが使った名前 taken）の
 * 最大の次（2-NN）で、name は渡さない。ほかの節は name が要り、order は節の末尾（最大を 10 の倍数に切り捨てて 10 足す）か、first なら
 * 先頭（最小 − 1）。誤りは文で返す
 */
export function backlogPlacement(
  slot: BacklogSlot,
  items: readonly BacklogItem[],
  opts: { name?: string; first?: boolean; taken?: readonly string[] },
): BacklogPlacement | string {
  if (isNumbered(slot)) {
    if (opts.name !== undefined)
      return `節 ${slot.section} の課題の名前は番号（${slot.section}-NN）で、道具が振る（--name は渡さない）`;
    const used = [...items.map((i) => i.name), ...(opts.taken ?? [])].flatMap((name) => {
      const b = backlogNumber(name);
      return b?.section === slot.section ? [b.n] : [];
    });
    return { name: `${slot.section}-${Math.max(0, ...used) + 1}` };
  }
  if (opts.name === undefined) return `節 ${slot.section} の課題には --name（英小文字・数字・ハイフン）が要る`;
  if (items.some((i) => i.name === opts.name)) return `課題 ${opts.name} が既にある`;
  const orders = items.filter((i) => i.section === slot.section && typeof i.order === 'number').map((i) => i.order!);
  if (orders.length === 0) return { name: opts.name, order: 10 };
  const order = opts.first === true ? Math.min(...orders) - 1 : Math.floor(Math.max(...orders) / 10) * 10 + 10;
  return { name: opts.name, order };
}
