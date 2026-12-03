# 設計書: 分岐の多い関数が PR で増えたら `pr:prep` が知らせる

- 何のための文書か: ブランチで変えた関数の分岐の多さ（循環的複雑度）が目安を超えたとき、`pr:prep` が知らせる検査の案・論点・決定と理由・経過を書く
- 状態: 完了（4.1 節の決定）
- 関連: [design-complexity-candidates.md](design-complexity-candidates.md)（分岐の多い関数の作り替え。4 節が作り替えないとした型）、[design-workflow-simplification-10.md](design-workflow-simplification-10.md) 1 節・[-11](design-workflow-simplification-11.md) 2 節（`pr:prep` の知らせるだけの検査）、[design-workflow-simplification-17.md](design-workflow-simplification-17.md) 10 節（`code:survey`）
- 作成日: 2026-12-03
- 調べた時点: origin/main の b7774fd。使い捨てのスクリプト（コミットしない）で、main の first-parent の commit ごとに、変えた .ts・.tsx（テストを除く）の関数を前後で数えた

## 1. 背景と目的

- 2026-11-22 に分岐の多い関数を作り替えた（[design-complexity-candidates.md](design-complexity-candidates.md) 案 A・B・C・G）。その次の日、#1395（最適編成計算を速くする）で `frame/firstPass/frameEvents.ts` の `collectFrameEvents` が 47 → 55 に増えた。いまは、増えたことに PR の中で気づく仕組みが無い。
- 分岐の多さは `npm run code:survey -- --only branch` で測れる（`tools/code/survey-lib.ts` の `functionComplexities`。ESLint の complexity の classic と同じ数え方）。ただし人が回したときにしか見ない。
- 目的: 分岐の多い関数が PR で増えたことを、その PR を出す人が気づき、扱い（分ける・課題にする・そのままにする）を PR の本文に残すようにする。オーナーへの確認は増やさない。

## 2. いまの数

- いま 40 を超える関数は 21 個（上位は `findTarget` 71・`findCore` 67・`validatePredictions` 59・`collectFrameEvents` 55・`validateMinimalFields` 55）。30 を超えるのは 43 個、20 を超えるのは 115 個。
- 作り替えの後（2026-11-23〜12-03）の 82 本の PR に当てはめた結果（関数は、ファイルと名前と、同じ名前の中の順で対応を取った）:

<!-- prettier-ignore -->
| 目安 | 条件 | 知らせの出る関数（PR） | 中身 |
| --- | --- | --- | --- |
| 40 | 新しく超えた・超えていて 1 でも増えた | 12（9） | パーサ（`parsePassiveEffect` 48→54 が 3 本・`parseTimedTarget` 40→43 が 2 本・`parseTimedDuration` 40→41・`parseWeaponChangeEffect` 42→46）・検査（`setupErrors` 40→41・`buildTeamInput` 43→44）・`resolveWeaponChange` 44→46・`burstDamage.ts` の欄の写し 51→53・`collectFrameEvents` 47→55 |
| 40 | 新しく超えた・超えていて 5 以上増えた | 4（4） | `parseTimedTarget` 40→41・`parseTimedDuration` 40→41・`setupErrors` 40→41・`collectFrameEvents` 47→55 |
| 30 | 新しく超えた・超えていて 1 でも増えた | 21 | 上に加えて 30 台のパーサ・対象の判定 |

- 1 でも増えたら知らせる形では、知らせの多くがスキルの語彙を足す PR のパーサの +1〜+3 になる。これは [design-complexity-candidates.md](design-complexity-candidates.md) 4 節が「欄の検査や語彙ごとの分岐が並ぶ形で、分けても読む量は減らない」として作り替えないと決めた型で、毎回「そのまま」と書くだけになる。

## 3. 案

### 3.1 何を数えるか

- ブランチで変えた（足した・変えた・名前を変えた）`packages/`・`apps/`・`tools/` の .ts・.tsx（.d.ts を除く）を、マージの基点（`git merge-base origin/main HEAD`。`pr:prep` のリベースの後は origin/main と同じ）とブランチの HEAD の両方で `functionComplexities` で数える。数え方は `code:survey` と同じなので、知らせの数は `code:survey` の表と一致する。
- テストのファイル（`.test.ts`・`.test.tsx`・`__tests__/` の下。`survey-lib.ts` の `isTestFile`）は見ない（論点 3）。

### 3.2 関数の対応の取り方

- 関数は「ファイル・名前・同じファイルで同じ名前の関数の中の順（0 から）」で対応を取る。名前は `code:survey` の名前（メソッドはクラスの名前を前に付ける・名前の無い関数は代入先や「`<呼ぶ先>(…) の引数`」）。同じ名前の無名の関数（`entry.effects.forEach(…) の引数` が 2 つなど）は、順で分ける。
- ファイルの名前を変えたとき（git の名前の変更の検出）は、基点の古いパスの関数と比べる。
- 関数の名前を変えたとき・ファイルの間を移したときは、基点に対応が無いので「新しい関数」として扱う。目安を超えていれば知らせる（基点に同じ数の関数が別の名前であっても、追わない）。追うと名前の似た関数を取り違えるおそれがあり、名前を変える PR は少なく、知らせが出ても扱いを 1 行書けば済むため。
- 同じ名前の関数の間に、同じ名前の関数を足すと順がずれて取り違える。無名の関数の写しに限られ、知らせが余分に出るか出ないかの違いで済むので、許す。

