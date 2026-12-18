// 最適編成計算の探索への指定（plan/design-optimal-party-build-stage2b.md 2 節）。レイドのモードごとに 1 つで、ページを開いている間だけ覚える
// （編成の番号と数がモードで違う。plan/design-optimal-party-build-stage4.md 2.6 節）。読み書きするのは、いまのモード（setDirectivesMode）の指定。
// - 固定する編成: 「全部の編成を組む」で、組み直さない編成（「組み直す」のチェックを外した編成）
// - 固定するニケ: 組み直す編成の、その編成から動かさないニケ（席は探索が決める）。「全部の編成を組む」と「この編成を組み直す」に効く
// - 必ず入れるニケ: 組み直す編成のどれかに、必ず入れるニケ。「全部の編成を組む」に効く
// - いまの編成のニケだけで組む: 候補を、組み直す編成にいまいるニケと、必ず入れるニケだけにする。「全部の編成を組む」に効く
//   （plan/design-optimal-party-build-stage3.md 3 節）
// 変えると、その指定の効く探索が、探索を止めて結果を消す（「全部の編成を組む」buildStore.ts は、ここを購読する。「この編成を組み直す」
// store.ts は、選んでいる編成の固定するニケを、探索の鍵で見る）
import { createValueStore } from '../valueStore.ts';
import type { RaidMode } from '../parties.ts';
import { NO_NIKKES, type Members } from './search.ts';

export type Directives = {
  /** 固定する編成の番号（0 から） */
  fixedParties: ReadonlySet<number>;
  /** 固定するニケ（編成の番号 → ニケ。空の Set は持たない） */
  fixedNikkes: ReadonlyMap<number, ReadonlySet<number>>;
  /** 必ず入れるニケ（足した順） */
  required: ReadonlySet<number>;
  /** いまの編成のニケだけで組むか */
  ownOnly: boolean;
};

const NONE: Directives = { fixedParties: new Set(), fixedNikkes: new Map(), required: new Set(), ownOnly: false };

const store = createValueStore<Directives>(NONE);
/** いまのモードと、ほかのモードの指定（いまのモードの分は store が持つ） */
let mode: RaidMode = 'solo';
const others = new Map<RaidMode, Directives>();

/** いまのモードを知らせる。変わったら、指定を、そのモードのものに替える */
export function setDirectivesMode(next: RaidMode) {
  if (next === mode) return;
  others.set(mode, store.get());
  mode = next;
  store.set(others.get(next) ?? NONE);
}

export const getDirectives = store.get;
/** いまの指定（変えるまで、同じもの。中の Set・Map も、変えたものだけが替わる） */
export const useDirectives = store.use;
export const subscribeDirectives = store.subscribe;

/** has が on と違えば、id を足すか外した Set。同じなら null */
function toggled(set: ReadonlySet<number>, id: number, on: boolean): Set<number> | null {
  if (set.has(id) === on) return null;
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

/** 編成を固定するか（「組み直す」のチェックの逆）を変える */
export function setPartyFixed(party: number, isFixed: boolean) {
  const fixedParties = toggled(store.get().fixedParties, party, isFixed);
  if (fixedParties !== null) store.set({ ...store.get(), fixedParties });
}

/** 編成 party のニケ id を、その編成に固定するかを変える */
export function setNikkeFixed(party: number, id: number, isFixed: boolean) {
  const { fixedNikkes } = store.get();
  const ids = toggled(fixedNikkes.get(party) ?? NO_NIKKES, id, isFixed);
  if (ids === null) return;
  const next = new Map(fixedNikkes);
  if (ids.size === 0) next.delete(party);
  else next.set(party, ids);
  store.set({ ...store.get(), fixedNikkes: next });
}

/** ニケ id を、必ず入れるニケにするかを変える */
export function setNikkeRequired(id: number, isRequired: boolean) {
  const required = toggled(store.get().required, id, isRequired);
  if (required !== null) store.set({ ...store.get(), required });
}

/** いまの編成のニケだけで組むかを変える */
export function setOwnOnly(ownOnly: boolean) {
  if (store.get().ownOnly !== ownOnly) store.set({ ...store.get(), ownOnly });
}

/** 編成 party の固定するニケ（無ければ、空の同じ Set） */
export function fixedNikkesOf(directives: Directives, party: number): ReadonlySet<number> {
  return directives.fixedNikkes.get(party) ?? NO_NIKKES;
}

/** 「全部の編成を組む」に効く指定（いまの編成に当てたもの） */
export type BuildDirectives = {
  /** 組み直す編成の番号 */
  rebuild: number[];
  /** 組み直す編成ごとの、固定するニケ（rebuild の順。その編成にいまいるものだけ） */
  locked: ReadonlySet<number>[];
  /** 必ず入れるニケのうち、まだ満たしていないもの（固定する編成にいるニケと、固定するニケは、もう満たしている） */
  required: number[];
  /** 組み直す編成の、固定するニケのいない枠の数 */
  openSlots: number;
};

/** 編成 party の固定するニケのうち、その編成（members）にいまいるもの */
export function lockedIn(directives: Directives, party: number, members: Members): ReadonlySet<number> {
  const ids = fixedNikkesOf(directives, party);
  return new Set(members.filter((id): id is number => id !== null && ids.has(id)));
}

/** teams: いまのモードの、全部の編成の並び（番号の順） */
export function buildDirectivesOf(directives: Directives, teams: readonly Members[]): BuildDirectives {
  const rebuild = teams.flatMap((_, i) => (directives.fixedParties.has(i) ? [] : [i]));
  const locked = rebuild.map((i) => lockedIn(directives, i, teams[i]!));
  const settled = new Set<number | null>([
    ...teams.flatMap((team, i) => (directives.fixedParties.has(i) ? team : [])),
    ...locked.flatMap((ids) => [...ids]),
  ]);
  return {
    rebuild,
    locked,
    required: [...directives.required].filter((id) => !settled.has(id)),
    openSlots: rebuild.reduce((sum, i, at) => sum + teams[i]!.length - locked[at]!.size, 0),
  };
}

/**
 * いまの編成に合わなくなった指定を消す: 固定するニケのうち、その編成にいなくなったものと、必ず入れるニケのうち、
 * 選べなくなったもの（requirable が false）。teams: いまのモードの、全部の編成の並び（番号の順）。消すものが無ければ何もしない
 */
export function pruneDirectives(teams: readonly Members[], requirable: (id: number) => boolean) {
  const current = store.get();
  let changed = false;
  const fixedNikkes = new Map<number, ReadonlySet<number>>();
  for (const [party, ids] of current.fixedNikkes) {
    const kept = [...ids].filter((id) => teams[party]?.includes(id));
    if (kept.length !== ids.size) changed = true;
    if (kept.length > 0) fixedNikkes.set(party, kept.length === ids.size ? ids : new Set(kept));
  }
  const required = [...current.required].filter(requirable);
  const requiredChanged = required.length !== current.required.size;
  if (!changed && !requiredChanged) return;
  store.set({
    ...current,
    fixedNikkes: changed ? fixedNikkes : current.fixedNikkes,
    required: requiredChanged ? new Set(required) : current.required,
  });
}

/** 指定を全部消す（テストの間に残さない） */
export function resetDirectives() {
  others.clear();
  mode = 'solo';
  if (store.get() !== NONE) store.set(NONE);
}

import.meta.hot?.dispose(() => resetDirectives());
