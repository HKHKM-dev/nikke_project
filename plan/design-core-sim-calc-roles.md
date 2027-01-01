# 設計書: core・sim・calc の役割の整理

- 何のための文書か: いまのコードで「core」「sim」「calc」と呼ばれているものの役割と依存の向きを調べ、重なり・あいまいな境目・逆向きの依存を洗い出して、境目の案と、いつ・どの単位で行うかの判断の材料を書く
- 対象: `packages/core/src/`（全体）、`apps/web/src/` の計算まわり（`calcView.ts`・`compute.ts`・Worker まわり）、`packages/core/scripts/sim-run.ts`。計算の中身と結果は変えない
- 状態: 完了（案 A は 8 節、案 B は 9 節）
- 関連: [design-unify-sim-calc.md](design-unify-sim-calc.md)（calc のモデルを消して sim に一本化した決定）、[design-split-first-pass.md](design-split-first-pass.md)（1 パス目の分割。6 節の確かめ方をこの文書の段でも使う）、[design-split-skill-holders.md](design-split-skill-holders.md)（衝突を減らすための分割を見送った判断）、[design-complexity-candidates.md](design-complexity-candidates.md)、[requirements.md](requirements.md)「構成」。コードの整理の時期の決まりは [pr-guide.md](pr-guide.md)「コードの整理をいつ行うか」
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
  - web の `apps/web/src/team.ts` の `enemyForCalc`（敵の入力を作る。`calcView.ts` が使う）。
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
  - 案 A: 触るのは web の入力の層・`sim-run.ts`・`skills/parse/common.ts`・ESLint の設定・テスト 1 件。検証の作業が直す所（`frame/`・`skills/` の本体、スキル定義のデータ）とはほとんど重ならない。いつ行ってもよい。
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

## 9. 案 B をどう行うか（2027-01-01）

オーナーが「コードの大きな整理は 1 月 3 日までに行う」と決めた。これを案 B のことと読み、main の 81ff85c57（と、#1838 がマージされた後の main）で調べ直した。計算の中身と結果は変えない。

### 9.1 調べ直して変わったこと

- **移すだけで、ほぼ分かれる**。2.4 節は「ファイルの中身を割らないと分かれない」と書いた。型だけの import を除いて数え直すと、9.2 節の形に移した後、定義と入力の側から計算の側を読む import は 2 本しか残らない（`team.ts` → `damage.ts`、`skills/resolve.ts` → `burst/landing.ts`）。型だけの import は、ほかに 12 本残る。
- `resolve`・`states`・`targets`・`composition` は、定義を読み解く側（`skills/`）に置いたままでよい。計算の側を値で読むのは、上の `resolve.ts` の 1 本だけ。
- 逆に、計算の側に移す `burstDamage.ts` の 6 割（約 700 行）は、定義を Lv の値に直す仕事で、計算の側を 1 つも読まない。
- `packages/core/src/` を触る開いている PR は無い（9.5 節）。

### 9.2 移した後の形

```
packages/core/src/
  （直下）   入力の型と検証・データの読み込み・育成・表
  skills/    スキル定義の語彙・読み込み・解決・対応状況（計算は持たない）
  sim/       計算のすべて
    engine.ts・teamResult.ts         入口と 2 パス目（いまのまま）
    damage.ts・hitValue.ts・cadence.ts   1 発の式と発射の間隔（直下から）
    frame/                           1 パス目のフレームループ（frame/ を丸ごと）
    burst/                           バースト（burst/ を丸ごと）
    effects/                         効果の発火・件の一覧・区間・倍率ダメージ・集計（skills/ から）
  records/   検証の道具（いまのまま）
```

- `sim/effects/` に移すもの: `holders.ts` と `holders/`・`timeline`・`triggers`・`stacks`・`chance`・`cycles`・`heals`・`liveItems`・`spanMemo`・`ranking`・`burstDamage`・`buffs`・`summaries`。
- テストは、移すファイルと同じ名前のものと、`frame/`・`burst/` の下のものだけを一緒に移す。キャラや編成のテストは動かさない。
- ファイルの名前と、`index.ts` から出す名前は変えない。画面の側のコードは変わらない。

