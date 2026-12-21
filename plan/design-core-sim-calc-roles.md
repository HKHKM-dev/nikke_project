# 設計書: core・sim・calc の役割の整理

- 何のための文書か: いまのコードで「core」「sim」「calc」と呼ばれているものの役割と依存の向きを調べ、重なり・あいまいな境目・逆向きの依存を洗い出して、境目の案と、いつ・どの単位で行うかの判断の材料を書く
- 対象: `packages/core/src/`（全体）、`apps/web/src/` の計算まわり（`calcView.ts`・`compute.ts`・Worker まわり）、`packages/core/scripts/sim-run.ts`。計算の中身と結果は変えない
- 状態: 案 A は完了。案 B は保留（8 節）
- 関連: [design-unify-sim-calc.md](design-unify-sim-calc.md)（calc のモデルを消して sim に一本化した決定）、[design-split-first-pass.md](design-split-first-pass.md)（1 パス目の分割。6 節の確かめ方をこの文書の段でも使う）、[design-split-skill-holders.md](design-split-skill-holders.md)（衝突を減らすための分割を見送った判断）、[design-complexity-candidates.md](design-complexity-candidates.md)、[requirements.md](requirements.md)「構成」。課題は [backlog.md](backlog.md) の「core・sim・calc の役割を整理する」と「リファクタリングをいつ行うかを決める」
- 作成日: 2026-12-21
- 調べた時点: main の 7f33477c。行数・import の数・commit の数はその時点の調べで、判断の材料。以後は書き直さない

## 1. 背景と目的

- オーナーのアイデアは「core・sim・calc の役割を整理する」。名前と中身が合っているか、境目がどこにあるかを先に調べ、そのうえで整理の案を出す。
- 「calc」はもう計算のモデルとしては無い。平均レートで数える calc のモデルは、sim への一本化で消した（[design-unify-sim-calc.md](design-unify-sim-calc.md) 5.1・5.2 節）。いまコードに残る「calc」は名前だけ（2.3 節）。

## 2. いまの役割

### 2.1 core（`packages/core/src/`）

`packages/core` の公開の入口は `src/index.ts` だけ（`package.json` の `exports`）。web はここからだけ読む。道具（`tools/`・`packages/core/scripts/`）は `src/` の中のファイルを直に読む。

<!-- prettier-ignore -->
| 場所 | 行数（テストを除く） | 役割 |
| --- | --- | --- |
| 直下のファイル | 約 5,600 | 入力と結果の型・検証（`team.ts`・`types.ts`）、データの読み込み（`load.ts`・`enemies.ts`・`weapons.ts`）、育成の層（`build.ts`・`buildEffects.ts`・`combatPower.ts`・`fixedSpec.ts`・`stats.ts`・`buildSnapshot.ts`・`buildJson.ts`）、通常攻撃の式（`damage.ts`・`cadence.ts`・`hitValue.ts`）、表（`combatTable.ts`・`filterTable*.ts`・`shiftypad.ts`） |
| `sim/` | 約 960 | 計算の入口 `runSimulation`（1 パス目を呼び、2 パス目で集計する）と、画面の形にする `simTeamResult` |
| `frame/` | 約 7,900 | 1 パス目（フレームループ `runFirstPass`・入口 `planTeamRun`）、射手の状態機械、着地点の条件、持続ダメージ |
| `burst/` | 約 1,400 | バーストの状態機械・時刻表・発動からの遅れ |
| `skills/` | 約 26,000 | 2 つの役が同居する（2.4 節）: スキル定義の語彙と読み込み（`types/`・`parse/`・`catalog*`・`support`）と、1 パス目の部品（`holders/`・`timeline`・`triggers`・`stacks`・`chance`・`burstDamage` など） |
| `records/` | 約 12,000 | 検証の道具（記録の検査・観測値の照合・予測・感度・優先度）。`index.ts` からは出さず、`tools/`・`scripts/` が直に読む |

### 2.2 sim

