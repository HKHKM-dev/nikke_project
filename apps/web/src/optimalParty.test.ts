import { readFileSync } from 'node:fs';
import { parseSkillDefinition, type BurstStep, type CharacterData, type CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import {
  buildCandidatePool,
  requirableEntries,
  candidatePool,
  canFullBurst,
  DEFAULT_MIN_SKILL_TOTAL,
  MIN_SKILL_TOTAL_RANGE,
  type BurstMember,
} from './optimalParty.ts';
import { teamReducer } from './team.ts';
import { rosterOf, withCharacters } from './__tests__/team.ts';

const entry = (resourceId: number, burstStep: BurstStep = 'Step1') =>
  ({ resourceId, burstStep }) as CharacterIndexEntry;

describe('candidatePool', () => {
  it('leaves out the taken characters', () => {
    const index = [1, 2, 3, 4, 5, 6].map((id) => entry(id));
    const { entries, skillFilter } = candidatePool(index, {
      taken: new Set([1, 2, 3, 6, null]),
      excluded: new Set(),
      fixedSpec: false,
      roster: null,
      minSkillTotal: DEFAULT_MIN_SKILL_TOTAL,
    });
    expect(entries.map((r) => r.resourceId)).toEqual([4, 5]);
    // 育成状況が無いときは、スキルレベルでは絞らない
    expect(skillFilter).toEqual({ kind: 'noRoster' });
  });

  describe('with a roster', () => {
    // 1・2 は候補にできない。3〜7 は育成状況にいて、8 はいない
    const taken = new Set([1, 2]);
    const index = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => entry(id));
    const roster = rosterOf({
      1: [1, 1, 1],
      2: [1, 1, 1],
      3: [5, 5, 5],
      4: [4, 4, 4],
      5: [1, 7, 7],
      6: [10, 10, 10],
      7: [5, 5, 4],
    });
    const run = (min: number, fixedSpec = false) => {
      const { entries, skillFilter } = candidatePool(index, {
        taken,
        excluded: new Set(),
        fixedSpec,
        roster,
        minSkillTotal: min,
      });
      return { ids: entries.map((c) => c.resourceId), skillFilter };
    };
    const filtered = (untrained: number) => ({ kind: 'filtered', untrained });

    it('keeps the characters whose three skill levels add up to the minimum, and counts the others', () => {
      // 合計がちょうど 15 のニケ（5/5/5・1/7/7）は残る。12・14 と、育成状況にいない 8 を除く
      // （候補にできないニケは、除いた人数に数えない）
      expect(run(15)).toEqual({ ids: [3, 5, 6], skillFilter: filtered(3) });
      expect(run(16)).toEqual({ ids: [6], skillFilter: filtered(5) });
    });

    it('keeps everyone in the roster at the lowest minimum', () => {
      expect(run(MIN_SKILL_TOTAL_RANGE.min)).toEqual({ ids: [3, 4, 5, 6, 7], skillFilter: filtered(1) });
    });

    it('does not narrow with fixed spec, where every character is computed at skill levels 10/10/10', () => {
      expect(run(15, true)).toEqual({ ids: [3, 4, 5, 6, 7, 8], skillFilter: { kind: 'fixedSpec' } });
      // 育成状況が無くても、スペック固定と出す
      const noRoster = candidatePool(index, {
        taken,
        excluded: new Set(),
        fixedSpec: true,
        roster: null,
        minSkillTotal: 15,
      });
      expect(noRoster.skillFilter).toEqual({ kind: 'fixedSpec' });
    });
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

describe('候補から除くニケ（plan/design-optimal-party-build-stage2.md 2.2 節）', () => {
  const index = [1, 2, 3, 4, 5, 6].map((id) => entry(id));
  const ids = (pool: { entries: readonly CharacterIndexEntry[] }) => pool.entries.map((c) => c.resourceId);

  it('leaves the excluded characters out whatever the filter is, and counts them apart from the untrained', () => {
    const excluded = new Set([1, 2, 4]);
    // 候補にできないニケ（1・2）は、もともと候補でないので、除いた数に入れない
    const pool = (fixedSpec: boolean, roster: ReturnType<typeof rosterOf> | null, min: number, ex = excluded) =>
      candidatePool(index, {
        taken: new Set([1, 2]),
        excluded: ex,
        fixedSpec,
        roster,
        minSkillTotal: min,
      });
    const none = pool(false, null, DEFAULT_MIN_SKILL_TOTAL);
    expect(ids(none)).toEqual([3, 5, 6]);
    expect(none).toMatchObject({ skillFilter: { kind: 'noRoster' }, excludedByUser: 1 });
    expect(ids(pool(true, null, DEFAULT_MIN_SKILL_TOTAL))).toEqual([3, 5, 6]);
    // 育成状況で絞るとき: 4 は育成済みでも除く。届かずに除いた数（5・6）には入れない
    const roster = rosterOf({ 3: [5, 5, 5], 4: [10, 10, 10] });
    const filtered = pool(false, roster, 15);
    expect(ids(filtered)).toEqual([3]);
    expect(filtered).toMatchObject({ skillFilter: { kind: 'filtered', untrained: 2 }, excludedByUser: 1 });
    // 除くニケが無ければ、数は 0
    expect(pool(false, roster, 15, new Set()).excludedByUser).toBe(0);
  });

  describe('buildCandidatePool（全部の編成を組む探索の候補）', () => {
    // 編成 01: 1・2、編成 02: 3。4〜6 はどの編成にもいない
    const teams = [withCharacters([1, 2]), withCharacters([3]), withCharacters([])];
    const roster = rosterOf({ 1: [1, 1, 1], 3: [1, 1, 1], 4: [5, 5, 5], 5: [1, 1, 1] });
    const NONE: ReadonlySet<number> = new Set();

    it('takes everyone but the members of the fixed parties and the excluded', () => {
      expect(ids(buildCandidatePool(index, teams, new Set(), NONE, null, 15, new Set(), false))).toEqual([
        1, 2, 3, 4, 5, 6,
      ]);
      // 編成 02 を固定: 3 は候補にしない
      expect(ids(buildCandidatePool(index, teams, new Set([1]), NONE, null, 15, new Set(), false))).toEqual([
        1, 2, 4, 5, 6,
      ]);
      const pool = buildCandidatePool(index, teams, new Set([1]), NONE, null, 15, new Set([2, 3, 6]), false);
      expect(ids(pool)).toEqual([1, 4, 5]);
      // 固定する編成のニケ（3）は、除いた数に入れない
      expect(pool.excludedByUser).toBe(2);
    });

    it('keeps the members of the parties to rebuild even when their skill levels are short', () => {
      // 1・2（育成状況にいない）は組み直す編成にいるので残す。3 は固定する編成、5・6 は届かない
      const pool = buildCandidatePool(index, teams, new Set([1]), NONE, roster, 15, new Set(), false);
      expect(ids(pool)).toEqual([1, 2, 4]);
      expect(pool.skillFilter).toEqual({ kind: 'filtered', untrained: 2 });
      // 除くニケは、組み直す編成にいても残さない
      expect(ids(buildCandidatePool(index, teams, new Set([1]), NONE, roster, 15, new Set([1]), false))).toEqual([
        2, 4,
      ]);
    });

    it('keeps the required members even when their skill levels are short, unless they are excluded or in a fixed party', () => {
      // 5 は届かないが、必ず入れるニケなので残す。3（固定する編成）と 6（除くニケ）は残さない
      const pool = buildCandidatePool(index, teams, new Set([1]), new Set([5, 3, 6]), roster, 15, new Set([6]), false);
      expect(ids(pool)).toEqual([1, 2, 4, 5]);
    });

    it('lists the members that can be required: everyone in the roster but the excluded, or everyone without a roster', () => {
      const idsOf = (entries: readonly { resourceId: number }[]) => entries.map((c) => c.resourceId);
      expect(idsOf(requirableEntries(index, teams, roster, new Set([4])))).toEqual([1, 3, 5]);
      expect(idsOf(requirableEntries(index, teams, null, new Set([4])))).toEqual([1, 2, 3, 5, 6]);
      // どれかの編成がスペック固定なら、一覧の全部
      const fixedSpec = teams.map((t, i) => (i === 1 ? teamReducer(t, { type: 'setFixedSpec', fixedSpec: true }) : t));
      expect(idsOf(requirableEntries(index, fixedSpec, roster, new Set()))).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('takes only the members of the parties to rebuild and the required ones with ownOnly, without the skill filter', () => {
      // 編成 02 を固定: 候補は、編成 01 の 1・2 と、必ず入れる 5（スキルレベルが届かなくても入る）。育成済みの 4 は入らない
      const pool = buildCandidatePool(index, teams, new Set([1]), new Set([5, 3]), roster, 15, new Set(), true);
      expect(ids(pool)).toEqual([1, 2, 5]);
      expect(pool).toMatchObject({ skillFilter: { kind: 'ownOnly' }, excludedByUser: 0 });
      // 候補から除くニケは、いまの編成にいても、必ず入れるニケでも入らない（除いた数に数える）
      const excluded = buildCandidatePool(index, teams, new Set(), new Set([5]), null, 15, new Set([2, 5, 6]), true);
      expect(ids(excluded)).toEqual([1, 3]);
      expect(excluded.excludedByUser).toBe(2);
      // 組み直す編成が空で、必ず入れるニケも無ければ、候補は無い
      expect(ids(buildCandidatePool(index, teams, new Set([0, 1]), NONE, null, 15, new Set(), true))).toEqual([]);
    });

    it('does not filter by the skill levels in the fixed spec', () => {
      const fixedSpec = teams.map((t) => teamReducer(t, { type: 'setFixedSpec', fixedSpec: true }));
      const pool = buildCandidatePool(index, fixedSpec, new Set(), NONE, roster, 15, new Set(), false);
      expect(ids(pool)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(pool.skillFilter).toEqual({ kind: 'fixedSpec' });
    });
  });
});