### 9.3 段

どの段も計算の中身と結果を変えない。1 段 1 PR。B-4 はファイルごとに PR を分ける。

<!-- prettier-ignore -->
| 段 | すること | 大きさ |
| --- | --- | --- |
| B-1 | 移すだけ。import と、注記・現状の文書のパスを直す | 89 ファイルを移し、ほかに約 400 ファイルの import か注記を直す |
| B-2 | 値の逆向き 2 本を切り、ESLint で守る | 約 50 ファイルの見込み |
| B-3 | 型の逆向きも無くし、ESLint の例外を外す | 約 30 ファイルの見込み（テストの import は変えない） |
| B-4 | 2 つ以上の役が同居するファイルを、役で割る | 大きいファイル 6 つ |

**B-1**

- スクリプトは、import のほかに、モックの対象（`vi.mock`）、`import.meta.url` から数える相対パス（`frame/`・`burst/` のテスト 4 ファイルが `data/` を読む）、注記とテストの題名のパスも直す。
- 直す現状の文書: [requirements.md](requirements.md) の構成・[pr-guide.md](pr-guide.md)・[skills-guide.md](skills-guide.md)・[verification-guide.md](verification-guide.md)・[captures/guide/screen-burst.md](captures/guide/screen-burst.md) と、`records/backlog/` の 4 件。文書のパスの誤りはテストで見つからないので、古いパスが残っていないかを語の検索で見る。

**B-2**

- `team.ts` から、結果の型（`TeamResult` など）と、計算の入力に直す `toTimelineSlots` を `sim/` に移す。入力の型と検証、`treasureOf`・`skillSupportOf` は `team.ts` に残す。
- `burst/landing.ts` から、キャラごとのバーストの遅れの表（`MEASURED_BURST_DELAYS`）・それを引く関数・型（`BurstDelays`・`MeasuredBurstDelayRow`・`BurstDelayOverride`）を、直下の `burstDelays.ts` に移す。実測値の表で、キャラのデータの型（`types.ts`）も読むので、`skills/` ではなく直下に置く。遅れを発動に当てる `withBurstDelays`・`burstDelaysFieldOf` と、`isSplit` は `sim/burst/landing.ts` に残す。
- スキル定義の注記（`data/skills/`）のうち、遅れの表を指す `burst/landing.ts` は、B-1 では直さず、この段で `burstDelays.ts` に直す（2 度直さないため）。
- ESLint で、`sim/` の外（`index.ts`・`records/`・テストを除く）から `sim/` の値を読めないようにする。
  - いまの `records/` の制約と同じ規則（`no-restricted-imports`）の 1 つの設定に並べる。別の設定に分けると、後の方が前の方を消す。型は `allowTypeImports` で許す。
  - この規則が見ない `import('…')`（式と、型の位置）は `no-restricted-syntax` で止める。`index.ts` を経由する読み方も止める。
  - わざと違反する import を書いて、値・型・1 段上・2 段上の書き方でどれも止まることを確かめる。

**B-3**

- 入力の型を、計算の側から入力の側に移す。一緒に要る型も移す。
  - 敵: `EnemyInput`・`EnemyEvent`・`LandingSpan`・`DefenceRounding`・`EnemyDebuffTiming`
  - 枠の条件: `TriggerCondition`・`ConditionMode`
  - 比べる設定: `BurstOrder`（と `BurstStepKey`）・`BurstScheduleModel`・`AttackRounding`・`SustainedDamagePlacement`・`FrameRange`
- 変わった後の武器の型（`ChangedWeapon`）は、それを作る `skills/` の側に移す。
- 元のファイル（`sim/damage.ts` など）は、移した型を再公開する。計算 → 入力の向きなので、向きは崩れない。再公開しないと、テストを含めて約 200 ファイルの import を直すことになり、並行のブランチとぶつかる。
- 型だけの import も ESLint で止める。これで、入力・定義 → 計算 → 検証の道具、の一方向になる。

**B-4**

行数ではなく、役が混ざっているかで割る。割る境目は、宣言どうしの参照を機械で数えて、片向きになる所を選んだ。番号は行う順。

