// 検証の課題と仮説の結論の優先度の段（plan/design-priority.md）。第 1 段（4 節）: 前提（感度で効く最小構成の警告と dependsOn）・
// 許容外の残差・関わるキャラの数・期限から段を下書きし、人の上書き（課題の priority と records/priority/claims.json）を重ねる。
// 読む・検査・書くの純粋な部分。
import type { BacklogItem } from './backlog.ts';
import { observationIdsIn, type Claim } from './claims.ts';
import type { Residual } from './observations/run.ts';
import { sensitivityId, type ClaimRelevance, type SensitivityEntry } from './relevance.ts';

/** 段（4.2 節）。A が上。F は人だけが付ける */
export const TIERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type Tier = (typeof TIERS)[number];

/** 段の意味（4.2 節の表）。一覧の節の見出し */
export const TIER_MEANINGS: Readonly<Record<Tier, string>> = {
  A: '大きいと分かっている',
  B: '中くらいと分かっている',
  C: '大きいかもしれない（測れていない）',
  D: '手がかりが無い',
  E: '後に回す',
  F: '二度と候補に挙げない',
};

/** 人が書く欄（3.1・3.2 節）。結論の上書きの表は until を持たない */
export type PriorityFields = {
  tier?: Tier;
  reason?: string;
  dependsOn?: string[];
  until?: string;
};

/** 課題のファイルの priority を持つ形 */
export type PriorityBacklogItem = BacklogItem & { priority?: PriorityFields };

/** 境の値（records/priority/config.json。3.3 節）。どれもその段になる下限 */
export type PriorityConfig = {
  /** 影響（総ダメージの比） */
  impact: { A: number; B: number; C: number };
  /** 前提（感度で効く警告と dependsOn の件数） */
  prerequisite: { A: number; B: number };
  /** 範囲で段を上げる、関わるキャラの数 */
  rangeCharacters: number;
};

/** 段を付ける課題の節（3.1 節）。ほかの節（8.2 節を除く）は priority を持つものだけ */
export const PRIORITY_SECTIONS: readonly string[] = ['1.1', '1.2', '1.3', '2', '3', '6'];

/** 課題の題の列（2.2 節。キャラはここからだけ名前で引く） */
const TITLE_COLUMNS = ['課題', '見たいこと', '内容', '対象'];

const WEAPONS = ['AR', 'SMG', 'SG', 'MG', 'SR', 'RL'] as const;
const CLAIM_REF = /C-\d{4,}/g;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// ---- 関わるキャラ（2.2 節） ----

export type CharacterRef = { rid: number; name: string; weaponType: string };

