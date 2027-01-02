import { readFileSync } from 'node:fs';
import { parseEnemyPresets } from '@nikke/core';
import {
  enemyInputOf,
  enemyPresetById,
  rangeEnemyPreset,
  type CharacterIndexEntry,
  type EnemyPreset,
  type EnemyPresetMaster,
} from '@nikke/core';
import { describe, expect, it } from 'vitest';
import { loadEnemyMaster, withBoss, withCharacters } from './__tests__/team.ts';
import {
  enemyBossOf,
  MAX_BURST_ORDER,
  INITIAL_TEAM_STATE,
  MAX_DURATION_SECONDS,
  emptyConsole,
  growthFieldsActions,
  sameConsole,
  recycleRoomFromConsole,
  enemyForSim,
  enemyWithEvents,
  downtimeSecondsOf,
  withDowntimeKind,
  enemyKeyOf,
  resolveEnemy,
  SHOOTING_RANGE_ENEMY,
  TEAM_FORMAT_VERSION,
  initialTeamState,
  placeCharacterAction,
  readTeamJson,
  serializeTeamState,
  teamReducer,
  DEFAULT_CONTROLLED_SLOT,
  bossPresets,
  clearedSlot,
  DEFAULT_SLOT_CONDITION,
  emptySlotBuild,
  enemyLabelOf,
  type Downtime,
  type SlotState,
  type TeamState,
} from './team.ts';

/** readTeamJson の読めた中身だけ（無い・読めないは null） */
function parseTeamState(json: string | null, index: readonly CharacterIndexEntry[]): TeamState | null {
  if (json === null) return null;
  const result = readTeamJson(json, index);
  return result.ok ? result.value : null;
}

function entry(resourceId: number): CharacterIndexEntry {
  return {
    resourceId,
    nameCode: resourceId,
    name: { ja: `ニケ${resourceId}`, en: `Nikke ${resourceId}` },
    rarity: 'SSR',
    class: 'Attacker',
    corporation: 'ELYSION',
    element: 'Fire',
    weaponType: 'AR',
    burstStep: 'Step3',
    hasTreasure: false,
  };
}
const index = [10, 20, 30, 40, 50, 60].map(entry);

/** 今の版を付けた JSON（手で組んだ保存データ） */
function versioned(raw: object): string {
  return JSON.stringify({ formatVersion: TEAM_FORMAT_VERSION, ...raw });
}

/** 枠の射撃条件は画面から変えられないので、保存の値はテストで直接置く */
const withSlotCondition = (team: TeamState, index: number, condition: SlotState['condition']): TeamState => ({
  ...team,
  slots: team.slots.map((slot, i) => (i === index ? { ...slot, condition } : slot)),
});

describe('teamReducer', () => {
  it('starts with five empty slots and the fire shooting-range enemy', () => {
    expect(INITIAL_TEAM_STATE.slots).toHaveLength(5);
    expect(INITIAL_TEAM_STATE.slots.every((s) => s.resourceId === null)).toBe(true);
    expect(INITIAL_TEAM_STATE.enemyKind).toBe('range');
    expect(INITIAL_TEAM_STATE.enemy).toEqual({ defence: 100, element: 'Fire', hasCore: true });
    expect(INITIAL_TEAM_STATE.durationSeconds).toBe(180);
    expect(INITIAL_TEAM_STATE.fixedSpec).toBe(false);
  });

  it('selects a character into a slot and ignores a duplicate in another slot', () => {
    const s1 = teamReducer(initialTeamState(), { type: 'selectCharacter', index: 0, resourceId: 10 });
    expect(s1.slots[0]?.resourceId).toBe(10);
    const s2 = teamReducer(s1, { type: 'selectCharacter', index: 2, resourceId: 10 });
    expect(s2).toBe(s1);
    // 同じ枠に同じニケを選び直すのは許す
    const s3 = teamReducer(s1, { type: 'selectCharacter', index: 0, resourceId: 10 });
    expect(s3.slots[0]?.resourceId).toBe(10);
  });

  it('swaps two slots', () => {
    const state = withCharacters([10, 20, null, null, null]);
    const swapped = teamReducer(state, { type: 'swapSlots', fromIndex: 0, toIndex: 1 });
    expect(swapped.slots[0]?.resourceId).toBe(20);
    expect(swapped.slots[1]?.resourceId).toBe(10);

    // 同じインデックスなら何もしない
    expect(teamReducer(swapped, { type: 'swapSlots', fromIndex: 1, toIndex: 1 })).toBe(swapped);
  });

  it('placeCharacterAction selects a new character and does nothing for one already in a slot', () => {
    const state = withCharacters([10, null, 30]);
    expect(placeCharacterAction(state, 20, 1)).toEqual({ type: 'selectCharacter', index: 1, resourceId: 20 });
    expect(placeCharacterAction(state, 20, 0)).toEqual({ type: 'selectCharacter', index: 0, resourceId: 20 });
    expect(placeCharacterAction(state, 30, 4)).toBeNull();
    expect(placeCharacterAction(state, 30, 2)).toBeNull();
    // 同じニケを置けるモード: ほかの枠にいても置く。その枠に同じニケがいれば、何もしない
    const again = placeCharacterAction(state, 30, 4, true)!;
    expect(teamReducer(state, again).slots.filter((s) => s.resourceId === 30)).toHaveLength(2);
    expect(placeCharacterAction(state, 30, 2, true)).toBeNull();
  });

  it('clearSlot keeps growth and condition of that slot', () => {
    let s = withCharacters([10, 20]);
    s = teamReducer(s, { type: 'setGrowth', index: 1, growth: { grade: 1, core: 2 } });
    s = teamReducer(s, { type: 'clearSlot', index: 1 });
    expect(s.slots[1]?.resourceId).toBeNull();
    expect(s.slots[1]?.growth).toEqual({ grade: 1, core: 2 });
    expect(s.slots[0]?.resourceId).toBe(10);
  });

  it('ignores actions on a slot index that does not exist', () => {
    const s = initialTeamState();
    expect(teamReducer(s, { type: 'clearSlot', index: 7 })).toBe(s);
  });

  it('setFixedSpec only switches the flag (the enemy and the duration stay)', () => {
    let s = teamReducer(initialTeamState(), { type: 'setEnemy', enemy: { ...SHOOTING_RANGE_ENEMY, element: 'Wind' } });
    s = teamReducer(s, { type: 'setDuration', durationSeconds: 120 });
    s = teamReducer(s, { type: 'setFixedSpec', fixedSpec: true });
    expect(s.fixedSpec).toBe(true);
    expect(s.enemy).toEqual({ defence: 100, element: 'Wind', hasCore: true });
    expect(s.durationSeconds).toBe(120);
    expect(teamReducer(s, { type: 'setFixedSpec', fixedSpec: false }).fixedSpec).toBe(false);
  });
});

