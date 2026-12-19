// 編成の組（モードごとに別に持つ。plan/design-union-raid.md 11 節）と、その中の編成の切り替え。
// モードの違いは RAID_MODE_DEFS（編成の数・編成が敵を持つか・選べるボス）に置く。
// - ソロレイド: 編成 01〜05。編成ごとに持つのは、スロット（ニケ・育成・スキル・スロットの詳細設定）と操作キャラだけ。敵は全編成で共通
//   （5 編成で同じボスに挑む）
// - ユニオンレイド: 編成 01〜03。編成ごとに、敵（選び方と値）も持つ（編成ごとにボスを選ぶ）
// どちらも、共通育成・チームの詳細設定（3 分モード・戦闘時間）・スペック固定は全編成で共通。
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
 * 敵の選択欄に出すボス（bosses。敵のプリセットの content と、選択欄のグループの見出し。出さないモードは null）。
 * 保存のキーは savedTeams.ts の SAVE_SLOTS
 */
export const RAID_MODE_DEFS = {
  solo: { label: 'ソロレイド', partyCount: 5, partyOwnsEnemy: false, bosses: null },
  union: {
    label: 'ユニオンレイド',
    partyCount: 3,
    partyOwnsEnemy: true,
    bosses: { content: 'unionRaid', label: 'ユニオンレイド（ハード）' },
  },
} as const satisfies Record<
  string,
  {
    label: string;
    partyCount: number;
    partyOwnsEnemy: boolean;
    bosses: { content: EnemyContent; label: string } | null;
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
  const bossContent: EnemyContent | undefined = RAID_MODE_DEFS[mode].bosses?.content;
  return { ...master, enemies: master.enemies.filter((p) => p.content === 'range' || p.content === bossContent) };
}

