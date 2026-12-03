// 生成物の一覧を入口と中身に分ける（plan/design-generated-split.md 4 節）
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRecordingsFile, loadRecordsData, writeSplitDoc } from '../../../scripts/records-data.ts';
import { CLAIM_TOPIC_SLUGS, CLAIM_TOPICS, CLAIMS_PER_PART, renderClaims, type Claim } from '../claims.ts';
import { RECORDINGS_PER_PART, isLegacy, renderRecordingsDoc } from '../recordings.ts';
import { chunks, partFile, rangeText, type SplitDoc } from '../split.ts';

const claim = (n: number, topic: Claim['topic']): Claim => ({
  id: `C-${String(n).padStart(4, '0')}`,
  text: `t${n}`,
  state: '確定',
  topic,
  grade: '反復実測',
  basis: 'b',
  model: 'm',
  replaces: [],
  updated: '2026-12-02',
  observations: [],
  subject: { mechanism: 'targetTable' },
});

/** 入口の表のリンク（`(claims/skill-01.md)` の中のパス） */
const linksIn = (doc: SplitDoc, dir: string) =>
  [...doc.index.matchAll(new RegExp(`\\]\\(${dir}/([^)]+)\\)`, 'g'))].map((m) => m[1]);

describe('部品', () => {
  it('chunks by a fixed count and names the parts with 2 digits', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
    expect(partFile(3, 'skill-')).toBe('skill-03.md');
    expect(partFile(12)).toBe('12.md');
    expect(rangeText('C-0001', 'C-0001')).toBe('C-0001');
    expect(rangeText('C-0001', 'C-0099')).toBe('C-0001〜C-0099');
  });
});

describe('結論の台帳', () => {
  const skill = CLAIM_TOPICS[6];
  const many = [
    ...Array.from({ length: CLAIMS_PER_PART * 2 + 1 }, (_, i) => claim(i * 2 + 1, skill)),
    claim(2, CLAIM_TOPICS[0]),
  ];

  it('splits each topic by number, a fixed count per file, and links every file from the index', () => {
    const doc = renderClaims(many);
    const slug = CLAIM_TOPIC_SLUGS[skill];
    expect(doc.parts.map((p) => p.file)).toEqual([
      `${CLAIM_TOPIC_SLUGS[CLAIM_TOPICS[0]]}-01.md`,
      `${slug}-01.md`,
      `${slug}-02.md`,
      `${slug}-03.md`,
    ]);
    expect(linksIn(doc, 'claims')).toEqual(doc.parts.map((p) => p.file));
    expect(doc.parts[1]!.body.match(/^- \*\*C-/gm)).toHaveLength(CLAIMS_PER_PART);
    expect(doc.parts[3]!.body.match(/^- \*\*C-/gm)).toHaveLength(1);
    // 中身は入口へ 1 つ上のパスで戻る
    expect(doc.parts[0]!.body).toContain('](../claims.md)');
    expect(doc.index).toContain(`件数: 確定 ${many.length}・仮説 0・棄却 0・範囲外 0（計 ${many.length}）`);
  });

  it('keeps the earlier files as they are when a new claim is added at the end', () => {
    const before = renderClaims(many);
    const after = renderClaims([...many, claim(9999, skill)]);
    expect(after.parts.slice(0, -1)).toEqual(before.parts.slice(0, -1));
  });

  it('gives every topic its own file name', () => {
    expect(new Set(Object.values(CLAIM_TOPIC_SLUGS)).size).toBe(CLAIM_TOPICS.length);
  });
});

describe('録画の一覧', () => {
  it('splits the recordings by number and puts the legacy ones in their own file', () => {
    const file = loadRecordingsFile();
    const { characters } = loadRecordsData(file);
    const doc = renderRecordingsDoc(file, characters);
    const project = file.recordings.filter((e) => !isLegacy(e));
    expect(doc.parts.filter((p) => p.file !== 'legacy.md')).toHaveLength(
      Math.ceil(project.length / RECORDINGS_PER_PART),
    );
    expect(doc.parts.at(-1)!.file).toBe('legacy.md');
    expect(linksIn(doc, 'recordings')).toEqual(doc.parts.map((p) => p.file));
    // 全部の録画が、どれか 1 つのファイルの表に 1 回だけ出る
    const rows = doc.parts.flatMap((p) => [...p.body.matchAll(/^\| ([^ |]+) \|/gm)].map((m) => m[1]));
    for (const e of file.recordings) expect(rows.filter((r) => r === e.id)).toHaveLength(1);
  });
});

describe('writeSplitDoc', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('writes the index and the parts, and removes the parts it did not write this time', () => {
    const root = mkdtempSync(join(tmpdir(), 'split-'));
    dirs.push(root);
    const index = join(root, 'claims.md');
    mkdirSync(join(root, 'claims'));
    writeFileSync(join(root, 'claims', 'old-01.md'), 'old');
    writeFileSync(join(root, 'claims', 'note.txt'), 'keep');
    writeSplitDoc(index, { index: 'i\n', parts: [{ file: 'a-01.md', body: 'a\n' }] });
    expect(readFileSync(index, 'utf8')).toBe('i\n');
    expect(readdirSync(join(root, 'claims')).sort()).toEqual(['a-01.md', 'note.txt']);
    expect(existsSync(join(root, 'claims', 'old-01.md'))).toBe(false);
  });
});