describe('parseTeamState', () => {
  it('round-trips a serialized state', () => {
    let s = withCharacters([10, null, 30]);
    s = withSlotCondition(s, 0, { coreHitRate: 0.4, distanceBonus: false });
    s = teamReducer(s, { type: 'setFixedSpec', fixedSpec: true });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
  });

  it('returns null for missing, malformed or wrongly shaped input', () => {
    expect(parseTeamState(null, index)).toBeNull();
    expect(parseTeamState('{not json', index)).toBeNull();
    expect(parseTeamState('[]', index)).toBeNull();
    expect(parseTeamState(versioned({ ...initialTeamState(), slots: [] }), index)).toBeNull();
    expect(parseTeamState(versioned({ ...initialTeamState(), durationSeconds: -1 }), index)).toBeNull();
    // 上限を超えた値は上限で読む（保存を読めないものにはしない）
    expect(parseTeamState(versioned({ ...initialTeamState(), durationSeconds: 1e8 }), index)?.durationSeconds).toBe(
      MAX_DURATION_SECONDS,
    );
    expect(parseTeamState(versioned({ ...initialTeamState(), fixedSpec: 'yes' }), index)).toBeNull();
  });

  it('rejects unknown or duplicated resource ids and out-of-range values', () => {
    const unknown = withCharacters([10]);
    unknown.slots[0]!.resourceId = 999;
    expect(parseTeamState(serializeTeamState(unknown), index)).toBeNull();

    const dup = withCharacters([10, 20]);
    dup.slots[1]!.resourceId = 10;
    expect(parseTeamState(serializeTeamState(dup), index)).toBeNull();

    const badRate = withCharacters([10]);
    badRate.slots[0]!.condition = { coreHitRate: 1.5, distanceBonus: true };
    expect(parseTeamState(serializeTeamState(badRate), index)).toBeNull();

    const badElement = { ...initialTeamState(), enemy: { defence: 100, element: 'Plasma', hasCore: true } };
    expect(parseTeamState(versioned(badElement), index)).toBeNull();
  });

  it('drops unknown fields instead of carrying them over', () => {
    const raw = { ...initialTeamState(), extra: 1 };
    const parsed = parseTeamState(versioned(raw), index);
    expect(parsed).toEqual(initialTeamState());
  });

  it('reads a saved enemy up to version 4 as the shooting-range enemy, keeping only the element', () => {
    const raw = {
      ...initialTeamState(),
      enemyKind: 'custom',
      enemy: { defence: 140, element: 'Water', hasCore: false },
    };
    const parsed = parseTeamState(JSON.stringify({ ...raw, formatVersion: 4 }), index);
    expect(parsed?.enemyKind).toBe('range');
    expect(parsed?.enemy).toEqual({ ...SHOOTING_RANGE_ENEMY, element: 'Water' });
    const none = { ...initialTeamState(), enemy: { ...SHOOTING_RANGE_ENEMY, element: null } };
    expect(parseTeamState(versioned(none), index)?.enemy.element).toBeNull();
  });

  it('round-trips the enemy kind and the custom enemy values from version 5', () => {
    const custom: TeamState = {
      ...initialTeamState(),
      enemyKind: 'custom',
      enemy: { defence: 11607, element: null, hasCore: false },
    };
    expect(parseTeamState(serializeTeamState(custom), index)).toEqual(custom);
    // 射撃場の敵を選んでいても、欄の値（カスタムの敵に戻したときの値）は残す
    const range: TeamState = { ...custom, enemyKind: 'range' };
    expect(parseTeamState(serializeTeamState(range), index)).toEqual(range);

    const bad = (patch: object) => parseTeamState(versioned({ ...custom, ...patch }), index);
    expect(bad({ enemyKind: 'boss' })).toBeNull();
    expect(bad({ enemyKind: undefined })).toBeNull();
    expect(bad({ enemy: { ...custom.enemy, defence: -1 } })).toBeNull();
    expect(bad({ enemy: { ...custom.enemy, defence: 1.5 } })).toBeNull();
    expect(bad({ enemy: { ...custom.enemy, hasCore: 'yes' } })).toBeNull();
    expect(bad({ enemy: { defence: 100, element: 'Fire' } })).toBeNull();
  });
});

describe('enemyKeyOf (plan/design-optimal-party-build-stage4.md 2.3)', () => {
  it('is the same for the enemies that compute the same, whatever stays in the unused fields', () => {
    const range = initialTeamState();
    // カスタムの値を入れてから、射撃場の敵に戻す（欄の値は残る）
    let back = teamReducer(range, { type: 'setEnemyKind', enemyKind: 'custom' });
    back = teamReducer(back, { type: 'setEnemy', enemy: { defence: 5, element: 'Fire', hasCore: false } });
    const custom = back;
    back = teamReducer(back, { type: 'setEnemyKind', enemyKind: 'range' });
    expect(back.enemy).not.toEqual(range.enemy);
    expect(enemyKeyOf(back, null)).toBe(enemyKeyOf(range, null));
    // 種類・値が違えば、違う
    expect(enemyKeyOf(custom, null)).not.toBe(enemyKeyOf(range, null));
    const wind = teamReducer(range, { type: 'setEnemy', enemy: { ...range.enemy, element: 'Wind' } });
    expect(enemyKeyOf(wind, null)).not.toBe(enemyKeyOf(range, null));
  });
});

describe('downtimes (plan/design-boss-downtime-input.md)', () => {
  const downtimes: Downtime[] = [
    { start: 56, seconds: 2, kind: 'untargetable' },
    { start: 61, seconds: 9, kind: 'untargetable' },
  ];
  const barrier: Downtime = { start: 61, seconds: 9, kind: 'barrier', passes: 'Iron' };
  const reduction: Downtime = { start: 61, seconds: 9, kind: 'damageReduction', percent: 60 };
  const custom = teamReducer(initialTeamState(), { type: 'setEnemyKind', enemyKind: 'custom' });
  const s = teamReducer(custom, { type: 'setDowntimes', downtimes });

  it('is empty by default, is kept while the enemy values are edited, and is cleared when another enemy is selected', () => {
    expect(custom.downtimes).toEqual([]);
    expect(resolveEnemy(s, null).downtimes).toEqual(downtimes);
    expect(teamReducer(s, { type: 'setEnemy', enemy: { ...s.enemy, defence: 5 } }).downtimes).toEqual(downtimes);
    expect(teamReducer(s, { type: 'setEnemyKind', enemyKind: 'range' }).downtimes).toEqual([]);
    const boss = { id: 'x', values: s.enemy };
    expect(teamReducer(s, { type: 'selectBoss', boss }).downtimes).toEqual([]);
    // ボスの欄を書き換えてカスタムになったときは残る
    const onBoss: TeamState = { ...s, enemyKind: 'boss', enemyBoss: boss };
    expect(teamReducer(onBoss, { type: 'setEnemy', enemy: s.enemy })).toMatchObject({ enemyKind: 'custom', downtimes });
    // 射撃場の敵では使わない
    expect(resolveEnemy({ ...s, enemyKind: 'range' }, null).downtimes).toEqual([]);
  });

  it('is part of the enemy key, so the search does not reuse the values of other downtimes', () => {
    expect(enemyKeyOf(s, null)).not.toBe(enemyKeyOf(custom, null));
    expect(enemyKeyOf(teamReducer(s, { type: 'setDowntimes', downtimes: [] }), null)).toBe(enemyKeyOf(custom, null));
    // 種類と、バリアを通る属性・防御率の増加も鍵に入る
    const keys = [
      downtimes[1]!,
      { ...downtimes[1]!, kind: 'invulnerable' as const },
      barrier,
      { ...barrier, passes: 'Fire' as const },
      reduction,
      { ...reduction, percent: 30 },
    ].map((d) => enemyKeyOf(teamReducer(s, { type: 'setDowntimes', downtimes: [d] }), null));
    expect(new Set(keys).size).toBe(6);
  });

  it('round-trips, reads saved data without it as empty, and rejects broken rows', () => {
    const read = (state: object) => parseTeamState(JSON.stringify(state), []);
    const saved = JSON.parse(serializeTeamState(s)) as Record<string, unknown>;
    expect(read(saved)?.downtimes).toEqual(downtimes);
    const { downtimes: _downtimes, ...old } = saved;
    expect(read(old)?.downtimes).toEqual([]);
    // 種類の欄の無い古い行は「撃てない」
    expect(
      read({
        ...saved,
        downtimes: [
          { start: 56, seconds: 2 },
          { start: 61, seconds: 9 },
        ],
      })?.downtimes,
    ).toEqual(downtimes);
    const kinds: Downtime[] = [{ start: 1, seconds: 2, kind: 'invulnerable' }, barrier, reduction];
    expect(read({ ...saved, downtimes: kinds })?.downtimes).toEqual(kinds);
    for (const bad of [
      'x',
      [{ start: -1, seconds: 2 }],
      [{ start: 1, seconds: 0 }],
      [{ start: 1.5, seconds: 2 }],
      [{ start: 1, seconds: 1e9 }],
      [{ start: 1, seconds: 2, kind: 'x' }],
      [{ start: 1, seconds: 2, kind: 'barrier' }],
      [{ start: 1, seconds: 2, kind: 'barrier', passes: null }],
      ...[undefined, '60', 0, 100, 59.5].map((percent) => [{ ...reduction, percent }]),
      Array.from({ length: 11 }, () => downtimes[0]),
    ]) {
      expect(read({ ...saved, downtimes: bad })).toBeNull();
    }
  });

  it('counts the seconds inside the battle, and an overlap once', () => {
    expect(downtimeSecondsOf(downtimes, 180)).toBe(11);
    expect(downtimeSecondsOf([...downtimes, { start: 65, seconds: 10, kind: 'untargetable' }], 180)).toBe(16);
    expect(downtimeSecondsOf([{ start: 175, seconds: 10, kind: 'untargetable' }], 180)).toBe(5);
  });

  it('starts a barrier with the weakness of the enemy, and drops the element for the other kinds', () => {
    expect(withDowntimeKind(downtimes[1]!, 'barrier', 'Electronic')).toEqual(barrier);
    expect(withDowntimeKind(downtimes[1]!, 'barrier', null)).toMatchObject({ passes: 'Fire' });
    expect(withDowntimeKind(barrier, 'untargetable', 'Electronic')).toEqual(downtimes[1]);
    expect(withDowntimeKind(barrier, 'damageReduction', 'Electronic')).toEqual(reduction);
  });
});

