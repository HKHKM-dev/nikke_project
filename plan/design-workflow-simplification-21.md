# 繰り返しの業務の簡素化の案・第 21 回（2026-11-29 の定期の見直し）

- 何のための文書か: 検証 1 件ごと・PR ごと・セッションごとに繰り返す手順のうち、要らない手順や重なりを洗い出し、簡素化の案を出す。
- 前の回: [design-workflow-simplification.md](design-workflow-simplification.md)・[-2](design-workflow-simplification-2.md)〜[-20](design-workflow-simplification-20.md)。どれも実施済み。そこで扱ったものは繰り返さない。
- この回で見たもの: 直近の PR 30 本（#1421〜#1450）の commit・変えたファイル・本文と、自動マージの前に止まった回（Actions のコメント）。GitHub の CI の実行の並び。フック（`tools/git/review-flow.ts`・`sync-after-merge.ts`・`catch-up.ts`・`pr-prep.ts`）の止め方。AGENTS.md・[cloud-guide.md](cloud-guide.md)・[verification-guide.md](verification-guide.md) の手順。前の回で採らなかった案（3 節の終わり）。
- 調べ方: origin/main（5d52451）のクラウドの環境で、GitHub の REST と git の履歴を直に数え、検証記録の冒頭と観測値・結論を突き合わせた（使い捨て。コミットしない）。

## 0. 案の一覧

<!-- prettier-ignore -->
| # | 案 | 減るもの | 判断してほしいこと |
| --- | --- | --- | --- |
| 1 | 検証記録の冒頭の「録画」「結論」を、観測値と結論を書く道具が足す | 検証 1 件ごとに冒頭を手で直す 2 か所。「録画」の書き漏れ（V-0800 以降の 106 本のうち 4 本） | 進めてよいか |
| 2 | verification-guide.md 3 節の番号の取り方を、道具がすることを除いて 1 行にする | 古い指し先（AGENTS.md「コミット手順」の 1）と、`records:new` の冒頭・`reserve.ts` と同じことの二重の手入れ | 進めてよいか |

推奨: 1 と 2 を採る。1 はコード（`packages/core/scripts/`・`tools/captures/`）、2 は文書。1 で verification-guide.md の同じ節も触るので、1 本の PR にする。

決定: 推奨のとおり、1 と 2 を行う（オーナーが承認）。

## 1. 検証記録の冒頭の「録画」「結論」

**いま**

- 検証記録の冒頭の「録画」と「結論」は、人（エージェント）が手で書く（[verification-guide.md](verification-guide.md) 3 節「読み直しなら、冒頭の「録画」に録画を挙げる」・9 節「冒頭の「結論」に ID を足し」、[records/verifications/README.md](../records/verifications/README.md) のひな形）。`records:new verification` のひな形は、どちらの行も出さない。
- どちらも、道具がもう知っている。
  - 「録画」: 観測値を書く道具（`records:read --write --source V-NNNN` と `records:new observation --from V-NNNN`。どちらも `tools/captures/records-io.ts` の `writeObservations` で書く）が、観測値の `source` に検証記録の ID を、`recording`（`recordings`）に録画を書く。
  - 「結論」: `records:new claim --from V-NNNN`（`--update` も）が、その検証記録を根拠に結論を作る。
- 書き漏れ:
  - 「結論」: 確定の結論がどの完了の検証記録にも挙がっていないと、`records:check` が止める（`verifications.ts` の `unlistedConfirmedClaims`）。C-1500 以降の 134 件で、挙がっていないのは棄却の 1 件だけ。止まってから直すので漏れは残らないが、検証ごとに手で足している。
  - 「録画」: 確かめる検査が無い。V-0800 以降の 106 本のうち 4 本（V-0853・V-0860・V-0879・V-0902）で、`source` がその記録の観測値の録画が「録画」に無い。V-0902 は直近の #1448。「録画」は [verifications.md](verifications.md)（生成）の各項に出るだけで、ほかの道具は読まない。
  - 逆に、「録画」にあって観測値の無い録画は 5 本ある。読んだが観測値にしなかった読み直しで、正しい書き方。

**案**

- `writeObservations` は、足した観測値の `source` が検証記録の ID なら、その検証記録の「録画」に、まだ無い録画（`recording` と `recordings`）を足す。行が無ければ作る。
- `records:new claim` は、作った結論（`--update` なら書き直した結論）の ID を、`--from` の検証記録の「結論」に、まだ無ければ足す。行が無ければ作る。`--dry-run` では書かない。状態が `保留`・`打ち切り` の記録には足さない（`records:check` が、保留の記録の「結論」と、打ち切りの記録の「結論」の範囲外でない結論を止めるので）。知らせだけ出す。
- 足した行は、ほかの作業中の変更と同じく作業ツリーに残す（番号を押さえる commit には入れない。`reserve.ts` は作ったファイルだけを commit する）。
- 冒頭の行の書き方は、いまの形（バッククォートで囲んだ ID を「、」で区切る）。いまある範囲（`1417`〜`1419`）は崩さず、足す ID を後ろに並べる。行が無いときは、ひな形の順（「録画」「結論」「状態」）に合わせ、「状態」の前に置く。
- verification-guide.md 3 節の「読み直しなら、冒頭の「録画」に録画を挙げる」は、「観測値を書かずに読んだ録画は、冒頭の「録画」に手で挙げる」にする（観測値を書けば道具が足すので）。9 節の「冒頭の「結論」に ID を足し」は消す。README のひな形の注記にも 1 行足す。
- 4 本の書き漏れ（V-0853・V-0860・V-0879・V-0902）は、同じ PR で「録画」に足す。閉じた記録にも録画は書き足してよい（[design-investigation-review.md](design-investigation-review.md) 4.2 節）。

