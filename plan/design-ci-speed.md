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

- CI の書式の確認の段を `npm run format:check -- --cache --cache-strategy content` にする（`prettier --check .` に引数を足す。全部のファイルを見るのは同じ）。手元の `npm run format:check` は覚えを使わないまま（3.1.2）。覚えの置き場所は既定の `node_modules/.cache/prettier`（`tools/format-retry.ts` と同じ）にして、`records:minimal` の整形と覚えを分け合う。
- `actions/cache` で `node_modules/.cache/prettier` を持ち越す。キーは `prettier-<OS>-<arch>-<node の版>-<hash(package-lock.json, .prettierrc.json, .prettierignore)>-<run_id>`、`restore-keys` は `run_id` を除いた前半。実行ごとに新しく保存するので、main の push の実行が保存した覚え（main のスコープ）を、どの PR の初回も戻せる。prettier の版・node の版・設定が変わると前半が変わり、使えない覚えを持ち込まない（prettier も、それらが違う覚えは使わない）。
- 衝突の直し（`auto-rebase.yml` の `prepare`）の `pr:prep` も `records:minimal` を回すので、同じ覚えを `npm ci` の後に `actions/cache/restore` で戻す（戻すだけ。`cache-mode: read` は今のまま）。
- 見込み: `format:check` 50 → 約 10 秒。`records:minimal` 40 → 約 15〜20 秒（CI のログでは 40 秒のうち約 31 秒が整形）。

#### 3.1.1 覚えが何で当たるか

prettier 3.9.8（`node_modules/prettier/internal/legacy-cli.mjs`）の覚えは、次がすべて同じときだけ当たる。

- ファイルの絶対パス（CI では作業ツリーの場所が毎回同じ）。
- ファイルの大きさと中身の hash（`--cache-strategy content`。時刻は見ない）。
- prettier の版・node の版・そのファイルに当たる整形の設定（`.prettierrc.json` など）を合わせた hash。

手元で確かめた（2026-12-04）: 覚えた後に中身を崩すと（時刻が新しくても）`--check` が落ちた。中身を戻して時刻だけ変えると通った。`printWidth` を変えると、覚えたファイルも見直して落ちた。

#### 3.1.2 構文エラーのファイルを、次の回で通してしまう

- 覚えたファイルの中身を構文エラーにすると、1 回目の `--check` は終了コード 2 で落ちる。ところが prettier は、そのとき新しい中身の hash を「整形済み」として覚えに書き、2 回目は通す（prettier 3.9.8 の挙動。手元で再現した）。覚えに無かったファイルでは起きない。
- CI では、`format:check` が落ちるとジョブが落ち、`actions/cache` は保存しない（成功したときだけ保存する）。そのため、汚れた覚えがほかの実行に渡ることは無い。
- ただし `tools/format-retry.ts` は、失敗すると同じ実行の中で 3 回まで繰り返す。1 回目で汚れた覚えを 2 回目が読んで通り、続く `format:check` も同じ覚えで通る。これを防ぐため、`format-retry.ts` は繰り返す前に覚え（`node_modules/.cache/prettier`）を消す。繰り返しは覚えなしで整え直すので、構文エラーは 3 回とも落ちる。この経路は今の手元にもある。
- 手元の `npm run format:check` に覚えを付けると、同じことが手元でも起きる（1 回目に落ちたファイルを 2 回目に通す）。手元では速さの得が小さいので付けない。

#### 3.1.3 テスト

- `tools/format-retry.test.ts` で確かめる。使い捨てのフォルダで、(1) 整形済みのファイルを覚えさせた後に中身を崩すと落ちる、(2) 中身が同じで時刻だけ変えると覚えで通る、(3) 設定を変えると覚えたファイルも見直す、(4) 覚えたファイルを構文エラーにすると `format-retry.ts` が 3 回とも落ちる。覚えの置き場所は、確かめるフォルダの外に置く（中に置くと、覚えのファイル自体も `--check .` の対象になる）。
- `tools/vitest.config.ts` の `include` は `tools/` 直下の `*.test.ts` を含まないので、`'*.test.ts'` を足す。

### 3.2 案 B: `node_modules` を覚えて、合えば `npm ci` を飛ばす