describe('enemy kind (plan/design-union-raid.md 10.3)', () => {
  it('uses the field values only for the custom enemy, and keeps them while the shooting-range enemy is selected', () => {
    let s = initialTeamState();
    expect(resolveEnemy(s, null).values).toEqual({ ...SHOOTING_RANGE_ENEMY, element: 'Fire' });
    expect(resolveEnemy(s, null).manualCondition).toBeNull();

    // 切り替えた直後は、その前の敵の値
    s = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'custom' });
    expect(resolveEnemy(s, null).values).toEqual({ defence: 100, element: 'Fire', hasCore: true });
    expect(resolveEnemy(s, null).manualCondition).toEqual({ hasCore: true });

    s = teamReducer(s, { type: 'setEnemy', enemy: { defence: 12181, element: 'Wind', hasCore: false } });
    expect(resolveEnemy(s, null).values).toEqual({ defence: 12181, element: 'Wind', hasCore: false });
    expect(resolveEnemy(s, null).manualCondition).toEqual({ hasCore: false });

    // 射撃場の敵に戻すと防御力とコアは射撃場の値。カスタムに戻すと元の値
    s = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'range' });
    expect(resolveEnemy(s, null).values).toEqual({ ...SHOOTING_RANGE_ENEMY, element: 'Wind' });
    s = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'custom' });
    expect(resolveEnemy(s, null).values).toEqual({ defence: 12181, element: 'Wind', hasCore: false });
  });
});

describe('version 2 data (fields removed from the screen)', () => {
  it('reads version 2 data, dropping the burst, the controlled slot, no fire, the slot level, the recycle room and the extra attack', () => {
    const s = withCharacters([10, 20]);
    const raw = JSON.parse(serializeTeamState(s)) as Record<string, unknown> & { slots: Record<string, unknown>[] };
    const v2 = {
      ...raw,
      formatVersion: 2,
      burst: false,
      controlledSlot: 0,
      slots: raw.slots.map((slot) => ({
        ...slot,
        noFire: true,
        growth: { ...(slot.growth as object), level: 150 },
        build: {
          ...(slot.build as object),
          recycleRoom: { personal: 1, class: 2, corporation: 3 },
          extraAttack: 500,
        },
      })),
    };
    expect(parseTeamState(JSON.stringify(v2), index)).toEqual(s);
  });
});

describe('controlled slot (version 4)', () => {
  it('moves the controlled slot, and keeps it at its position when slots are swapped', () => {
    const s = withCharacters([10, 20]);
    expect(s.controlledSlot).toBe(DEFAULT_CONTROLLED_SLOT);
    const moved = teamReducer(s, { type: 'setControlledSlot', index: 0 });
    expect(moved.controlledSlot).toBe(0);
    expect(teamReducer(moved, { type: 'swapSlots', fromIndex: 0, toIndex: 1 }).controlledSlot).toBe(0);
    expect(teamReducer(moved, { type: 'setControlledSlot', index: 5 })).toBe(moved);
  });

  it('saves and reads it; version 3 data and a missing value read as the default, an out-of-range value is rejected', () => {
    const s = teamReducer(withCharacters([10]), { type: 'setControlledSlot', index: 4 });
    expect(parseTeamState(serializeTeamState(s), index)?.controlledSlot).toBe(4);
    const raw = JSON.parse(serializeTeamState(s));
    expect(parseTeamState(JSON.stringify({ ...raw, formatVersion: 3 }), index)?.controlledSlot).toBe(
      DEFAULT_CONTROLLED_SLOT,
    );
    const { controlledSlot: _c, ...missing } = raw;
    expect(parseTeamState(JSON.stringify(missing), index)?.controlledSlot).toBe(DEFAULT_CONTROLLED_SLOT);
    for (const controlledSlot of [5, -1, 1.5, '0']) {
      expect(parseTeamState(JSON.stringify({ ...raw, controlledSlot }), index)).toBeNull();
    }
  });
});

describe('enemy event sets (Stage 16-B)', () => {
  const master: EnemyPresetMaster = {
    formatVersion: 1,
    source: '',
    eventSets: [
      {
        id: 'jump',
        name: { ja: 'ジャンプ', en: 'Jump' },
        events: [{ kind: 'untargetable', first: 31, duration: 2, every: 36.4 }],
        source: 'test',
      },
    ],
    targetProfiles: [],
    enemies: [
      {
        id: 'range',
        name: { ja: '的', en: 'Target' },
        content: 'range',
        element: 'Wind',
        hasCore: true,
        defence: 100,
        level: null,
        measuredAt: '2026-09-26',
        source: 'test',
        eventSets: ['jump'],
      },
    ],
  };
  const enemy = { defence: 100, element: 'Wind' as const, hasCore: true };

  it('defaults to off, updates and round-trips; a missing value (older saves) is off', () => {
    expect(INITIAL_TEAM_STATE.enemyEventSets).toEqual([]);
    const s1 = teamReducer(withCharacters([10]), { type: 'setEnemyEventSets', enemyEventSets: ['jump'] });
    expect(s1.enemyEventSets).toEqual(['jump']);
    expect(parseTeamState(serializeTeamState(s1), index)).toEqual(s1);
    const old = JSON.parse(serializeTeamState(withCharacters([10]))) as Record<string, unknown>;
    delete old.enemyEventSets;
    expect(parseTeamState(JSON.stringify(old), index)?.enemyEventSets).toEqual([]);
    expect(parseTeamState(JSON.stringify({ ...old, enemyEventSets: 'jump' }), index)).toBeNull();
  });

  it('adds the events only when the set is on and the enemy matches a preset that has it', () => {
    const preset = master.enemies[0]!;
    expect(enemyWithEvents(enemy, master, preset, [], 180)).toBe(enemy);
    expect(enemyWithEvents(enemy, null, preset, ['jump'], 180)).toBe(enemy);
    // プリセットなしの敵は、射撃場の敵と同じ値でも出来事なし（plan/design-union-raid.md 8.3 節）
    expect(enemyWithEvents(enemy, master, undefined, ['jump'], 180)).toBe(enemy);
    // 値を書き換えても、選んだプリセットの出来事が付く（値はプリセットを選ばない）
    expect(enemyWithEvents({ ...enemy, defence: 140 }, master, preset, ['jump'], 180).events).toHaveLength(5);
    expect(enemyWithEvents(enemy, master, preset, ['other'], 180)).toBe(enemy);
    const withJumps = enemyWithEvents(enemy, master, preset, ['jump'], 180);
    expect(withJumps.events?.map((e) => e.start.toFixed(1))).toEqual(['31.0', '67.4', '103.8', '140.2', '176.6']);
    expect(enemyWithEvents(enemy, master, preset, ['jump'], 60).events).toHaveLength(1);
  });
});

