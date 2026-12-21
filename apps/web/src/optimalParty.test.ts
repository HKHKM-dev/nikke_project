import { readFileSync } from 'node:fs';
import { parseSkillDefinition, type BurstStep, type CharacterData, type CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import {
  buildCandidatePool,
  canFullBurst,
  DEFAULT_MIN_SKILL_TOTAL,
  MIN_SKILL_TOTAL_RANGE,
  type BurstMember,
} from './optimalParty.ts';
import { teamReducer } from './team.ts';
import { rosterOf, withCharacters } from './__tests__/team.ts';

const entry = (resourceId: number, burstStep: BurstStep = 'Step1') =>
  ({ resourceId, burstStep }) as CharacterIndexEntry;

describe('buildCandidatePool（全部の編成を組む探索の候補。plan/design-optimal-party-build-stage2.md 2.2 節）', () => {
  // 編成 01: 1・2、編成 02: 3。4〜8 はどの編成にもいない
  const teams = [withCharacters([1, 2]), withCharacters([3]), withCharacters([])];
  const index = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => entry(id));
  // 8 は育成状況にいない
  const roster = rosterOf({ 1: [1, 1, 1], 3: [1, 1, 1], 4: [5, 5, 5], 5: [1, 7, 7], 6: [10, 10, 10], 7: [5, 5, 4] });
  const ids = (min: number, o: { roster?: typeof roster | null; excluded?: number[]; on?: typeof teams } = {}) =>
    buildCandidatePool(index, o.on ?? teams, o.roster === undefined ? roster : o.roster, min, new Set(o.excluded)).map(
      (c) => c.resourceId,
    );

  it('keeps the characters whose three skill levels add up to the minimum, and the members of the parties', () => {
    // 合計がちょうど 15 のニケ（5/5/5・1/7/7）は残る。14 の 7 と、育成状況にいない 8 は除く。編成にいる 1・2・3 は届かなくても残す
    expect(ids(15)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ids(16)).toEqual([1, 2, 3, 6]);
    expect(ids(MIN_SKILL_TOTAL_RANGE.min)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('does not narrow without a roster or with fixed spec, where every character is computed at skill levels 10/10/10', () => {
    expect(ids(15, { roster: null })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const fixedSpec = teams.map((t, i) => (i === 1 ? teamReducer(t, { type: 'setFixedSpec', fixedSpec: true }) : t));
    expect(ids(15, { on: fixedSpec })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('leaves the excluded characters out whatever the filter is, even when they are in a party', () => {
    expect(ids(15, { excluded: [1, 4] })).toEqual([2, 3, 5, 6]);
    expect(ids(15, { roster: null, excluded: [1, 4] })).toEqual([2, 3, 5, 6, 7, 8]);
  });
});

describe('MIN_SKILL_TOTAL_RANGE', () => {
  it('lets the minimum go from every skill at 1 to every skill at 10, starting at 15', () => {
    expect(MIN_SKILL_TOTAL_RANGE).toEqual({ min: 3, max: 30 });
    expect(DEFAULT_MIN_SKILL_TOTAL).toBe(15);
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
