# 検証記録

- 1 回の検証（1 つの問いについて、撮って・読んで・比べて・結論を出すまで）を 1 ファイルにする。設計は [design-stage20.md](../../plan/design-stage20.md) 3.2・3.2.1 節。
- ファイル名は `V-NNNN-<短い名前>.md`（短い名前は英小文字・数字・`-`）。番号は通し番号で、抜けは許す。`npm run records:new -- verification --title "<題名>" --name <短い名前> --topic <話題>` が次の空き番号でひな形を作る（[design-records-automation.md](../../plan/design-records-automation.md) 3.1 節）。並行したブランチで同じ番号を使ったときの手順は、設計書 3.6 節（振り直しは `npm run records:renumber -- <古い ID> <新しい ID>`）。
- 冒頭の箇条書きと本文の見出しは、下のひな形のとおりに書く。合わない行は `npm test` で落ちる。「録画」は観測値を書く道具（`records:read --write`・`records:new observation`）が、「結論」は `records:new claim` が足す（観測値を書かずに読んだ録画だけ手で挙げる）。一覧は `npm run records:check` で [plan/verifications.md](../../plan/verifications.md) に生成する。
- 大きさは 30KB を目安にする。超えそうなら問いを分ける。
- 観測値にできる数値は観測値（`records/observations/`）に置き、観測値の `source` にこの記録の ID を書く。本文では ID で指し、同じ数値をほかの文書に書き写さない。
- 検証の流れと、確定にできる条件・予測の扱いは [plan/verification-guide.md](../../plan/verification-guide.md)（2.2 節が正）。予測は任意で、確定の条件ではない（撮る前の順番も問わない）。撮影計画で、その録画で仮説を見分けられるかを確かめるときに書く。数値は予測ファイル（`records/predictions/V-NNNN.json`。`npm run records:predict`。[design-records-automation.md](../../plan/design-records-automation.md) 3.2 節）に置き、「予測」の節には仮説ごとの見え方と見分け方を書いて予測ファイルを指す。使わなければ「予測」は「なし」。予測ファイルがあれば、読んだ後の突き合わせは `npm run records:check` が [plan/verifications.md](../../plan/verifications.md) に出す。2026-10-10 までの記録の見出し「予測（撮る前に書く）」は「予測」として読む。
- 使えなくなった観測値（読み違い・条件の誤り・ゲームの更新）は消さずに `invalid`（理由と日付）を付ける。単位・幅・複数の録画・読み取った日も持てる（設計書 3.4 節）。
- 閉じた（完了・打ち切りの）記録にも、録画・観測値・表・結果を書き足してよい（[design-investigation-review.md](../../plan/design-investigation-review.md) 4.2 節）。書き足して結論の根拠が変わったら、`npm run records:close -- V-NNNN` を回し直す。結論の訂正は、いまどおり古い結論を消さずに棄却にし、新しい結論の「置き換え」に古い ID を書く（AGENTS.md「事実と記録」）。別の問いとして訂正するときは新しい記録を作り、その冒頭の「訂正」に古い記録の ID を書く。
- 完了にする前に `npm run records:close -- V-NNNN [--mark]` で検査する（[plan/verification-guide.md](../../plan/verification-guide.md) 9 節。検査の一覧は `packages/core/scripts/records-close.ts` の冒頭）。通れば `--mark` が状態を完了にし、感度と生成物を作り直し（`records:minimal`）、PR の題名の案を出す。CI と同じ確認は PR の前の `npm run pr:prep` が回す。

## ひな形

```markdown
# V-NNNN: 題名

- 問い: 何を知りたいか（1 文）
- 話題: 結論の話題の語彙のどれか（plan/claims.md の節の名前）
- 日付: YYYY-MM-DD
- Stage: あれば（設計書と節）
- 録画: `NNN`、`NNN`〜`NNN`
- 結論: `C-NNNN`（完了のときだけ。打ち切りでは範囲外の結論だけ）
- 状態: 調査中
- 依存: `V-NNNN`（保留で、別の検証の結果を待つとき）
- 待ち: 撮影・育成などを待つとき、その内容（保留では依存か待ちのどちらかが要る）
- 派生元: `V-NNNN`（別の検証の途中で出た問いのとき）
- 訂正: `V-NNNN`（古い記録を訂正するとき）

## 条件

## 予測

任意（使わなければ「なし」）。仮説ごとに、この録画で何が見えるはずか。この録画で仮説を見分けられるか。外れたときの影響の大きさは分かる範囲で。

## 読み方

## 結果

<!-- records:predictions:start -->

（予測との比べの表は npm run records:check が書き込む）

<!-- records:predictions:end -->

## 分かったこと・分からないこと

## 次に撮るもの
```

使わない項目の行は消す（空のまま残さない）。「結果」の印（`<!-- records:predictions:start -->`〜`end`）は、予測ファイルがあるときに `npm run records:check` が予測との比べの表を書き込む所（表の下に散文を書く）。予測ファイルを使わない記録では消してよい。

## 状態

| 状態       | 冒頭の「結論」                                               | ほかに要るもの                         |
| ---------- | ------------------------------------------------------------ | -------------------------------------- |
| `調査中`   | 書かない                                                     | —                                      |
| `保留`     | 書かない                                                     | 「依存」か「待ち」                     |
| `完了`     | 1 つ以上（新しく作った結論か、裏付けた既存の結論）           | —                                      |
| `打ち切り` | 書かない。モデルで扱わないと決めたときだけ範囲外の結論を書く | 「分かったこと・分からないこと」の本文 |