describe('skill levels (Stage 4)', () => {
  it('defaults every slot to Lv10 and updates per slot', () => {
    const s0 = initialTeamState();
    expect(
      s0.slots.every((s) => s.skillLevels.skill1 === 10 && s.skillLevels.skill2 === 10 && s.skillLevels.burst === 10),
    ).toBe(true);
    const s1 = teamReducer(s0, { type: 'setSkillLevels', index: 2, skillLevels: { skill1: 4, skill2: 10, burst: 7 } });
    expect(s1.slots[2]?.skillLevels).toEqual({ skill1: 4, skill2: 10, burst: 7 });
    expect(s1.slots[1]?.skillLevels).toEqual({ skill1: 10, skill2: 10, burst: 10 });
    expect(teamReducer(s0, { type: 'setSkillLevels', index: 9, skillLevels: { skill1: 1, skill2: 1, burst: 1 } })).toBe(
      s0,
    );
  });

  it('clearSlot keeps skill levels', () => {
    let s = teamReducer(initialTeamState(), { type: 'selectCharacter', index: 0, resourceId: 10 });
    s = teamReducer(s, { type: 'setSkillLevels', index: 0, skillLevels: { skill1: 3, skill2: 3, burst: 3 } });
    s = teamReducer(s, { type: 'clearSlot', index: 0 });
    expect(s.slots[0]?.skillLevels).toEqual({ skill1: 3, skill2: 3, burst: 3 });
  });

  it('parseTeamState rejects missing or out-of-range skill levels', () => {
    const missing = JSON.parse(serializeTeamState(withCharacters([10, 20]))) as { slots: Record<string, unknown>[] };
    for (const s of missing.slots) delete s.skillLevels;
    expect(parseTeamState(JSON.stringify(missing), index)).toBeNull();

    for (const bad of [0, 11, 2.5, '10']) {
      const raw = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: Record<string, unknown>[] };
      raw.slots[0]!.skillLevels = { skill1: bad, skill2: 10, burst: 10 };
      expect(parseTeamState(JSON.stringify(raw), index), String(bad)).toBeNull();
    }
    const missingSlot = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: Record<string, unknown>[] };
    missingSlot.slots[0]!.skillLevels = { skill1: 10, skill2: 10 };
    expect(parseTeamState(JSON.stringify(missingSlot), index)).toBeNull();
  });

  it('round-trips skill levels', () => {
    let s = withCharacters([10, null, 30]);
    s = teamReducer(s, { type: 'setSkillLevels', index: 2, skillLevels: { skill1: 1, skill2: 5, burst: 9 } });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
  });
});

describe('treasure phase (Stage 9)', () => {
  it('defaults to 0, updates per slot and resets when the character changes or the slot is cleared', () => {
    let s = withCharacters([10, 20]);
    expect(s.slots.every((slot) => slot.treasurePhase === 0)).toBe(true);
    s = teamReducer(s, { type: 'setTreasurePhase', index: 0, treasurePhase: 3 });
    expect(s.slots.map((slot) => slot.treasurePhase)).toEqual([3, 0, 0, 0, 0]);
    // 同じニケを選び直しても変わらない
    expect(teamReducer(s, { type: 'selectCharacter', index: 0, resourceId: 10 }).slots[0]!.treasurePhase).toBe(3);
    expect(teamReducer(s, { type: 'selectCharacter', index: 0, resourceId: 30 }).slots[0]!.treasurePhase).toBe(0);
    expect(teamReducer(s, { type: 'clearSlot', index: 0 }).slots[0]!.treasurePhase).toBe(0);
  });

  it('parseTeamState rejects a missing or out-of-range phase and round-trips', () => {
    const missing = JSON.parse(serializeTeamState(withCharacters([10, 20]))) as { slots: Record<string, unknown>[] };
    for (const slot of missing.slots) delete slot.treasurePhase;
    expect(parseTeamState(JSON.stringify(missing), index)).toBeNull();
    for (const bad of [-1, 4, 1.5, '1']) {
      const raw = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: Record<string, unknown>[] };
      raw.slots[0]!.treasurePhase = bad;
      expect(parseTeamState(JSON.stringify(raw), index), String(bad)).toBeNull();
    }
    const s = teamReducer(withCharacters([10]), { type: 'setTreasurePhase', index: 0, treasurePhase: 1 });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
  });
});

describe('build (Stage 12)', () => {
  it('defaults to an empty build, updates per slot and survives a character change', () => {
    let s = withCharacters([10]);
    expect(s.slots[0]?.build.affectionRank).toBe(1);
    expect(s.slots[0]?.build.gear.head).toBeNull();
    const build = {
      ...s.slots[0]!.build,
      affectionRank: 30,
      gear: { ...s.slots[0]!.build.gear, head: { type: 'T9' as const, level: 5 } },
      cube: { id: 1000301, level: 15 },
    };
    s = teamReducer(s, { type: 'setBuild', index: 0, build });
    expect(s.slots[0]?.build).toEqual(build);
    s = teamReducer(s, { type: 'selectCharacter', index: 0, resourceId: 20 });
    expect(s.slots[0]?.build).toEqual(build);
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
  });

  it('parseTeamState rejects a missing build and bad values', () => {
    const missing = JSON.parse(serializeTeamState(withCharacters([10]))) as Record<string, unknown>;
    const slots = missing.slots as Record<string, unknown>[];
    for (const slot of slots) delete slot.build;
    expect(parseTeamState(JSON.stringify(missing), index)).toBeNull();
    const bad = [
      { affectionRank: 0 },
      { affectionRank: 41 },
      { gear: { head: { type: 'T8', level: 0 }, body: null, arm: null, leg: null } },
      { gear: { head: { type: 'T9', level: 6 }, body: null, arm: null, leg: null } },
      { cube: { id: 1000301, level: 16 } },
      { collection: { rarity: 'SSR', level: 1 } },
    ];
    const ok = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: { build: Record<string, unknown> }[] };
    for (const patch of bad) {
      const raw = { ...ok, slots: ok.slots.map((s, i) => (i === 0 ? { ...s, build: { ...s.build, ...patch } } : s)) };
      expect(parseTeamState(JSON.stringify(raw), index), JSON.stringify(patch)).toBeNull();
    }
  });
});

describe('OL lines (Stage 13)', () => {
  const withGear = (head: unknown) => {
    const ok = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: { build: Record<string, unknown> }[] };
    return JSON.stringify({
      ...ok,
      slots: ok.slots.map((s, i) =>
        i === 0 ? { ...s, build: { ...s.build, gear: { head, body: null, arm: null, leg: null } } } : s,
      ),
    });
  };

  it('round-trips OL gear with option lines; Stage 12 data without lines still reads', () => {
    let s = withCharacters([10]);
    const build = {
      ...s.slots[0]!.build,
      gear: {
        ...s.slots[0]!.build.gear,
        head: {
          type: 'OL' as const,
          level: 5,
          overload: [
            { option: 'attack' as const, level: 15 },
            { option: 'elementDamage' as const, level: 11, position: 2 },
          ],
        },
      },
    };
    s = teamReducer(s, { type: 'setBuild', index: 0, build });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    expect(parseTeamState(withGear({ type: 'OL', level: 5 }), index)?.slots[0]?.build.gear.head).toEqual({
      type: 'OL',
      level: 5,
    });
  });

  it('rejects lines on non-OL gear, more than 3 lines, unknown options, levels out of 1..15 and bad positions', () => {
    const line = (option: string, level: number) => ({ option, level });
    const bad = [
      { type: 'T9', level: 5, overload: [line('attack', 1)] },
      { type: 'OL', level: 5, overload: [line('attack', 1), line('attack', 1), line('attack', 1), line('attack', 1)] },
      { type: 'OL', level: 5, overload: [line('speed', 1)] },
      { type: 'OL', level: 5, overload: [line('attack', 0)] },
      { type: 'OL', level: 5, overload: [line('attack', 16)] },
      { type: 'OL', level: 5, overload: 'attack' },
      { type: 'OL', level: 5, overload: [{ ...line('attack', 1), position: 3 }] },
      { type: 'OL', level: 5, overload: [line('attack', 1), { ...line('hitRate', 1), position: 0 }] },
    ];
    for (const head of bad) expect(parseTeamState(withGear(head), index), JSON.stringify(head)).toBeNull();
  });
});

