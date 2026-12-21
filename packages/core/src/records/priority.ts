// 検証の課題と仮説の結論の優先度の段（plan/design-priority.md）。前提（感度で効く最小構成の警告と dependsOn）・許容外の残差・
// 代表の編成の sim の差（5 節。priorityImpact.ts）・関わるキャラの数・期限から段を下書きし、人の上書き（課題の priority と
// records/priority/claims.json）を重ねる。読む・検査・書くの純粋な部分。
import type { BacklogItem } from './backlog.ts';
import { observationIdsIn, type Claim } from './claims.ts';
import { C_ID } from '../ids.ts';
import type { Residual } from './observations/run.ts';
import { idReferencesIn } from './references.ts';
import type { ImpactEntry } from './priorityImpact.ts';
import type { ClaimRelevance } from './relevance.ts';
import { WEAPON_TYPES } from '../weapons.ts';
import type { WeaponType } from '../types.ts';

/** 段（4.2 節）。A が上。F は人だけが付ける */
const TIERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type Tier = (typeof TIERS)[number];

/** 段の意味（4.2 節の表）。一覧の節の見出し */
const TIER_MEANINGS: Readonly<Record<Tier, string>> = {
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
  /** 効果の有無が問いの行（sim の差をそのまま影響の段にする。7.5 の 1） */
  alternative?: 'minus';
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
  /** 代表の編成の相棒（resourceId。表の順に取る。5.3 節。検査は priorityImpact.ts の partnerErrors） */
  partners: number[];
};

/** 段を付ける課題の節（3.1 節）。ほかの節（8.2 節を除く）は priority を持つものだけ */
const PRIORITY_SECTIONS: readonly string[] = ['1.1', '1.2', '1.3', '2', '3', '6'];

