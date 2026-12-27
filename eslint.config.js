import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/.cache/',
      '**/.claude/',
      '**/.antigrav/',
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
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/records/*', '**/records/**'], message: 'モデルから records/ を読まない' }] },
      ],
    },
  },
  {
    files: ['apps/**/*.tsx', 'apps/**/*.ts'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  prettier,
);
