// skills/types/ のファイルどうしが、型だけの参照も含めて循環しないこと（plan/design-skill-types-split.md 3.5 節）。
// 実行時の循環は tools/code/import-cycles.test.ts が見るが、そこは import type の文を数えないので、ここで型の参照も見る
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../types/', import.meta.url));

/** ファイル名 → そのファイルが読む skills/types/ のファイル名（import type と、型の中の import(…) も含む） */
function readSiblingImports(): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(DIR + file, 'utf8');
    graph.set(
      file,
      [...text.matchAll(/^(?:import|export)\b[^;]*?from '\.\/([^']+)';|\bimport\('\.\/([^']+)'\)/gms)].map(
        (m) => (m[1] ?? m[2])!,
      ),
    );
  }
  return graph;
}

describe('skills/types/ の読む向き', () => {
  it('型だけの参照も含めて循環しない', () => {
    const graph = readSiblingImports();
    const done = new Set<string>();
    const order: string[] = [];
    const visit = (file: string, path: string[]): void => {
      if (path.includes(file)) throw new Error(`循環: ${[...path, file].join(' → ')}`);
      if (done.has(file)) return;
      for (const next of graph.get(file) ?? []) visit(next, [...path, file]);
      done.add(file);
      order.push(file);
    };
    for (const file of graph.keys()) visit(file, []);
    expect(order).toHaveLength(graph.size);
  });

  it('兄弟のファイルを読むときは、あるファイルを指す', () => {
    const graph = readSiblingImports();
    for (const [file, deps] of graph) for (const dep of deps) expect(graph.has(dep), `${file} → ${dep}`).toBe(true);
  });
});
