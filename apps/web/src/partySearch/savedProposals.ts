// 残した提案（plan/design-optimal-party-build-stage2b.md 4 節）。「全部の編成を組む」の終わった提案を、探索の鍵が変わっても消えない
// 一覧に残し、条件を変えた案を並べて見比べる。ページに 1 つで、ブラウザに保存する（再読み込みの後も残る）。SAVED_LIMIT 件まで
// （超えると、いちばん古いものが消える）。ソロレイドの提案だけ。
// 残した値は、残した時の条件の値。値の条件の要約（stamp）を一緒に残し、いまの要約と違う提案は、画面が「値は、残した時のもの」と出す
import { readStorage, writeStorage } from '../storage.ts';
import { createValueStore } from '../valueStore.ts';
import type { BuildProposal } from './buildStore.ts';
import type { Members, SearchEnd } from './search.ts';

/** 残せる提案の数 */
export const SAVED_LIMIT = 5;
const STORAGE_KEY = 'nikke-calc.optimalParty.savedProposals';
/** 保存する形の版 */
const VERSION = 1;

/** 残した提案の 1 編成 */
export type SavedRow = {
  /** 残した時に固定していた編成（入れるときに、置かない） */
  fixed: boolean;
  members: Members;
  /** 残した時の値（空・計算できなかった編成は null） */
  total: number | null;
  unsupported: boolean;
  indirect: boolean;
};

/** 指定の要約 */
export type SavedDirectives = {
  /** 固定したニケ・必ず入れるニケ・設定の「候補から除くニケ」のために除いたニケの数 */
  locked: number;
  required: number;
  excluded: number;
  /** スキルレベルの合計の下限（絞らなかった探索は null） */
  minSkillTotal: number | null;
};

export type SavedProposal = {
  /** 一覧の中での名前（残した時刻から作る） */
  id: number;
  /** レイドのモード（いまは、ソロレイドだけ） */
  mode: 'solo';
  /** 残した時刻（ms） */
  savedAt: number;
  /** 全部の編成（番号の順） */
  rows: SavedRow[];
  /** 合計（固定していた編成の、残した時の値を含む） */
  total: number;
  directives: SavedDirectives;
  end: SearchEnd;
  /** 「さらに探す」で足した走りの数 */
  extended: number;
  /** 値の条件の要約（proposalStamp） */
  stamp: string;
};

/** 文字列の短い要約（53 ビット。値の条件が同じかを比べるためのもの） */
function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * 値の条件のうち、固定した編成に依らないものの要約。parts: 共通の設定・レイドのモード・育成状況の中身・育成状況と違う値を持つ編成の
 * ニケ・育成のデータと敵のプリセットを読めているか・ビルドの印（JSON にできる値）
 */
export function stampBase(parts: readonly unknown[]): string {
  return digest(JSON.stringify(parts));
}

/** 値の条件の要約。base: stampBase。fixed: 固定した編成の中身（枠と操作キャラ。番号の順。JSON にできる値） */
export function proposalStamp(base: string, fixed: readonly unknown[]): string {
  return digest(`${base}|${JSON.stringify(fixed)}`);
}