- 名前の「sim」が指す範囲と、`sim/` フォルダが一致しない。計算の本体（1 パス目）は `frame/`、バーストは `burst/`、効果の件の一覧とバフの区間と倍率ダメージの式は `skills/`、通常攻撃の式は直下の `damage.ts` にある。`sim/` は入口と 2 パス目の集計と、画面の形への変換だけ。
- [requirements.md](requirements.md)「構成」は core を「共通のフレームループ（1 パス目）と 2 パス目の集計（sim）」と書いており、中身とは合っている。合っていないのはフォルダの名前の印象。

### 2.3 calc

- モデルとしての calc は無い（1 節）。名前だけが次に残る。
  - web の `apps/web/src/calcView.ts`（`buildCalcView`・`CalcSlot`・`CalcView`・`CalcDeps`）: 画面の編成（`TeamState`）から計算の入力（`TeamInput`）と画面に出す実効値を作る。オーナーの言う「calc」は、web のこの層と、その後ろの計算の流れ（2.5 節）を指すとみる。
  - core の `enemies.ts` の `enemyForCalc`（敵の入力を作る。web の `calcView.ts`・`team.ts` と records 層が使う）。
  - テストの `calcShots.test.ts` と、テストの中の変数名・説明文（一本化の前の呼び名）。
  - [roadmap.md](roadmap.md) の Stage 2・3・5・16 の題名（凍結の扱いではないが、過去の Stage の名前なので直さない）。
- web では同じ流れに「calc」（`calcView`）と「compute」（`compute.ts`・`computeWorker.ts`・`useTeamComputation.ts`）の 2 つの呼び名が混ざる。

### 2.4 skills の二役

- `skills/` の直下のファイルを、読む側で分けると、定義の側だけが読むもの（`catalog`・`catalogDoc`・`support`・`indirect`）と、1 パス目の側（`frame/`・`sim/`・`burst/`・`skills/holders/`）が読むものがある。後者の多く（`resolve`・`states`・`buffs`・`burstDamage`・`timeline`・`composition` など）は定義の側からも読まれる。
- つまり、ファイルを移すだけでは「定義」と「実行時の部品」に分かれない。分けるには、ファイルの中身を割る必要がある（案 B の手間。5.2 節）。

### 2.5 web の計算まわり

- 流れは一方向で、役割も分かれている: `calcView.ts`（入力を作る）→ `compute.ts`（`simTeamResult(input, runSimulation(input))` を呼び、画面の読む形 `ScreenResult` に絞る）→ `worker.ts`・`computeWorker.ts`（Worker の見張り）・`useTeamComputation.ts`（画面の 1 編成）・`batchWorkers.ts`・`batchDispatch.ts`・`useBatchComputation.ts`（全編成の合計と最適編成の探索。`BatchClient` は借り手の型）。
- web は core を `@nikke/core`（`index.ts`）からだけ読む。テストだけが `packages/core/src/__tests__/data.ts` を直に読む。

## 3. 依存の向き

`packages/core/src/` の中で、フォルダをまたぐ import の数（テストを除く。型だけの import も数える）。ファイルの単位の循環は無い（`npm run code:survey -- --only cycles`）。

<!-- prettier-ignore -->
| 読む側 → 読まれる側 | 数 | 読む側 → 読まれる側 | 数 |
| --- | --- | --- | --- |
| frame → skills | 86 | skills → frame | 10 |
| frame → burst | 20 | burst → frame | 1 |
| skills → burst | 6 | burst → skills | 1 |
| 直下 → skills | 47 | skills → 直下 | 52 |
| 直下 → frame | 11 | frame → 直下 | 40 |
| sim → frame・skills・burst・直下 | 30 | （sim を読むのは index と records だけ） | — |
| records → 直下・skills・frame・sim・burst | 107 | skills → records | 1 |

## 4. 見つけたこと

4.1 **名前が実体と合わない**

- 「calc」はモデルが無いのに、web の入力の層とテストに名前が残る（2.3 節）。新しく読む人（エージェントを含む）が、消したモデルがまだあると読み違える。
- 「sim」のフォルダは入口だけで、本体は別のフォルダにある（2.2 節）。

