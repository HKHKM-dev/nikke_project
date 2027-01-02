import { readFileSync } from 'node:fs';
import { parseSkillDefinition, type CharacterData, type CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import {
  buildCandidatePool,
  canFullBurst,
  DEFAULT_MIN_SKILL_TOTAL,
  MIN_SKILL_TOTAL_RANGE,
  type BurstMember,
  type CandidateRules,
} from './optimalParty.ts';
import type { Favorites } from './favorites.ts';
import { teamReducer } from './team.ts';
import { rosterOf, withCharacters } from './__tests__/team.ts';

const entry = (resourceId: number, rarity: CharacterIndexEntry['rarity'] = 'SSR') =>
  ({ resourceId, rarity, burstStep: 'Step1' }) as CharacterIndexEntry;

describe('buildCandidatePool（全部の編成を組む探索の候補。plan/design-optimal-candidate-rating.md 6 節）', () => {
  // 編成 01: 1・2、編成 02: 3。4〜8 はどの編成にもいない。2 と 5 は SR
  const teams = [withCharacters([1, 2]), withCharacters([3]), withCharacters([])];
  const index = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => entry(id, id === 2 || id === 5 ? 'SR' : 'SSR'));
  // 8 は育成状況にいない。オーバーロードの装備があるのは 6 だけ（7 は T9）
  const roster = rosterOf({ 1: [1, 1, 1], 3: [1, 1, 1], 4: [5, 5, 5], 5: [1, 7, 7], 6: [10, 10, 10], 7: [5, 5, 4] });
  roster.characters['6']!.gear.arm = { type: 'OL', level: 0, overload: [] };
  roster.characters['7']!.gear.arm = { type: 'T9', level: 5 };
  const fixedSpec = teams.map((t, i) => (i === 1 ? teamReducer(t, { type: 'setFixedSpec', fixedSpec: true }) : t));
  const pool = (rules: Partial<CandidateRules>, o: { roster?: typeof roster | null; on?: typeof teams } = {}) => {
    const { entries, sure } = buildCandidatePool(index, o.on ?? teams, o.roster === undefined ? roster : o.roster, {
      minSkillTotal: 15,
      excluded: new Set(),
      ssrOnly: false,
      overloadedOnly: false,
      favoriteMarks: [],
      favorites: {},
      ...rules,
    });
    return { entries: entries.map((c) => c.resourceId), sure: [...sure] };
  };
  const ALL = [1, 2, 3, 4, 5, 6, 7, 8];

  it('takes the characters of the roster, and is sure of the trained ones and the members of the parties', () => {
    // 合計がちょうど 15 のニケ（5/5/5・1/7/7）は必ず残す。14 の 7 は候補に入れるだけ。編成にいる 1・2・3 は届かなくても必ず残す
    expect(pool({})).toEqual({ entries: [1, 2, 3, 4, 5, 6, 7], sure: [1, 2, 3, 4, 5, 6] });
    expect(pool({ minSkillTotal: 16 }).sure).toEqual([1, 2, 3, 6]);
    expect(pool({ minSkillTotal: MIN_SKILL_TOTAL_RANGE.min }).sure).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('is sure of everyone without a roster or with fixed spec, where every character has the same growth', () => {
    for (const o of [{ roster: null }, { on: fixedSpec }]) {
      expect(pool({ overloadedOnly: true }, o)).toEqual({ entries: ALL, sure: ALL });
      expect(pool({ ssrOnly: true }, o).entries).toEqual([1, 2, 3, 4, 6, 7, 8]);
    }
  });

  it('leaves the excluded characters out whatever the other rules are, even when they are in a party', () => {
    const excluded = new Set([1, 4]);
    expect(pool({ excluded })).toEqual({ entries: [2, 3, 5, 6, 7], sure: [2, 3, 5, 6] });
    expect(pool({ excluded }, { roster: null }).entries).toEqual([2, 3, 5, 6, 7, 8]);
  });

  it('leaves out the characters by rarity and by overload gear, but not the members of the parties', () => {
    expect(pool({ ssrOnly: true }).entries).toEqual([1, 2, 3, 4, 6, 7]);
    expect(pool({ overloadedOnly: true }).entries).toEqual([1, 2, 3, 6]);
  });

  it('takes only the characters with one of the chosen marks, and is sure of them at any skill level', () => {
    const favorites: Favorites = { 4: ['star'], 7: ['heart', 'club'], 8: ['heart'] };
    expect(pool({ favorites })).toEqual(pool({}));
    expect(pool({ favorites, favoriteMarks: ['heart'] })).toEqual({ entries: [1, 2, 3, 7], sure: [1, 2, 3, 7] });
    expect(pool({ favorites, favoriteMarks: ['star', 'club'] }).entries).toEqual([1, 2, 3, 4, 7]);
  });
});

describe('MIN_SKILL_TOTAL_RANGE', () => {
  it('lets the minimum go from every skill at 1 to every skill at 10, starting at 7/7/7', () => {
    expect(MIN_SKILL_TOTAL_RANGE).toEqual({ min: 3, max: 30 });
    expect(DEFAULT_MIN_SKILL_TOTAL).toBe(21);
  });
});

const dataJson = <T>(path: string) =>
  JSON.parse(readFileSync(new URL(`../../../packages/core/data/${path}`, import.meta.url), 'utf8')) as T;
const character = (id: number) => dataJson<CharacterData>(`characters/${id}.json`);
const member = (id: number, withDefinition = false): BurstMember => ({
  character: character(id),
  definition: withDefinition ? parseSkillDefinition(dataJson(`skills/${id}.json`)) : null,
});

describe('canFullBurst', () => {
  // ラピ：レッドフード（16）は基本が III で、基本の段が I の味方がいなければ I に変わる（戦闘補助）
  const RAPI_RH = 16;
  const [II, III, III2] = [105, 10, 100];

  it('needs steps I, II and III', () => {
    expect([RAPI_RH, II, III, III2].map((id) => character(id).burstStep)).toEqual(['Step3', 'Step2', 'Step3', 'Step3']);
    expect(canFullBurst([member(II), member(III), null])).toBe(false);
  });

  it('counts the burst stage a character takes in this team, not the base one', () => {
    // I の味方がいない編成では、ラピ：レッドフードが I になる（スキル定義を読んでいれば）
    expect(canFullBurst([member(RAPI_RH, true), member(II), member(III), member(III2)])).toBe(true);
    // 定義が無いときは基本の III のまま
    expect(canFullBurst([member(RAPI_RH), member(II), member(III), member(III2)])).toBe(false);
  });
});