/** 関わるキャラを引く材料。definedPlaces は結論 ID → 定義の claims に書かれた場所（definitionPlacesByClaim） */
export type CharacterLookup = {
  characters: readonly CharacterRef[];
  definedPlaces: ReadonlyMap<string, readonly string[]>;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 名前の前後が英字・数字・カタカナ（と名前の区切りの「・」「：」）に続いていれば当てない */
const nameRegExp = (name: string) =>
  new RegExp(`(?<![A-Za-z0-9ァ-ヶー・：])${escapeRegExp(name)}(?![A-Za-z0-9ァ-ヶー])`, 'g');

/** 文の中のキャラの名前。長い名前から当て、当てた所は消してから次を当てる（「アニス：スター」と「アニス」を二重に数えない） */
export function charactersInText(text: string, characters: readonly CharacterRef[]): Set<number> {
  const found = new Set<number>();
  let rest = text;
  for (const c of [...characters].sort((a, b) => b.name.length - a.name.length)) {
    const re = nameRegExp(c.name);
    if (!re.test(rest)) continue;
    found.add(c.rid);
    rest = rest.replace(re, '□');
  }
  return found;
}

/** 文の中の武器種（前後が英字でないもの）のキャラ全員 */
export function weaponCharactersInText(text: string, characters: readonly CharacterRef[]): Set<number> {
  const weapons = WEAPONS.filter((w) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`).test(text));
  return new Set(characters.filter((c) => weapons.some((w) => w === c.weaponType)).map((c) => c.rid));
}

/** 定義の場所の文字列（`data/skills/<rid>.json の …`）のキャラ */
function ridsOfPlaces(places: readonly string[]): Set<number> {
  return new Set(places.flatMap((p) => /data\/skills\/(\d+)\.json/.exec(p)?.[1] ?? []).map(Number));
}

/** 結論の関わるキャラ（2.2 節の順: 定義の場所 → 本文の名前 → 本文の武器種 → 機構なら全キャラ） */
export function claimCharacters(claim: Claim, lookup: CharacterLookup): Set<number> {
  const subject = claim.subject;
  const subjectPlaces = subject !== undefined && 'places' in subject ? subject.places : [];
  const places = ridsOfPlaces([...subjectPlaces, ...(lookup.definedPlaces.get(claim.id) ?? [])]);
  if (places.size > 0) return places;
  const named = charactersInText(claim.text, lookup.characters);
  if (named.size > 0) return named;
  const weapons = weaponCharactersInText(claim.text, lookup.characters);
  if (weapons.size > 0) return weapons;
  return subject !== undefined && 'mechanism' in subject ? new Set(lookup.characters.map((c) => c.rid)) : new Set();
}

// ---- 前提（2.3 節） ----

/** 仮説 → それを前提にする確定の結論。sensitive は感度で効く警告、weak は静的な判定だけか感度の計算が失敗した警告 */
export type Prerequisites = ReadonlyMap<string, { sensitive: ReadonlySet<string>; weak: ReadonlySet<string> }>;

/**
 * 最小構成の警告から、仮説ごとの前提を数える。警告の要素の理由（unconfirmedReason の「仮説 C-NNNN」）から仮説を引き、
 * 理由に「感度で効く」があり感度の結果に error が無ければ sensitive、ほかは weak
 */
export function prerequisitesOf(
  relevance: readonly ClaimRelevance[],
  sensitivity: ReadonlyMap<string, SensitivityEntry>,
): Prerequisites {
  const out = new Map<string, { sensitive: Set<string>; weak: Set<string> }>();
  for (const r of relevance)
    for (const w of r.warnings)
      for (const e of w.elements) {
        const sensitive =
          e.reason.includes('感度で効く') && sensitivity.get(sensitivityId(w.observation, e.name))?.error === undefined;
        for (const m of e.reason.matchAll(/仮説 (C-\d{4,})/g)) {
          const p = out.get(m[1]!) ?? { sensitive: new Set<string>(), weak: new Set<string>() };
          out.set(m[1]!, p);
          (sensitive ? p.sensitive : p.weak).add(r.claim);
        }
      }
  for (const p of out.values()) for (const c of p.sensitive) p.weak.delete(c);
  return out;
}

// ---- 残差（2.4 節） ----

/**
 * 許容外の観測値のうち、ダメージの % に直せるもの（種類が total か hit）の差の比（絶対値）。許容が比ならその差、差なら 差 ÷ 実測、
 * 値が列なら要素ごとの 差 ÷ 実測 の最大
 */
export function damageResiduals(residuals: readonly Residual[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of residuals) {
    const o = r.observation;
    if (r.status !== 'outside' || (o.kind !== 'total' && o.kind !== 'hit') || r.predicted === null) continue;
    const tolerance = o.compare?.tolerance;
    if (tolerance === undefined) continue;
    let ratio: number | undefined;
    if ('rel' in tolerance) ratio = r.diff === null ? undefined : Math.abs(r.diff);
    else if (typeof o.value === 'number' && typeof r.predicted === 'number')
      ratio = o.value === 0 ? undefined : Math.abs((r.predicted - o.value) / o.value);
    else if (Array.isArray(o.value) && Array.isArray(r.predicted) && o.value.length === r.predicted.length) {
      const predicted = r.predicted;
      const ratios = o.value.flatMap((v, i) => (v === 0 ? [] : [Math.abs((predicted[i]! - v) / v)]));
      ratio = ratios.length === 0 ? undefined : Math.max(...ratios);
    }
    if (ratio !== undefined && Number.isFinite(ratio)) out.set(o.id, ratio);
  }
  return out;
}

// ---- 行と段（4.1〜4.4 節） ----

export type PriorityRow = {
  /** 課題の名前か C-ID */
  id: string;
  kind: 'backlog' | 'claim';
  /** 題（課題の題の列か結論の本文） */
  title: string;
  /** 行にまとめた仮説の結論 */
  claims: string[];
  tier: Tier;
  reason: string;
  /** 期限の中なら終わりの日 */
  until?: string;
  /** 並びの材料 */
  prerequisite: number;
  impact?: number;
};

export type PriorityInput = {
  backlog: readonly PriorityBacklogItem[];
  claims: readonly Claim[];
  /** 結論の上書きの表（C-ID → 欄） */
  overrides: Readonly<Record<string, PriorityFields>>;
  config: PriorityConfig;
  prerequisites: Prerequisites;
  /** 観測値 ID → ダメージの比（damageResiduals） */
  damage: ReadonlyMap<string, number>;
  characters: CharacterLookup;
  /** 生成した日（日本時間の YYYY-MM-DD） */
  today: string;
};

/** 段を付ける課題か（3.1 節） */
export function isPriorityBacklog(item: PriorityBacklogItem): boolean {
  if (item.section === '8.2') return false;
  return PRIORITY_SECTIONS.includes(item.section) || item.priority !== undefined;
}

/** 課題の本文（表の節はセルを、箇条の節は本文を） */
function backlogText(item: BacklogItem): string {
  return item.text ?? Object.values(item.cells ?? {}).join(' ');
}

function backlogTitle(item: BacklogItem): string {
  if (item.text !== undefined) return item.text;
  const cells = item.cells ?? {};
  const titled = TITLE_COLUMNS.flatMap((c) => cells[c] ?? []);
  return titled.length > 0 ? titled.join(' ') : (Object.values(cells)[0] ?? '');
}

const percent = (r: number) => `${(r * 100).toFixed(r < 0.001 ? 3 : r < 0.01 ? 2 : 1)}%`;
const tierIndex = (t: Tier) => TIERS.indexOf(t);

type Draft = { tier: Tier; reason: string };

/** 観点ごとの段を出し、いちばん上を採る（4.2 節） */
function draftTier(
  x: {
    prerequisite: { count: number; example?: string };
    weak: { count: number; example?: string };
    impact?: { ratio: number; observation: string };
    characters: number;
  },
  config: PriorityConfig,
): Draft {
  const wide = x.characters >= config.rangeCharacters;
  const candidates: Draft[] = [];
  const pre = x.prerequisite;
  const preReason = `前提: ${pre.count} 件（${pre.example ?? ''}${pre.count > 1 ? ' ほか' : ''}）`;
  if (pre.count >= config.prerequisite.A) candidates.push({ tier: 'A', reason: preReason });
  else if (pre.count >= config.prerequisite.B) candidates.push({ tier: 'B', reason: preReason });
  const imp = x.impact;
  if (imp !== undefined) {
    const base = `影響: 残差 \`${imp.observation}\` ${percent(imp.ratio)}`;
    if (imp.ratio >= config.impact.A) candidates.push({ tier: 'A', reason: base });
    else if (imp.ratio >= config.impact.B) candidates.push({ tier: 'B', reason: base });
    else if (imp.ratio >= config.impact.C)
      candidates.push(
        wide ? { tier: 'B', reason: `${base}、範囲で上げた（${x.characters} 人）` } : { tier: 'C', reason: base },
      );
  } else if (wide) candidates.push({ tier: 'C', reason: `範囲: 関わるキャラ ${x.characters} 人（影響は不明）` });
  if (x.weak.count > 0)
    candidates.push({
      tier: 'C',
      reason: `前提: 静的な判定か計算できない警告だけ（${x.weak.count} 件。${x.weak.example ?? ''}${x.weak.count > 1 ? ' ほか' : ''}）`,
    });
  const best = candidates.sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier))[0];
  if (best !== undefined) return best;
  if (imp !== undefined)
    return { tier: 'E', reason: `影響: 残差 \`${imp.observation}\` ${percent(imp.ratio)}（小さい）` };
  return { tier: 'D', reason: '—' };
}

