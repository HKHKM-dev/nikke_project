// 編成の組（モードごとに別に持つ。plan/design-union-raid.md 11 節）と、その中の編成の切り替え。
// モードの違いは RAID_MODE_DEFS（編成の数・編成が敵を持つか・選べるボス・ニケの Lv の固定・初めの値）に置く。
// - ソロレイド: 編成 01〜05。編成ごとに持つのは、スロット（ニケ・育成・スキル・スロットの詳細設定）と操作キャラだけ。敵は全編成で共通
//   （5 編成で同じボスに挑む）
// - ユニオンレイド: 編成 01〜03。編成ごとに、敵（選び方と値）も持つ（編成ごとにボスを選ぶ）
// - 協同作戦: 部隊 1 つ。ニケの Lv を 40 に固定する（plan/design-coop-mode.md 8 節）
// どれも、共通育成・チームの詳細設定（3 分モード・戦闘時間）・スペック固定は全編成で共通。
// 選んでいる編成は、編成の保存（team.ts の TeamState）そのもの。ほかの編成を別のキーに保存する（切り替えたときだけ書く。キーは savedTeams.ts）
import type { BuildSnapshot, CharacterIndexEntry, EnemyContent, EnemyPreset, EnemyPresetMaster } from '@nikke/core';
import { rosterGrowthOf } from './roster.ts';
import {
  DEFAULT_CONTROLLED_SLOT,
  INITIAL_TEAM_STATE,
  TEAM_FORMAT_VERSION,
  TEAM_SHAPE_ERROR,
  clearedSlot,
  emptySlot,
  enemyLabelOf,
  enemyPartOf,
  isRecord,
  nikkeFieldsOfSlot,
  parseEnemyPart,
  memberKeys,
  parseSlotsPart,
  readVersionedJson,
  resolveEnemy,
  teamReducer,
  withoutEnemyPart,
  type EnemyLabel,
  type NikkeFields,
  type SlotState,
  type TeamAction,
  type TeamEnemyPart,
  type TeamSlotsPart,
  type TeamState,
} from './team.ts';

/**
 * モードの定義。違うのは、編成の数（partyCount）と、編成が敵を持つか（partyOwnsEnemy。持たなければ、敵は全編成で共通）と、
 * 敵の選択欄に出すボス（bosses。敵のプリセットの content と、選択欄のグループの見出し）と、どの敵でも固定するニケの Lv
 * （fixedLevel。固定しなければ null）と、1 つの部隊に同じニケを 2 体以上
 * 入れられるか（sameNikke。入れられるのは、部隊が 1 つのモードだけ。plan/design-coop-mode.md 8 節）と、保存が無いときの初めの値のうち、ほかのモードと違うもの（initial）。
 * 保存のキーは savedTeams.ts の SAVE_SLOTS
 */
export const RAID_MODE_DEFS = {
  solo: {
    label: 'ソロレイド',
    partyCount: 5,
    partyOwnsEnemy: false,
    bosses: { content: 'soloRaid', label: 'ソロレイド（チャレンジモード）' },
    fixedLevel: null,
    sameNikke: false,
    initial: {},
  },
  union: {
    label: 'ユニオンレイド',
    partyCount: 3,
    partyOwnsEnemy: true,
    bosses: { content: 'unionRaid', label: 'ユニオンレイド（ハード）' },
    fixedLevel: null,
    sameNikke: false,
    initial: {},
  },
  // Lv40 と 120 秒は攻略サイトの情報で、実機では確かめていない（plan/design-coop-mode.md 2 節）
  coop: {
    label: '協同作戦',
    partyCount: 1,
    partyOwnsEnemy: false,
    bosses: { content: 'coop', label: '協同作戦' },
    fixedLevel: 40,
    sameNikke: true,
    initial: { enemyKind: 'custom', durationSeconds: 120 },
  },
} as const satisfies Record<
  string,
  {
    label: string;
    partyCount: number;
    partyOwnsEnemy: boolean;
    bosses: { content: EnemyContent; label: string };
    fixedLevel: number | null;
    sameNikke: boolean;
    initial: Partial<TeamState>;
  }