**論点**

- 道具が検証記録の .md を書き換えるのは、`records:close --mark`（状態の行）・`records:check`（予測との比べの表）に続く 3 つ目になる。どれも冒頭か、決まった印の中だけを書く。
- 「録画」を検査で止める形（観測値の録画が「録画」に無ければ `records:check` が落ちる）も考えられる。ただ、それでは手で書く手間は減らない。道具が足せば漏れも起きないので、検査は足さない。

**推奨**: 採る。

## 2. verification-guide.md 3 節の番号の取り方

**いま**

- 3 節の 2・3 番目の項目は、次のことを書いている。
  - 番号を取ったらすぐ push する理由。`records:new` が作ったファイルだけを commit して push すること。`--no-push` の扱い。V-/C- の番号を手で書かないこと。
  - 番号がほかのブランチと重なったら、「AGENTS.md「コミット手順」の 1 のとおり」`records:renumber` で振り直し、すぐ commit して push する。
- 2 つ目の項目の指し先は、もう無い。第 20 回の 2 節で、AGENTS.md「コミット手順」の `pr:prep` の項から振り直しの手順を除いた。いまは次の道具がする。
  - 自動マージを待つ PR の重なりは、Actions（`auto-rebase.yml`）が振り直す（#1433 で C-1610 → C-1618）。
  - PR の前の重なりは、`pr:prep` が止めて、`records:renumber` のコマンドを出す（`pr-prep.ts` の冒頭の 2）。
- push の理由と `--no-push` は、`records-new.ts` の冒頭と `reserve.ts` の冒頭にもある。

**案**

- 2 つの項目を、次の 1 項目にする。「V-/C- の番号は `records:new` で取り、手で書かない（道具が作ったファイルを commit して push し、ほかのブランチから見えるようにする。`--no-push` は並行のセッションが無いときだけ）。ほかのブランチとの重なりは、`pr:prep` が止めて振り直しのコマンドを出し、自動マージを待つ PR では Actions が振り直す。」

**推奨**: 採る。

## 3. 見たが案にしなかったもの

- **編成のテストとデータだけを変えた PR のバグの見直し**: 直近の 30 本のうち、コードの変更が状態の目録（`skills/states.ts`）・遅れの表（`burst/landing.ts`）の行とテストだけのものが 8 本ある（#1421〜#1423・#1427・#1433〜#1435・#1439）。この見直しで、テストの比べ方（#1427・#1434・#1439）、スキル定義の notes と遅れの表の注記（#1434・#1435）が直っている。見直しが効いているので、外す案にしない。
- **`records:residual -- --all --base origin/main` を `pr:prep` で回す**: コード・データを変えた PR で回す決まり（[verification-guide.md](verification-guide.md) 7 節）。直近の PR の本文に結果を書いたのは 9 本。このクラウドの環境で 54 秒かかった。`pr:prep` で回すと、止まって回し直すたびに延びる。手で回す 1 回より重くなるので、案にしない。
- **main の CI が 2 回回る**: マージの後の CI（約 6 分）が「生成物を作り直す（CI）」の commit を push し、その commit でも CI（約 4〜5 分）と Pages が回る。2 回目は、Pages が配る commit の確認に使っている（`pages.yml` の冒頭）。マージの後の片付けは裏で待つ（`sync-after-merge.ts` の `--wait-merge`）ので、エージェントの手間にはならない。
- **main で消した道具を、自動マージを待つブランチが使っていた**: 第 20 回で `describeEveryShotInOneGroup` を消した後、並行の 3 本（#1433・#1435・#1439）が直しの commit を足し、#1435 は Actions が直せずに `pr:prep` で直した。広く使う道具を消すのはまれなので、案にしない。
- **相互検証の決まりを AGENTS.md の外に出す**: AGENTS.md は 18.6KB で、第 20 回の後の 16.5KB から、相互検証の決まり（#1443）で約 2.1KB 伸びた。相互検証はオーナーが頼んだときだけ行う。ただ、置き場所は前日に決めた（[design-cross-review.md](design-cross-review.md) 4 節の 4。両エージェントが毎回読む所に置き、読み落としを防ぐ）。状況が変わっていないので、案にしない。
- **デスクトップの worktree の `npm ci` をフックで回す**: AGENTS.md「worktree では最初に `npm ci`」。始めのフック（`tools/cloud/npm-ci.ts`）はクラウドだけで動く。デスクトップでセッションの途中に worktree へ入るときは始めのフックが走らないので、フックでは手当てできない。クラウドからはデスクトップの流れを確かめられないので、案にしない。
- **前の回で、状況が変われば採るとしたもの**: 次の 3 つを確かめた。どれも条件をまだ満たさない。
  - [captures/guide.md](captures/guide.md) は 46.5KB（第 19 回と同じ）。50KB を超えたら分ける。
  - [skill-phrases.md](skill-phrases.md) は 44.7KB（第 20 回は 40.2KB）。伸びが速いので、近く `pr:prep` が知らせる。そのときに決めてある分け方で分ける。
  - Antigravity の併用ルール（第 19 回 4 節）は、使わなくなったら見直す。いまは相互検証で使っている。

## 4. 経過

- 2026-11-29: 起案した。
- 2026-11-29: オーナーが 1 と 2 を承認した。1 本の PR で実装した。冒頭に足す形は `verifications.ts` の `addHeaderIds`、ファイルに書くのは `records-data.ts` の `addToVerificationHeader` で、`records-io.ts` の `writeObservations` と `records:new claim` が呼ぶ。4 本の書き漏れを足した。