/** 課題・結論の dependsOn の逆向き（挙げられた ID → 挙げた行の ID） */
function dependentsOf(input: PriorityInput): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (from: string, fields: PriorityFields | undefined) => {
    for (const to of fields?.dependsOn ?? []) out.set(to, (out.get(to) ?? new Set()).add(from));
  };
  for (const item of input.backlog) if (isPriorityBacklog(item)) add(item.name, item.priority);
  for (const [id, fields] of Object.entries(input.overrides)) add(id, fields);
  return out;
}

/** 行と段（4.1・4.2 節）。並びは renderPriority が決める */
export function priorityRows(input: PriorityInput): PriorityRow[] {
  const byId = new Map(input.claims.map((c) => [c.id, c]));
  const isHypothesis = (id: string) => byId.get(id)?.state === '仮説';
  const dependents = dependentsOf(input);
  const characterCount = (claimIds: readonly string[], extra: ReadonlySet<number>) => {
    const all = new Set(extra);
    for (const id of claimIds) for (const rid of claimCharacters(byId.get(id)!, input.characters)) all.add(rid);
    return all.size;
  };
  const rowOf = (
    id: string,
    kind: PriorityRow['kind'],
    title: string,
    claimIds: string[],
    observations: readonly string[],
    extraCharacters: ReadonlySet<number>,
    fields: PriorityFields | undefined,
  ): PriorityRow => {
    const sensitive = new Set<string>();
    const weak = new Set<string>();
    for (const c of claimIds) {
      const p = input.prerequisites.get(c);
      p?.sensitive.forEach((x) => sensitive.add(x));
      p?.weak.forEach((x) => weak.add(x));
    }
    for (const key of [id, ...claimIds]) dependents.get(key)?.forEach((x) => x !== id && sensitive.add(x));
    for (const x of sensitive) weak.delete(x);
    const allObservations = new Set([...observations, ...claimIds.flatMap((c) => byId.get(c)!.observations)]);
    let impact: { ratio: number; observation: string } | undefined;
    for (const o of [...allObservations].sort()) {
      const ratio = input.damage.get(o);
      if (ratio !== undefined && (impact === undefined || ratio > impact.ratio)) impact = { ratio, observation: o };
    }
    const first = (s: ReadonlySet<string>) => [...s].sort()[0];
    const draft = draftTier(
      {
        prerequisite: { count: sensitive.size, example: first(sensitive) },
        weak: { count: weak.size, example: first(weak) },
        impact,
        characters: characterCount(claimIds, extraCharacters),
      },
      input.config,
    );
    const overridden = fields?.tier !== undefined;
    const until = fields?.until !== undefined && fields.until >= input.today ? fields.until : undefined;
    return {
      id,
      kind,
      title,
      claims: claimIds,
      tier: fields?.tier ?? draft.tier,
      reason: overridden ? `上書き: ${fields.reason ?? ''}` : draft.reason,
      ...(until === undefined ? {} : { until }),
      prerequisite: sensitive.size,
      ...(impact === undefined ? {} : { impact: impact.ratio }),
    };
  };

  const rows: PriorityRow[] = [];
  const covered = new Set<string>();
  for (const item of input.backlog) {
    if (!isPriorityBacklog(item)) continue;
    const text = backlogText(item);
    const claimIds = [...new Set(text.match(CLAIM_REF) ?? [])].filter(isHypothesis).sort();
    claimIds.forEach((c) => covered.add(c));
    const title = backlogTitle(item);
    const extra = new Set([
      ...charactersInText(title, input.characters.characters),
      ...weaponCharactersInText(title, input.characters.characters),
    ]);
    rows.push(rowOf(item.name, 'backlog', title, claimIds, observationIdsIn(text), extra, item.priority));
  }
  for (const c of input.claims) {
    if (c.state !== '仮説' || covered.has(c.id)) continue;
    rows.push(rowOf(c.id, 'claim', c.text, [c.id], [], new Set(), input.overrides[c.id]));
  }
  return rows;
}

