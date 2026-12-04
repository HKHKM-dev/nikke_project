# PR の CI を速くする（2026-12-04）

- 何のための文書か: PR の CI（`.github/workflows/ci.yml` の `check` のジョブ）の 1 本あたりの時間を、検査を減らさずに縮める変更の、目的・案・決定を残す。
- 関連: キャッシュを書けるジョブの線（[design-deploy-key-scope.md](design-deploy-key-scope.md) 6 節）、生成物を CI で作り直す決まり（[design-pr-conflicts.md](design-pr-conflicts.md) 3.1 節）、生成物の整形の覚え（`tools/format-retry.ts`）。

## 1. 目的

- PR を作ってからマージまでの時間のほとんどは、PR の CI の `check` のジョブ（約 4〜5 分）。これを縮める。
- 検査は減らさない。書式は今どおり全部のファイルを見る。計算・記録・テストの検査も今のまま回す。

## 2. 今の時間

2026-12-03 の成功した PR の CI 3 本（`actions/runs/<id>/jobs` の steps。秒）:

<!-- prettier-ignore -->
| 段 | 47162383084 | 47159127581 | 47154299134 |
|---|---|---|---|
| `npm ci` | 38 | 58 | 44 |
| `lint` | 13 | 16 | 13 |
| `typecheck` | 17 | 26 | 21 |
| `records:minimal` | 40 | 53 | 44 |
| `format:check` | 50 | 71 | 56 |
| `npm test` | 62 | 94 | 75 |
| `build` | 5 | 7 | 6 |
| ジョブ全体 | 約 245 | 約 340 | 約 280 |

手元（クラウドの作業環境。4 コア）で測った内訳:

- `prettier --check .`（8584 ファイル）: 覚えなし 59 秒、覚えあり（`--cache --cache-strategy content`）9 秒。
- `records:minimal`: 整形の覚え（`node_modules/.cache/prettier`）なし 91 秒、あり 26 秒。中身の大半は `records:check` が生成物（約 5800 ファイル）を `tools/format-retry.ts` で整える時間。`format-retry.ts` は既に `--cache --cache-strategy content` で書くが、CI では覚えが毎回空。
- `npm test`: 壁時計 62 秒、ファイルごとの時間の和 99 秒（541 ファイル）。いちばん重いファイルでも 10 秒で、時間は変換・読み込みに広く散っている。

## 3. 案

### 3.1 案 A: 整形の覚えを CI で持ち越す

- `format:check` を `prettier --check . --cache --cache-strategy content` にする。覚えの置き場所は既定の `node_modules/.cache/prettier`（`format-retry.ts` と同じ）にして、`records:minimal` の整形と覚えを分け合う。
- `actions/cache` で `node_modules/.cache/prettier` を持ち越す。キーは `prettier-<OS>-<hash(package-lock.json, .prettierrc.json, .prettierignore)>-<run_id>`、`restore-keys` は `run_id` を除いた前半。実行ごとに新しく保存するので、main の push の実行が保存した覚え（main のスコープ）を、どの PR の初回も戻せる。prettier の版か設定が変わると前半が変わり、覚えを捨てて全部を見直す。
- 見落としが出ないこと:
  - `content` の方式は、ファイルの中身の hash で覚える。CI の checkout は毎回ファイルの時刻が変わるが、中身が同じなら同じ扱いになり、中身が違えば見直す。
  - prettier は、覚えの各ファイルに整形の設定の hash を持ち、設定が違えば覚えを使わない。キーに版と設定を入れるのは、使わない覚えを積まないため。
  - 手元で確かめた（2026-12-04）: 全部を覚えた後に、1 ファイルの中身を崩して（時刻も新しく）`--check` すると落ちた。中身を戻して時刻だけ変えると通った。`.prettierrc.json` の `printWidth` を変えると、覚えたファイルも見直して落ちた。
  - 同じことを `tools/prettier-cache.test.ts` で確かめる（使い捨てのフォルダで、整形済みのファイルを覚えさせ、中身を崩して時刻を戻しても落ちる・設定を変えると見直す）。prettier を上げたときに挙動が変わっても、ここで分かる。