<!-- prettier-ignore -->
| 順 | ファイル（いまの行数） | 割り方 | 守ること |
| --- | --- | --- | --- |
| 1 | `frame/plan.ts`（約 1,370） | 2 パス目の倍率ダメージと持続ダメージのヒット（約 950 行）を `sim/skillHits.ts` に移す。1 パス目の入口は残す | 1 トリガーの値の `slotTriggerDamage`・`slotHitTriggerDamage` は、両方の下の別のファイルに出す（入口・2 パス目・`engine.ts` が読む）。`burstHitBuffs` は `skillHits.ts` に 1 つだけ置き、`engine.ts` も読む。`shotSkillDamageOf` は 1 トリガーの値に畳む関数で、`skillHits.ts` は読まないので、`slotTriggerDamage` と同じファイルに置く |
| 2 | `frame/landing.ts`（約 1,430） | 命中率の表を引く関数（約 320 行）と、画面の注記（約 350 行）を分ける。PR の中で、別のコミットにする | 注記 → 本体 → 表と、注記 → 表の片向き。覚え書きの `MANUAL_PART_CACHE`・`PARTS_WITH_CACHE` は、使う関数と一緒に本体に残す。テストがモックする `hitRateSpanWith` も本体に残す |
| 3 | `sim/engine.ts`（約 900） | 注記（約 90 行）と、出来事の一覧（`traceEvents`。約 90 行）を分ける | `shotParts` は本体の集計と `traceEvents` の両方が値で読むので、両方の下の別のファイルに出す。出さないと import が循環する |
| 4 | `timeline.ts`（約 1,040） | 発火のフレームと窓を作る部分（`replayCache` から `unionItems` まで。約 400 行）と、区間を作る部分を分ける | この境目なら、互いの参照は無い。覚え書きの `replayCache` と、その鍵になる空の配列 `NO_HEALS` は、`eventsOf` と一緒に動かす |
| 5 | `skills/resolve.ts`（約 2,020） | `skills/resolve/` に、`types/`・`parse/` と同じ語彙の分け方で置く。`resolve.ts` は入口として残す | `timed` → 武器の変更は値の呼び出し、逆は型だけ。共通の `resolveTrigger`・`resolveCondition`・`durationSecondsOf`・`skillValue` などは下のファイルに置く。割った先から入口を読み返さない。効果を解く順は変えない |
| 6 | `burstDamage.ts`（約 1,240） | 定義を Lv の値に直す部分（約 700 行）を、`skills/resolve/` の `damage.ts`・`dot.ts`・`gauge.ts` に移す。式は `sim/effects/burstDamage.ts` に残す | 式 → 解決の片向き。ヒットのフレームを決める `damageHitFramesOf`・`perCountFrames`・`effectHitFrames` は計算なので、`sim/effects/` に残す |

- 割らないもの: `skills/catalogDoc.ts`（生成する文書の 1 つの役）、`parse/timed.ts`（1 つの語彙の検査）、`frame/shooter.ts`（1 つの状態機械）、`triggers.ts`（きっかけの判定）。長いが、役は 1 つ。
- 関数の中身は書き換えない。宣言を移し、`export` を付け、import を直すだけにする。覚え書きは複製しない（結果は同じでも計算し直しが増え、結果の比べでは見つからない）。

### 9.4 手元で確かめたこと（B-1）

移す作業は使い捨てのスクリプトにした。main が進んでも、回し直せば数十秒で同じ形になる。main の 81ff85c57 に当てた結果は次のとおり。

- 型の検査・ESLint・整形・テスト（core・道具・web の全部）が通る。期待値は書き換えていない。
- 比べる観測値の全部の入力（重なりを除いて 1,480 組）で、`SimResult` と `TeamResult` が文字列で一致した（`trace: true`）。
- 観測値 5,947 件の予測（丸めない）と判定が、1 件も変わらない。
- 感度（`records:minimal -- --all`）に差分が無い。生成物の差分は、課題の文のパスを直した分だけ。
- 4 編成（[design-unify-sim-calc.md](design-unify-sim-calc.md) 3.1 節。スペック固定）の `npm run sim` の出力が一致した。