/** どの課題の本文にも、どの結論の根拠にも無い、ダメージの % に直せる許容外の観測値（2.4 節） */
export function unlinkedDamageResiduals(
  damage: ReadonlyMap<string, number>,
  backlog: readonly BacklogItem[],
  claims: readonly Claim[],
): [string, number][] {
  const linked = new Set([
    ...backlog.flatMap((b) => observationIdsIn(backlogText(b))),
    ...claims.flatMap((c) => c.observations),
  ]);
  return [...damage].filter(([id]) => !linked.has(id)).sort(([a], [b]) => a.localeCompare(b));
}

// ---- 書く（4.5 節） ----

const cell = (s: string) => s.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|');
const clip = (s: string, n = 80) => {
  const flat = cell(s);
  return [...flat].length > n ? `${[...flat].slice(0, n).join('')}…` : flat;
};

function sortRows(rows: readonly PriorityRow[]): PriorityRow[] {
  return [...rows].sort(
    (a, b) => b.prerequisite - a.prerequisite || (b.impact ?? -1) - (a.impact ?? -1) || a.id.localeCompare(b.id, 'en'),
  );
}

function rowLine(r: PriorityRow, withTier: boolean): string {
  const id = r.kind === 'backlog' ? `\`${r.id}\`` : r.id;
  const cells = [
    id,
    ...(withTier ? [r.tier, r.until ?? ''] : []),
    cell(r.reason),
    r.kind === 'backlog' ? r.claims.join('・') || '—' : '—',
    clip(r.title),
  ];
  return `| ${cells.join(' | ')} |`;
}