describe('save format version (Stage 14)', () => {
  it('writes formatVersion and reads it back; unversioned data (Stage 3〜13) is not read', () => {
    const s = withCharacters([10, 20]);
    const json = serializeTeamState(s);
    expect((JSON.parse(json) as { formatVersion: number }).formatVersion).toBe(TEAM_FORMAT_VERSION);
    expect(parseTeamState(json, index)).toEqual(s);
    const { formatVersion: _v, ...legacy } = JSON.parse(json) as Record<string, unknown>;
    expect(parseTeamState(JSON.stringify(legacy), index)).toBeNull();
  });

  it('readTeamJson says why a JSON cannot be read', () => {
    const s = withCharacters([10]);
    const newer = JSON.stringify({ ...(JSON.parse(serializeTeamState(s)) as object), formatVersion: 99 });
    expect(readTeamJson(newer, index)).toEqual({ ok: false, error: expect.stringContaining('formatVersion 99') });
    expect(readTeamJson('{', index)).toEqual({ ok: false, error: 'JSON として読めません' });
    expect(readTeamJson('[]', index).ok).toBe(false);
    const unknown = JSON.stringify({ ...(JSON.parse(serializeTeamState(s)) as object), durationSeconds: -1 });
    expect(readTeamJson(unknown, index)).toEqual({ ok: false, error: expect.stringContaining('形が合いません') });
    expect(readTeamJson(serializeTeamState(s), index)).toEqual({ ok: true, value: s });
  });
});

describe('hit rate (Stage 15)', () => {
  it('defaults to 1, round-trips, and reads Stage 14 data without it (treated as 1)', () => {
    let s = withCharacters([10]);
    expect(s.slots[0]?.condition.hitRate).toBe(1);
    s = withSlotCondition(s, 0, { ...s.slots[0]!.condition, hitRate: 0.8 });
    expect(parseTeamState(serializeTeamState(s), index)?.slots[0]?.condition.hitRate).toBe(0.8);
    const raw = JSON.parse(serializeTeamState(s)) as { slots: { condition: Record<string, unknown> }[] };
    for (const slot of raw.slots) delete slot.condition.hitRate;
    // 欠落は欠落のまま（計算では 1 = 射撃場）
    expect(parseTeamState(JSON.stringify(raw), index)?.slots.every((x) => x.condition.hitRate === undefined)).toBe(
      true,
    );
    for (const bad of [-0.1, 1.5, '1']) {
      raw.slots[0]!.condition.hitRate = bad;
      expect(parseTeamState(JSON.stringify(raw), index), String(bad)).toBeNull();
    }
  });

  it('reads the fullCharge of old saved data and drops it (charge weapons always fully charge)', () => {
    const s = withCharacters([10, 20]);
    const raw = JSON.parse(serializeTeamState(s)) as { slots: { condition: Record<string, unknown> }[] };
    expect(raw.slots[0]!.condition).not.toHaveProperty('fullCharge');
    raw.slots[0]!.condition.fullCharge = false;
    raw.slots[1]!.condition.fullCharge = true;
    const parsed = parseTeamState(JSON.stringify(raw), index);
    expect(parsed).toEqual(s);
    expect(parsed?.slots[0]?.condition).not.toHaveProperty('fullCharge');
  });
});

describe('slot condition (saved data and the range table)', () => {
  it('drops the condition mode of old saved data, whatever its value, and does not write it', () => {
    const s = withCharacters([10, 20]);
    const json = serializeTeamState(s);
    expect((JSON.parse(json) as { formatVersion: number }).formatVersion).toBe(TEAM_FORMAT_VERSION);
    const raw = JSON.parse(json) as { slots: Record<string, unknown>[] };
    expect(raw.slots.every((slot) => !('conditionMode' in slot))).toBe(true);
    ['auto', 'manual', 'maybe', 1, null].forEach((v, i) => {
      raw.slots[i]!.conditionMode = v;
    });
    expect(parseTeamState(JSON.stringify(raw), index)).toEqual(s);
  });

  it('resets the slot conditions of versions up to 4 to the default, and reads them from version 5', () => {
    const raw = JSON.parse(serializeTeamState(withCharacters([10, 20, 30, 40, 50]))) as {
      formatVersion: number;
      slots: Record<string, unknown>[];
    };
    raw.formatVersion = 1;
    const conditions = [
      { coreHitRate: 1, distanceBonus: true, hitRate: 1 },
      { coreHitRate: 1, distanceBonus: true },
      { coreHitRate: 0.4, distanceBonus: true, hitRate: 1 },
      { coreHitRate: 1, distanceBonus: false, hitRate: 1 },
      { coreHitRate: 1, distanceBonus: true, hitRate: 0.8 },
    ];
    raw.slots.forEach((slot, i) => {
      slot.condition = conditions[i];
    });
    // 条件の決め方は、古い版でも値を見ずに読み捨てる
    raw.slots[0]!.conditionMode = 'maybe';
    const parsed = parseTeamState(JSON.stringify(raw), index)!;
    // 版 4 までの射撃条件の値は既定に戻す（版 5 からは読む）
    expect(parsed.slots.every((x) => x.condition.coreHitRate === 1 && x.condition.distanceBonus)).toBe(true);
    expect(parsed.slots[4]?.condition.hitRate).toBe(1);
    raw.formatVersion = TEAM_FORMAT_VERSION;
    (raw as Record<string, unknown>).enemyKind = 'range';
    expect(parseTeamState(JSON.stringify(raw), index)?.slots[2]?.condition.coreHitRate).toBe(0.4);
  });

  it('attaches the range table to range presets and the default target, with landings when the 3-minute mode is on', () => {
    const master = loadEnemyMaster();
    const firePreset = rangeEnemyPreset(master.enemies, 'Fire');
    const plainPreset = rangeEnemyPreset(master.enemies, null);
    const plain = enemyForSim(SHOOTING_RANGE_ENEMY, master, plainPreset, [], 180);
    expect(plain.target?.id).toBe('range-bigarms');
    expect(plain.landings).toEqual([{ start: 0, end: 180, landing: 'midNear' }]);
    expect(plain.events).toBeUndefined();
    const fire = { defence: 100, element: 'Fire' as const, hasCore: true };
    const jumping = enemyForSim(fire, master, firePreset, ['range-3min-jump'], 180);
    expect(jumping.events).toHaveLength(5);
    expect(jumping.landings?.map((l) => l.landing)).toEqual(['midNear', 'near', 'far', 'midFar', 'near', 'far']);
    // 属性なしの射撃場の的（既定の敵）も射撃場のプリセットのセットと表を使い、属性は空のまま
    const plainJumping = enemyForSim(SHOOTING_RANGE_ENEMY, master, plainPreset, ['range-3min-jump'], 180);
    expect(plainJumping.element).toBeNull();
    expect(plainJumping.events).toEqual(jumping.events);
    expect(plainJumping.landings).toEqual(jumping.landings);
    // プリセットなしの敵は、射撃場の敵と同じ値でも表もジャンプも付かない
    expect(enemyForSim(fire, master, undefined, ['range-3min-jump'], 180)).toBe(fire);
    const boss = { defence: 140, element: 'Fire' as const, hasCore: true };
    expect(enemyForSim(boss, master, undefined, [], 180)).toBe(boss);
    expect(enemyForSim(fire, null, firePreset, ['range-3min-jump'], 180)).toBe(fire);
  });
});

// 2 段目の段 6（plan/design-skill-stage6.md 1.4 節・論点 4・5）: HP の割合の想定
describe('HP の割合の想定', () => {
  it('defaults to full HP, updates per slot, resets when the character changes and round-trips', () => {
    expect(INITIAL_TEAM_STATE.slots.every((s) => s.hpRatio === 1)).toBe(true);
    let s = withCharacters([10, 20]);
    s = teamReducer(s, { type: 'setHpRatio', index: 1, hpRatio: 0.69 });
    expect(s.slots.map((x) => x.hpRatio)).toEqual([1, 0.69, 1, 1, 1]);
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    // 同じニケを選び直しても変えない。別のニケにしたら既定に戻す
    expect(teamReducer(s, { type: 'selectCharacter', index: 1, resourceId: 20 }).slots[1]?.hpRatio).toBe(0.69);
    expect(teamReducer(s, { type: 'selectCharacter', index: 1, resourceId: 30 }).slots[1]?.hpRatio).toBe(1);
    expect(teamReducer(s, { type: 'clearSlot', index: 1 }).slots[1]?.hpRatio).toBe(1);
  });

  it('reads a slot without hpRatio (saved before 2 段目の段 6) as full HP and rejects out-of-range values', () => {
    const raw = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: Record<string, unknown>[] };
    delete raw.slots[0]!.hpRatio;
    expect(parseTeamState(JSON.stringify(raw), index)?.slots[0]?.hpRatio).toBe(1);
    for (const bad of [0, -0.1, 1.01, '1']) {
      raw.slots[0]!.hpRatio = bad;
      expect(parseTeamState(JSON.stringify(raw), index), String(bad)).toBeNull();
    }
  });
});