>;
export type RaidMode = keyof typeof RAID_MODE_DEFS;
export const RAID_MODES = Object.keys(RAID_MODE_DEFS) as RaidMode[];
/** 選んでいるモードの保存のキー */
export const RAID_MODE_STORAGE_KEY = 'nikke-calc.raid-mode';

/**
 * そのモードで使う敵のデータ: 射撃場の敵と、そのモードの選択欄に出すボスだけを残す。ほかのモードのボスは、敵のデータに
 * 無いボスと同じ扱いになる（team.ts の resolveEnemy）。読み込みの前（null）はそのまま
 */
export function enemyMasterForMode(master: EnemyPresetMaster | null, mode: RaidMode): EnemyPresetMaster | null {
  if (master === null) return null;
  const { content } = RAID_MODE_DEFS[mode].bosses;
  return { ...master, enemies: master.enemies.filter((p) => p.content === 'range' || p.content === content) };
}

/** 敵の選択欄に出すボスのグループ（見出しと、そのモードのボス） */
export type BossGroup = { label: string; bosses: readonly EnemyPreset[] };
export function bossGroupOf(master: EnemyPresetMaster | null, mode: RaidMode): BossGroup {
  const { label, content } = RAID_MODE_DEFS[mode].bosses;
  return { label, bosses: master?.enemies.filter((p) => p.content === content) ?? [] };
}

/** 保存したモード（無い・知らない値はソロレイド） */
export function parseRaidMode(value: string | null): RaidMode {
  return RAID_MODES.find((mode) => mode === value) ?? 'solo';
}

/** 編成ごとに持つ部分。敵（選び方と値）は、ユニオンレイドの編成だけが持つ */
export type Party = TeamSlotsPart & Partial<TeamEnemyPart>;

/**
 * モードと、選んでいる編成の番号（0 から）と、ほかの編成の中身（長さはモードの partyCount）。選んでいる編成の中身は画面の編成
 * （TeamState）が正で、parties[active] は null にしておく。未使用の編成も null（空の 5 スロット）
 */
export type PartiesState = { mode: RaidMode; active: number; parties: (Party | null)[] };

/** 編成を直した結果（編成の一覧と、選んでいる編成の中身） */
export type PartiesChange = { parties: PartiesState; team: TeamState };
/** 編成の組（選んでいる編成の中身と一覧）を直す操作。変えない所は、受け取ったものをそのまま返す */
export type PartiesEdit = (team: TeamState, parties: PartiesState) => PartiesChange;

export function initialParties(mode: RaidMode): PartiesState {
  return { mode, active: 0, parties: Array.from({ length: RAID_MODE_DEFS[mode].partyCount }, () => null) };
}
export const INITIAL_PARTIES: PartiesState = initialParties('solo');

/** モードの初めの組（保存が無いとき）。未使用の編成の中身も、この編成（空の 5 スロットと初めの敵）から作る */
function initialRaidSet(mode: RaidMode): PartiesChange {
  return { team: { ...INITIAL_TEAM_STATE, ...RAID_MODE_DEFS[mode].initial }, parties: initialParties(mode) };
}

export function partyOf(team: TeamState, mode: RaidMode): Party {
  const { slots, controlledSlot, burstOrder, holdCharge } = team;
  return {
    slots,
    controlledSlot,
    burstOrder,
    holdCharge,
    ...(RAID_MODE_DEFS[mode].partyOwnsEnemy ? enemyPartOf(team) : {}),
  };
}

/** 未使用の編成の中身（空の 5 スロット。編成が敵を持つモードでは初めの敵も） */
function emptyParty(mode: RaidMode): Party {
  return partyOf(initialRaidSet(mode).team, mode);
}