B-1 の PR では、その時の main に当て直して、もう一度確かめる。どの段の PR も、次を全部通す。1 つでも変わったら入れない。

<!-- prettier-ignore -->
| 確かめること | B-1〜B-3 | B-4 |
| --- | --- | --- |
| [design-split-first-pass.md](design-split-first-pass.md) 6.1 節（結果の一致）。`trace: true` で比べる | 全部 | 全部 |
| 観測値の予測（丸めない）と判定の差が 0 件と出ること（`records:residual -- --all --base <版> --exact` は、差があっても正常に終わる） | 全部 | 全部 |
| 感度と、仮説の影響（`records/priority/impact.json`）に差分が無い | 全部 | 全部 |
| `index.ts` から出す名前（値と型）の一覧が前と同じ | 全部 | 全部 |
| 本番のビルド（`npm run build`）と `npm run sim`・`char`・`records:hit-form` が通る | 全部 | 全部 |
| 同 6.4 節: 移した宣言の本文が、文字単位で同じ | B-2・B-3 | 全部 |
| 同 6.2 節: エラーの文の一覧と、2 つの誤りがある入力で先に落ちる検査が同じ | — | 1・5・6 |
| 同 6.3 節: 速さ（別のプロセスで測る） | — | 1〜4 |
| `trace: false` の結果と、画面の一括の計算（`simTotalDamage`）が同じ | — | 1・3 |

### 9.5 並行の仕事への影響

- B-1 の前に作ったブランチの変更は、git が移した先に当てる。移す前に作られた #1838 の変更で試すと、計算の変更は移した先に載り、ぶつかったのはパスを書いた注記 1 か所だった。
- B-1 の PR を出してからマージされるまでは、ほかのセッションにコードの PR を待ってもらう。
- **バフと状態の整理**（ブランチ `claude/buff-state-alignment`。案は承認済み。以下「相手」）とは、次の順にする。相手の設計書の 4.4 節と同じ順で、違うのは相手の 1 本目だけ（待ちを減らすため、B-1 を待たずに始まっている）。

<!-- prettier-ignore -->
| 仕事 | 先に main に要るもの |
| --- | --- |
| B-1 | 相手の 1 本目（`buffType` の欄）が先に入れば、その後の main に当て直す。入っていなければ、B-1 を先に入れるかを取りまとめ役と決める |
| B-2 → B-3 | B-1 |
| B-4 の 1（`frame/plan.ts`） | B-1 |
| 相手の 2 本目（計算の中） | 相手の 1 本目、B-4 の 1 |
| 相手の 3 本目（定義の種類） | 相手の 2 本目、B-3 |
| B-4 の 2（`frame/landing.ts`） | B-3。相手の仕事とは並行でよい |
| B-4 の 3（`sim/engine.ts`） | B-3。相手の 4 本目（注記の文）とは同時に進めず、先に入る方を待つ |
| B-4 の 4（`timeline.ts`） | 相手の 2 本目 |
| B-4 の 5（`skills/resolve.ts`）→ 6（`burstDamage.ts`） | 相手の 3 本目 |

- 相手の設計書は、B-4 を前の番号で呼んでいる（前の 2 がいまの 1、3 が 2、4 が 3、6 が 4、5 が 5、1 が 6）。
- 結論・検証記録・設計書に書いてある古いパスは、書いた時点の記録なので直さない。読み替えは 9.2・9.3 節。
- `git blame` は移した所で切れる。`git log --follow`・`git blame -C -C` で辿る。
- 期限（1 月 3 日の終わり）: B-1〜B-3 と B-4 の 1〜3 は間に合う見込み。B-4 の 4〜6 は相手の 2・3 本目の後なので、相手の進み具合による。

### 9.6 決めたこと（2027-01-01、オーナー）

1. 「コードの大きな整理」は案 B のこと。案 B で行う。
2. 手間が大きくても整理する。中身を割る段（B-3・B-4）も入れる。起案した側は、向きの整理（B-2）までで止める案を推奨していた。
3. 実装の前に、案を相互検証に回す。

