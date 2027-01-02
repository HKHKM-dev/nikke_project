import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const RECORDS_IMPORT = { group: ['**/records/*', '**/records/**'], message: 'モデルから records/ を読まない' };

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/.cache/',
      '**/.claude/',
      '**/.agy/',
      'packages/core/data/',
      'scratch/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'separate-type-imports' }],
      // 型の名前だけを並べた import 文は、verbatimModuleSyntax では中身が空の import として実行時に残る。import type にする
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: [
      'packages/core/scripts/**/*.ts',
      'apps/web/scripts/**/*.ts',
      'tools/**/*.ts',
      '**/*.config.ts',
      'eslint.config.js',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    // テストの道具の写しを作らない（plan/design-test-helpers.md）。データの読み込みは __tests__/data.ts、枠は
    // __tests__/teamHelpers.ts の fixedSlot を使う
    files: ['packages/core/src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: ':matches(FunctionDeclaration, VariableDeclarator)[id.name=/^(readJson|fixedSlot)$/]',
          message:
            'テストに readJson・fixedSlot の写しを作らない。__tests__/data.ts（readData・characterOf・rawDefinition）と __tests__/teamHelpers.ts（fixedSlot）を使う',
        },
      ],
    },
  },
  {
    // モデル（records/ 以外の src/）は検証の道具（records/）を読まない（plan/design-core-sim-calc-roles.md 5.1 節）
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/records/**', 'packages/core/src/**/__tests__/**', 'packages/core/src/**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [RECORDS_IMPORT] }],
    },
  },
  {
    // 入力・定義（sim/ の外）は、計算（sim/）を、型も含めて読まない（plan/design-core-sim-calc-roles.md 9.3 節の B-2・B-3）。同じ規則は後の設定が
    // 前の設定を消すので、上の records/ の制約もここに並べる
    files: ['packages/core/src/**/*.ts'],
    ignores: [
      'packages/core/src/{sim,records}/**',
      'packages/core/src/index.ts',
      'packages/core/src/**/__tests__/**',
      'packages/core/src/**/*.test.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            RECORDS_IMPORT,
            {
              group: ['**/sim/*', '**/sim/**'],
              message: '入力・定義から sim/ を読まない（型は inputTypes.ts か skills/ に置く）',
            },
            {
              group: ['./index.ts', '../index.ts', '../**/index.ts', '@nikke/core'],
              message: 'src/index.ts を経由せず、直に読む',
            },
          ],
        },
      ],
      // 上の規則は import 文と再公開だけを見る
      'no-restricted-syntax': [
        'error',
        {
          selector: ':matches(ImportExpression, TSImportType)',
          message: "import('…') を使わない（向きの検査を通らない）。import 文で読む",
        },
      ],
    },
  },
  {
    files: ['apps/**/*.tsx', 'apps/**/*.ts'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // テストはファイルごとに隔離しないので、先に読んだモジュールが残ると vi.mock が効かない（vitest.config.ts）
    files: ['**/*.test.ts', '**/*.test.tsx'],
    // 隔離して回す project があるのは core と web だけ
    ignores: ['packages/core/**/*.isolated.test.ts', 'apps/web/**/*.isolated.test.{ts,tsx}'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['mock', 'doMock'].map((property) => ({
          object: 'vi',
          property,
          message:
            'vi.mock を使うテストは、隔離して回す *.isolated.test.ts(x) に置く（packages/core と apps/web だけ）',
        })),
      ],
    },
  },
  prettier,
);