/** plan/priority.md の中身 */
export function renderPriority(rows: readonly PriorityRow[], unlinked: readonly [string, number][]): string {
  const lines = [
    '# 優先度の一覧',
    '',
    '- **このファイルは生成する（手で書かない）**。`npm run records:check` が、課題（`records/backlog/`）・仮説の結論・最小構成の検査・残差から作り直す（[design-priority.md](design-priority.md)）。',
    '- 何のための文書か: 検証に関わる課題と仮説の結論を、優先度の段（A〜F）ごとに並べたもの。課題が仮説の結論を指していれば、その課題の行にまとめる。段の決め方は [design-priority.md](design-priority.md) 4.2 節、使い方は [verification-guide.md](verification-guide.md) 3 節。',
    '- 段を直すときは、課題の `priority` か `records/priority/claims.json` に上書きと理由を書く。境の値は `records/priority/config.json`。',
    '- 節の中は、前提の数・残差の大きさ・ID の順に並べる。',
    '',
  ];
  const head = (withTier: boolean) => [
    '<!-- prettier-ignore -->',
    `| 行 | ${withTier ? '段 | 終わりの日 | ' : ''}理由 | まとめた仮説 | 題 |`,
    `| --- | ${withTier ? '--- | --- | ' : ''}--- | --- | --- |`,
  ];
  const timed = sortRows(rows.filter((r) => r.until !== undefined)).sort((a, b) =>
    (a.until ?? '').localeCompare(b.until ?? ''),
  );
  lines.push('## 期限のあるもの', '');
  if (timed.length === 0) lines.push('（なし）', '');
  else lines.push(...head(true), ...timed.map((r) => rowLine(r, true)), '');
  for (const t of TIERS) {
    const inTier = sortRows(rows.filter((r) => r.tier === t && r.until === undefined));
    lines.push(`## ${t}: ${TIER_MEANINGS[t]}（${inTier.length} 行）`, '');
    if (inTier.length === 0) lines.push('（なし）', '');
    else lines.push(...head(false), ...inTier.map((r) => rowLine(r, false)), '');
  }
  lines.push('## どの行にも結び付かない許容外の残差', '');
  lines.push(
    'ダメージの % に直せる許容外の観測値のうち、どの課題の本文にも、どの結論の根拠にも無いもの。課題に起票する手がかり。',
    '',
  );
  if (unlinked.length === 0) lines.push('（なし）', '');
  else
    lines.push(
      '<!-- prettier-ignore -->',
      '| 観測値 | 差 |',
      '| --- | --- |',
      ...unlinked.map(([id, r]) => `| \`${id}\` | ${percent(r)} |`),
      '',
    );
  return lines.join('\n');
}

