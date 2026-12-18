// 残した提案（plan/design-optimal-party-build-stage2b.md 4 節）。「全部の編成を組む」の終わった提案を、探索の鍵が変わっても消えない
// 一覧に残し、条件を変えた案を並べて見比べる。ページに 1 つで、ブラウザに保存する（再読み込みの後も残る）。SAVED_LIMIT 件まで
// （レイドのモードごとに数える。超えると、そのモードのいちばん古いものが消える）。
// 保存の鍵は、モードごとに分ける（storageKeyOf）。ソロレイドの鍵は、ソロレイドの提案だけを読み書きするビルド（ほかのモードの提案を
// 読み飛ばして、上書きする）と共有するので、ほかのモードの提案を置かない。
// 残した値は、残した時の条件の値。値の条件の要約（stamp）を一緒に残し、いまの要約と違う提案は、画面が「値は、残した時のもの」と出す
import { readStorage, writeStorage } from '../storage.ts';
import { TEAM_SIZE, type Element } from '@nikke/core';
import { RAID_MODES, type RaidMode } from '../parties.ts';
import { isRecord, parseEnemyElement } from '../team.ts';
import { createValueStore } from '../valueStore.ts';
import type { ShownBuild } from './buildStore.ts';
import type { Members, SearchEnd } from './search.ts';

/** 残せる提案の数（レイドのモードごと） */
export const SAVED_LIMIT = 5;
const STORAGE_KEY = 'nikke-calc.optimalParty.savedProposals';
/** モード mode の提案を置く保存の鍵 */
export const storageKeyOf = (mode: RaidMode): string => (mode === 'solo' ? STORAGE_KEY : `${STORAGE_KEY}.${mode}`);
/** 保存する形の版 */
const VERSION = 1;

/** 残した提案の 1 編成 */
type SavedRow = {
  /** 残した時に固定していた編成（入れるときに、置かない） */
  fixed: boolean;
  members: Members;
  /** 残した時の値（空・計算できなかった編成は null） */
  total: number | null;
  /** 未対応の効果を持つニケがいるか・読む側のいる間接の notes があるか（調べられなかった提案は null） */
  unsupported: boolean | null;
  indirect: boolean | null;
  /**
   * 残した時の、その編成の敵（編成が敵を持つモードの提案だけ。plan/design-optimal-party-build-stage4.md 2.6 節）。
   * key: 計算に使う敵の鍵（team.ts の enemyKeyOf）。name・element: 画面に出す名前と属性
   */
  enemy?: { key: string; name: string; element: Element | null };
};

/** 指定の要約 */
type SavedDirectives = {
  /** 固定したニケ・必ず入れるニケ・設定の「候補から除くニケ」のために除いたニケの数 */
  locked: number;
  required: number;
  excluded: number;
  /** スキルレベルの合計の下限（絞らなかった探索は null） */
  minSkillTotal: number | null;
  /** いまの編成のニケだけで組んだ（この欄の無い保存は、false と読む） */
  ownOnly: boolean;
};