### 3.3 いつ知らせるか（論点 1）

- 案 a: 目安を新しく超えた関数（基点で目安以下か、基点に無い）と、基点で超えていて 1 でも増えた関数。
- 案 b: 目安を新しく超えた関数と、基点で超えていて **5 以上**増えた関数。超えたまま少しずつ増えるものは、定期の見直し（`code:survey`）で拾う。

### 3.4 目安の値（論点 2）

- 40。理由: 作り替えの候補を選んだとき（[design-complexity-candidates.md](design-complexity-candidates.md) 2.1 節）に「40 を超えるもの」を候補の表にした線で、そこから選んで作り替えた関数（`stepShooters` の枠ごとの手順 93 → 11）は 40 を大きく下回った。いま超えるのは 21 個で、2 節の表のとおり 30 にすると知らせが倍近くになる。ESLint の complexity の既定値（20）は 115 個が超えるので、知らせが常に出て効かない。

### 3.5 止めるか知らせるか（論点 4）

- 知らせるだけ（`pr:prep` は止めない。文書の大きさ・手引きの項目の長さの知らせと同じ）。止めると、計算の機構を変える PR（#1395 のような速さの直し・語彙の追加）が、作り替えを済ませるまで出せなくなる。作り替えは別の PR に分けた方が、結果の一致の確かめ（[design-split-first-pass.md](design-split-first-pass.md) 6 節）を単独でできる。

### 3.6 知らせの後にすること（論点 5）

- `pr:prep` は見直し（AGENTS.md「コミット手順」の 1・2）の後に回すので、知らせが出た PR の中で関数を分けると、見直しをやり直すことになる。そこで、その PR では分けず、次のどれかを PR の本文に 1 行で書く（オーナーには確かめない。PR の後の報告に載る）:
  - そのままにする: 欄の検査や語彙ごとの分岐が並ぶ型（[design-complexity-candidates.md](design-complexity-candidates.md) 4 節）なら、そう書く。
  - 課題にする: 手順が絡み合って読みにくくなった（増えた分が 1 つの関数の中の別の流れになっている）なら、`records/backlog/` に起票して同じ PR に入れる（起票の後に `pr:prep` をもう一度回す）。
- この決まりは AGENTS.md「コミット手順」の PR を出す手順の 1 に 1 文で足す。

## 4. 論点（オーナーの判断）

<!-- prettier-ignore -->
| # | 論点 | 案 | 推奨 |
| --- | --- | --- | --- |
| 1 | いつ知らせるか | a: 超えていて 1 でも増えたら・b: 超えていて 5 以上増えたら（新しく超えたときはどちらも知らせる） | **推奨: 案 b**。作り替えの後の 82 本で、a は 9 本の PR に知らせが出て、多くが作り替えないと決めた型のパーサの +1〜+3（2 節）。b は 4 本で、#1395 の `collectFrameEvents` を拾う。少しずつ増えるものは定期の見直しで拾える |
| 2 | 目安の値 | 30・40・50 | **推奨: 40**（3.4 節） |
| 3 | テストのファイルを見るか | 見る・見ない | **推奨: 見ない**。テストの本体（vitest の枠に渡す関数）は元から数えず、残るのは組み立ての補助で、分岐が増えても計算の読みやすさに効かない |
| 4 | 止めるか知らせるか | 止める・知らせるだけ | **推奨: 知らせるだけ**（3.5 節） |
| 5 | 知らせの後にすること | その PR で分ける・PR の本文に扱いを 1 行（そのまま か 起票） | **推奨: PR の本文に 1 行**（3.6 節）。見直しのやり直しとオーナーへの確認を増やさない |

### 4.1 決めたこと（2026-12-03、オーナー）

- 論点 1〜5: 推奨のとおり（案 b・目安 40・テストのファイルを見ない・知らせるだけ・PR の本文に 1 行）。

## 5. 採らない案

- **ESLint の complexity ルールを入れる**: ファイル全体の関数を見るので、いま 40 を超える 21 個に例外の注記が要る。増えたかどうかは見られない。
- **見直しの前に知らせる（別のコマンドやフックを足す）**: 手順が 1 つ増える。3.6 節の扱いなら、見直しの後に知っても困らない。

## 6. 実装

- `tools/git/complexity-notice.ts` に、基点と HEAD の関数の一覧から知らせる関数を選ぶ純粋な関数と、git から読んで呼ぶ関数（`branchOversizedDocs` と同じ形）を置く。`pr:prep` の最後の知らせ（文書の大きさ・手引きの項目の長さ）の隣で呼ぶ。`pr-prep-lib.ts` に置かないのは、typescript を読むため（`pr-prep-lib.ts` はフックの `git-rebase.ts` も読み、worktree で `npm ci` の前に回ることがある）。
- テスト（`tools/git/complexity-notice.test.ts`）: 新しく超えた・超えていて増えた（閾値の前後）・減った・名前の変更・ファイルの名前の変更・同じ名前の順・テストのファイルを見ない。

## 7. 経過

- 2026-12-03: 起案した。オーナーが論点 1〜5 を推奨のとおり承認した（4.1 節）。
- 2026-12-03: 実装した（`tools/git/complexity-notice.ts`。AGENTS.md「コミット手順」に知らせの後の扱いを足した）。
