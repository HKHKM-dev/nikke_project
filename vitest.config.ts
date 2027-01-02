import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      'tools',
      // vi.mock を使うテスト（*.isolated.test.ts）。core は隔離を外して回す（packages/core/vitest.config.ts）ので、先に読んだモジュールに
      // vi.mock が効かない。これだけファイルごとに隔離して回す
      {
        test: {
          name: 'core-isolated',
          root: './packages/core',
          environment: 'node',
          include: ['src/**/*.isolated.test.ts', 'scripts/**/*.isolated.test.ts'],
          testTimeout: 15000,
        },
      },
      // 画面を App ごと描くテスト・同じだけモジュールを読む部品のテストと、vi.mock で替える先を使うモジュールを、隔離しないほかのテストも読むテスト。
      // web も隔離を外して回すので、読んだモジュールが残ると、後のファイルの vi.mock が効かない
      {
        test: {
          name: 'calc-isolated',
          root: './apps/web',
          environment: 'node',
          include: ['src/**/*.isolated.test.ts', 'src/**/*.isolated.test.tsx'],
          testTimeout: 15000,
        },
      },
    ],
  },
});