- `actions/cache/restore` で `node_modules` を戻し、当たらなかったときだけ `npm ci` を回して、その直後に `actions/cache/save` で保存する。`npm ci` の直後の中身だけを保存する（後の段が `node_modules/.cache` に書くもの・vitest や vite の覚えを入れない）。
- 段の順は、(1) `node_modules` を戻す → (2) 当たらなければ `npm ci` と保存 → (3) その後に `residuals`・`prettier` の覚えを戻す。`npm ci` は `node_modules` を消してから作るので、覚えを先に戻すと消える。
- キーは `node-modules-<OS>-<arch>-<node の版（setup-node が入れた正確な版）>-<hash(package-lock.json, package.json, packages/*/package.json, apps/*/package.json)>`。`restore-keys` は使わない（ぴったり合うときだけ使う）。`package.json` を入れるのは、`npm ci` の「lock と package.json の食い違い」の検査を、変えたときに必ず通すため（`scripts` だけの変更でも外れて `npm ci` を回す。保存は数十 MB で、キャッシュの上限に余裕がある）。arch を入れるのは、lock に OS・CPU ごとのネイティブの依存があるため。
- 覚える場所は `node_modules` に加えて `packages/*/node_modules`・`apps/*/node_modules`（今は無い。ワークスペースどうしで同じ依存の違う版を求めると npm がそこに作る）。
- 確かめたこと:
  - install のスクリプトを持つ依存は `fsevents`（macOS だけ。Linux では入らない）だけ。ワークスペースの `packages/*`・`apps/*` に `preinstall`・`postinstall`・`prepare` は無い。`.npmrc` も git の hook（`.husky` など・`core.hooksPath`）も無い。
  - ワークスペースのリンク（`node_modules/@nikke/core` → `../../packages/core`）は相対の symlink で、tar で戻しても指す先は同じ。
  - 大きさは約 216MB（圧縮して数十 MB）。
- 見込み: `npm ci` 38 → 戻すだけの約 5〜10 秒。`package-lock.json`・`package.json` を変えた PR とその後の main の初回は、今どおり `npm ci` を回す。

### 3.3 案 C: ジョブを分けて並べる（今回は採らない）

- `lint`・`typecheck`・`build` と、`records:minimal`・`format:check`・`npm test` を別のジョブにして並べる。
- 採らない理由: ジョブごとに依存を戻す時間がかかり、ruleset「automerge」の必須チェックの名前（`check`）が変わるので、オーナーの設定の変更と、`commit` のジョブの `needs` の組み替えが要る。案 A・B・D・E の結果を見てから、改めて決める。

### 3.4 採らない案

- **`npm test` を分けて並べる（shard）**: 時間は変換・読み込みに散っていて、1 ジョブの中では 4 コアを既に使っている。分けるには案 C と同じくジョブを増やす。
- **PR では変えたファイルだけ書式を見る**: 全部のファイルを見る決まりを崩す。
- **`setup-node` の `cache: npm` を外す**: 案 B が当たれば使わないが、当たらないとき（lock を変えた PR）の `npm ci` が遅くなる。戻す時間は数秒。
- **`eslint --cache` を持ち越す**: 案 D で `lint` は `typecheck` の裏に隠れるので、覚えを増やすほどの得が無い。
- **`pr:prep` の書式の確認に覚えを付ける**: `pr:prep` は覚えを付けずに `prettier --check` を回すので、prettier が既定の置き場所の覚えを消す（手元で次の `records:minimal` が遅くなる）。手元だけのことで CI には効かず、付けると 3.1.2 の経路を `pr:prep` に持ち込むので、今回は変えない。

### 3.5 案 D: `lint` と `typecheck` を同じジョブの中で並べて回す

- どちらもほぼ 1 コアで回り（`typecheck` は `tsc` 4 本を順に回す）、ランナーは 4 コアある。1 つの段で 2 つを裏で回し、両方を待ってから出力を順に出し、どちらかが落ちたら段を落とす。
- ジョブは増やさないので、必須チェックの名前と依存を戻す時間は変わらない。
- 見込み: 13 + 17 → 約 17〜20 秒（約 10〜15 秒の短縮）。

### 3.6 案 E: CI の `build` で `tsc` を重ねて回さない

- `apps/web` の `build` は `tsc -p tsconfig.json && vite build` で、同じ `tsc` を `typecheck` が既に回している。CI のログでは `build` の 5 秒のうち `vite build` は 0.4 秒。
- CI の段だけ `vite build` を回す（`npm exec -w @nikke/web -- vite build`）。`pages.yml` と手元の `npm run build` は今のまま。
- 見込み: 約 4〜5 秒の短縮。

## 4. キャッシュを書けるジョブ（design-deploy-key-scope.md 6 節との関係）