### 9.7 承認した論点（2027-01-01、オーナー）

相互検証（9.8・9.9 節）の指摘を反映した後、4 つとも推奨のとおりに決めた。

1. 形（9.2 節）と段（9.3 節）。推奨: このとおり。
2. B-4 で割るファイルの選び方と、割らないもの。推奨: このとおり。
3. バフと状態の整理との順番（9.5 節）。推奨: このとおり。
4. リファクタリングの時期の決まり。推奨: 次の 3 つを [pr-guide.md](pr-guide.md) に置いて、課題を閉じる。
   1. 中身を変えない小さい整理（名前・向き・重なり）は、気付いた時に 1 つの PR で行う。
   2. ファイルを移す整理は、コードを触る開いている PR とブランチが無い時に行い、移すだけの段を先に入れる。
   3. どちらも、[design-split-first-pass.md](design-split-first-pass.md) 6.1 節の確かめ方を通す。

### 9.8 レビュー（2027-01-01、agy）

指摘 10 件。依存の数（値 2 本・型 12 本）・移すファイルの数・割らないものの選び方は、問題なしだった。

<!-- prettier-ignore -->
| 指摘 | 確かめたこと | 判断 | 反映先 |
| --- | --- | --- | --- |
| 1 遅れの表と一緒に移す型が書かれていない。置き場所は直下が合う | `types.ts` が `BurstDelayOverride` を読む | 採る | 9.3 節 B-2 |
| 2 `sim/effects/` の説明が中身より狭い | `triggers`・`summaries` など | 採る。名前は変えず、説明を広げた | 9.2 節 |
| 3 テスト 4 件の相対パスと、現状の文書の直し | 前者は手元の B-1 で直っていて、テストも通っている | 採る（明記した） | 9.3 節 B-1 |
| 4 いまの ESLint の規則では、値だけを止められない。設定を分けると前の制約が消える | 入っている版（10.11.0）で試すと、組み込みの規則も `allowTypeImports` を受け付け、値だけを止めた | 一部採る。規則はいまのまま。1 つの設定に並べることと、違反を書いて試すことを足した | 9.3 節 B-2 |
| 5 B-3 の型に抜けがあり、テストを含めると約 200 ファイルになる | 数え直して 198（テストを除くと 21） | 採る。元のファイルから再公開する | 9.3 節 B-3 |
| 6 `sim/engine.ts` は、いまの境目だと import が循環する。効果も小さい | `shotParts` を両側が値で読む | 一部採る。`shotParts` を別のファイルに出す。見送る案は採らない（手間が大きくても整理する、という決定に従う） | 9.3 節 B-4 |
| 7 `burstDamage.ts` は `resolve.ts` の後に、語彙どおりに割る。ヒットのフレームの関数は計算の側に残す | 1 パス目と 2 パス目の両方が、その 3 つの関数を読む | 採る | 9.3 節 B-4、9.5 節 |
| 8 3 つのファイルの境目の書き方が、コードと違う | `resolveTimed` が `resolveWeaponChange` を呼ぶ。`timeline.ts` は書いてある境目で互いの参照が 0 | 採る | 9.3 節 B-4 |
| 9 相手の設計書と順番が食い違う | 相手の 4.4 節 | 採る | 9.5 節 |
| 10 確かめ方に 5 つ抜けがある | `records-minimal.ts` は `impact.json` も書く。ほかも本文のとおり | 採る | 9.4 節 |

### 9.9 レビュー（2027-01-01、codex）

指摘 8 件。