/** 終わった提案から、残す形を作る */
export function savedProposalOf(proposal: BuildProposal, stamp: string, now: number): Omit<SavedProposal, 'id'> {
  const { notes } = proposal;
  return {
    mode: 'solo',
    savedAt: now,
    rows: proposal.view.rows.map((row) => ({
      fixed: row.fixed,
      members: [...row.members],
      total: row.total,
      unsupported: row.unsupported === true,
      indirect: row.indirect === true,
    })),
    total: proposal.view.total,
    directives: {
      locked: notes.lockedCount,
      required: notes.requiredCount,
      excluded: notes.excludedByUser,
      minSkillTotal: notes.skillFilter.kind === 'filtered' ? notes.minSkillTotal : null,
    },
    end: proposal.end,
    extended: proposal.extended,
    stamp,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isTotal = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const ENDS: readonly unknown[] = ['settled', 'stopped', 'limit'] satisfies SearchEnd[];

function rowOf(value: unknown): SavedRow | null {
  if (!isRecord(value)) return null;
  const { fixed, members, total, unsupported, indirect } = value;
  if (!Array.isArray(members) || !members.every((id) => id === null || isCount(id))) return null;
  if (total !== null && !isTotal(total)) return null;
  return {
    fixed: fixed === true,
    members: members as Members,
    total,
    unsupported: unsupported === true,
    indirect: indirect === true,
  };
}

function proposalOf(value: unknown): SavedProposal | null {
  if (!isRecord(value)) return null;
  const { id, mode, savedAt, total, directives, end, extended, stamp } = value;
  if (mode !== 'solo' || !isCount(id) || !isTotal(savedAt) || !isTotal(total)) return null;
  if (!ENDS.includes(end) || !isCount(extended) || typeof stamp !== 'string') return null;
  if (!isRecord(directives) || !Array.isArray(value.rows)) return null;
  const { locked, required, excluded, minSkillTotal } = directives;
  if (!isCount(locked) || !isCount(required) || !isCount(excluded)) return null;
  if (minSkillTotal !== null && !isCount(minSkillTotal)) return null;
  const rows = value.rows.map(rowOf);
  if (rows.length === 0 || rows.some((row) => row === null)) return null;
  return {
    id,
    mode,
    savedAt,
    rows: rows as SavedRow[],
    total,
    directives: { locked, required, excluded, minSkillTotal },
    end: end as SearchEnd,
    extended,
    stamp,
  };
}

/** 保存した文字列から、残した提案を読む（新しい順）。読めない・版が違うなら空。読めない提案は飛ばす */
export function parseSavedProposals(text: string | null): SavedProposal[] {
  if (text === null) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || value.version !== VERSION || !Array.isArray(value.proposals)) return [];
    const seen = new Set<number>();
    return value.proposals
      .map(proposalOf)
      .filter((p): p is SavedProposal => p !== null && !seen.has(p.id) && seen.add(p.id) !== null)
      .slice(0, SAVED_LIMIT);
  } catch {
    return [];
  }
}

const store = createValueStore<readonly SavedProposal[]>(parseSavedProposals(readStorage(STORAGE_KEY)));
/** 残した提案と、その一覧での名前（同じ提案を、2 度残さない。一覧から消したら、また残せる） */
const savedIds = new WeakMap<BuildProposal, number>();

/** 残した提案（新しい順） */
export const useSavedProposals = store.use;
export const getSavedProposals = store.get;

function setProposals(next: readonly SavedProposal[]) {
  store.set(next);
  writeStorage(STORAGE_KEY, JSON.stringify({ version: VERSION, proposals: next }));
}

/** 提案 proposal が、いまの一覧に残っているか */
export function isProposalSaved(proposal: BuildProposal, saved: readonly SavedProposal[]): boolean {
  const id = savedIds.get(proposal);
  return id !== undefined && saved.some((p) => p.id === id);
}

/** 提案を一覧の先頭に足す（SAVED_LIMIT 件を超えた古いものは消える）。もう残っていれば何もしない */
export function saveProposal(proposal: BuildProposal, stamp: string, now: number = Date.now()) {
  const saved = store.get();
  if (isProposalSaved(proposal, saved)) return;
  // 名前は、残した時刻（同じ時刻のものがあれば、その次）
  const id = saved.reduce((next, p) => Math.max(next, p.id + 1), Math.floor(now));
  savedIds.set(proposal, id);
  setProposals([{ id, ...savedProposalOf(proposal, stamp, now) }, ...saved].slice(0, SAVED_LIMIT));
}

export function removeSavedProposal(id: number) {
  setProposals(store.get().filter((p) => p.id !== id));
}

/** 残した提案を全部消す（テストの間に残さない） */
export function resetSavedProposals() {
  setProposals([]);
}