describe('3-minute mode in the advanced settings (2026-10-31)', () => {
  it('round-trips the jump setting, and reads saved data without it as on', () => {
    const s = teamReducer(initialTeamState(), { type: 'setRangeJump', rangeJump: false });
    expect(parseTeamState(serializeTeamState(s), index)?.rangeJump).toBe(false);
    const old = JSON.parse(serializeTeamState(initialTeamState())) as Record<string, unknown>;
    delete old.rangeJump;
    expect(parseTeamState(JSON.stringify(old), index)?.rangeJump).toBe(true);
  });
});

describe('no burst (slot advanced settings, 2026-10-31)', () => {
  it('round-trips the flag, and reads saved data without it as false', () => {
    let s = withCharacters([10, 20]);
    s = teamReducer(s, { type: 'setNoBurst', index: 1, noBurst: true });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    const old = JSON.parse(serializeTeamState(withCharacters([10]))) as { slots: Record<string, unknown>[] };
    for (const slot of old.slots) delete slot.noBurst;
    expect(parseTeamState(JSON.stringify(old), index)?.slots[0]?.noBurst).toBe(false);
    old.slots[0]!.noBurst = 'yes';
    expect(parseTeamState(JSON.stringify(old), index)).toBeNull();
  });
});

describe('setMembers（5 つの枠のニケをまとめて置く。plan/design-optimal-party-build-stage1.md 2.1 節）', () => {
  /** 枠ごとに違う値を入れた編成（10・20・30 と、空きが 2 つ） */
  const edited = (): TeamState => {
    let s = withCharacters([10, 20, 30]);
    s.slots.forEach((_, i) => {
      s = teamReducer(s, { type: 'setGrowth', index: i, growth: { grade: i, core: i } });
      s = teamReducer(s, { type: 'setSkillLevels', index: i, skillLevels: { skill1: i + 1, skill2: 1, burst: 1 } });
      s = teamReducer(s, { type: 'setBuild', index: i, build: { ...emptySlotBuild(), affectionRank: i + 1 } });
      s = withSlotCondition(s, i, { ...DEFAULT_SLOT_CONDITION, coreHitRate: i / 10 });
    });
    s = teamReducer(s, { type: 'setTreasurePhase', index: 0, treasurePhase: 3 });
    s = teamReducer(s, { type: 'setHpRatio', index: 1, hpRatio: 0.5 });
    s = teamReducer(s, { type: 'setNoBurst', index: 2, noBurst: true });
    return teamReducer(s, { type: 'setControlledSlot', index: 4 });
  };
  const nikkeValues = ({ growth, skillLevels, build, treasurePhase, hpRatio }: SlotState) => ({
    growth,
    skillLevels,
    build,
    treasurePhase,
    hpRatio,
  });
  const slotValues = ({ condition, noBurst }: SlotState) => ({ condition, noBurst });

  it('moves the values of a nikke with it, and leaves the values of the slot and the controlled slot where they are', () => {
    const s = edited();
    const next = teamReducer(s, { type: 'setMembers', members: [20, 10, null, 30, null] });
    expect(next.slots.map((x) => x.resourceId)).toEqual([20, 10, null, 30, null]);
    // 2 人の位置の入れ替え（10 と 20）と、空きへの移動（30）
    expect(nikkeValues(next.slots[0]!)).toEqual(nikkeValues(s.slots[1]!));
    expect(nikkeValues(next.slots[1]!)).toEqual(nikkeValues(s.slots[0]!));
    expect(nikkeValues(next.slots[3]!)).toEqual(nikkeValues(s.slots[2]!));
    expect(next.slots.map(slotValues)).toEqual(s.slots.map(slotValues));
    expect(next.controlledSlot).toBe(4);
    // 空きにした枠は、ニケを外したときと同じ
    expect(next.slots[2]).toEqual(clearedSlot(s.slots[2]!));
    // 動かない枠は、同じスロットのまま
    expect(next.slots[4]).toBe(s.slots[4]);
  });

  it('places a nikke that is not in the team as when it is chosen in that slot', () => {
    const s = edited();
    const fields = {
      growth: { grade: 2, core: 7 },
      skillLevels: { skill1: 4, skill2: 4, burst: 4 },
      build: { ...emptySlotBuild(), affectionRank: 9 },
      treasurePhase: 2,
    } as const;
    const next = teamReducer(s, {
      type: 'setMembers',
      members: [40, 50, 30, null, null],
      fields: new Map([
        [40, fields],
        // いまの編成にいるニケには写さない
        [30, fields],
      ]),
    });
    expect(next.slots[0]).toEqual(
      teamReducer(s, { type: 'selectCharacter', index: 0, resourceId: 40, fields }).slots[0],
    );
    // 育成状況にいないニケは、その枠に残っている育成の値のまま（宝物の段階と HP の割合の想定は既定）
    expect(next.slots[1]).toEqual(teamReducer(s, { type: 'selectCharacter', index: 1, resourceId: 50 }).slots[1]);
    expect(next.slots[1]!.hpRatio).toBe(1);
    expect(next.slots[2]).toBe(s.slots[2]);
  });

  it('gives the same team whatever was placed before (built from the current team in one step)', () => {
    const s = edited();
    const direct = teamReducer(s, { type: 'setMembers', members: [30, 40, 10, null, 20] });
    expect(direct.slots.map(nikkeValues)[0]).toEqual(nikkeValues(s.slots[2]!));
    expect(direct.slots.map(nikkeValues)[4]).toEqual(nikkeValues(s.slots[1]!));
    // 同じ並びをもう一度置いても変わらない
    expect(teamReducer(direct, { type: 'setMembers', members: [30, 40, 10, null, 20] })).toBe(direct);
  });

  it('does nothing for a wrong length or the same nikke twice', () => {
    const s = edited();
    expect(teamReducer(s, { type: 'setMembers', members: [10, 20, 30] })).toBe(s);
    expect(teamReducer(s, { type: 'setMembers', members: [10, 20, 30, 10, null] })).toBe(s);
    expect(teamReducer(s, { type: 'setMembers', members: [10, 20, 30, null, null] })).toBe(s);
  });
});

describe('console (2026-10-31)', () => {
  it('gives each character the research levels of its class and corporation', () => {
    const input = emptyConsole();
    input.personal = 5;
    input.class.Attacker = 7;
    input.class.Defender = 1;
    input.corporation.PILGRIM = 9;
    input.corporation.ELYSION = 2;
    expect(recycleRoomFromConsole(input, { class: 'Attacker', corporation: 'PILGRIM' })).toEqual({
      personal: 5,
      class: 7,
      corporation: 9,
    });
    expect(recycleRoomFromConsole(input, { class: 'Defender', corporation: 'ELYSION' })).toEqual({
      personal: 5,
      class: 1,
      corporation: 2,
    });
  });

  it('round-trips, and reads saved data without a console as all zeros', () => {
    const s = teamReducer(withCharacters([10]), {
      type: 'setConsole',
      console: { ...emptyConsole(), personal: 3 },
    });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    const old = JSON.parse(serializeTeamState(withCharacters([10]))) as Record<string, unknown>;
    delete old.console;
    expect(parseTeamState(JSON.stringify(old), index)?.console).toEqual(emptyConsole());
    expect(parseTeamState(JSON.stringify({ ...old, console: { personal: -1 } }), index)).toBeNull();
  });

  it('reads a missing class or corporation key as 0, so adding one does not drop older saved data', () => {
    const input = { ...emptyConsole(), personal: 3 };
    input.class.Attacker = 4;
    input.corporation.PILGRIM = 6;
    const saved = JSON.parse(
      serializeTeamState(teamReducer(withCharacters([10]), { type: 'setConsole', console: input })),
    ) as { console: { class: Record<string, unknown>; corporation: Record<string, unknown> } };
    delete saved.console.class.Defender;
    delete saved.console.corporation.ELYSION;
    expect(parseTeamState(JSON.stringify(saved), index)?.console).toEqual(input);
    // ある値が整数でなければ、いままでどおり読まない
    saved.console.corporation.TETRA = 'x';
    expect(parseTeamState(JSON.stringify(saved), index)).toBeNull();
  });
});

