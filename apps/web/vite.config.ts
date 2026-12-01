import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { readBuildLabel } from './scripts/buildLabel.ts';

const coreData = fileURLToPath(new URL('../../packages/core/data', import.meta.url));
const monorepoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  plugins: [react()],
  // 画面の左下に出す版の表記（コミットの日時と短い番号。scripts/buildLabel.ts）。テスト（vitest.config.ts）では入らず、表記を出さない
  define: { 'import.meta.env.VITE_BUILD_LABEL': JSON.stringify(readBuildLabel(monorepoRoot)) },
  // GitHub Pages ではリポジトリ名のサブパスになるため環境変数で切り替える
  base: process.env.VITE_BASE_PATH ?? '/',
  // core のキャラデータをそのまま静的配信する（/characters/index.json など）
  publicDir: coreData,
  build: {
    // これ未満の画像は束の中に埋め込む（Vite の既定と同じ値）。モダン UI のバッジはどれもこれ未満にして、
    // アーティファクトのファイル数を使わない（badges.test.ts が確かめる。plan/design-modern-ui.md 2.5 節）
    assetsInlineLimit: 4096,
    // CSS の light-dark() をそのまま出す。既定の対象のままだと、変換で OS の設定（prefers-color-scheme）の切り替えに
    // 書き換わり、右上のメニューのライト・ダークの個別設定（theme.ts の color-scheme）が効かなくなる
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
  },
  server: {
    fs: { allow: [monorepoRoot] },
  },
  optimizeDeps: {
    exclude: ['@nikke/core'],
  },
});
