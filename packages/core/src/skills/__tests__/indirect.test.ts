// 編成の読む経路（skills/indirect.ts。plan/design-optimal-party-build-stage2b.md 3.2 節）
import { describe, expect, it } from 'vitest';
import { makeCharacter } from '../../__tests__/fixtures.ts';
import { effectReads, teamReadPaths } from '../indirect.ts';
import { parseSkillDefinition } from '../parse/definition.ts';

const empty = { effects: [], notes: [{ ja: '-', en: '-', kind: 'unimplemented' }] };
function definitionOf(skill1: Record<string, unknown>) {
  return parseSkillDefinition({
    formatVersion: 1,
    resourceId: 1,
    checkedAt: '2026-12-18',
    skills: { skill1, skill2: empty, burst: empty },
  });
}
const passive = { kind: 'passive', target: 'self', stat: 'attack', ref: 1 };
const member = (skill1: Record<string, unknown> | null, resourceId = 1) => ({
  character: makeCharacter({}, { resourceId }),
  definition: skill1 === null ? null : definitionOf(skill1),
});

describe('effectReads', () => {
  it('returns the written reads', () => {
    const effect = definitionOf({ effects: [{ ...passive, reads: ['hp'] }] }).skills.skill1.effects[0]!;
    expect(effectReads(effect)).toEqual(['hp']);
    expect(effectReads(definitionOf({ effects: [passive] }).skills.skill1.effects[0]!)).toEqual([]);
  });

  it('adds debuff for a decrease that lands on allies', () => {
    const effect = definitionOf({
      effects: [
        {
          kind: 'timed',
          trigger: 'battleStart',
          target: 'self',
          buffType: 'debuff',
          stat: 'attack',
          decrease: true,
          ref: 1,
          durationSeconds: 5,
        },
      ],
    }).skills.skill1.effects[0]!;
    expect(effectReads(effect)).toEqual(['debuff']);
  });
});

describe('teamReadPaths', () => {
  it('collects the paths read by effects and notes of every member', () => {
    const paths = teamReadPaths(
      [
        member({ effects: [{ ...passive, reads: ['hp'] }] }),
        null,
        member({ effects: [], notes: [{ ja: 'x', en: 'x', kind: 'unimplemented', reads: ['defense'] }] }, 2),
        member(null, 3),
      ],
      null,
    );
    expect([...paths].sort()).toEqual(['defense', 'hp']);
  });

  it('skips effects that the composition rules out', () => {
    const reader = { ...passive, reads: ['hp'], withCharacter: { rid: 9, present: true } };
    expect(teamReadPaths([member({ effects: [reader] })], null).size).toBe(0);
    expect([...teamReadPaths([member({ effects: [reader] }), member(null, 9)], null)]).toEqual(['hp']);
  });
});