describe('synchro level (2026-10-31)', () => {
  it('round-trips, and reads saved data without it as Lv200', () => {
    const s = teamReducer(withCharacters([10, 20]), { type: 'setSynchroLevel', synchroLevel: 400 });
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    const old = JSON.parse(serializeTeamState(withCharacters([10]))) as Record<string, unknown>;
    delete old.synchroLevel;
    expect(parseTeamState(JSON.stringify(old), index)?.synchroLevel).toBe(200);
  });
});

describe('育成の欄の変更をスロットの操作にする（growthFieldsActions）・sameConsole', () => {
  it('変えた項目だけを操作にし、順に当てるとスロットの育成になる', () => {
    expect(growthFieldsActions(1, {})).toEqual([]);
    expect(growthFieldsActions(1, { growth: { grade: 1, core: 0 } })).toEqual([
      { type: 'setGrowth', index: 1, growth: { grade: 1, core: 0 } },
    ]);
    const slot = initialTeamState().slots[0]!;
    const fields = {
      growth: { grade: 2, core: 5 },
      build: { ...slot.build, affectionRank: 30 },
      skillLevels: { skill1: 4, skill2: 5, burst: 6 },
      treasurePhase: 2 as const,
    };
    // 全部の項目を渡すと、スロットの育成をまとめて置き換える（「育成状況の値に戻す」）
    const next = growthFieldsActions(0, fields).reduce(teamReducer, initialTeamState());
    expect(next.slots[0]).toEqual({ ...slot, ...fields });
    expect(next.slots[1]).toEqual(initialTeamState().slots[1]);
  });

  it('sameConsole は研究の Lv を 1 つずつ比べる', () => {
    const a = emptyConsole();
    expect(sameConsole(a, emptyConsole())).toBe(true);
    expect(sameConsole(a, { ...a, personal: 1 })).toBe(false);
    expect(sameConsole(a, { ...a, class: { ...a.class, Attacker: 1 } })).toBe(false);
    expect(sameConsole(a, { ...a, corporation: { ...a.corporation, TETRA: 1 } })).toBe(false);
  });
});

describe('boss enemy (plan/design-union-raid-presets.md 3・4 節)', () => {
  const master = loadEnemyMaster();
  const SINISTER = 'union-hard-sinister';
  const sinister = enemyPresetById(master.enemies, SINISTER)!;
  const sinisterValues = enemyInputOf(sinister);

  it('lists the bosses of the enemy data, apart from the shooting-range presets', () => {
    expect(new Set(bossPresets(master).map((p) => p.content))).toEqual(new Set(['unionRaid', 'soloRaid']));
    expect(bossPresets(null)).toEqual([]);
  });

  it('gives the condition fields the core flag of the boss (a boss without a core hides the core hit rate)', () => {
    const boss = (id: string) => resolveEnemy(withBoss(initialTeamState(), master, id), master);
    expect(boss(SINISTER).manualCondition).toEqual({ hasCore: true });
    expect(boss('union-hard-heavy-metal').values.hasCore).toBe(false);
    expect(boss('union-hard-heavy-metal').manualCondition).toEqual({ hasCore: false });
  });

  it('uses the values of the enemy data while a boss is selected, without touching the field values', () => {
    const custom = { defence: 500, element: 'Fire' as const, hasCore: false };
    const s0 = teamReducer(initialTeamState(), { type: 'setEnemy', enemy: custom });
    const s = withBoss(s0, master, SINISTER);
    expect(s.enemy).toEqual(custom);
    const enemy = resolveEnemy(s, master);
    expect(enemy).toMatchObject({ kind: 'boss', bossId: SINISTER, name: 'シニスター', values: sinisterValues });
    expect(enemy.fields).toEqual(sinisterValues);
    expect(enemy.preset).toBe(sinister);
    expect(enemy.manualCondition).toEqual({ hasCore: true });
    expect(enemyLabelOf(enemy)).toEqual({ name: 'シニスター', element: 'Water' });

    // 射撃場に戻すと属性は元のまま。カスタムを選ぶと、前に入れていた値
    const range = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'range' });
    expect(range.enemyBoss).toBeNull();
    expect(resolveEnemy(range, master).values).toEqual({ ...SHOOTING_RANGE_ENEMY, element: 'Fire' });
    const back = teamReducer(s, { type: 'setEnemyKind', enemyKind: 'custom' });
    expect(resolveEnemy(back, master).values).toEqual(custom);
  });

  it('switches to the custom enemy when a field is rewritten while a boss is selected', () => {
    const s = withBoss(initialTeamState(), master, SINISTER);
    const edited = teamReducer(s, { type: 'setEnemy', enemy: { ...sinisterValues, defence: 12000 } });
    expect(edited).toMatchObject({
      enemyKind: 'custom',
      enemyBoss: null,
      enemy: { ...sinisterValues, defence: 12000 },
    });
    expect(resolveEnemy(edited, master)).toMatchObject({ kind: 'custom', bossId: null, name: 'カスタム' });
  });

  it('follows the enemy data, not the saved copy, when they differ', () => {
    const stale = { defence: 1, element: null, hasCore: false };
    const s: TeamState = { ...initialTeamState(), enemyKind: 'boss', enemyBoss: { id: SINISTER, values: stale } };
    expect(resolveEnemy(s, master)).toMatchObject({ kind: 'boss', values: sinisterValues, fields: sinisterValues });
    // 敵のデータの読み込み前は、写しで計算する（ボスのまま。名前は出せない）
    expect(resolveEnemy(s, null)).toMatchObject({
      kind: 'boss',
      bossId: SINISTER,
      name: 'ボス',
      values: stale,
      preset: undefined,
      manualCondition: { hasCore: false },
    });
  });

  it('treats a boss that the enemy data does not have as the custom enemy with the saved copy', () => {
    const copy = { defence: 9999, element: 'Iron' as const, hasCore: true };
    const s: TeamState = { ...initialTeamState(), enemyKind: 'boss', enemyBoss: { id: 'gone', values: copy } };
    const enemy = resolveEnemy(s, master);
    expect(enemy).toMatchObject({ kind: 'custom', bossId: null, name: 'カスタム', values: copy, fields: copy });
    expect(enemy.preset).toBeUndefined();
    // そのモードに出さないボス（敵のデータから外してある）も同じ
    const withoutBosses = { ...master, enemies: master.enemies.filter((p) => p.content === 'range') };
    expect(resolveEnemy(withBoss(initialTeamState(), master, SINISTER), withoutBosses).kind).toBe('custom');
    // 欄を書き換えると、ふつうのカスタムの敵になる
    const edited = teamReducer(s, { type: 'setEnemy', enemy: { ...copy, hasCore: false } });
    expect(edited).toMatchObject({ enemyKind: 'custom', enemyBoss: null, enemy: { ...copy, hasCore: false } });
  });

  it('round-trips the selected boss from version 6, and rejects a boss without its id or copy', () => {
    const s = withBoss(withCharacters([10]), master, SINISTER);
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    const bad = (patch: object) => parseTeamState(versioned({ ...s, ...patch }), index);
    expect(bad({ enemyBoss: null })).toBeNull();
    expect(bad({ enemyBoss: undefined })).toBeNull();
    expect(bad({ enemyBoss: { id: '', values: sinisterValues } })).toBeNull();
    expect(bad({ enemyBoss: { id: SINISTER } })).toBeNull();
    expect(bad({ enemyBoss: { id: SINISTER, values: { ...sinisterValues, defence: -1 } } })).toBeNull();
    // 敵のデータにあるかは、読むときには見ない
    expect(bad({ enemyBoss: { id: 'gone', values: sinisterValues } })?.enemyBoss?.id).toBe('gone');
    // 射撃場とカスタムの保存にあるボスは読み捨てる
    expect(bad({ enemyKind: 'range' })).toMatchObject({ enemyKind: 'range', enemyBoss: null });
  });

  it('keeps the fixed level of a solo raid boss in the saved copy, and drops it with the boss', () => {
    const s = withBoss(withCharacters([10]), master, 'solo-challenge-nostalgia');
    expect(s.enemyBoss?.fixedLevel).toBe(400);
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    // 敵のデータの読み込み前は写し、読み込みの後はデータの値
    expect(resolveEnemy(s, null).fixedLevel).toBe(400);
    const stale = { ...s, enemyBoss: { ...s.enemyBoss!, fixedLevel: 200 } };
    expect(resolveEnemy(stale, master).fixedLevel).toBe(400);
    expect(resolveEnemy(withBoss(s, master, SINISTER), master).fixedLevel).toBeNull();
    const edited = teamReducer(s, { type: 'setEnemy', enemy: { ...s.enemyBoss!.values, defence: 31784 } });
    expect(resolveEnemy(edited, master)).toMatchObject({ kind: 'custom', fixedLevel: null });
    const bad = { ...s, enemyBoss: { ...s.enemyBoss!, fixedLevel: 0 } };
    expect(parseTeamState(versioned(bad), index)).toBeNull();
  });

  it('reads a version 5 save (no boss field) as before', () => {
    const custom: TeamState = {
      ...initialTeamState(),
      enemyKind: 'custom',
      enemy: { defence: 11607, element: null, hasCore: false },
    };
    const { enemyBoss: _boss, ...v5 } = custom;
    expect(parseTeamState(JSON.stringify({ ...v5, formatVersion: 5 }), index)).toEqual(custom);
  });
});