4.2 **フォルダの単位で双方向**

- `frame` と `skills`、`burst` と `skills`・`frame`、直下と各フォルダが、互いに読み合う（3 節）。ファイルの単位では循環しないが、フォルダを層として読めない。
- 主なわけは `skills/` の二役（2.4 節）。`skills/holders/`・`timeline`・`triggers` は 1 パス目の部品で、`frame/shots.ts`・`frame/events.ts`・`burst/schedule.ts` を読む。

4.3 **入力と結果の型が、中の作りを抱える**

- `team.ts`（編成の入力と結果の型・入力の検証。直下）が、`frame/firstPass.ts`・`frame/landing.ts`・`skills/holders.ts`・`skills/timeline.ts`・`skills/summaries.ts` などの型を読む。結果の型（`TeamResult`）が 1 パス目の履歴や区間の型を持つため。`types.ts`（キャラのデータの型）も `burst/landing.ts` を読む。
- 式の `damage.ts`（直下）が `skills/burstDamage.ts`・`frame/firing.ts` を読む。

4.4 **モデルが道具を読む（逆向き）**

- `skills/parse/common.ts` が `records/ids.ts` の `C_ID`（結論の ID の形）を読む。モデルの側から検証の道具の側への向きは、この 1 本だけ。

4.5 **同じ組み立てが 2 か所にある**

- 育成の入力から、戦闘中の攻撃力・最大 HP・防御力の上書きと効果層（`buildEffects`）を作る組み立てが、web の `calcView.ts` の `buildLayer` と、CLI の `sim-run.ts` の `withBuild` に別々にある。どちらも `computeCombatAttack`・`computeCombatStat`・`resolveBuildEffects` を同じ順に呼ぶ。エラーの扱いは違う（web は捕まえて上書きなしにし、CLI は止める）。records 層（`records/observations/teamInput.ts`）は画面で読んだ攻撃力を入れるので、組み立てが違い、重なりではない。

4.6 **検証の道具が core の中にある**

- `records/` は検証の道具で、画面は使わない。同じ `src/` にあるので、モデルの側から読めてしまう（4.4 節の 1 本はその例）。道具（`tools/`・`scripts/`）からの import の大半（100 を超える）は `src/records/` を指す。

## 5. 案

どの案も、計算の中身と結果は変えない。確かめ方は [design-split-first-pass.md](design-split-first-pass.md) 6.1 節（テスト・`records:check` の生成物・`records:minimal -- --all` の感度・全部の観測値の残差・`SimResult` と `TeamResult` の文字列での一致）を使う。

### 5.1 案 A: 名前と向きだけを直す（フォルダは動かさない）

- A-1 名前: web の `calcView.ts` と `CalcSlot` などを、役割の名前（例: `teamInput.ts`・`buildTeamInput`。名前は実装のときに決める）に替える。`enemyForCalc` も同じく替える。テストの `calcShots.test.ts` の名前と説明文から「calc」を外す。
- A-2 役割の表: [requirements.md](requirements.md)「構成」の core の行に、「sim」がどのフォルダの組か（`sim/` は入口と 2 パス目、本体は `frame/`・`burst/`・`skills/` の実行時の部品）と、`records/` は検証の道具でモデルから読まないことを、1〜2 行で足す。`sim/engine.ts` の冒頭のコメントにも 1 行足す。
- A-3 逆向きを切って、守らせる: `C_ID` を読まずに済む形にし（形の正規表現を `skills/` の側で持つか、ID の形だけを小さな共通のファイルに出す）、ESLint の `no-restricted-imports` で、`records/` 以外の `src/` から `records/` を読めないようにする。
- A-4 重なり: 4.5 節の組み立てを core の 1 関数（例: `buildOverridesOf`）にし、web と CLI がそれを呼ぶ。エラーの扱いは呼ぶ側に残す。
- 利点: 小さい（数ファイル。A-1 の名前の替えが一番広く、web の 20 ファイル余り。テストを含む）。逆向きが増えないことを lint が守る。名前の読み違いが消える。
- 手間: 1〜2 PR。
- 壊れうるもの: テスト（名前の替えに伴う import。期待値は変わらない）、残差（変わらない。A-4 は web と CLI の入力の作りなので、records の照合は通らない）、web（`calcView` を読むファイルの import と、A-4 の入力の作り。画面の値は変わらないことを web のテストで見る）。
- 残るもの: フォルダの単位の双方向（4.2 節）と、型の抱え込み（4.3 節）はそのまま。