/** 課題の題の列（2.2 節。キャラはここからだけ名前で引く） */
const TITLE_COLUMNS = ['課題', '見たいこと', '内容', '対象'];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 暦にある日付か（Date.parse は 2 月 30 日などを翌月にずらして通すので、作り直して同じ日に戻るかで見る） */
function isCalendarDate(ymd: string): boolean {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toISOString().slice(0, 10) === ymd;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 文の中の結論の ID（references.ts の境の付いた拾い方） */
const claimIdsIn = (text: string) => idReferencesIn(text).flatMap((r) => (r.kind === 'claim' ? [r.id] : []));

// ---- 関わるキャラ（2.2 節） ----

export type CharacterRef = { rid: number; name: string; weaponType: WeaponType };

/** 関わるキャラを引く材料。definedPlaces は結論 ID → 定義の claims に書かれた場所（definitionPlacesByClaim） */
export type CharacterLookup = {
  characters: readonly CharacterRef[];
  definedPlaces: ReadonlyMap<string, readonly string[]>;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** キャラの一覧ごとに、名前の長い順に並べた当て方（一覧は records:check の間ずっと同じなので 1 回だけ作る） */
const namePatterns = new WeakMap<readonly CharacterRef[], { rid: number; re: RegExp }[]>();

/** 名前の前後が英字・数字・カタカナに続いていれば当てない（並べる区切りの「・」の後は当てる） */
function patternsOf(characters: readonly CharacterRef[]): { rid: number; re: RegExp }[] {
  let patterns = namePatterns.get(characters);
  if (patterns === undefined) {
    patterns = [...characters]
      .sort((a, b) => b.name.length - a.name.length)
      .map((c) => ({
        rid: c.rid,
        re: new RegExp(`(?<![A-Za-z0-9ァ-ヶー])${escapeRegExp(c.name)}(?![A-Za-z0-9ァ-ヶー])`, 'g'),
      }));
    namePatterns.set(characters, patterns);
  }
  return patterns;
}

/** 文の中のキャラの名前。長い名前から当て、当てた所は消してから次を当てる（「アニス：スター」と「アニス」を二重に数えない） */
export function charactersInText(text: string, characters: readonly CharacterRef[]): Set<number> {
  const found = new Set<number>();
  let rest = text;
  for (const { rid, re } of patternsOf(characters)) {
    re.lastIndex = 0;
    if (!re.test(rest)) continue;
    found.add(rid);
    rest = rest.replace(re, '□');
  }
  return found;
}

/** 文の中の武器種（前後が英字でないもの）のキャラ全員 */
export function weaponCharactersInText(text: string, characters: readonly CharacterRef[]): Set<number> {
  const weapons = WEAPON_TYPES.filter((w) => new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`).test(text));
  return new Set(characters.filter((c) => weapons.includes(c.weaponType)).map((c) => c.rid));
}

/** 定義の場所の文字列（`data/skills/<rid>.json の …`）のキャラ */
function ridsOfPlaces(places: readonly string[]): Set<number> {
  return new Set(places.flatMap((p) => /data\/skills\/(\d+)\.json/.exec(p)?.[1] ?? []).map(Number));
}

/**
 * 結論の関わるキャラ（2.2 節の順: 定義の場所 → 本文の名前 → 本文の武器種 → 機構なら全キャラ）。機構の結論は、本文に武器種があれば
 * 名前より先に武器種全体を引く（撮ったキャラの名前を書いた、武器種全体の話が多いため。plan/design-priority-tune.md 2.2 節）
 */
export function claimCharacters(claim: Claim, lookup: CharacterLookup): Set<number> {
  const subject = claim.subject;
  const subjectPlaces = subject !== undefined && 'places' in subject ? subject.places : [];
  const places = ridsOfPlaces([...subjectPlaces, ...(lookup.definedPlaces.get(claim.id) ?? [])]);
  if (places.size > 0) return places;
  const mechanism = subject !== undefined && 'mechanism' in subject;
  const weapons = weaponCharactersInText(claim.text, lookup.characters);
  if (mechanism && weapons.size > 0) return weapons;
  const named = charactersInText(claim.text, lookup.characters);
  if (named.size > 0) return named;
  if (weapons.size > 0) return weapons;
  return mechanism ? new Set(lookup.characters.map((c) => c.rid)) : new Set();
}

// ---- 前提（2.3 節） ----

/**
 * 仮説 → それを前提にする確定の結論。sensitive は感度で効く警告、weak は静的な判定だけか感度の計算が失敗した警告（sensitive と
 * 重なりうる。行で合わせてから除く）
 */
export type Prerequisites = ReadonlyMap<string, { sensitive: ReadonlySet<string>; weak: ReadonlySet<string> }>;

/** 最小構成の警告の要素の、開いた仮説（hypotheses）と感度の結果（sensitivity）から、仮説ごとの前提を数える */
export function prerequisitesOf(relevance: readonly ClaimRelevance[]): Prerequisites {
  const out = new Map<string, { sensitive: Set<string>; weak: Set<string> }>();
  for (const r of relevance)
    for (const w of r.warnings)
      for (const e of w.elements)
        for (const h of e.hypotheses ?? []) {
          const p = out.get(h) ?? { sensitive: new Set<string>(), weak: new Set<string>() };
          out.set(h, p);
          (e.sensitivity === 'effective' ? p.sensitive : p.weak).add(r.claim);
        }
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
  /** 仮説 ID → 代表の編成の sim の差（records/priority/impact.json のうち鍵の合うもの。5 節） */
  impacts?: ReadonlyMap<string, ImpactEntry>;
};

/** 段を付ける課題か（3.1 節） */
function isPriorityBacklog(item: PriorityBacklogItem): boolean {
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

/** 「n 件（例 ほか）」 */
function countWithExample(ids: ReadonlySet<string>): string {
  const first = [...ids].sort()[0] ?? '';
  return `${ids.size} 件（${first}${ids.size > 1 ? ' ほか' : ''}）`;
}

type Draft = { tier: Tier; reason: string };

/**
 * 行の sim の差（5 節）。ratio は測れた仮説の差の最大、bounded は行の仮説が全部測れた（ratio が上限になる）か、unknown は測れなかった理由。
 * 行の仮説のどれも sim の対象でなければ undefined
 */
type SimImpact = { ratio?: { value: number; claim: string }; bounded: boolean; unknown?: string };

function simImpactOf(claimIds: readonly string[], impacts: ReadonlyMap<string, ImpactEntry> | undefined) {
  if (impacts === undefined) return undefined;
  const entries = claimIds.flatMap((id) => impacts.get(id) ?? []);
  if (entries.length === 0) return undefined;
  const unknowns = new Set(entries.flatMap((e) => e.unknown?.split('・') ?? []));
  // sim の対象でない仮説（機構・notes だけ）があれば、行の上限にならない
  if (entries.length < claimIds.length) unknowns.add('sim の対象でない仮説がある');
  let ratio: SimImpact['ratio'];
  for (const e of entries)
    if (e.ratio !== null && (ratio === undefined || e.ratio > ratio.value)) ratio = { value: e.ratio, claim: e.claim };
  const out: SimImpact = { bounded: entries.length === claimIds.length && unknowns.size === 0 };
  if (ratio !== undefined) out.ratio = ratio;
  if (unknowns.size > 0) out.unknown = [...unknowns].sort().join('・');
  return out;
}

/** 影響の段（4.2 節。影響 1〜2% は範囲で B に上げる）。C の境に届かなければ undefined */
function impactDraft(ratio: number, base: string, wide: boolean, characters: number, config: PriorityConfig) {
  if (ratio >= config.impact.A) return { tier: 'A' as const, reason: base };
  if (ratio >= config.impact.B) return { tier: 'B' as const, reason: base };
  if (ratio >= config.impact.C)
    return wide
      ? { tier: 'B' as const, reason: `${base}、範囲で上げた（${characters} 人）` }
      : { tier: 'C' as const, reason: base };
  return undefined;
}

/**
 * 観点ごとの段を出し、いちばん上を採る（4.2 節）。impact は影響の値（残差か、alternative が minus の行の sim の差）。upper は sim の差を
 * 上限としてだけ使う行の差（1% 未満と分かれば E、1% 以上なら段を上げずに理由に出す。7.5 の 1）
 */
function draftTier(
  x: {
    sensitive: ReadonlySet<string>;
    weak: ReadonlySet<string>;
    impact?: { ratio: number; text: string };
    upper?: SimImpact;
    characters: number;
  },
  config: PriorityConfig,
): Draft {
  const wide = x.characters >= config.rangeCharacters;
  const candidates: Draft[] = [];
  const pre = x.sensitive.size;
  const preReason = `前提: ${countWithExample(x.sensitive)}`;
  if (pre >= config.prerequisite.A) candidates.push({ tier: 'A', reason: preReason });
  else if (pre >= config.prerequisite.B) candidates.push({ tier: 'B', reason: preReason });
  const imp = x.impact;
  const impReason = imp === undefined ? '' : `影響: ${imp.text}`;
  if (imp !== undefined) {
    const d = impactDraft(imp.ratio, impReason, wide, x.characters, config);
    if (d !== undefined) candidates.push(d);
  }
  const { ratio: upper, bounded = false, unknown } = x.upper ?? {};
  const upperReason = upper === undefined ? '' : `影響: sim の差の上限 ${percent(upper.value)}（${upper.claim}）`;
  // 上限が 1% 未満と分かった（行の仮説が全部測れた）
  const smallUpper = upper !== undefined && bounded && upper.value < config.impact.C;
  if (imp === undefined && !smallUpper && wide)
    candidates.push({ tier: 'C', reason: `範囲: 関わるキャラ ${x.characters} 人（影響は不明）` });
  if (x.weak.size > 0)
    candidates.push({ tier: 'C', reason: `前提: 静的な判定か計算できない警告だけ ${countWithExample(x.weak)}` });
  const best = candidates.sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier))[0];
  if (best !== undefined) return best;
  if (imp !== undefined) return { tier: 'E', reason: `${impReason}（小さい）` };
  if (smallUpper) return { tier: 'E', reason: `${upperReason}（小さい）` };
  if (upper !== undefined && upper.value >= config.impact.C)
    return { tier: 'D', reason: `${upperReason}（段は上げない）` };
  if (unknown !== undefined) return { tier: 'D', reason: `影響: sim で測れない（${unknown}）` };
  return { tier: 'D', reason: '—' };
}

/** 課題・結論の dependsOn の逆向き（挙げられた ID → 挙げた行の ID）。閉じた課題の欄は数えない */
function dependentsOf(input: PriorityInput): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (from: string, fields: PriorityFields | undefined) => {
    for (const to of fields?.dependsOn ?? []) out.set(to, (out.get(to) ?? new Set()).add(from));
  };
  for (const item of input.backlog) if (item.section !== '8.2') add(item.name, item.priority);
  for (const [id, fields] of Object.entries(input.overrides)) add(id, fields);
  return out;
}

/** 1 行の材料 */
type RowSource = {
  id: string;
  kind: PriorityRow['kind'];
  title: string;
  claimIds: string[];
  /** 課題の本文が指す観測値（結論の行は、結論の根拠だけを見る） */
  observations: readonly string[];
  /** 課題の題の列から引いたキャラ */
  extraCharacters: ReadonlySet<number>;
  fields: PriorityFields | undefined;
};

type RowContext = {
  input: PriorityInput;
  byId: ReadonlyMap<string, Claim>;
  dependents: ReadonlyMap<string, ReadonlySet<string>>;
};

function rowOf(src: RowSource, { input, byId, dependents }: RowContext): PriorityRow {
  const claims = src.claimIds.map((c) => byId.get(c)!);
  const sensitive = new Set<string>();
  const weak = new Set<string>();
  for (const c of src.claimIds) {
    const p = input.prerequisites.get(c);
    p?.sensitive.forEach((x) => sensitive.add(x));
    p?.weak.forEach((x) => weak.add(x));
  }
  for (const key of [src.id, ...src.claimIds]) dependents.get(key)?.forEach((x) => x !== src.id && sensitive.add(x));
  for (const x of sensitive) weak.delete(x);
  let impact: { ratio: number; text: string } | undefined;
  for (const o of [...new Set([...src.observations, ...claims.flatMap((c) => c.observations)])].sort()) {
    const ratio = input.damage.get(o);
    if (ratio !== undefined && (impact === undefined || ratio > impact.ratio))
      impact = { ratio, text: `残差 \`${o}\` ${percent(ratio)}` };
  }
  const characters = new Set(src.extraCharacters);
  for (const c of claims) for (const rid of claimCharacters(c, input.characters)) characters.add(rid);
  const { fields } = src;
  const sim = simImpactOf(src.claimIds, input.impacts);
  // 効果の有無が問いの行（alternative が minus）は、sim の差をそのまま影響にする（残差と大きいほう）。測れない組があれば、測れた差は
  // 下限なので、境に届くときだけ使う
  const exact =
    fields?.alternative === 'minus' &&
    sim?.ratio !== undefined &&
    (sim.bounded || sim.ratio.value >= input.config.impact.C)
      ? sim.ratio
      : undefined;
  if (exact !== undefined && (impact === undefined || exact.value > impact.ratio))
    impact = { ratio: exact.value, text: `sim の差 ${percent(exact.value)}（${exact.claim}）` };
  // 影響に使わなかった sim は、上限か測れない理由として出す
  const upper = exact === undefined ? sim : undefined;
  const draft = draftTier(
    {
      sensitive,
      weak,
      ...(impact === undefined ? {} : { impact }),
      ...(upper === undefined ? {} : { upper }),
      characters: characters.size,
    },
    input.config,
  );
  const until = fields?.until !== undefined && fields.until >= input.today ? fields.until : undefined;
  return {
    id: src.id,
    kind: src.kind,
    title: src.title,
    claims: src.claimIds,
    tier: fields?.tier ?? draft.tier,
    reason: fields?.tier !== undefined ? `上書き: ${fields.reason ?? ''}` : draft.reason,
    ...(until === undefined ? {} : { until }),
    prerequisite: sensitive.size,
    ...(impact === undefined ? {} : { impact: impact.ratio }),
  };
}

/** 行と段（4.1・4.2 節）。並びは renderPriority が決める */
export function priorityRows(input: PriorityInput): PriorityRow[] {
  const byId = new Map(input.claims.map((c) => [c.id, c]));
  const ctx: RowContext = { input, byId, dependents: dependentsOf(input) };
  const rows: PriorityRow[] = [];
  const covered = new Set<string>();
  for (const item of input.backlog) {
    if (!isPriorityBacklog(item)) continue;
    const text = backlogText(item);
    const claimIds = [...new Set(claimIdsIn(text))].filter((id) => byId.get(id)?.state === '仮説').sort();
    claimIds.forEach((c) => covered.add(c));
    const title = backlogTitle(item);
    const { characters } = input.characters;
    const extraCharacters = new Set([
      ...charactersInText(title, characters),
      ...weaponCharactersInText(title, characters),
    ]);
    rows.push(
      rowOf(
        {
          id: item.name,
          kind: 'backlog',
          title,
          claimIds,
          observations: observationIdsIn(text),
          extraCharacters,
          fields: item.priority,
        },
        ctx,
      ),
    );
  }
  for (const c of input.claims) {
    if (c.state !== '仮説' || covered.has(c.id)) continue;
    const fields = input.overrides[c.id];
    rows.push(
      rowOf(
        {
          id: c.id,
          kind: 'claim',
          title: c.text,
          claimIds: [c.id],
          observations: [],
          extraCharacters: new Set(),
          // 結論の上書きは until を持たない（検査が止める）
          fields: fields === undefined ? undefined : { ...fields, until: undefined },
        },
        ctx,
      ),
    );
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

/** 表のセル（改行をつぶし、エスケープしていない | だけをエスケープする。課題のセルは既に \| を持つ） */
const cell = (s: string) => s.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|');
const clip = (s: string, n = 80) => {
  const chars = [...cell(s)];
  return chars.length > n ? `${chars.slice(0, n).join('')}…` : chars.join('');
};

/** 前提の数・残差の大きさ・ID の順 */
const byStrength = (a: PriorityRow, b: PriorityRow) =>
  b.prerequisite - a.prerequisite || (b.impact ?? -1) - (a.impact ?? -1) || a.id.localeCompare(b.id, 'en');

/** 節（見出し・説明と、表か「（なし）」） */
function section(heading: string, lead: readonly string[], header: readonly string[], rows: readonly string[][]) {
  const table =
    rows.length === 0
      ? ['（なし）']
      : [
          '<!-- prettier-ignore -->',
          `| ${header.join(' | ')} |`,
          `| ${header.map(() => '---').join(' | ')} |`,
          ...rows.map((r) => `| ${r.join(' | ')} |`),
        ];
  return [`## ${heading}`, '', ...lead.flatMap((l) => [l, '']), ...table, ''];
}

function rowCells(r: PriorityRow, withTier: boolean): string[] {
  return [
    r.kind === 'backlog' ? `\`${r.id}\`` : r.id,
    ...(withTier ? [r.tier, r.until ?? ''] : []),
    cell(r.reason),
    r.kind === 'backlog' ? r.claims.join('・') || '—' : '—',
    clip(r.title),
  ];
}

/** plan/priority.md の中身 */
export function renderPriority(rows: readonly PriorityRow[], unlinked: readonly [string, number][]): string {
  const header = (withTier: boolean) => ['行', ...(withTier ? ['段', '終わりの日'] : []), '理由', 'まとめた仮説', '題'];
  const timed = rows
    .filter((r) => r.until !== undefined)
    .sort((a, b) => (a.until ?? '').localeCompare(b.until ?? '') || byStrength(a, b));
  return [
    '# 優先度の一覧',
    '',
    '- **このファイルは生成する（手で書かない）**。`npm run records:check` が、課題（`records/backlog/`）・仮説の結論・最小構成の検査・残差・sim の差から作り直す（[design-priority.md](design-priority.md)）。',
    '- 何のための文書か: 検証に関わる課題と仮説の結論を、優先度の段（A〜F）ごとに並べたもの。課題が仮説の結論を指していれば、その課題の行にまとめる。段の決め方は [design-priority.md](design-priority.md) 4.2 節、使い方は [verification-guide.md](verification-guide.md) 3 節。',
    '- 段を直すときは、課題の `priority` か `records/priority/claims.json` に上書きと理由を書く。境の値と相棒の表は `records/priority/config.json`。',
    '- 「sim の差」は、仮説が指す定義の効果を外した代表の編成の総ダメージの差（`records/priority/impact.json`。[design-priority.md](design-priority.md) 5 節）。影響の上限で、`alternative` が `minus` の行だけ、そのまま影響の段にする。',
    '- 節の中は、前提の数・残差の大きさ・ID の順に並べる。',
    '',
    ...section(
      '期限のあるもの',
      [],
      header(true),
      timed.map((r) => rowCells(r, true)),
    ),
    ...TIERS.flatMap((t) => {
      const inTier = rows.filter((r) => r.tier === t && r.until === undefined).sort(byStrength);
      return section(
        `${t}: ${TIER_MEANINGS[t]}（${inTier.length} 行）`,
        [],
        header(false),
        inTier.map((r) => rowCells(r, false)),
      );
    }),
    ...section(
      'どの行にも結び付かない許容外の残差',
      [
        'ダメージの % に直せる許容外の観測値のうち、どの課題の本文にも、どの結論の根拠にも無いもの。課題に起票する手がかり。',
      ],
      ['観測値', '差'],
      unlinked.map(([id, r]) => [`\`${id}\``, percent(r)]),
    ),
  ].join('\n');
}

// ---- 検査と知らせ（3.1・3.2・4.4 節） ----

const FIELD_KEYS = ['tier', 'reason', 'dependsOn', 'until', 'alternative'] as const;

/** 仮説でない結論を指したときの文（無ければ undefined） */
function claimProblem(state: ReadonlyMap<string, string>, id: string): string | undefined {
  const s = state.get(id);
  return s === undefined ? '無い結論' : s === '仮説' ? undefined : `${s}の結論（仮説でなくなった）`;
}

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
  if (f.until !== undefined && (typeof f.until !== 'string' || !DATE.test(f.until) || !isCalendarDate(f.until)))
    errors.push(`${at}: until は YYYY-MM-DD の日付`);
  if (f.alternative !== undefined && f.alternative !== 'minus')
    errors.push(`${at}: alternative は minus（効果の有無が問いの行）だけ`);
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
  const state = new Map<string, string>(claims.map((c) => [c.id, c.state]));
  const sections = new Map(backlog.map((b) => [b.name, b.section]));
  const target = (self: string) => (id: string) => {
    if (id === self) return '自分自身';
    if (C_ID.test(id)) {
      const problem = claimProblem(state, id);
      return problem === undefined ? undefined : `${problem}。消す`;
    }
    const section = sections.get(id);
    return section === undefined ? '無い課題' : section === '8.2' ? '閉じた課題（消す）' : undefined;
  };
  const edges = new Map<string, string[]>();
  // 課題の行にまとまる仮説（4.1 節）。その段の上書きは課題の priority に書く（結論の表に書いても行が無いので効かない）
  const merged = new Map<string, string>();
  for (const item of backlog)
    if (isPriorityBacklog(item))
      for (const id of claimIdsIn(backlogText(item))) if (state.get(id) === '仮説') merged.set(id, item.name);
  for (const item of backlog) {
    if (item.priority === undefined) continue;
    errors.push(
      ...fieldErrors(`records/backlog/${item.name}.json の priority`, item.priority, true, target(item.name)),
    );
    const fields: unknown = item.priority;
    if (isObject(fields) && Array.isArray(fields.dependsOn)) edges.set(item.name, fields.dependsOn as string[]);
  }
  const at = 'records/priority/claims.json';
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides))
    errors.push(`${at}: C-ID → 欄の組にする`);
  else
    for (const [id, fields] of Object.entries(overrides as Record<string, unknown>)) {
      const problem = claimProblem(state, id);
      if (problem !== undefined) {
        errors.push(`${at}: ${id} は${problem}。行を消す`);
        continue;
      }
      errors.push(...fieldErrors(`${at} の ${id}`, fields, false, target(id)));
      if (!isObject(fields)) continue;
      if (Array.isArray(fields.dependsOn)) edges.set(id, fields.dependsOn as string[]);
      const into = merged.get(id);
      if (
        into !== undefined &&
        (fields.tier !== undefined || fields.reason !== undefined || fields.alternative !== undefined)
      )
        errors.push(
          `${at} の ${id}: 課題 ${into} の行にまとまるので、段の上書きと alternative は records/backlog/${into}.json の priority に書く`,
        );
    }
  for (const cycle of dependencyCycles(edges)) errors.push(`priority の dependsOn が循環している: ${cycle}`);
  errors.push(...configErrors(config));
  return errors;
}

