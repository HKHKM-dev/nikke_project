// 設計書のほかのファイルが指す設計書の節が、設計書に見出しとしてあるかの確かめ（plan/design-design-doc-trim.md 5 節・9 節）
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERATED_PATHS, ROOT } from '../../packages/core/scripts/records-data.ts';
import {
  MARKDOWN_OUTPUT_DIRS,
  brokenSectionRefs,
  headingNumbers,
  isCurrentSource,
  isDesignDoc,
  sectionRefs,
  strayRelativeRefs,
  type SectionRef,
} from './design-section-refs.ts';

// このファイルも見る側なので、参照の形の文はつないで作る（そのまま書くと、このファイルの参照として切れて見える）
const D = 'design-';

describe('isDesignDoc・isCurrentSource', () => {
  it('設計書は plan/ 直下の design-*.md と burst-effect-delay-candidates.md', () => {
    expect(isDesignDoc('plan/design-a.md')).toBe(true);
    expect(isDesignDoc('plan/burst-effect-delay-candidates.md')).toBe(true);
    expect(isDesignDoc('plan/captures/design-a.md')).toBe(false);
    expect(isDesignDoc('plan/roadmap.md')).toBe(false);
  });

  it('見る側は、設計書・記録・生成物・凍結の文書のほかの、文を持つファイル', () => {
    const gen = ['plan/claims.md'];
    for (const p of [
      'tools/git/pr-prep.ts',
      'apps/web/src/App.tsx',
      'apps/web/src/styles.css',
      'packages/core/data/skills/a.json',
      '.github/workflows/ci.yml',
      'AGENTS.md',
      'plan/requirements.md',
      'plan/captures/guide.md',
      'plan/captures/guide/range.md',
      'records/backlog/2-1.json',
      'records/verifications/README.md',
    ])
      expect(isCurrentSource(p, gen), p).toBe(true);
    for (const p of [
      'plan/claims.md',
      'plan/design-a.md',
      'plan/verification.md',
      'plan/roadmap-archive.md',
      'plan/captures/legacy-usage.md',
      'plan/captures/backup-log.md',
      'plan/captures/backup-log-old1.md',
      'records/verifications/V-0001.md',
      'records/claims/C-0001.json',
      'apps/web/src/assets/a.png',
    ])
      expect(isCurrentSource(p, gen), p).toBe(false);
  });
});

describe('sectionRefs', () => {
  it('ファイル名の直後の N 節（の・リンク・plan/ 付きも）を拾う', () => {
    const text = [
      `// 何か（plan/${D}a.md 3 節）`,
      `理由は [${D}b.md](${D}b.md) の 2.5 節と ${D}c-2.md 10 節`,
      `${D}d.md「経過」と docs/${D}e.md 1 節は拾わない`,
    ].join('\r\n');
    expect(sectionRefs('x.ts', text)).toEqual([
      { path: 'x.ts', line: 1, doc: `plan/${D}a.md`, section: '3' },
      { path: 'x.ts', line: 2, doc: `plan/${D}b.md`, section: '2.5' },
      { path: 'x.ts', line: 2, doc: `plan/${D}c-2.md`, section: '10' },
    ]);
  });

  it('./ か ../ の付くディレクトリは、指している側のディレクトリから辿って plan/ になるものだけ拾う', () => {
    const text = [
      `[${D}a.md](../../${D}a.md) 3 節と ../${D}b.md 2 節`,
      `./${D}c.md 1 節と ../../../plan/${D}d.md 4 節`,
    ].join('\n');
    expect(sectionRefs('plan/captures/guide/range.md', text)).toEqual([
      { path: 'plan/captures/guide/range.md', line: 1, doc: `plan/${D}a.md`, section: '3' },
      { path: 'plan/captures/guide/range.md', line: 2, doc: `plan/${D}d.md`, section: '4' },
    ]);
    expect(sectionRefs('plan/captures/index.md', `../${D}b.md 2 節と ./${D}c.md 1 節`).map((r) => r.doc)).toEqual([
      `plan/${D}b.md`,
    ]);
    expect(sectionRefs('apps/web/x.ts', `../${D}b.md 2 節`)).toEqual([]);
  });

  it('ほかの場所に Markdown を書き出すコードの ./ か ../ は、書き出す先（MARKDOWN_OUTPUT_DIRS）から辿る', () => {
    const path = 'packages/core/src/records/recordings.ts';
    expect(MARKDOWN_OUTPUT_DIRS[path]).toBe('plan/captures');
    expect(sectionRefs(path, `[${D}a.md](../${D}a.md) 3.5 節と ./${D}b.md 1 節`)).toEqual([
      { path, line: 1, doc: `plan/${D}a.md`, section: '3.5' },
    ]);
  });
});