// ---- 検査と知らせ（3.1・3.2・4.4 節） ----

const FIELD_KEYS = ['tier', 'reason', 'dependsOn', 'until'] as const;

function fieldErrors(
  at: string,
  fields: unknown,
  allowUntil: boolean,
  target: (id: string) => string | undefined,
): string[] {
  if (typeof fields !== 'object' || fields === null || Array.isArray(fields))
    return [`${at}: 欄の組（オブジェクト）にする`];
  const f = fields as Record<string, unknown>;
  const keys = Object.keys(f);
  const errors: string[] = [];
  const allowed: readonly string[] = allowUntil ? FIELD_KEYS : FIELD_KEYS.filter((k) => k !== 'until');
  if (keys.length === 0) errors.push(`${at}: 欄が 1 つも無い（空の {} は書かない）`);
  for (const k of keys) if (!allowed.includes(k)) errors.push(`${at}: 知らない欄 ${k}（${allowed.join('・')}）`);
  if (f.tier !== undefined && !TIERS.includes(f.tier as Tier))
    errors.push(`${at}: tier は ${TIERS.join('・')} のどれか`);
  if (f.tier !== undefined && f.reason === undefined) errors.push(`${at}: tier を書いたら reason（理由）も書く`);
  if (f.reason !== undefined && (typeof f.reason !== 'string' || f.reason.trim() === '' || /[\r\n]/.test(f.reason)))
    errors.push(`${at}: reason は 1 行の文`);
  if (
    f.until !== undefined &&
    (typeof f.until !== 'string' || !DATE.test(f.until) || Number.isNaN(Date.parse(f.until)))
  )
    errors.push(`${at}: until は YYYY-MM-DD の日付`);
  if (f.dependsOn !== undefined) {
    if (!Array.isArray(f.dependsOn) || f.dependsOn.some((x) => typeof x !== 'string'))
      errors.push(`${at}: dependsOn は ID（C-NNNN か課題の名前）の並び`);
    else
      for (const id of f.dependsOn as string[]) {
        const problem = target(id);
        if (problem !== undefined) errors.push(`${at}: dependsOn の ${id} は${problem}`);
      }
  }
  return errors;
}

/** dependsOn の循環（A → B → A）。見つけた循環を「A → B → A」の文で返す */
function dependencyCycles(edges: ReadonlyMap<string, readonly string[]>): string[] {
  const out: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  const visit = (id: string, path: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') {
      out.push([...path.slice(path.indexOf(id)), id].join(' → '));
      return;
    }
    state.set(id, 'open');
    for (const next of edges.get(id) ?? []) visit(next, [...path, id]);
    state.set(id, 'done');
  };
  for (const id of [...edges.keys()].sort()) visit(id, []);
  return out;
}