/**
 * 編成ごとの敵（編成が敵を持つモード。選んでいる編成は画面の編成 team の敵）。敵が全編成で共通のモードは null
 */
export function partyEnemies(state: PartiesState, team: TeamState): TeamEnemyPart[] | null {
  if (!RAID_MODE_DEFS[state.mode].partyOwnsEnemy) return null;
  return state.parties.map((_, i) => enemyPartOf(teamOfParty(state, team, i)));
}

/** 編成ごとの、画面に出す敵（編成が敵を持つモードだけ。編成のダメージと、最適編成計算の行に添える） */
export function partyEnemyLabels(
  state: PartiesState,
  team: TeamState,
  master: EnemyPresetMaster | null,
): EnemyLabel[] | null {
  return partyEnemies(state, team)?.map((enemy) => enemyLabelOf(resolveEnemy(enemy, master))) ?? null;
}

/** ニケを 1 人でも選んでいる編成か */
export function partyHasCharacters(party: Party): boolean {
  return party.slots.some((s) => s.resourceId !== null);
}

/** ニケ → そのニケを選んでいるほかの編成の番号（1 から。小さい順） */
export type OtherParties = ReadonlyMap<number, readonly number[]>;
/**
 * ほかの編成（選んでいる編成のほか）で選んでいるニケ。このニケはいまの編成に入れられない（App の dispatch が止める）。
 * モダンのトレイでは選べなくし、ほかの表示モードの一覧では、押すとそのニケのいるスロットを選ぶ（同じニケは、同じモードの 2 つの編成に入れられない）
 */
export function otherPartyResourceIds(state: PartiesState): OtherParties {
  const ids = new Map<number, number[]>();
  state.parties.forEach((p, i) => {
    if (i === state.active || p === null) return;
    for (const s of p.slots) {
      if (s.resourceId === null) continue;
      const numbers = ids.get(s.resourceId) ?? [];
      if (!numbers.includes(i + 1)) numbers.push(i + 1);
      ids.set(s.resourceId, numbers);
    }
  });
  return ids;
}

/** いまの編成にニケを入れる操作が、ほかの編成で選んでいるニケを入れようとしているか（App の dispatch が、そういう操作を止める） */
export function placesOtherPartyNikke(action: TeamAction, otherPartyIds: ReadonlyMap<number, unknown>): boolean {
  if (action.type === 'selectCharacter') return otherPartyIds.has(action.resourceId);
  if (action.type === 'setMembers') return action.members.some((id) => id !== null && otherPartyIds.has(id));
  return false;
}

/**
 * 同じニケを 2 つ以上の編成に入れていたら、番号の小さい編成にだけ残し、後の編成のスロットからは外す（読み込んだ保存に使う。
 * 同じニケは、同じモードの 2 つの編成に入れられない）。選んでいる編成（state.active）の中身は team。
 * 外したものが無ければ、受け取ったものをそのまま返す。同じニケを入れられるモードでは、何もしない
 */
export function withoutCrossPartyDuplicates(state: PartiesState, team: TeamState): PartiesChange {
  if (RAID_MODE_DEFS[state.mode].sameNikke) return { parties: state, team };
  const seen = new Set<number>();
  const dedupe = (slots: readonly SlotState[]): SlotState[] | null => {
    let changed = false;
    const next = slots.map((s) => {
      if (s.resourceId === null) return s;
      if (!seen.has(s.resourceId)) {
        seen.add(s.resourceId);
        return s;
      }
      changed = true;
      return clearedSlot(s);
    });
    return changed ? next : null;
  };
  let nextTeam = team;
  let changed = false;
  const parties = state.parties.map((p, i) => {
    if (i === state.active) {
      const slots = dedupe(team.slots);
      if (slots) nextTeam = { ...team, slots };
      return p;
    }
    if (p === null) return p;
    const slots = dedupe(p.slots);
    if (!slots) return p;
    changed = true;
    return { ...p, slots };
  });
  return { parties: changed ? { ...state, parties } : state, team: nextTeam };
}

