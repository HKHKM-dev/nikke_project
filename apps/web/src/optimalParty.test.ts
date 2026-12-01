import { readFileSync } from 'node:fs';
import { parseSkillDefinition, type BurstStep, type CharacterData, type CharacterIndexEntry } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import {
  candidateEntries,
  canFullBurst,
  fullBurstCandidates,
  swappedTeam,
  topRows,
  type BurstMember,
  optimalOrder,
} from './optimalParty.ts';
import { INITIAL_TEAM_STATE, teamReducer } from './team.ts';

const entry = (resourceId: number, burstStep: BurstStep = 'Step1') =>
  ({ resourceId, burstStep }) as CharacterIndexEntry;

describe('candidateEntries', () => {
  it('leaves out the characters in this party and in the other parties', () => {
    let team = teamReducer(INITIAL_TEAM_STATE, { type: 'selectCharacter', index: 0, resourceId: 1 });
    team = teamReducer(team, { type: 'selectCharacter', index: 1, resourceId: 2 });
    team = teamReducer(team, { type: 'selectCharacter', index: 2, resourceId: 6 });
    const others = new Map([[3, [2]]]);
    const index = [
      entry(1, 'Step1'),
      entry(2, 'Step2'),
      entry(3, 'Step1'),
      entry(4, 'Step1'),
      entry(5, 'Step1'),
      entry(6, 'Step3'),
    ];
    const rows = candidateEntries(index, team, others);
    expect(rows.map((r) => r.resourceId)).toEqual([4, 5]);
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

describe('fullBurstCandidates', () => {
  // 基本の段のまま変わらないニケ: ネオン（I）、デルタ（II）、ラピ（III）、D（III）
  const [I, II, III, III2] = [11, 20, 10, 40];
  const membersWith = (team: readonly (number | null)[], slot: number) => (id: number) =>
    team.map((m, i) => (i === slot ? member(id, true) : m === null ? null : member(m, true)));

  it('keeps only the candidates that make a full burst, in a team with empty slots', () => {
    expect([I, II, III, III2].map((id) => character(id).burstStep)).toEqual(['Step1', 'Step2', 'Step3', 'Step3']);
    const team = [II, III, null, null, null];
    expect(fullBurstCandidates([I, III2], membersWith(team, 2))).toEqual({
      kept: [I],
      dropped: 1,
      noneFullBurst: false,
    });
  });

  it('keeps every candidate when none of them makes a full burst', () => {
    // 1 人だけの編成は、1 人足しても I・II・III がそろわない
    const team = [III, null, null, null, null];
    expect(fullBurstCandidates([I, II, III2], membersWith(team, 1))).toEqual({
      kept: [I, II, III2],
      dropped: 0,
      noneFullBurst: true,
    });
  });

  it('has nothing to keep when there are no candidates', () => {
    expect(fullBurstCandidates([], membersWith([III], 1))).toEqual({ kept: [], dropped: 0, noneFullBurst: false });
  });
});

describe('swappedTeam', () => {
  it('puts the character in the slot and leaves the other slots as they are', () => {
    let team = teamReducer(INITIAL_TEAM_STATE, { type: 'selectCharacter', index: 0, resourceId: 1 });
    team = teamReducer(team, { type: 'selectCharacter', index: 1, resourceId: 2 });
    const next = swappedTeam(team, null, 0, 9);
    expect(next.slots.map((s) => s.resourceId).slice(0, 2)).toEqual([9, 2]);
    expect(team.slots[0]!.resourceId).toBe(1);
  });
});

describe('topRows', () => {
  it('takes the largest totals first and keeps the order of equal values', () => {
    const rows = [
      { resourceId: 1, total: 5 },
      { resourceId: 2, total: 9 },
      { resourceId: 3, total: 5 },
      { resourceId: 4, total: Number.NaN },
      { resourceId: 5, total: 7 },
    ];
    expect(topRows(rows, 3).map((r) => r.resourceId)).toEqual([2, 5, 1]);
    expect(topRows(rows).map((r) => r.resourceId)).toEqual([2, 5, 1, 3]);
  });
});

describe('optimalOrder', () => {
  it('keeps the current team first, then the candidates that took longer last time, then the unmeasured ones in list order', () => {
    expect(
      optimalOrder(
        [10, 20, 30, 40],
        new Map([
          [30, 5],
          [20, 9],
        ]),
      ),
    ).toEqual([0, 2, 3, 1, 4]);
    expect(optimalOrder([10, 20], new Map())).toEqual([0, 1, 2]);
    expect(optimalOrder([], new Map([[1, 1]]))).toEqual([0]);
  });
});