/** 課題の priority と結論の上書きの表と境の値の検査。問題の文の一覧 */
export function validatePriority(
  backlog: readonly PriorityBacklogItem[],
  overrides: unknown,
  claims: readonly Pick<Claim, 'id' | 'state'>[],
  config: unknown,
): string[] {
  const errors: string[] = [];
  const state = new Map(claims.map((c) => [c.id, c.state]));
  const open = new Map(backlog.map((b) => [b.name, b.section]));
  const target = (self: string) => (id: string) => {
    if (id === self) return '自分自身';
    if (/^C-\d{4,}$/.test(id)) {
      const s = state.get(id);
      return s === undefined ? '無い結論' : s === '仮説' ? undefined : `${s}の結論（仮説でなくなった。消す）`;
    }
    const section = open.get(id);
    return section === undefined ? '無い課題' : section === '8.2' ? '閉じた課題（消す）' : undefined;
  };
  const edges = new Map<string, string[]>();
  for (const item of backlog) {
    if (item.priority === undefined) continue;
    errors.push(
      ...fieldErrors(`records/backlog/${item.name}.json の priority`, item.priority, true, target(item.name)),
    );
    if (Array.isArray(item.priority.dependsOn)) edges.set(item.name, item.priority.dependsOn);
  }
  const at = 'records/priority/claims.json';
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides))
    errors.push(`${at}: C-ID → 欄の組にする`);
  else
    for (const [id, fields] of Object.entries(overrides as Record<string, unknown>)) {
      const s = state.get(id);
      if (s !== '仮説') {
        errors.push(`${at}: ${id} は${s === undefined ? '無い結論' : `${s}の結論（仮説でなくなった。行を消す）`}`);
        continue;
      }
      errors.push(...fieldErrors(`${at} の ${id}`, fields, false, target(id)));
      const deps = (fields as PriorityFields).dependsOn;
      if (Array.isArray(deps)) edges.set(id, deps);
    }
  for (const cycle of dependencyCycles(edges)) errors.push(`priority の dependsOn が循環している: ${cycle}`);
  errors.push(...configErrors(config));
  return errors;
}

function configErrors(config: unknown): string[] {
  const at = 'records/priority/config.json';
  const c = config as Partial<PriorityConfig> | null;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (typeof c !== 'object' || c === null) return [`${at}: 欄の組にする`];
  const errors: string[] = [];
  if (
    !num(c.impact?.A) ||
    !num(c.impact?.B) ||
    !num(c.impact?.C) ||
    !(c.impact!.A >= c.impact!.B && c.impact!.B >= c.impact!.C)
  )
    errors.push(`${at}: impact は A ≥ B ≥ C の比（0 以上の数）`);
  if (!num(c.prerequisite?.A) || !num(c.prerequisite?.B) || !(c.prerequisite!.A >= c.prerequisite!.B))
    errors.push(`${at}: prerequisite は A ≥ B の件数`);
  if (!num(c.rangeCharacters)) errors.push(`${at}: rangeCharacters は 0 以上の数`);
  return errors;
}

/** 過ぎた until の知らせ（止めない。4.4 節） */
export function expiredUntilNotices(backlog: readonly PriorityBacklogItem[], today: string): string[] {
  return backlog.flatMap((b) =>
    b.priority?.until !== undefined && b.priority.until < today
      ? [
          `records/backlog/${b.name}.json の priority.until（${b.priority.until}）が過ぎた。期限の扱いから外した（欄を消してよい）`,
        ]
      : [],
  );
}

/** 日本時間の今日（YYYY-MM-DD）。CI は UTC で動くので、OS の時刻帯に頼らない（4.4 節） */
export function todayInJapan(now = new Date()): string {
  return new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