/** 選んでいる部隊（only = 'active'）か、いまのモードの全部隊のニケを外す。育成・敵・操作キャラは残す */
export function clearedParties(state: PartiesState, team: TeamState, only?: 'active'): PartiesChange {
  const nextTeam = { ...team, slots: team.slots.map(clearedSlot) };
  if (only) return { parties: state, team: nextTeam };
  const parties = state.parties.map((p) => p && { ...p, slots: p.slots.map(clearedSlot) });
  return { parties: { ...state, parties }, team: nextTeam };
}

/** 編成ごとに持つ部分（スロット・操作キャラ・バーストの撃つ順・フルチャージを保つニケ）を除く */
function withoutSlotsPart(team: TeamState): Omit<TeamState, keyof TeamSlotsPart> {
  const { slots: _slots, controlledSlot: _controlled, burstOrder: _order, holdCharge: _hold, ...rest } = team;
  return rest;
}

/** 全編成で共通の設定だけを取り出す（編成ごとに持つ部分を除く。編成が敵を持つモードでは敵も除く） */
export function sharedSettingsOf(team: TeamState, mode: RaidMode): SharedSettings {
  return RAID_MODE_DEFS[mode].partyOwnsEnemy ? settingsWithoutEnemyOf(team) : withoutSlotsPart(team);
}

/** 編成ごとに持つ部分と、敵のほかの設定（どのモードでも、敵を除く） */
export function settingsWithoutEnemyOf(team: TeamState): Omit<TeamState, keyof TeamSlotsPart | keyof TeamEnemyPart> {
  return withoutEnemyPart(withoutSlotsPart(team));
}

/** 全編成で共通の設定（編成ごとに持つ部分のほか）。敵は、編成が敵を持つモード（partyOwnsEnemy）では編成に、ほかではここにある */
export type SharedSettings = Omit<TeamState, keyof TeamSlotsPart | keyof TeamEnemyPart> & Partial<TeamEnemyPart>;

/** 共通の設定はそのままに、編成ごとに持つ部分を編成のものにする。null は空の編成 */
export function withParty(shared: SharedSettings, party: Party | null, mode: RaidMode): TeamState {
  // 敵は、共通の設定か編成（編成が敵を持つモード。空の編成は初めの敵）のどちらかにある。先に初めの敵を置いて型を満たす
  return { ...enemyPartOf(INITIAL_TEAM_STATE), ...shared, ...(party ?? emptyParty(mode)) };
}

function inRange(state: PartiesState, party: number): boolean {
  return party >= 0 && party < state.parties.length;
}

/** 編成 to に切り替える。いまの画面の編成を active に書き戻し、to の中身を画面の編成にする */
export function switchParty(state: PartiesState, team: TeamState, to: number): PartiesChange {
  if (to === state.active || !inRange(state, to)) return { parties: state, team };
  const parties = state.parties.slice();
  parties[state.active] = partyOf(team, state.mode);
  const next = withParty(team, parties[to] ?? null, state.mode);
  parties[to] = null;
  return { parties: { ...state, active: to, parties }, team: next };
}

/**
 * ほかの編成 to のスロットを、編成の操作 action で変える（一覧のニケを選んでいない編成の行に置く。モダン UI）。選んでいる編成は変えない。
 * to が選んでいる編成・範囲の外なら何もしない
 */
export function updateOtherParty(state: PartiesState, team: TeamState, to: number, action: TeamAction): PartiesState {
  if (to === state.active || !inRange(state, to)) return state;
  const before = teamOfParty(state, team, to);
  const after = teamReducer(before, action);
  if (after === before) return state;
  const parties = state.parties.slice();
  parties[to] = partyOf(after, state.mode);
  return { ...state, parties };
}

/** 編成 party のスロット index（選んでいる編成も含む） */
export type PartySlotRef = { party: number; index: number };