### 5.2 案 B: フォルダを役割で分け直す（案 A を含む）

- `frame/`・`burst/` と、`skills/` の 1 パス目の部品を `sim/` の下に集め、`skills/` を定義の語彙と読み込みに絞る。結果の型（`TeamResult` など）を `team.ts` から `sim/` に移す。
- 利点: 「sim はここ」とフォルダで分かる。層の向き（定義 → sim → 結果）を lint で守れる。
- 手間: 大きい。2.4 節のとおり、`resolve`・`states`・`buffs`・`burstDamage`・`timeline` などはファイルの中身を割らないと分かれない。移すファイルは数十で、import の直しはテスト（`src/__tests__/` だけで 249 ファイル）・`records/`・`tools/`・`scripts/` に及ぶ。現状の文書（手引き・スキル定義の手順など）が書くパスも直す。
- 壊れうるもの: テスト（import のパス。数が多い）、残差（中身を割る段で取り違えると変わりうる。6.1 節の確かめ方で止める）、web（`index.ts` の出し方を保てば変わらない）。並行するブランチとの衝突が大きい（6 節）。

### 5.3 案 C: 検証の道具を別のパッケージに出す（案 A を含む）

- `packages/core/src/records/` と、それを使う `packages/core/scripts/` の記録の道具を、新しいパッケージ（例: `packages/records`）に出す。core はモデルと、データの取得の道具だけにする。
- 利点: 4.4・4.6 節が仕組みで起きなくなる（パッケージの依存は一方向）。core のテストと記録のテストが分かれる。
- 手間: 中くらい。`records/` の 12,000 行を移し、`tools/` の 100 を超える import、`package.json` の `scripts`（`records:*`）、tsconfig・vitest・ESLint の設定、手引きのパスを直す。`records/` は 1 パス目の内部（`frame/`・`skills/` の中の型や関数）を直に読むので、core の `index.ts` から出していない物を出すか、パッケージの中のパスで読む形にする。
- 壊れうるもの: テスト（記録のテストの置き場所と設定）、残差（照合の道具そのものを移すので、`records:check`・`records:residual` の出力が変わらないことを見る）、web（変わらない）。
- 残るもの: 4.2・4.3 節はそのまま。

### 5.4 推奨

**推奨: 案 A。** 見つけたことのうち、読み違いを生むもの（4.1）・逆向き（4.4）・重なり（4.5）は案 A で消え、lint で戻らない。案 B の利点は主に「フォルダで分かる」ことで、そのために中身を割る手間と衝突の大きさ（6 節）が見合わない。フォルダの単位の双方向は、ファイルの単位で循環しないことを `code:survey` の検査が守っている。案 C は、4.6 節の害がいま 1 本（4.4 節）で、案 A の lint で足りるので、急がない。`records/` が大きくなって core のテストや型の検査の遅さが目立ったら、その時に考える。

## 6. いつ・どの単位で行うか（リファクタリングの時期の材料）

