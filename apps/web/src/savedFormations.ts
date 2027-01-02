// 名前を付けて残した編成（plan/design-saved-formations.md）。部隊ごとの並び・操作キャラ・バーストの撃つ順・フルチャージを保つニケだけを持ち、敵と育成は持たない。
// React に依存しない純関数だけを置く。保存はモードごとに別のキー
import type { BuildSnapshot, CharacterIndexEntry } from '@nikke/core';
import {
  RAID_MODE_DEFS,
  allPartyTeams,
  withBuiltParties,
  withoutCrossPartyDuplicates,
  type PartiesChange,
  type PartiesState,
  type RaidMode,
} from './parties.ts';
import {
  TEAM_FORMAT_VERSION,
  emptySlot,
  isRecord,
  parseSlotsPart,
  type TeamSlotsPart,
  type TeamState,
} from './team.ts';

export const FORMATION_KEYS: Record<RaidMode, string> = {
  solo: 'nikke-calc.formations.v1',
  union: 'nikke-calc.union.formations.v1',
  coop: 'nikke-calc.coop.formations.v1',
};

/** 保存した 1 件。parties は読むときに確かめる（読めない件も、消すまで残す） */
export type StoredFormation = { name: string; formatVersion: number; parties: unknown[] };

/** 保存の一覧。全体が読めなければ null（上書きしない） */
export function readFormations(json: string | null): StoredFormation[] | null {
  if (json === null) return [];
  try {
    const list: unknown = JSON.parse(json);
    const ok = (f: unknown) =>
      isRecord(f) && typeof f.name === 'string' && typeof f.formatVersion === 'number' && Array.isArray(f.parties);
    return Array.isArray(list) && list.every(ok) ? (list as StoredFormation[]) : null;
  } catch {
    return null;
  }
}

export function formationOf(name: string, state: PartiesState, team: TeamState): StoredFormation {
  const parties = allPartyTeams(state, team).map(({ slots, controlledSlot, burstOrder, holdCharge }) => ({
    slots: slots.map((s) => ({ ...emptySlot(), resourceId: s.resourceId })),
    controlledSlot,
    burstOrder,
    holdCharge,
  }));
  return { name, formatVersion: TEAM_FORMAT_VERSION, parties };
}

/** 名前を付けずに保存するときの名前: まだ使っていない「編成N」の、いちばん小さい番号 */
export function defaultName(list: readonly StoredFormation[]): string {
  const used = new Set(list.map((f) => f.name));
  let n = 1;
  while (used.has(`編成${n}`)) n++;
  return `編成${n}`;
}

/** 同じ名前があれば置き換え、無ければ末尾に足す */
export function withSaved(list: readonly StoredFormation[], item: StoredFormation): StoredFormation[] {
  return list.some((f) => f.name === item.name) ? list.map((f) => (f.name === item.name ? item : f)) : [...list, item];
}

/** 部隊ごとの中身。知らないニケ・新しい版・部隊の数の違いは null */
export function formationParties(
  item: StoredFormation,
  index: readonly CharacterIndexEntry[],
  mode: RaidMode,
): TeamSlotsPart[] | null {
  const { partyCount, sameNikke } = RAID_MODE_DEFS[mode];
  if (item.formatVersion > TEAM_FORMAT_VERSION || item.parties.length !== partyCount) return null;
  const parsed = item.parties.map((p) =>
    isRecord(p) ? parseSlotsPart(p, index, item.formatVersion, sameNikke) : null,
  );
  return parsed.every((p) => p !== null) ? parsed : null;
}

/** 保存した編成を全部の部隊に置く。敵はそのまま。育成は、いまどこかの部隊にいるニケはその値、ほかは育成状況の値 */
export function applyFormation(
  state: PartiesState,
  team: TeamState,
  formation: readonly TeamSlotsPart[],
  roster: BuildSnapshot | null,
): PartiesChange {
  const members = new Map(formation.map((p, i) => [i, p.slots.map((s) => s.resourceId)]));
  const built = withBuiltParties(state, team, members, roster);
  let nextTeam = built.team;
  const parties = built.parties.parties.slice();
  formation.forEach(({ controlledSlot, burstOrder, holdCharge }, i) => {
    if (i === state.active) nextTeam = { ...nextTeam, controlledSlot, burstOrder, holdCharge };
    else parties[i] = { ...parties[i]!, controlledSlot, burstOrder, holdCharge };
  });
  return withoutCrossPartyDuplicates({ ...built.parties, parties }, nextTeam);
}