/**
 * 2 つのスロット a・b の中身を入れ替える（モダン UI のドラッグで、編成の行どうしの間でニケを移す）。どちらも、選んでいる編成（中身は team）・
 * ほかの編成のどちらでもよく、同じ編成の中でもよい。育成・スキル・スロットの詳細設定はニケと一緒に動く（スロットの中身ごと入れ替える）。
 * 選んでいる編成は変えない。同じスロット・範囲の外なら何もしない
 */
export function exchangePartySlots(
  state: PartiesState,
  team: TeamState,
  a: PartySlotRef,
  b: PartySlotRef,
): PartiesChange {
  const unchanged = { parties: state, team };
  if (a.party === b.party && a.index === b.index) return unchanged;
  const slotsOf = (party: number) =>
    party === state.active ? team.slots : (state.parties[party] ?? emptyParty(state.mode)).slots;
  const exists = (r: PartySlotRef) => inRange(state, r.party) && slotsOf(r.party)[r.index] !== undefined;
  if (!exists(a) || !exists(b)) return unchanged;
  const slotA = slotsOf(a.party)[a.index]!;
  const slotB = slotsOf(b.party)[b.index]!;
  // 書き換えた編成のスロット（a と b が同じ編成なら、続けて書き換える）
  const changed = new Map<number, SlotState[]>();
  const put = (r: PartySlotRef, slot: SlotState) => {
    const slots = changed.get(r.party) ?? slotsOf(r.party).slice();
    slots[r.index] = slot;
    changed.set(r.party, slots);
  };
  put(a, slotB);
  put(b, slotA);
  let nextTeam = team;
  const parties = state.parties.slice();
  for (const [party, slots] of changed) {
    if (party === state.active) nextTeam = { ...team, slots };
    else parties[party] = { ...(state.parties[party] ?? emptyParty(state.mode)), slots };
  }
  return { parties: { ...state, parties }, team: nextTeam };
}

/**
 * 編成 a と b の中身（編成ごとに持つ部分）を入れ替える（モダン UI で、編成の番号をドラッグして入れ替える）。選んでいる編成の番号は変えず、
 * 選んでいる編成が入れ替わるなら、画面の編成（team）の中身を入れ替えた先のものにする。同じ編成・範囲の外なら何もしない
 */
export function swapParties(state: PartiesState, team: TeamState, a: number, b: number): PartiesChange {
  if (a === b || !inRange(state, a) || !inRange(state, b)) return { parties: state, team };
  const contentOf = (i: number) => (i === state.active ? partyOf(team, state.mode) : (state.parties[i] ?? null));
  const parties = state.parties.slice();
  const nextA = contentOf(b);
  const nextB = contentOf(a);
  parties[a] = nextA;
  parties[b] = nextB;
  const active = parties[state.active] ?? null;
  const nextTeam = a === state.active || b === state.active ? withParty(team, active, state.mode) : team;
  parties[state.active] = null;
  return { parties: { ...state, parties }, team: nextTeam };
}

/** 編成 i の中身（選んでいる編成は、画面の編成 team） */
function teamOfParty(state: PartiesState, team: TeamState, i: number): TeamState {
  return i === state.active ? team : withParty(team, state.parties[i] ?? null, state.mode);
}

/** 全部の編成の中身（番号の順） */
export function allPartyTeams(state: PartiesState, team: TeamState): TeamState[] {
  return state.parties.map((_, i) => teamOfParty(state, team, i));
}

/** 全部の編成のニケの、ニケに付く値。鍵は memberKeys（2 つの編成に同じニケは入れられないので、1 つに決まる） */
export function nikkeFieldsOf(state: PartiesState, team: TeamState): Map<number, NikkeFields> {
  const fields = new Map<number, NikkeFields>();
  for (const party of allPartyTeams(state, team)) {
    const keys = memberKeys(party.slots.map((s) => s.resourceId));
    party.slots.forEach((s, i) => {
      const key = keys[i]!;
      if (key !== null && !fields.has(key)) fields.set(key, nikkeFieldsOfSlot(s));
    });
  }
  return fields;
}