- 変更の多さ: 2026-11-21〜12-21 の main の commit のうち、`packages/core/data/skills` に触れたものが 160、`skills/` が 95、`records/` が 55、`frame/` が 43、`burst/` が 28、`apps/web/src` が 66。前の月は `skills/` 213・`frame/` 143。検証とスキル定義の作業が、1 パス目と `skills/` を毎日のように直している。
- 並行するブランチ（調べた時点）: origin に main のほか 5 本。コード（`packages/core/src/__tests__/` のテスト 1 件）に触れるのは 1 本で、残りは記録・設計書だけ。開いている PR は無い。
- 衝突の見込み:
  - 案 A: 触るのは web の入力の層・`enemies.ts`・`sim-run.ts`・`skills/parse/common.ts`・ESLint の設定・テスト 1 件。検証の作業が直す所（`frame/`・`skills/` の本体、スキル定義のデータ）とはほとんど重ならない。いつ行ってもよい。
  - 案 B: 検証の作業が毎日直すファイルそのものを移すので、移している間に出る PR はほぼすべて衝突する。移すだけの段（中身を変えない `git mv`）と中身を割る段を分け、開いている PR とコードに触る撮影待ちのブランチが無い時に、段を続けて入れる必要がある。
  - 案 C: 検証の作業が `records/` を直す頻度は `skills/` より低いが、観測値の照合の道具を直す PR とは衝突する。案 B と同じく、移すだけの段を先に、静かな時に入れる。
- 単位: 1 段 1 PR。案 A なら A-1〜A-3 を 1 PR、A-4 を 1 PR（A-4 だけが web と CLI の入力の作りを変えるので、見直しを分ける）。
- リファクタリング全般の時期の決まりの案（課題「リファクタリングをいつ行うかを決める」）: (1) 中身を変えない小さい整理（名前・向き・重なり）は、思い付いた時に 1 PR で行う。(2) ファイルを移す整理は、開いている PR とコードに触る撮影待ちのブランチが無い時に、移すだけの段を先に入れる（`plan/pr-guide.md` の手順で開いている PR とブランチを見てから始める）。(3) どちらも 6.1 節の確かめ方（[design-split-first-pass.md](design-split-first-pass.md) 6 節）を通す。

## 7. 決めてほしいこと

1. どの案を採るか（推奨: 案 A）。
2. 案 A なら、A-4（育成の組み立ての 1 本化）も入れるか（推奨: 入れる。別の PR にする）。
3. いつ行うか（推奨: 案 A は、オーナーが実装を頼んだ時にすぐ。6 節の (1)〜(3) を、課題「リファクタリングをいつ行うかを決める」の答えにする）。

## 8. 決めたこと（2026-12-21。1・3 はオーナー、2 は実装のとき）

1. 案 A を今行う。案 B は課題に起票する（[backlog.md](backlog.md) 8 節「core のフォルダを役割で分け直す」）。案 C は採らない（5.4 節の理由）。
2. A-4 も含め、案 A の全部を 1 つの PR にした（2 つに分けると、名前を替えた同じファイルを続けて触るので）。
3. いつ行うか（6 節の (1)〜(3)）は、課題「リファクタリングをいつ行うかを決める」でオーナーが決める。

### 8.1 作り

- A-1: web の `calcView.ts` を `inputView.ts` に、`buildCalcView`・`CalcView`・`CalcSlot`・`CalcDeps` を `buildInputView`・`InputView`・`InputSlot`・`InputDeps` に、画面の各所の `calc` を `inputView` に替えた。`enemyForCalc` は `enemyForSim`、テストの `calcShots.test.ts` は `shotCount.test.ts`。ブラウザの保存キー（`nikke-calc.*`）は、替えると利用者の保存データが読めなくなるので替えない。
- A-2: [requirements.md](requirements.md) 3 節の core の行と、`sim/engine.ts` の冒頭に足した。
- A-3: `records/ids.ts` を `src/ids.ts` に移した（import を持たない葉のファイルで、モデルと道具の両方が読む）。ESLint の `no-restricted-imports` で、テストを除く `records/` 以外の `src/` から `records/` を読めないようにした。
- A-4: `buildEffects.ts` に `buildOverridesOf` を足し、web の `buildLayer` と CLI の `withBuild` が呼ぶ。効果層は呼び手が先に解いて渡せる（web は注記を読み、CLI は 1 行で出すため）。エラーの扱いは呼び手のまま。

## 経過

- 2026-12-21: 起案（main の 7f33477c で調べた）。
- 2026-12-21: 案 A を実装した（8.1 節）。