- 衝突の直し（`auto-rebase.yml` の `prepare`）の `pr:prep` も `records:minimal` を回すので、同じ覚えを `actions/cache/restore` で戻す（戻すだけ。`cache-mode: read` は今のまま）。
- 見込み: `format:check` 50 → 約 10 秒、`records:minimal` 40 → 約 15〜20 秒（手元の比から）。PR が変えたファイルと、作り直して変わった生成物だけが見直しになる。

### 3.2 案 B: `node_modules` を覚えて、合えば `npm ci` を飛ばす

- `actions/cache/restore` で `node_modules` を戻し、当たらなかったときだけ `npm ci` を回して、その直後に `actions/cache/save` で保存する。`npm ci` の直後の中身だけを保存する（後の段が `node_modules/.cache` に書くもの・vitest や vite の覚えを入れない）。
- キーは `node-modules-<OS>-<node の版（setup-node が入れた正確な版）>-<hash(package-lock.json, package.json, packages/*/package.json, apps/*/package.json)>`。`restore-keys` は使わない（ぴったり合うときだけ使う）。`package.json` を入れるのは、`npm ci` の「lock と package.json の食い違い」の検査を、変えたときに必ず通すため。
- 確かめたこと:
  - install のスクリプトを持つ依存は `fsevents`（macOS だけ。Linux では入らない）だけ。ワークスペースの `packages/*`・`apps/*` に `preinstall`・`postinstall`・`prepare` は無い。git の hook（`.husky` など・`core.hooksPath`）も無い。
  - ワークスペースのリンク（`node_modules/@nikke/core` → `../../packages/core`）は相対の symlink で、tar で戻しても指す先は同じ。
  - 大きさは約 216MB（圧縮して数十 MB）。
- 見込み: `npm ci` 38 → 戻すだけの約 5〜10 秒。`package-lock.json` を変えた PR とその後の main の初回は、今どおり `npm ci` を回す。

### 3.3 案 C: ジョブを分けて並べる（今回は採らない）

- `lint`・`typecheck`・`build` と、`records:minimal`・`format:check`・`npm test` を別のジョブにして並べる。案 A・B の後の見込みで、さらに 30 秒ほど縮む。
- 採らない理由: ジョブごとに依存を戻す時間がかかり、ruleset「automerge」の必須チェックの名前（`check`）が変わるので、オーナーの設定の変更と、`commit` のジョブの `needs` の組み替えが要る。案 A・B の結果を見てから、改めて決める。

### 3.4 採らない案

- **`npm test` を分けて並べる（shard）**: 時間は変換・読み込みに散っていて、1 ジョブの中では 4 コアを既に使っている。分けるには案 C と同じくジョブを増やす。
- **PR では変えたファイルだけ書式を見る**: 全部のファイルを見る決まりを崩す。
- **`setup-node` の `cache: npm` を外す**: 案 B が当たれば使わないが、当たらないとき（lock を変えた PR）の `npm ci` が遅くなる。戻す時間は数秒。

## 4. キャッシュを書けるジョブ（design-deploy-key-scope.md 6 節との関係）

- 新しい覚えを main のスコープに書くのは、main の push の `check`（main の版のコードと依存だけを回す）だけ。PR の実行は PR のスコープに書き、ほかの PR と main からは読めない。衝突の直しの `prepare` は `cache-mode: read` のまま、Pages は `workflow_run` で読むだけ。6 節の線は変わらない。
- 整形の覚えを悪く書き換えられても、起こるのは「崩れたファイルを整形済みと見なす」ことだけ。書けるのは上のジョブだけなので、今の `residuals-`・npm の覚えと同じ扱いになる。

## 5. 推奨

案 A と案 B を入れる。案 C は、案 A・B の効果を測ってから決める。

- 見込み: `check` のジョブが約 245 秒 → 約 150 秒（覚えのある 2 回目以降。初回は `format:check` と `records:minimal` が今と同じ）。

## 6. main の push・ほかのワークフローへの影響

- main の push の CI: `check` の段の順と中身は同じで、`ci-generated.ts --export` と `commit` のジョブはそのまま。覚えを戻しても、作り直す生成物の中身は変わらない（整形の結果は覚えのあるなしで同じ）。
- `auto-rebase.yml`: `prepare` に整形の覚えを戻す段を足すだけ。ジョブの権限は `tools/git/auto-rebase-workflow.test.ts` が見る。
- `pages.yml`: 変えない（`npm ci` のまま）。

## 7. 決定

（オーナーの承認を待つ）

## 経過

- 2026-12-04: 起案。