/** 敵の選択欄に出すボスのグループ（見出しと、そのモードのボス）。ボスを出さないモードは null */
export type BossGroup = { label: string; bosses: readonly EnemyPreset[] };
export function bossGroupOf(master: EnemyPresetMaster | null, mode: RaidMode): BossGroup | null {
  const def = RAID_MODE_DEFS[mode].bosses;
  if (def === null) return null;
  return { label: def.label, bosses: master?.enemies.filter((p) => p.content === def.content) ?? [] };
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
export function initialRaidSet(mode: RaidMode): PartiesChange {
  return { team: INITIAL_TEAM_STATE, parties: initialParties(mode) };
}

export function partyOf(team: TeamState, mode: RaidMode): Party {
  const { slots, controlledSlot } = team;
  return RAID_MODE_DEFS[mode].partyOwnsEnemy
    ? { slots, controlledSlot, ...enemyPartOf(team) }
    : { slots, controlledSlot };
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
 * キャラの選択肢とトレイでは選べなくし、「ほかの編成で使用中」と出す（同じニケは、同じモードの 2 つの編成に入れられない）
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
 * 外したものが無ければ、受け取ったものをそのまま返す
 */
export function withoutCrossPartyDuplicates(state: PartiesState, team: TeamState): PartiesChange {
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

/** 編成ごとに持つ部分（スロットと操作キャラ）を除く */
function withoutSlotsPart(team: TeamState): Omit<TeamState, keyof TeamSlotsPart> {
  const { slots: _slots, controlledSlot: _controlled, ...rest } = team;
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

/** 全編成で共通の設定（編成ごとに持つ部分のほか）。敵は、ソロレイドではここに、ユニオンレイドでは編成にある */
export type SharedSettings = Omit<TeamState, keyof TeamSlotsPart | keyof TeamEnemyPart> & Partial<TeamEnemyPart>;

/** 共通の設定はそのままに、編成ごとに持つ部分を編成のものにする。null は空の編成 */
export function withParty(shared: SharedSettings, party: Party | null, mode: RaidMode): TeamState {
  // 敵は、共通の設定（ソロレイド）か編成（ユニオンレイド。空の編成は初めの敵）のどちらかにある。先に初めの敵を置いて型を満たす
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

/** 全部の編成のニケの、ニケに付く値（同じニケは 2 つの編成に入れられないので、1 つに決まる） */
export function nikkeFieldsOf(state: PartiesState, team: TeamState): Map<number, NikkeFields> {
  const fields = new Map<number, NikkeFields>();
  for (const party of allPartyTeams(state, team)) {
    for (const s of party.slots) {
      if (s.resourceId === null || fields.has(s.resourceId)) continue;
      fields.set(s.resourceId, nikkeFieldsOfSlot(s));
    }
  }
  return fields;
}

/** どの編成にもいないニケ id の枠（育成状況にいれば、その育成。いなければ既定。想定の HP は既定） */
function outsideSlot(roster: BuildSnapshot | null, id: number): SlotState {
  return { ...emptySlot(), resourceId: id, ...(rosterGrowthOf(roster, id) ?? {}) };
}

/**
 * 基準の編成（全部の編成を組む探索が値を付ける編成。plan/design-optimal-party-build-stage2.md 2.1 節）。team の 5 つの枠に members を置く。
 * ニケに付く値は、どれかの編成にいるニケは自分の値（fields）、いないニケは、育成状況にいればその育成、いなければ既定。
 * 枠に付く値（射撃条件の手入力・バーストしない）と操作キャラは既定にする。編成の値は、members だけで決まる
 */
export function referenceTeam(
  team: TeamState,
  members: readonly (number | null)[],
  fields: ReadonlyMap<number, NikkeFields>,
  roster: BuildSnapshot | null,
): TeamState {
  const slots = members.map((id): SlotState => {
    if (id === null) return emptySlot();
    const own = fields.get(id);
    return own === undefined ? outsideSlot(roster, id) : { ...emptySlot(), resourceId: id, ...own };
  });
  return { ...team, slots, controlledSlot: DEFAULT_CONTROLLED_SLOT };
}

/**
 * 育成状況（無ければ既定）と違う値を持つ、編成のニケと、その値の鍵（plan/design-optimal-party-build-stage2b.md 3.1 節）。
 * 基準の編成（referenceTeam）の値は、5 人の並びと、これで決まる（どの編成のどの枠にいるかは、値に効かない）。
 * 比べる相手は、そのニケがどの編成にもいないときに計算が使う値。中身で比べる
 */
export function customNikkeFieldsKey(teams: readonly TeamState[], roster: BuildSnapshot | null): string {
  const custom: [number, string][] = [];
  for (const team of teams) {
    for (const s of team.slots) {
      if (s.resourceId === null) continue;
      const own = JSON.stringify(nikkeFieldsOfSlot(s));
      const outside = JSON.stringify(nikkeFieldsOfSlot(outsideSlot(roster, s.resourceId)));
      if (own !== outside) custom.push([s.resourceId, own]);
    }
  }
  return JSON.stringify(custom.sort((a, b) => a[0] - b[0]));
}

/** 置く編成（built）へ移るニケ。置かない編成にいれば、その枠が空きになる（withBuiltParties） */
export function membersMovingIn(built: Iterable<readonly (number | null)[]>): Set<number | null> {
  const moving = new Set<number | null>();
  for (const members of built) for (const id of members) if (id !== null) moving.add(id);
  return moving;
}

/**
 * built を置くと空きができる編成と、その数（置かない編成にいるニケのうち、置く編成へ移るもの）。currents: 全部の編成の、いまのニケ
 */
export function vacanciesOf(
  currents: readonly (readonly (number | null)[])[],
  built: ReadonlyMap<number, readonly (number | null)[]>,
): { party: number; count: number }[] {
  const moving = membersMovingIn(built.values());
  return currents.flatMap((current, party) => {
    if (built.has(party)) return [];
    const count = current.filter((id) => moving.has(id)).length;
    return count === 0 ? [] : [{ party, count }];
  });
}

/**
 * 組み直した編成（built: 編成の番号 → 枠の順のニケ）を、基準の編成（referenceTeam）にして置く（最適編成計算の「全部を入れる」と
 * 「選んだ編成を入れる」）。ニケに付く値は、置き換える前の全部の編成から先にまとめて引く（選んでいる編成が何番でも、同じ結果になる）。
 * built に無い編成は、built の編成へ移るニケの枠だけを空きにする（ほかのニケと、枠に付く値は変えない）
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
  const put = (i: number, next: TeamState) => {
    if (i === state.active) nextTeam = next;
    else parties[i] = partyOf(next, state.mode);
  };
  const placed = [...built].filter(([i]) => inRange(state, i));
  const moved = membersMovingIn(placed.map(([, members]) => members));
  for (const [i, members] of placed) put(i, referenceTeam(teamOfParty(state, team, i), members, fields, roster));
  state.parties.forEach((_, i) => {
    if (built.has(i)) return;
    const before = teamOfParty(state, team, i);
    if (!before.slots.some((s) => s.resourceId !== null && moved.has(s.resourceId))) return;
    put(i, { ...before, slots: before.slots.map((s) => (moved.has(s.resourceId) ? clearedSlot(s) : s)) });
  });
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
  const raw = readVersionedJson(json, '編成の一覧');
  if (!raw.ok) return raw;
  const { fields, version } = raw.value;
  const { active, parties } = fields;
  const { partyCount: count, partyOwnsEnemy } = RAID_MODE_DEFS[mode];
  if (
    typeof active !== 'number' ||
    !Number.isInteger(active) ||
    active < 0 ||
    active >= count ||
    !Array.isArray(parties) ||
    parties.length !== count
  ) {
    return { ok: false, error: '編成の一覧の形が合いません（選んでいる編成の番号・編成の数）' };
  }
  const readParty = (p: unknown): Party | null => {
    if (!isRecord(p)) return null;
    const slots = parseSlotsPart(p, index, version);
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
 * モード mode に入るときの編成の組。saved は、そのモードの保存から読めたもの（無い・読めないは null。savedTeams.ts の restoreSaves）。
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

/** 画面に出す編成の名前（編成01〜05） */
export function partyLabel(i: number): string {
  return `編成${partyNumber(i)}`;
}