<!-- prettier-ignore -->
| 指摘 | 確かめたこと | 判断 | 反映先 |
| --- | --- | --- | --- |
| 1 `resolve.ts` に値の依存が残る。入口を読み返すと循環する | agy の 8 と同じ | 採る | 9.3 節 B-4 |
| 2 `shotSkillDamageOf`・`burstHitBuffs`・`shotParts` は、両側が使う | `frame/plan.ts` の入口と `sim/engine.ts` が読む | 採る | 9.3 節 B-4 |
| 3 覚え書きは、使う関数と一緒に動かす。注記は表も直に読む | `landingNotes` が `targetRateOf` を呼ぶ | 採る | 9.3 節 B-4 |
| 4 遅れの上書きの型も同時に移す。置き場所は `skills/` にできる | agy の 1 と同じ | 一部採る。置き場所は直下にする（`types.ts` が読むため） | 9.3 節 B-2 |
| 5 ESLint の規則は、型の位置の `import('…')`・動的な import・`index.ts` の経由を通す | 前の 2 つは試して同じ結果。`index.ts` はパスの指定に当たらない | 採る。どれも止める | 9.3 節 B-2 |
| 6 移す対象に import 以外の相対パスを含める。文書の誤りは計算の比べで見つからない | agy の 3 と同じ | 採る | 9.3 節 B-1 |
| 7 相手の設計書と順番をそろえる | agy の 9 と同じ | 採る | 9.5 節 |
| 8 一致の条件を段ごとに書き、B-4 ではエラーと速さも見る。残差の道具は、差があっても正常に終わる | `records-residual.ts` は差を表示するだけ | 採る | 9.4 節 |

## 経過

- 2026-12-21: 起案（main の 7f33477c で調べた）。
- 2026-12-21: 案 A を実装した（8.1 節）。
- 2027-01-01: 案 B を調べ直し、形・段・範囲の案を書いた（9 節）。移すだけの段を手元で確かめた。
- 2027-01-01: オーナーの決定を受けて、中身を割る段（B-3・B-4）を足した。相互検証に回す。
- 2027-01-01: 相互検証（agy・codex）の指摘を反映した（9.8・9.9 節）。割る順を変え、確かめることを段ごとの表にした。
- 2027-01-01: オーナーが 9.7 節の 4 点を承認した。B-1（移すだけの段）を実装し、リファクタリングの時期の決まりを [pr-guide.md](pr-guide.md)「コードの整理をいつ行うか」に置いた。
- 2027-01-01: B-1 を入れた（#1852）。B-4 の 1 で、`frame/plan.ts` を `sim/skillHits.ts`（倍率ダメージと持続ダメージのヒット）と `sim/triggerDamage.ts`（1 トリガーの値）に割った。
- 2027-01-01: B-4 の 1 を入れた（#1853）。B-2 で、結果の型を `sim/teamResultTypes.ts`、`toTimelineSlots` を `sim/timelineSlots.ts`、遅れの表を `burstDelays.ts` に移し、ESLint で入力・定義から計算の値を読めないようにした。
- 2027-01-01: B-2 を入れた（#1854）。B-3 で、入力の型を `inputTypes.ts`、変わった後の武器の型を `skills/changedWeapon.ts` に移し、型の import も ESLint で止めた。入力・定義 → 計算 → 検証の道具、の一方向になった。
- 2027-01-01: B-3 を入れた（#1855）。B-4 の 2 で、`frame/landing.ts` から、的の表を引く関数を `frame/landingRates.ts`、注記を `frame/landingNotes.ts` に分けた。
- 2027-01-01: B-4 の 2 を入れた（#1857）。B-4 の 3 で、`sim/engine.ts` から、注記を `sim/engineNotes.ts`、出来事の列を `sim/traceEvents.ts`、両方が使う `shotParts` を `sim/shotParts.ts` に分けた。
- 2027-01-01: B-4 の 3 を入れた（#1859）。B-4 の 4 で、`timeline.ts` から、トリガーの発火の列と件を作る関数を `sim/effects/triggerFrames.ts` に分けた。
- 2027-01-01: B-4 の 4 を入れた（#1860）。相手の 3 本目（#1861）の後に、B-4 の 5 で、`skills/resolve.ts` を `skills/resolve/` の 12 ファイルに分けた。`resolve.ts` は再公開だけの入口で、読む側の import は変わらない。
- 2027-01-01: B-4 の 5 を入れた（#1863）。B-4 の 6 で、`burstDamage.ts` の Lv の値に直す部分を `skills/resolve/` の `damage.ts`・`dot.ts`・`gauge.ts` に移した。これで案 B の段は全部済み、課題を閉じた。
