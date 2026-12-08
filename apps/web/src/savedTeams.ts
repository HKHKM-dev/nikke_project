// 編成の保存の復元（起動時と、モードを切り替えたとき）と、読めなかった保存の退避（plan/design-unreadable-team-save.md 5 節）。
// React に依存しない純関数だけを置く。保存はモードごとに別のキーに置く（plan/design-union-raid.md 11.3 節）。
// 読めなかった保存は、上書きする前に 1 件ずつ別のキーへ元の文字列のまま退避し、退避がある間は画面の上に知らせを出す
// （components/UnreadableSavesNotice.tsx）。退避を書けなかったら、画面は編成を保存しない（App.tsx）
import { jstDateTime, type CharacterIndexEntry } from '@nikke/core';
import {
  PARTIES_STORAGE_KEY,
  RAID_MODES,
  RAID_MODE_LABEL,
  initialParties,
  partyLabel,
  readParties,
  serializeParties,
  type PartiesChange,
  type PartiesEdit,
  type PartiesRead,
  type PartiesState,
  type RaidMode,
} from './parties.ts';
import type { SaveStore } from './storage.ts';
import {
  INITIAL_TEAM_STATE,
  STORAGE_KEY,
  isRecord,
  readTeamJson,
  serializeTeamState,
  type ReadResult,
  type TeamState,
} from './team.ts';

/** 退避のキーは `<prefix><種類>.<退避した時刻のミリ秒>`。1 件を 1 つのキーに置く（1 つのキーの一覧だと、壊れたときに足すと消える） */
export const UNREADABLE_KEY_PREFIX = 'nikke-calc.unreadable.';
/** 種類ごとに新しいほうから持つ件数。版の違う画面を行き来すると、編集のたびに文字列が変わって増え続けるため */
export const MAX_UNREADABLE_PER_KIND = 5;
/** Date で表せる最大の時刻（ミリ秒） */
const MAX_DATE_MS = 8.64e15;

/** 保存の種類。編成（選んでいる編成と共通の設定）か、ほかの編成の一覧（parties.ts）を、モードごとに */
export type SaveKind = 'team' | 'parties' | 'unionTeam' | 'unionParties';
/** モードごとの保存のキーと、退避の種類。ソロレイドは、モードを足す前からのキーと種類のまま */
export const SAVE_SLOTS: Record<RaidMode, Record<'team' | 'parties', { key: string; kind: SaveKind }>> = {
  solo: {
    team: { key: STORAGE_KEY, kind: 'team' },
    parties: { key: PARTIES_STORAGE_KEY, kind: 'parties' },
  },
  union: {
    team: { key: 'nikke-calc.union.team.v1', kind: 'unionTeam' },
    parties: { key: 'nikke-calc.union.parties.v1', kind: 'unionParties' },
  },
};
/** 退避の種類 → モードと、編成か一覧か */
function saveSlotOf(kind: string): { mode: RaidMode; part: 'team' | 'parties' } | null {
  for (const mode of RAID_MODES) {
    for (const part of ['team', 'parties'] as const) {
      if (SAVE_SLOTS[mode][part].kind === kind) return { mode, part };
    }
  }
  return null;
}
function isSaveKind(v: string): v is SaveKind {
  return saveSlotOf(v) !== null;
}
/** 退避の種類が、モード mode の保存のものか */
export function isSaveKindOf(kind: SaveKind, mode: RaidMode): boolean {
  return saveSlotOf(kind)?.mode === mode;
}

export type UnreadableEntry = {
  kind: SaveKind;
  /** 元の文字列 */
  raw: string;
  /** 読めない理由 */
  error: string;
  /** 一覧のうち、形が合わず空にした編成の番号（0 から）。一覧の全体が読めないときと編成は無い */
  dropped?: number[];
};

export type UnreadableSave = UnreadableEntry & {
  /** 退避のキー。null は退避を書けなかったもの（メモリにだけある） */
  key: string | null;
  /** 退避した時刻（ミリ秒）。キーから読めなければ null */
  savedAt: number | null;
  /** 退避のキーの中身を読めない（raw はキーの中身のまま） */
  broken?: boolean;
};