/** どの編成にもいないニケ id の枠（育成状況にいれば、その育成。いなければ既定。想定の HP は既定） */
function outsideSlot(roster: BuildSnapshot | null, id: number): SlotState {
  return { ...emptySlot(), resourceId: id, ...(rosterGrowthOf(roster, id) ?? {}) };
}

/**
 * 基準の編成（全部の編成を組む探索が値を付ける編成。plan/design-optimal-party-build-stage2.md 2.1 節）。team の 5 つの枠に members を置く。
 * ニケに付く値は、どれかの編成にいるニケは自分の値（fields。nikkeFieldsOf）、いないニケは、育成状況にいればその育成、いなければ既定。
 * 枠に付く値（射撃条件の手入力・バーストしない）と操作キャラ・バーストの撃つ順・フルチャージを保つニケは既定（オート）にする。編成の値は、members だけで決まる
 */
export function referenceTeam(
  team: TeamState,
  members: readonly (number | null)[],
  fields: ReadonlyMap<number, NikkeFields>,
  roster: BuildSnapshot | null,
): TeamState {
  const keys = memberKeys(members);
  const slots = members.map((id, i): SlotState => {
    if (id === null) return emptySlot();
    const own = fields.get(keys[i]!);
    return own === undefined ? outsideSlot(roster, id) : { ...emptySlot(), resourceId: id, ...own };
  });
  return { ...team, slots, controlledSlot: DEFAULT_CONTROLLED_SLOT, burstOrder: {}, holdCharge: null };
}

/**
 * 育成状況（無ければ既定）と違う値を持つ、編成のニケと、その値の鍵（plan/design-optimal-party-build-stage2b.md 3.1 節）。
 * 基準の編成（referenceTeam）の値は、5 人の並びと、これで決まる（どの編成のどの枠にいるかは、値に効かない）。
 * 比べる相手は、そのニケがどの編成にもいないときに計算が使う値。中身で比べる
 */
export function customNikkeFieldsKey(teams: readonly TeamState[], roster: BuildSnapshot | null): string {
  const custom: [number, string][] = [];
  for (const team of teams) {
    const keys = memberKeys(team.slots.map((s) => s.resourceId));
    for (const [i, s] of team.slots.entries()) {
      if (s.resourceId === null) continue;
      const own = JSON.stringify(nikkeFieldsOfSlot(s));
      const outside = JSON.stringify(nikkeFieldsOfSlot(outsideSlot(roster, s.resourceId)));
      if (own !== outside) custom.push([keys[i]!, own]);
    }
  }
  return JSON.stringify(custom.sort((a, b) => a[0] - b[0]));
}

/**
 * 組み直した全部の編成（built: 編成の番号 → 枠の順のニケ）を、基準の編成（referenceTeam）にして置く（最適編成計算）。
 * ニケに付く値は、置き換える前の全部の編成から先にまとめて引く（選んでいる編成が何番でも、同じ結果になる）
 */
export function withBuiltParties(
  state: PartiesState,
  team: TeamState,
  built: ReadonlyMap<number, readonly (number | null)[]>,
  roster: BuildSnapshot | null,
): PartiesChange {
  const fields = nikkeFieldsOf(state, team);
  const parties = state.parties.slice();
  let nextTeam = team;
  for (const [i, members] of built) {
    if (!inRange(state, i)) continue;
    const next = referenceTeam(teamOfParty(state, team, i), members, fields, roster);
    if (i === state.active) nextTeam = next;
    else parties[i] = partyOf(next, state.mode);
  }
  return { parties: { ...state, parties }, team: nextTeam };
}

/** 保存する形。モードは書かない（モードごとに別のキーに保存する。savedTeams.ts） */
export function serializeParties(state: PartiesState): string {
  return JSON.stringify({ formatVersion: TEAM_FORMAT_VERSION, active: state.active, parties: state.parties });
}