export type SavedProposal = {
  /** 一覧の中での名前（残した時刻から作る） */
  id: number;
  /** レイドのモード（一覧には、いまのモードのものだけを出す） */
  mode: RaidMode;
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

/** 値を、オブジェクトの鍵の順に依らない文字列にする（保存から読み直した値と、操作で作った値で、同じ文字列になる） */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isRecord(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/** 文字列の短い要約（53 ビット。値の条件が同じかを比べるためのもの） */
export function digest(text: string): string {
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
 * 値の条件の要約。base: 固定した編成に依らない条件（共通の設定（敵のほか）・レイドのモード・育成状況の中身・育成状況と違う値を持つ
 * 編成のニケ・全部の編成の敵（team.ts の enemyKeyOf）・育成のデータと敵のプリセットを読めているか・ビルドの印）を、文字列にしたもの。fixed: 固定した編成の中身（枠と操作キャラ。番号の順。
 * JSON にできる値）
 */
export function proposalStamp(base: string, fixed: readonly unknown[]): string {
  return digest(`${base}|${stableJson(fixed)}`);
}

/** 終わった提案（か、選んだ別解）から、残す形を作る */
export function savedProposalOf(proposal: ShownBuild, stamp: string, now: number): Omit<SavedProposal, 'id'> {
  const { notes } = proposal;
  return {
    mode: notes.mode,
    savedAt: now,
    rows: proposal.view.rows.map((row) => ({
      fixed: row.fixed,
      members: [...row.members],
      total: row.total,
      unsupported: row.unsupported,
      indirect: row.indirect,
      ...(row.enemy === null ? {} : { enemy: { key: row.enemyKey, ...row.enemy } }),
    })),
    total: proposal.view.total,
    directives: {
      locked: notes.lockedCount,
      required: notes.requiredCount,
      excluded: notes.excludedByUser,
      minSkillTotal: notes.skillFilter.kind === 'filtered' ? notes.minSkillTotal : null,
      ownOnly: notes.skillFilter.kind === 'ownOnly',
    },
    end: proposal.end,
    extended: proposal.extended,
    stamp,
  };
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isTotal = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const ENDS: readonly unknown[] = ['settled', 'stopped', 'limit'] satisfies SearchEnd[];

/** 行の敵（無い行は undefined。読めないなら null） */
function enemyOf(value: unknown): SavedRow['enemy'] | null {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const { key, name, element } = value;
  if (typeof key !== 'string' || typeof name !== 'string') return null;
  const known = parseEnemyElement(element);
  return known === undefined ? null : { key, name, element: known };
}

function rowOf(value: unknown): SavedRow | null {
  if (!isRecord(value)) return null;
  const { fixed, members, total, unsupported, indirect } = value;
  const enemy = enemyOf(value.enemy);
  if (enemy === null) return null;
  if (!Array.isArray(members) || members.length !== TEAM_SIZE) return null;
  if (!members.every((id) => id === null || isCount(id))) return null;
  if (total !== null && !isTotal(total)) return null;
  const mark = (value: unknown) => (typeof value === 'boolean' ? value : null);
  return {
    fixed: fixed === true,
    members: members as Members,
    total,
    unsupported: mark(unsupported),
    indirect: mark(indirect),
    ...(enemy === undefined ? {} : { enemy }),
  };
}

function proposalOf(value: unknown): SavedProposal | null {
  if (!isRecord(value)) return null;
  const { id, mode, savedAt, total, directives, end, extended, stamp } = value;
  const raidMode = RAID_MODES.find((m) => m === mode);
  if (raidMode === undefined || !isCount(id) || !isTotal(savedAt) || !isTotal(total)) return null;
  if (!ENDS.includes(end) || !isCount(extended) || typeof stamp !== 'string') return null;
  if (!isRecord(directives) || !Array.isArray(value.rows)) return null;
  const { locked, required, excluded, minSkillTotal } = directives;
  if (!isCount(locked) || !isCount(required) || !isCount(excluded)) return null;
  if (minSkillTotal !== null && !isCount(minSkillTotal)) return null;
  const rows = value.rows.map(rowOf);
  if (rows.length === 0 || rows.some((row) => row === null)) return null;
  // 置く編成（固定していなかった編成）の間で、同じニケが 2 度出る提案は、読まない
  const placed = (rows as SavedRow[]).flatMap((row) => (row.fixed ? [] : row.members.filter((m) => m !== null)));
  if (new Set(placed).size !== placed.length) return null;
  return {
    id,
    mode: raidMode,
    savedAt,
    rows: rows as SavedRow[],
    total,
    directives: { locked, required, excluded, minSkillTotal, ownOnly: directives.ownOnly === true },
    end: end as SearchEnd,
    extended,
    stamp,
  };
}

/** 一覧（新しい順）を、レイドのモードごとに SAVED_LIMIT 件までにする（順は変えない） */
function capped(proposals: readonly SavedProposal[]): SavedProposal[] {
  const counts = new Map<RaidMode, number>();
  return proposals.filter((p) => {
    const count = (counts.get(p.mode) ?? 0) + 1;
    counts.set(p.mode, count);
    return count <= SAVED_LIMIT;
  });
}

/** 保存した文字列から、残した提案を読む（新しい順）。読めない・版が違うなら空。読めない提案は飛ばす */
export function parseSavedProposals(text: string | null): SavedProposal[] {
  if (text === null) return [];
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || value.version !== VERSION || !Array.isArray(value.proposals)) return [];
    const seen = new Set<number>();
    return capped(
      value.proposals
        .map(proposalOf)
        .filter((p): p is SavedProposal => p !== null && !seen.has(p.id) && seen.add(p.id) !== null),
    );
  } catch {
    return [];
  }
}

/** 保存にある文字列（モードの鍵ごと。最後に読んだ・書いたもの。ほかのタブが書いたかを見分ける） */
const storedTexts = new Map<RaidMode, string | null>(RAID_MODES.map((mode) => [mode, readStorage(storageKeyOf(mode))]));

/**
 * モードの鍵ごとの文字列から、一覧（新しい順）を作る。texts に無い鍵（と、読めなかった鍵）は、kept（いまの一覧）のそのモードの分を使う。
 * ソロレイドの鍵にほかのモードの提案があれば、それも読む（書くときは、そのモードの鍵に置く）。
 * 名前は、モードごとに付く（別のモードの同じ名前は、別の提案）
 */
function listOf(texts: ReadonlyMap<RaidMode, string | null>, kept: readonly SavedProposal[]): SavedProposal[] {
  const seen = new Set<string>();
  const nameOf = (p: SavedProposal) => `${p.mode}:${p.id}`;
  const all = RAID_MODES.flatMap((mode) => {
    const text = texts.get(mode) ?? null;
    return text === null ? kept.filter((p) => p.mode === mode) : parseSavedProposals(text);
  }).filter((p) => !seen.has(nameOf(p)) && seen.add(nameOf(p)) !== null);
  // 名前は残した時刻から作るので、大きいほうが新しい
  return capped(all.sort((a, b) => b.id - a.id));
}

const store = createValueStore<readonly SavedProposal[]>(listOf(storedTexts, []));
/** 最後の書き込みに失敗したか（保存が使えない・満杯。一覧は、再読み込みで消える） */
const unsaved = createValueStore(false);
export const useSavedProposalsUnsaved = unsaved.use;

/** 残した提案（新しい順） */
export const useSavedProposals = store.use;
/** いまの一覧（テストが読む） */
export const getSavedProposals = store.get;

/** いまの一覧。ほかのタブが保存を書き換えていたら、それを読み直す（探索が、始める時に読む） */
export const readSavedProposals = (): readonly SavedProposal[] => latest();

/** ほかのタブが書き換えた鍵を読み直して、一覧に入れる */
function latest(): readonly SavedProposal[] {
  // 読めない鍵（保存が使えない）と、変わっていない鍵は、いまの一覧のまま（書けなかった変更も、一覧に残る）
  const changed = new Map<RaidMode, string>();
  for (const mode of RAID_MODES) {
    const text = readStorage(storageKeyOf(mode));
    if (text !== null && text !== storedTexts.get(mode)) changed.set(mode, text);
  }
  if (changed.size === 0) return store.get();
  for (const [mode, text] of changed) storedTexts.set(mode, text);
  const next = listOf(changed, store.get());
  store.set(next);
  return next;
}

/** ソロレイドの鍵は最後に書く。ほかの鍵を書けなかったら、書かない（ソロレイドの鍵にあるほかのモードの提案を、置き先の無いまま消さない） */
const WRITE_ORDER = [...RAID_MODES].sort((a, b) => Number(a === 'solo') - Number(b === 'solo'));

function setProposals(next: readonly SavedProposal[]) {
  let written = true;
  for (const mode of WRITE_ORDER) {
    const text = JSON.stringify({ version: VERSION, proposals: next.filter((p) => p.mode === mode) });
    if (text === storedTexts.get(mode)) continue;
    if ((mode !== 'solo' || written) && writeStorage(storageKeyOf(mode), text)) storedTexts.set(mode, text);
    else written = false;
  }
  store.set(next);
  if (unsaved.get() === written) unsaved.set(!written);
}

/** 残した時刻と名前のほかの中身 */
const contentOf = ({ mode, rows, total, directives, end, extended, stamp }: Omit<SavedProposal, 'id'>) =>
  JSON.stringify([mode, rows, total, directives, end, extended, stamp]);

/** 提案 proposal と同じ中身（並び・値・指定・値の条件）のものが、いまの一覧に残っているか */
export function isProposalSaved(proposal: ShownBuild, stamp: string, saved: readonly SavedProposal[]): boolean {
  if (saved.length === 0) return false;
  const content = contentOf(savedProposalOf(proposal, stamp, 0));
  return saved.some((p) => contentOf(p) === content);
}

/** 提案を一覧の先頭に足す（そのモードの SAVED_LIMIT 件を超えた古いものは消える）。もう残っていれば何もしない */
export function saveProposal(proposal: ShownBuild, stamp: string, now: number = Date.now()) {
  const saved = latest();
  if (isProposalSaved(proposal, stamp, saved)) return;
  // 名前は、残した時刻（同じ時刻のものがあれば、その次）
  const id = saved.reduce((next, p) => Math.max(next, p.id + 1), Math.floor(now));
  setProposals(capped([{ id, ...savedProposalOf(proposal, stamp, now) }, ...saved]));
}

export function removeSavedProposal({ mode, id }: Pick<SavedProposal, 'mode' | 'id'>) {
  setProposals(latest().filter((p) => p.mode !== mode || p.id !== id));
}

/** 残した提案を全部消す（テストの間に残さない） */
export function resetSavedProposals() {
  setProposals([]);
}