- 新しい覚えを main のスコープに書くのは、main の push の `check`（main の版のコードと依存だけを回す）だけ。PR の実行は PR のスコープに書き、ほかの PR と main からは読めない。衝突の直しの `prepare` は `cache-mode: read` のまま。`pages.yml` は `workflow_run`（main）と手動の実行で main の版だけを回し、今どおり npm の覚えを読むだけ。6 節の線は変わらない。
- 整形の覚えを悪く書き換えられても、起こるのは「崩れたファイルを整形済みと見なす」ことだけ。書けるのは上のジョブだけなので、今の `residuals-`・npm の覚えと同じ扱いになる。
- `prepare` が 1 回で複数の PR を順に直すとき、前の PR が整形の覚えに足したものは次の PR に残る。push の先はそのブランチだけで、PR の CI が新しいランナーで確かめ直すので、6.3 節の評価の中に収まる。

## 5. 推奨

案 A・B・D・E を入れる。案 C は、その効果を測ってから決める。

- 見込み: `check` のジョブは、2 節の速い回（約 245 秒）で約 140 秒、遅い回（約 340 秒）で約 200 秒（覚えのある 2 回目以降）。覚えの戻しと保存で、毎回数秒が足される。初回は `format:check` と `records:minimal` が今と同じ。

## 6. main の push・ほかのワークフローへの影響

- main の push の CI: `check` の段の中身は同じで、`ci-generated.ts --export` と `commit` のジョブはそのまま。覚えを戻しても、作り直す生成物の中身は変わらない（整形の結果は覚えのあるなしで同じ）。生成物の commit で起きる 2 回目の main の CI も、1 回目が保存した覚えを `restore-keys` で戻す。
- `auto-rebase.yml`: `prepare` に、`npm ci` の後で整形の覚えを戻す段を足すだけ。`auto-rebase.ts` は作業ツリーの直下で `pr:prep` を回すので、絶対パスが CI と同じになり、覚えが当たる。ジョブの権限は `tools/git/auto-rebase-workflow.test.ts` が見る。
- `pages.yml`: 変えない（`npm ci` と `npm run build` のまま）。

## 7. 決定

決定（2026-12-04、オーナー）: 案 A・B・D・E を入れる。案 C は、その効果を測ってから決める。

## 8. レビュー（2026-12-04、Antigravity）

- **1-1 構文エラーで覚えが汚れる**: 確かめたこと: 手元の prettier 3.9.8 で、覚えたファイルを構文エラーにすると 1 回目は終了コード 2、2 回目は 0 になった。判断: 採る。反映先: 3.1.2 節（`format-retry.ts` は繰り返す前に覚えを消す。手元の `format:check` は覚えを付けず、CI の段で引数を足す）・3.1.3 節。
- **1-2 キーに node の版が無い**: 確かめたこと: 覚えの設定の hash に `process.version` が入る。判断: 採る。反映先: 3.1 節のキー。
- **2-1 `format-retry.ts` の繰り返しで構文エラーが通る**: 1-1 と同じ。反映先: 3.1.2 節。
- **2-2 新しいテストが `npm test` で回らない**: 確かめたこと: `tools/vitest.config.ts` の `include` はサブフォルダだけ。判断: 採る。反映先: 3.1.3 節。
- **2-3 `pr:prep` の確認が覚えを消す**: 確かめたこと: 覚えを付けない prettier は既定の置き場所の覚えを消す（`legacy-cli.mjs` の 6602 行あたり）。判断: 採らない。手元の速さだけのことで、付けると 3.1.2 の経路を `pr:prep` に持ち込むため。反映先: 3.4 節。
- **3-1 キーに arch が無い**: 判断: 採る。反映先: 3.1 節・3.2 節のキー。
- **3-2 段の順の制約**: 確かめたこと: `npm ci` は `node_modules` を消してから作る。判断: 採る。反映先: 3.2 節・6 節。
- **3-3 ワークスペースの下の `node_modules`**: 判断: 採る（覚える場所に足す）。反映先: 3.2 節。
- **4 Pages の書き方**: 確かめたこと: `pages.yml` には手動の実行と `cache: npm` もある。判断: 採る（書き方だけ。線は変わらない）。反映先: 4 節。
- **6 見込みの幅・ほかに縮められる段**: 確かめたこと: `apps/web` の `build` は `typecheck` と同じ `tsc` を回す。`lint` と `typecheck` は順に回っている。判断: 見込みを幅で書き、`lint`・`typecheck` を並べて回す案と、CI の `build` で `tsc` を重ねない案を採る。`eslint --cache` は採らない。反映先: 3.4〜3.6 節・5 節。

## 経過

- 2026-12-04: 起案。Antigravity の見直しを受けて、案 D・E を足し、覚えのキーと `format-retry.ts` の直しを足した。
- 2026-12-04: 案 A・B・D・E を実装した（`ci.yml`・`auto-rebase.yml` の `prepare`・`tools/format-retry.ts` とそのテスト）。