function parseEntry(kind: SaveKind, value: string): UnreadableEntry | null {
  let v: unknown;
  try {
    v = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  const { raw, error, dropped } = v;
  if (typeof raw !== 'string' || typeof error !== 'string') return null;
  if (dropped === undefined) return { kind, raw, error };
  if (!Array.isArray(dropped) || !dropped.every((i) => Number.isInteger(i) && i >= 0)) return null;
  return { kind, raw, error, dropped: dropped as number[] };
}

/** 退避した保存の全部（古い順）。種類の分からないキーは飛ばす */
export function listUnreadable(store: SaveStore): UnreadableSave[] {
  const saves: UnreadableSave[] = [];
  for (const key of store.keys(UNREADABLE_KEY_PREFIX)) {
    const [kind, time, ...rest] = key.slice(UNREADABLE_KEY_PREFIX.length).split('.');
    if (kind === undefined || !isSaveKind(kind) || rest.length > 0) continue;
    const value = store.read(key);
    if (value === null) continue;
    const ms = Number(time);
    // Date で表せる時刻だけ（大きすぎる値は日時にすると例外になる）
    const savedAt = time !== '' && Number.isInteger(ms) && ms >= 0 && ms <= MAX_DATE_MS ? ms : null;
    const entry = parseEntry(kind, value);
    saves.push(
      entry === null
        ? { kind, raw: value, error: '退避の中身を読めません', key, savedAt, broken: true }
        : { ...entry, key, savedAt },
    );
  }
  return saves.sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
}

/**
 * 読めなかった保存を退避する。同じ種類で同じ文字列の退避がもうあれば足さない。種類ごとに MAX_UNREADABLE_PER_KIND 件を超えたら
 * 古いものを消す（書く前に消し、保存が満杯でも場所を空ける）。時刻の同じキーがあれば、空いている時刻まで進める（上書きしない）。
 * 書けたか（もうあった場合も true）を返す
 */
export function backupUnreadable(store: SaveStore, entry: UnreadableEntry, now: number): boolean {
  const same = listUnreadable(store).filter((s) => s.kind === entry.kind);
  if (same.some((s) => !s.broken && s.raw === entry.raw)) return true;
  for (const old of same.slice(0, Math.max(0, same.length + 1 - MAX_UNREADABLE_PER_KIND))) {
    if (old.key !== null) store.remove(old.key);
  }
  let time = now;
  while (store.read(`${UNREADABLE_KEY_PREFIX}${entry.kind}.${time}`) !== null) time++;
  const { raw, error, dropped } = entry;
  return store.write(`${UNREADABLE_KEY_PREFIX}${entry.kind}.${time}`, JSON.stringify({ raw, error, dropped }));
}

export type RestoredSaves = {
  /** 読めた編成（無い・読めないは null） */
  team: TeamState | null;
  /** 読めた一覧（無い・全体が読めないは null） */
  parties: PartiesState | null;
  /** 読めなかったのに退避を書けなかったもの。1 件でもあれば、画面は編成も一覧も保存しない */
  unsaved: UnreadableSave[];
};

/** モード mode の保存を読んだまま（キーが無いものは null）。raw は保存の文字列 */
function readModeSaves(store: SaveStore, index: readonly CharacterIndexEntry[], mode: RaidMode) {
  const slots = SAVE_SLOTS[mode];
  const teamRaw = store.read(slots.team.key);
  const partiesRaw = store.read(slots.parties.key);
  const team: { raw: string; read: ReadResult<TeamState> } | null =
    teamRaw === null ? null : { raw: teamRaw, read: readTeamJson(teamRaw, index) };
  const parties: { raw: string; read: PartiesRead } | null =
    partiesRaw === null ? null : { raw: partiesRaw, read: readParties(partiesRaw, index, mode) };
  return { team, parties };
}

/**
 * モード mode の編成と保存した編成の一覧を読む（起動時と、モードを切り替えたとき）。読めなかった保存は、上書きされる前に退避する
 * （ここで同期して書く。画面はこの後で保存を始める）。キーが無い・ブラウザの保存が使えないときは、読めない保存ではない
 */
export function restoreSaves(
  store: SaveStore,
  index: readonly CharacterIndexEntry[],
  now: number,
  mode: RaidMode,
): RestoredSaves {
  const slots = SAVE_SLOTS[mode];
  const unsaved: UnreadableSave[] = [];
  const keep = (entry: UnreadableEntry) => {
    if (!backupUnreadable(store, entry, now)) unsaved.push({ ...entry, key: null, savedAt: now });
  };

  const saves = readModeSaves(store, index, mode);
  let team: TeamState | null = null;
  if (saves.team !== null) {
    const { raw, read } = saves.team;
    if (read.ok) team = read.value;
    else keep({ kind: slots.team.kind, raw, error: read.error });
  }

  let parties: PartiesState | null = null;
  if (saves.parties !== null) {
    const { raw, read } = saves.parties;
    if (!read.ok) keep({ kind: slots.parties.kind, raw, error: read.error });
    else {
      parties = read.value;
      if (read.dropped !== null) {
        keep({ kind: slots.parties.kind, raw, error: read.dropped.error, dropped: read.dropped.indices });
      }
    }
  }
  return { team, parties, unsaved };
}

/**
 * mode のほかのモードの、保存してある編成の組（育成状況の変更を、開いていないモードの組にも入れるのに使う。useSavedTeam.ts）。
 * 保存の無いモードと、読めない所のある保存（そのモードを開いたときに退避する。ここでは触らない）は入れない
 */
export function otherModeSaves(
  store: SaveStore,
  index: readonly CharacterIndexEntry[],
  mode: RaidMode,
): { mode: RaidMode; saved: PartiesChange }[] {
  return RAID_MODES.flatMap((other) => {
    if (other === mode) return [];
    const saves = readModeSaves(store, index, other);
    const team = saves.team?.read;
    const parties = saves.parties?.read;
    if (team === undefined && parties === undefined) return [];
    if (team !== undefined && !team.ok) return [];
    if (parties !== undefined && (!parties.ok || parties.dropped !== null)) return [];
    const saved: PartiesChange = {
      team: team?.value ?? INITIAL_TEAM_STATE,
      parties: parties?.value ?? initialParties(other),
    };
    return [{ mode: other, saved }];
  });
}

/** mode のほかのモードの保存してある組（otherModeSaves）に edit を入れ、変わったものだけを書き戻す */
export function editOtherModeSaves(
  store: SaveStore,
  index: readonly CharacterIndexEntry[],
  mode: RaidMode,
  edit: PartiesEdit,
): void {
  for (const { mode: other, saved } of otherModeSaves(store, index, mode)) {
    const next = edit(saved.team, saved.parties);
    if (next.team !== saved.team) store.write(SAVE_SLOTS[other].team.key, serializeTeamState(next.team));
    if (next.parties !== saved.parties) store.write(SAVE_SLOTS[other].parties.key, serializeParties(next.parties));
  }
}

/** 知らせの文（何を戻したか）。退避した起動にも、その後の起動にも合うよう過去のこととして書く */
export function unreadableMessage(save: UnreadableSave): string {
  const when = save.savedAt === null ? '以前に' : `${jstDateTime(save.savedAt)} に`;
  if (save.broken) return `${when}退避した、読めなかった編成の保存の中身を読めません（壊れています）。`;
  // ソロレイドの文は、モードを足す前からのまま。ユニオンレイドの保存は、モードの名前を添える
  const slot = saveSlotOf(save.kind) ?? { mode: 'solo', part: 'team' };
  const head = `${when}、ブラウザに保存した${slot.mode === 'solo' ? '' : `${RAID_MODE_LABEL[slot.mode]}の`}`;
  if (slot.part === 'team') {
    return `${head}編成を読めなかったので、選んでいた編成と共通の設定（敵・コンソールなど）を初期値に戻しました。`;
  }
  if (save.dropped === undefined) {
    return `${head}編成の一覧を読めなかったので、選んでいる編成のほかを空にしました。`;
  }
  return `${head}${save.dropped.map(partyLabel).join('・')} を読めなかったので、空にしました。`;
}

/** 書き出すファイルの名前 */
export function unreadableFileName(save: UnreadableSave): string {
  const stamp = save.savedAt === null ? 'unknown' : jstDateTime(save.savedAt).replace(/[-:]/g, '').replace(' ', '-');
  return `nikke-calc-unreadable-${save.kind}-${stamp}.json`;
}