describe('burst order (plan/design-burst-order.md)', () => {
  const s = teamReducer(withCharacters([10, 20]), { type: 'setBurstOrder', step: 'Step2', order: [20, 20, 10] });

  it('stays with the Nikkes when slots are swapped or cleared, and is saved', () => {
    expect(s.burstOrder).toEqual({ Step2: [20, 20, 10] });
    const swapped = teamReducer(s, { type: 'swapSlots', fromIndex: 0, toIndex: 1 });
    expect(teamReducer(swapped, { type: 'clearSlot', index: 0 }).burstOrder).toEqual(s.burstOrder);
    expect(parseTeamState(serializeTeamState(s), index)).toEqual(s);
    const long = teamReducer(s, { type: 'setBurstOrder', step: 'Step2', order: Array<number>(40).fill(10) });
    expect(long.burstOrder.Step2).toHaveLength(MAX_BURST_ORDER);
  });

  it('reads old data without it as auto, and rejects a broken one', () => {
    const { burstOrder: _order, ...old } = JSON.parse(serializeTeamState(s));
    expect(parseTeamState(JSON.stringify(old), index)?.burstOrder).toEqual({});
    // フルチャージを保つニケも、欠落はオートで、ID でない値は読めない
    expect(parseTeamState(JSON.stringify({ ...old, holdCharge: undefined }), index)?.holdCharge).toBeNull();
    expect(parseTeamState(JSON.stringify({ ...old, holdCharge: 143 }), index)?.holdCharge).toBe(143);
    expect(parseTeamState(JSON.stringify({ ...old, holdCharge: 'x' }), index)).toBeNull();
    for (const burstOrder of [
      null,
      [],
      { Step2: 10 },
      { Step2: ['10'] },
      { Step1: Array(MAX_BURST_ORDER + 1).fill(10) },
    ])
      expect(parseTeamState(JSON.stringify({ ...old, burstOrder }), index)).toBeNull();
  });
});

describe('ボスの既定の「ダメージが入らない・減る時間」（plan/design-raid-downtime.md 9 節）', () => {
  const master = parseEnemyPresets(
    JSON.parse(readFileSync(new URL('../../../packages/core/data/enemies.json', import.meta.url), 'utf8')) as unknown,
  );
  const defaults = master.enemies.filter((e) => e.defaultDowntimes !== undefined);

  it('puts them in when the boss is selected', () => {
    const boss = defaults.find((e) => e.id === 'solo-challenge-liberalio-body')!;
    const s = teamReducer(initialTeamState(), {
      type: 'selectBoss',
      boss: enemyBossOf(boss),
      downtimes: boss.defaultDowntimes,
    });
    expect(s.downtimes).toEqual(boss.defaultDowntimes);
  });

  it('keeps every default row readable as saved data', () => {
    expect(defaults).toHaveLength(10);
    for (const boss of defaults) {
      const s = { ...initialTeamState(), downtimes: boss.defaultDowntimes! };
      expect(parseTeamState(serializeTeamState(s), index)?.downtimes, boss.id).toEqual(boss.defaultDowntimes);
    }
  });

  it('rejects a broken default row in the enemy data', () => {
    const boss = {
      ...defaults[0]!,
      defaultDowntimes: [{ kind: 'damageReduction', start: 0, seconds: 1, percent: 100 }],
    };
    expect(() => parseEnemyPresets({ ...master, enemies: [boss] })).toThrow();
  });
});

describe('ボスの既定の射撃条件（plan/design-shooting-condition-defaults.md）', () => {
  const master = parseEnemyPresets(
    JSON.parse(readFileSync(new URL('../../../packages/core/data/enemies.json', import.meta.url), 'utf8')) as unknown,
  );
  const defaults = master.enemies.filter((e) => e.defaultConditions !== undefined);
  const select = (boss: EnemyPreset) =>
    teamReducer(initialTeamState(), {
      type: 'selectBoss',
      boss: enemyBossOf(boss),
      conditions: boss.defaultConditions,
    });

  it('puts them in when the boss is selected, and survives saving', () => {
    expect(defaults.length).toBeGreaterThan(0);
    for (const boss of defaults) {
      const s = select(boss);
      expect(s.conditions, boss.id).toEqual(boss.defaultConditions);
      expect(parseTeamState(serializeTeamState(s), index)?.conditions, boss.id).toEqual(boss.defaultConditions);
    }
  });

  it('puts them back when the boss is selected again, and drops them for a boss without defaults', () => {
    const edited = teamReducer(select(defaults[0]!), {
      type: 'setCondition',
      weaponType: 'MG',
      condition: { coreHitRate: 0.1, distanceBonus: true },
    });
    const boss = enemyBossOf(defaults[0]!);
    const conditions = defaults[0]!.defaultConditions;
    expect(teamReducer(edited, { type: 'selectBoss', boss, conditions }).conditions).toEqual(conditions);
    expect(teamReducer(edited, { type: 'selectBoss', boss }).conditions).toEqual({});
    // ボスの欄を書き換えてカスタムになったときは残る
    expect(teamReducer(select(defaults[0]!), { type: 'setEnemy', enemy: boss.values })).toMatchObject({
      enemyKind: 'custom',
      conditions,
    });
  });

  it('rejects broken defaults in the enemy data', () => {
    for (const defaultConditions of [
      { XX: { coreHitRate: 1, distanceBonus: true } },
      { MG: { coreHitRate: 1.1, distanceBonus: true } },
      { MG: { coreHitRate: 1 } },
    ])
      expect(() => parseEnemyPresets({ ...master, enemies: [{ ...defaults[0]!, defaultConditions }] })).toThrow();
  });
});

describe('敵の射撃条件の保存', () => {
  const condition = { coreHitRate: 0.1, distanceBonus: false, hitRate: 0.5 };
  const edited = teamReducer(initialTeamState(), { type: 'setCondition', weaponType: 'SMG', condition });

  it('round-trips, rejects broken values, and is cleared when the enemy is selected again', () => {
    expect(parseTeamState(serializeTeamState(edited), index)?.conditions).toEqual({ SMG: condition });
    const raw = JSON.parse(serializeTeamState(edited)) as { conditions: { SMG: { hitRate: number } } };
    raw.conditions.SMG.hitRate = 2;
    expect(parseTeamState(JSON.stringify(raw), index)).toBeNull();
    expect(teamReducer(edited, { type: 'setEnemyKind', enemyKind: 'custom' }).conditions).toEqual({});
  });
});