describe('strayRelativeRefs', () => {
  it('./ か ../ の付く参照のうち、辿っても plan/ にならないものを、辿った先のパスで返す', () => {
    const text = [
      `../${D}a.md 3 節と ./${D}b.md 1 節`,
      `${D}c.md 2 節と plan/${D}d.md 4 節と ../../../plan/${D}e.md 5 節`,
    ].join('\n');
    expect(strayRelativeRefs('packages/core/src/x.ts', text)).toEqual([
      { path: 'packages/core/src/x.ts', line: 1, doc: `packages/core/${D}a.md`, section: '3' },
      { path: 'packages/core/src/x.ts', line: 1, doc: `packages/core/src/${D}b.md`, section: '1' },
    ]);
    expect(strayRelativeRefs('packages/core/src/x.ts', `../plan/${D}a.md 3 節`)).toEqual([
      { path: 'packages/core/src/x.ts', line: 1, doc: `packages/core/plan/${D}a.md`, section: '3' },
    ]);
    expect(sectionRefs('packages/core/src/x.ts', `../plan/${D}a.md 3 節`)).toEqual([]);
    expect(strayRelativeRefs('plan/captures/index.md', `../${D}a.md 3 節`)).toEqual([]);
    expect(strayRelativeRefs('packages/core/src/records/recordings.ts', `../${D}a.md 3 節`)).toEqual([]);
  });
});

describe('headingNumbers', () => {
  it('見出しの頭の番号（"3." "2.5" の形）', () => {
    const text = [
      '# 題',
      '## 0. 要約',
      '## 3. 案',
      '### 2.5 バッジ',
      '#### 2.5.1',
      '```',
      '## 7. 例',
      '```',
      '## 経過',
    ].join('\n');
    expect([...headingNumbers(text)]).toEqual(['0', '3', '2.5', '2.5.1']);
  });
});

describe('brokenSectionRefs', () => {
  it('指す節の見出しが無い参照と、指す設計書が無い参照', () => {
    const files: Record<string, string> = {
      [`plan/${D}a.md`]: '## 1. 目的\n### 1.2 決定\n',
      'tools/x.ts': `// plan/${D}a.md 1.2 節\n// plan/${D}a.md 4 節\n// plan/${D}gone.md 1 節\n`,
    };
    expect(brokenSectionRefs(['tools/x.ts', 'tools/deleted.ts'], (p) => files[p])).toEqual([
      { path: 'tools/x.ts', line: 2, doc: `plan/${D}a.md`, section: '4' },
      { path: 'tools/x.ts', line: 3, doc: `plan/${D}gone.md`, section: '1' },
    ]);
  });
});

describe('リポジトリ', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter((p) => p !== '' && isCurrentSource(p, GENERATED_PATHS));
  const read = (p: string) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8') : undefined);
  const show = (r: SectionRef) => `${r.path}:${r.line}: ${r.doc} ${r.section} 節`;

  it('設計書のほかのファイルが指す設計書の節は、全部その設計書にある', () => {
    // 切れたら、節を設計書に残すか、指している側を直す（AGENTS.md「文書の書き方」の設計の型）
    expect(brokenSectionRefs(files, read).map(show)).toEqual([]);
  });

  it('./ か ../ の付く設計書の節への参照は、全部 plan/ に辿り着く', () => {
    // 落ちたら、ほかの場所に書き出す文なら書き出す先を MARKDOWN_OUTPUT_DIRS に足し、そうでなければパスを直す
    expect(files.flatMap((p) => strayRelativeRefs(p, read(p) ?? '')).map(show)).toEqual([]);
  });

  it('MARKDOWN_OUTPUT_DIRS のコードは、リポジトリにある', () => {
    for (const p of Object.keys(MARKDOWN_OUTPUT_DIRS)) expect(files, p).toContain(p);
  });
});
