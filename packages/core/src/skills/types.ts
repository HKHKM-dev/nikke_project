// スキル定義（DSL）の型の入口。定義は packages/core/data/skills/{resourceId}.json に手書きし、数値は CharacterData.skills の values を ref で参照する。
// 型は語彙の種類ごとに skills/types/ に置き、ここで全部を出す。効果の種類は types/definition.ts の SkillEffect、定義の全体は
// SkillDefinition。書き方の手順は plan/skills-guide.md。
// 読み込みの検査は skills/parse/ の同じ名前のファイル（入口は parse/definition.ts の parseSkillDefinition）。このファイルと skills/types/ は
// skills/parse/ を読み込まない（parse/ がこれらの値を読むので、読み込むと循環する import になる。tools/code/import-cycles.test.ts が見る）。
// skills/types/ のファイルどうしは、型の参照も含めて循環しないように読む（skills/__tests__/typesLayers.test.ts が見る）。いまの向きは
// stat → 対象・条件・きっかけ → timed・notes → 効果の種類 → definition（plan/design-skill-types-split.md 3.5 節）。種類をまたぐ判定と、定義を見て回る関数は types/definition.ts に置く。
// 効果と notes には、根拠の結論の ID（claims）を書ける（plan/skills-guide.md 3 節。実在の検査は records/skills.ts）。
export * from './types/attack.ts';
export * from './types/condition.ts';
export * from './types/cycle.ts';
export * from './types/damage.ts';
export * from './types/definition.ts';
export * from './types/dot.ts';
export * from './types/gauge.ts';
export * from './types/instant.ts';
export * from './types/notes.ts';
export * from './types/stat.ts';
export * from './types/state.ts';
export * from './types/target.ts';
export * from './types/timed.ts';
export * from './types/trigger.ts';
export * from './types/weapon.ts';
