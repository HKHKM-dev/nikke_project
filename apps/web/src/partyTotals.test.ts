import type { CharacterData } from '@nikke/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withCustomEnemy } from './__tests__/team.ts';
import { INITIAL_PARTIES, initialParties, partyOf, sharedSettingsOf, type PartiesState } from './parties.ts';
import type { ScreenResult } from './compute.ts';
import { partyInputs, partyTotals, type PartyInputDeps } from './partyTotals.ts';
import { initialTeamState, teamReducer } from './team.ts';

const LAPI = 10;
const lapi = JSON.parse(
  readFileSync(new URL(`../../../packages/core/data/characters/${LAPI}.json`, import.meta.url), 'utf8'),
) as CharacterData;

const team = teamReducer(initialTeamState(), { type: 'selectCharacter', index: 0, resourceId: LAPI });
const parties: PartiesState = {
  mode: 'solo',
  active: 0,
  parties: [
    null,
    partyOf(team, 'solo'),
    null,
    partyOf(teamReducer(team, { type: 'setSynchroLevel', synchroLevel: 1 }), 'solo'),
    null,
  ],
};

function deps(over: Partial<PartyInputDeps> = {}): PartyInputDeps {
  return {
    characters: new Map([[LAPI, lapi]]),
    characterErrors: new Map(),
    // スキル定義の索引に無いキャラ（未定義）として読み込み済み
    skills: {
      index: new Set(),
      indexError: null,
      fullySupported: null,
      definitions: new Map(),
      errors: new Map(),
    },
    masters: null,
    enemyMaster: null,
    ...over,
  };
}

describe('partyInputs', () => {
  it('builds the inputs of the other parties with the shared settings of the screen', () => {
    const shared = sharedSettingsOf(teamReducer(team, { type: 'setSynchroLevel', synchroLevel: 120 }), 'solo');
    const inputs = partyInputs(parties, shared, deps());
    expect(inputs.map((p) => p.kind)).toEqual(['active', 'ready', 'empty', 'ready', 'empty']);
    // 編成ごとに持つのはスロットだけで、シンクロレベルは画面の共通の設定
    for (const i of [1, 3]) {
      const p = inputs[i]!;
      expect(p.kind === 'ready' && p.input.slots[0]?.growth.level).toBe(120);
    }
  });

  it('waits while a character or a skill definition of the party is loading', () => {
    const shared = sharedSettingsOf(team, 'solo');
    expect(partyInputs(parties, shared, deps({ characters: new Map() }))[1]!.kind).toBe('loading');
    const skills = { ...deps().skills, index: null };
    expect(partyInputs(parties, shared, deps({ skills }))[1]!.kind).toBe('loading');
    expect(partyInputs(INITIAL_PARTIES, shared, deps()).map((p) => p.kind)).toEqual([
      'active',
      'empty',
      'empty',
      'empty',
      'empty',
    ]);
  });
});

describe('partyInputs（ユニオンレイド）', () => {
  it('ほかの編成の入力は、その編成の敵で作る（画面の編成の敵ではない）', () => {
    const custom = withCustomEnemy(team, { defence: 11607, element: 'Fire', hasCore: false });
    // 編成 02 はカスタムの敵、編成 03 は敵を決めていない（初めの敵）、編成 01（選んでいる）は画面の編成
    const union: PartiesState = { ...initialParties('union'), parties: [null, partyOf(custom, 'union'), null] };
    const inputs = partyInputs(union, sharedSettingsOf(team, 'union'), deps());
    expect(inputs.map((p) => p.kind)).toEqual(['active', 'ready', 'empty']);
    const p = inputs[1]!;
    expect(p.kind === 'ready' && p.input.enemy).toMatchObject({ defence: 11607, element: 'Fire', hasCore: false });
  });
});

describe('partyInputs（協同作戦）', () => {
  it('シンクロ LV によらず、LV40 で計算の入力を作る', () => {
    const shared = sharedSettingsOf(teamReducer(team, { type: 'setSynchroLevel', synchroLevel: 300 }), 'coop');
    const levelIn = (mode: 'solo' | 'coop') => {
      const state: PartiesState = { ...initialParties(mode), active: -1, parties: [partyOf(team, mode)] };
      const p = partyInputs(state, shared, deps())[0]!;
      return p.kind === 'ready' && p.input.slots[0]?.growth.level;
    };
    expect(levelIn('coop')).toBe(40);
    expect(levelIn('solo')).not.toBe(40);
  });
});

describe('partyTotals', () => {
  const ok = (totalDamage: number) => ({
    ok: true as const,
    result: { totalDamage, slots: [{ resourceId: LAPI, totalDamage, notes: [] }] } as unknown as ScreenResult,
  });

  it('adds the active party and the computed other parties', () => {
    const inputs = partyInputs(parties, sharedSettingsOf(team, 'solo'), deps());
    const totals = partyTotals(
      inputs,
      { computed: ok(100), computing: false },
      { results: [null, ok(20), null, { ok: false, error: 'x' }, null], pending: [false, true, false, false, false] },
    );
    expect(totals.parties.map((p) => p.total)).toEqual([100, 20, null, null, null]);
    expect(totals.parties.map((p) => p.computing)).toEqual([false, true, false, false, false]);
    expect(totals.parties[3]).toMatchObject({ kind: 'ready', error: 'x' });
    expect(totals.parties.map((p) => p.slots?.[0]?.totalDamage)).toEqual([100, 20, undefined, undefined, undefined]);
    expect(totals.total).toBe(120);
  });

  it('leaves out the parties without results yet', () => {
    const inputs = partyInputs(parties, sharedSettingsOf(team, 'solo'), deps());
    expect(partyTotals(inputs, { computed: null, computing: true }, { results: null, pending: [] })).toEqual({
      parties: inputs.map((p) => ({ kind: p.kind, total: null, slots: null, computing: p.kind === 'active' })),
      total: null,
    });
  });
});