function configErrors(config: unknown): string[] {
  const at = 'records/priority/config.json';
  const c = config as Partial<PriorityConfig> | null;
  // 境が 0 だと、手がかりの無い行も全部その段に上がる
  const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const count = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1;
  if (typeof c !== 'object' || c === null) return [`${at}: 欄の組にする`];
  const errors: string[] = [];
  const impact = c.impact;
  if (
    !positive(impact?.A) ||
    !positive(impact?.B) ||
    !positive(impact?.C) ||
    !(impact!.A >= impact!.B && impact!.B >= impact!.C)
  )
    errors.push(`${at}: impact は A ≥ B ≥ C の比（0 より大きい数）`);
  const pre = c.prerequisite;
  if (!count(pre?.A) || !count(pre?.B) || !(pre!.A >= pre!.B))
    errors.push(`${at}: prerequisite は A ≥ B の件数（1 以上の整数）`);
  if (!count(c.rangeCharacters)) errors.push(`${at}: rangeCharacters は 1 以上の整数`);
  return errors;
}

/** 過ぎた until の知らせ（止めない。4.4 節） */
export function expiredUntilNotices(backlog: readonly PriorityBacklogItem[], today: string): string[] {
  return backlog.flatMap((b) =>
    b.section !== '8.2' && b.priority?.until !== undefined && b.priority.until < today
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