/**
 * 保存した編成の一覧を読んだ結果。読めたときの dropped は、形が合わず空にした編成の番号（0 から）とその理由（無ければ null）。
 * 未使用の編成（null）と、選んでいる編成の欄（中身は編成の保存が持つので見ない）は数えない
 */
export type PartiesRead =
  | { ok: true; value: PartiesState; dropped: { indices: number[]; error: string } | null }
  | { ok: false; error: string };

/**
 * モード mode の保存した編成の一覧を読む。全体が読めなければ理由を返す。1 つの編成だけ形が合わないときは、その編成を空にして
 * dropped に数える。版は編成（team.ts）と同じで、版のないものと未知の版（新しい版で書き出したもの）は読まない。
 * 編成の中身は、編成ごとに持つ部分だけを読む（team.ts の parseSlotsPart。編成が敵を持つモードは parseEnemyPart も）。
 * 画面は読めなかった保存を退避してから、読めたものを書き戻す（savedTeams.ts・App.tsx）
 */
export function readParties(json: string, index: readonly CharacterIndexEntry[], mode: RaidMode): PartiesRead {
  const raw = readVersionedJson(json, '部隊の一覧');
  if (!raw.ok) return raw;
  const { fields, version } = raw.value;
  const { active, parties } = fields;
  const { partyCount: count, partyOwnsEnemy, sameNikke } = RAID_MODE_DEFS[mode];
  if (
    typeof active !== 'number' ||
    !Number.isInteger(active) ||
    active < 0 ||
    active >= count ||
    !Array.isArray(parties) ||
    parties.length !== count
  ) {
    return { ok: false, error: '部隊の一覧の形が合いません（選んでいる部隊の番号・部隊の数）' };
  }
  const readParty = (p: unknown): Party | null => {
    if (!isRecord(p)) return null;
    const slots = parseSlotsPart(p, index, version, sameNikke);
    if (slots === null || !partyOwnsEnemy) return slots;
    const enemy = parseEnemyPart(p, version);
    return enemy === null ? null : { ...slots, ...enemy };
  };
  const indices: number[] = [];
  const value: PartiesState = {
    mode,
    active,
    parties: parties.map((p: unknown, i) => {
      if (i === active || p === null) return null;
      const party = readParty(p);
      if (party === null) indices.push(i);
      return party;
    }),
  };
  return { ok: true, value, dropped: indices.length === 0 ? null : { indices, error: TEAM_SHAPE_ERROR } };
}

/**
 * モード mode に入るときの編成の組。saved は、そのモードの組（起動時は保存から読めたもの。無い・読めないは null。savedTeams.ts の restoreSaves）。
 * 同じニケが 2 つ以上の編成にいたら、番号の小さい編成にだけ残す。共通育成（シンクロ LV・リサイクルルーム・スペック固定）は、
 * growthFrom（切り替える前の画面の編成）があればその値にする（アカウントの値で、モードで変わらない。plan/design-union-raid.md 11.4 節の 3）
 */
export function enterRaidMode(
  mode: RaidMode,
  saved: { team: TeamState | null; parties: PartiesState | null },
  growthFrom: TeamState | null,
): PartiesChange {
  const initial = initialRaidSet(mode);
  const base = withoutCrossPartyDuplicates(saved.parties ?? initial.parties, saved.team ?? initial.team);
  if (growthFrom === null) return base;
  const { synchroLevel, console, fixedSpec } = growthFrom;
  return { parties: base.parties, team: { ...base.team, synchroLevel, console, fixedSpec } };
}

/** 編成の番号（01〜05）。編成のタブはこれだけを出す */
export function partyNumber(i: number): string {
  return String(i + 1).padStart(2, '0');
}

/** 画面に出す部隊の名前（部隊01〜05） */
export function partyLabel(i: number): string {
  return `部隊${partyNumber(i)}`;
}
