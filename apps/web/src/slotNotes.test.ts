// 未対応の一覧の行（slotNotes.ts）の「間接」: 間接の notes は、その経路を読む効果・notes が編成にあるときだけ出す
// （plan/design-optimal-party-build-stage2b.md 3.2 節）。キャラとスキル定義は packages/core/data から読む
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSkillDefinition, type CharacterData } from '@nikke/core';
import { describe, expect, it } from 'vitest';
import type { NotesSummarySlot } from './calcView.ts';
import { slotMarks, slotNoteItems, teamReadsOf } from './slotNotes.ts';

const DATA = join(import.meta.dirname, '../../../packages/core/data');
const read = (path: string): unknown => JSON.parse(readFileSync(join(DATA, path), 'utf8'));

function slotOf(index: number, id: number): NotesSummarySlot {
  return {
    index,
    character: read(`characters/${id}.json`) as CharacterData,
    skills: { kind: 'ready', definition: parseSkillDefinition(read(`skills/${id}.json`)) },
    treasurePhase: 0,
    modelNotes: [],
    buildNotes: [],
  };
}

// デルタ（20）: HP とデコイを動かす間接の notes。ブリッド（70）: HP を読む効果。ポリ（30）: 防御力とバリアを動かす間接の notes
const NO_READS = new Set<never>();
const [delta, brid, poli] = [slotOf(0, 20), slotOf(1, 70), slotOf(2, 30)];

describe('間接の行', () => {
  it('collects the paths that the team reads', () => {
    expect([...teamReadsOf([delta, brid, null], null)]).toEqual(['hp']);
    expect(teamReadsOf([delta, poli], null).size).toBe(0);
    // スキル定義を読めていない枠は、読む側に数えない
    expect(teamReadsOf([{ ...brid, skills: { kind: 'loading' } }], null).size).toBe(0);
  });

  it('shows an indirect note only when its path is read in the team, with the path', () => {
    const reads = teamReadsOf([delta, brid, poli], null);
    const indirect = (slot: NotesSummarySlot, paths = reads) =>
      slotNoteItems(slot, paths).filter((item) => item.level === 'indirect');
    // デルタの HP の notes だけが出る（デコイは、読む側がいない）
    expect(indirect(delta)).toHaveLength(1);
    expect(indirect(delta)[0]!.text).toContain('（HP を読む効果が編成にあるので、ダメージが変わりえます）');
    expect(indirect(poli)).toEqual([]);
    expect(indirect(delta, NO_READS)).toEqual([]);
    expect(slotMarks(delta, reads).indirect).toBe(true);
    expect(slotMarks(delta, NO_READS).indirect).toBe(false);
    expect(slotMarks(brid, reads).indirect).toBe(false);
  });
});
