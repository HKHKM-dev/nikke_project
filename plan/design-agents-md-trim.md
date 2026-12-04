# AGENTS.md を毎回守る規則と表だけにする

- 何のための文書か: AGENTS.md はどのセッションも毎回読み込むので、長さがそのまま毎回の読む手間と文脈の消費になる。場面でだけ要る手順を手引きへ移し、毎回守る短い規則と「記録の置き場所」の表だけを残す。決まりの中身は変えない（移す・短く言い換える・重なりを 1 か所にするだけ）。
- 関連: 見直しの段の設計は [design-review-steps.md](design-review-steps.md)、相互検証の設計は [design-cross-review.md](design-cross-review.md)、手書きの文書の大きさの目安は [design-workflow-simplification-10.md](design-workflow-simplification-10.md) 1 節。
- 状態: 実装（7.1 節）

## 1. いま

origin/main（95ddc4a）の AGENTS.md は 118 行・19,583 バイト。2026-11-01〜12-04 に 22 回変わり、決まりを足すたびに伸びている。節ごとの大きさ:

<!-- prettier-ignore -->
| 節 | バイト | 中身 |
| --- | --- | --- |
| 用語 | 1,173 | 1 パス目・2 パス目・sim・calc・オーナー・利用者 |
| 応答の言語 | 186 | 日本語で書く |
| コミット手順 | 4,392 | ブランチと PR の単位・見直しの段・PR を出す段取り・フックの振る舞い・auto-rebase・マージの後・worktree |
| 併用ルール | 2,392 | 同時に編集しない・ブランチ名と worktree・相互検証の段取り（頼む側・見る側・受け取る側・合意できないとき） |
| 離席と再開 | 364 | drive:sync とクラウドで続ける |
| 事実と記録 | 2,542 | 根拠の規則・最小構成・機構が確定したキャラ・残差を係数で埋めない |
| 文書の書き方 | 3,831 | 型の定義（設計の型の 1 項目が約 1KB）・コメント・参照・進み具合・大きさ・表の書式 |
| コミットしないもの | 511 | scratch・録画・private |
| 記録の置き場所 | 4,138 | 冒頭の決まりと置き場所の表 |

場面でだけ要るもの:

- 「コミット手順」の、PR を出す 3 段の細部（pr:prep の中身・分岐の多い関数の知らせの扱い）・Claude Code のフック（`review-flow.ts`・`sync-after-merge.ts`・`catch-up.ts`）の振る舞い・auto-rebase のコメントを受けたとき・マージの後の揃え方。
- 「併用ルール」の相互検証の段取り（頼まれたときだけ要る）。
- 「文書の書き方」の設計の型の、消してよい記述の列挙（線引きは [design-design-doc-trim.md](design-design-doc-trim.md) 3 節にもある）。

`/simplify`・`/code-review`・フックは Claude Code だけのもので、AGENTS.md「記録の置き場所」の冒頭の決まり（両方が守る短い規則を置く）にも合わない。

AGENTS.md の節を名前で指しているもの:

- 道具: `tools/git/review-flow-lib.ts`（知らせの文が「コミット手順」と、その 1・2 を指す。`review-flow-lib.test.ts` が見直しの線の文を AGENTS.md の中から探す）・`tools/git/pr-prep.ts`（分岐の多い関数の知らせが「コミット手順」を指す。大きさと進み具合の知らせは「文書の書き方」）・`tools/git/pr-prep-lib.ts`（大きさの目安）・`tools/git/auto-rebase-lib.ts`・`tools/git/design-section-refs.ts`・`tools/git/main-checkout.ts`・`packages/core/src/records/minimal.ts`・`packages/core/scripts/records-close.ts`。
- `tools/git/sync-after-merge-lib.ts` の `RULE_PATHS`（取り込んだときに「決まりと道具が変わった」と知らせる対象）。
- 現状の文書: `plan/verification-guide.md`・`plan/cloud-guide.md`・`plan/skills-guide.md`・`plan/captures/guide.md`・`plan/captures/protocol.md`・`plan/requirements.md`・`plan/references.md`（どれも「事実と記録」「コミット手順」「文書の書き方」と表を指し、指す節は残る。「離席と再開」と「用語」を指していた `plan/cloud-guide.md`・`plan/requirements.md` は 7.1 節で直した）。`.gitignore`・`tools/cloud/npm-ci.ts` のコメントも「記録の置き場所」と worktree の `npm ci` を指し、残る。
- Claude Code のメモリ（リポジトリの外）: `pr-workflow`（「コミット手順」と auto-rebase のコメントの扱い）・`verify-review-feedback`・`MEMORY.md`（「併用ルール」の相互検証）・`records-layout`・`bash-pitfalls`。
- 設計書・検証記録は書いた時点の版を指すので直さない。

## 2. 移す先

### 案 A: 新しい手引き `plan/pr-guide.md` を 1 本作り、相互検証もそこに置く（推奨）

- 「PR と相互検証の手引き」（現状の型）。節は 見直し・PR を出す・撮影待ちのブランチ・自動マージを待つ間・マージの後・相互検証。
- AGENTS.md の「コミット手順」と「併用ルール」から 1 行で指す。「記録の置き場所」の表に 1 行足す。
- Antigravity も AGENTS.md の表とリンクから引ける（リポジトリの中の普通の .md）。

### 案 B: 既存の手引きに分けて入れる

- PR の段取りを `plan/cloud-guide.md` へ、相互検証を `plan/verification-guide.md` へ入れる。
- 採らない理由: PR の段取りはデスクトップでも使うので cloud-guide の目的（PC が使えないときの手順）に合わない。相互検証は検証に限らず設計とコードにもかかる。どちらの手引きも大きく（verification-guide は 30KB）、置き場所が散る。

## 3. 残すもの・移すもの（対応表）

「残す」は AGENTS.md に同じ中身で残す（言い回しを詰めたものを含む）。「pr-guide」は案 A の手引きの節。

<!-- prettier-ignore -->
| 今の節 | 決まり | 行き先 |
| --- | --- | --- |
| 冒頭 | 何のツールか | 残す（毎回守る規則と表を置き、場面の手順は手引きに置いてここから指す、と 1 文足す） |
| 用語 | 6 項目 | オーナーと利用者の 2 項目だけ残し、1 パス目・2 パス目・sim・calc は消す（7.1 節の決定 2） |
| 応答の言語 | 日本語で書く | 残す |
| コミット手順 | ブランチで作業し PR で main にマージ | 残す（pr-guide への 1 行を添える） |
| コミット手順 | PR の単位・設計起案や撮影待ちでは出さない | 残す |
| コミット手順 | 設計の承認を実装と同じ PR に | 残す |
| コミット手順 | 撮影待ちの間はトピックブランチを保持 | 残す（PR の単位の項目にまとめる） |
| コミット手順 | catch-up のフックが撮影待ちのブランチをリベースする・衝突したら pr:prep | pr-guide「撮影待ちのブランチ」 |
| コミット手順 | 見直しが要る PR（コードを変えた PR）・要らない PR | 残す |
| コミット手順 | 見直しの 1（観点・構造が変わる PR だけ。100 行の線） | 残す（`review-flow-lib.test.ts` が線の文を探す） |
| コミット手順 | 1 は Claude Code では `/simplify`・フックが止める・Antigravity は自分の道具・絞る理由 | pr-guide「見直し」 |
| コミット手順 | 見直しの 2（バグ・`high` の場所） | 残す（`high` の場所の文は `review-flow-lib.test.ts` が探す。`medium` の既定を文に入れる） |
| コミット手順 | 2 は Claude Code では `/code-review`・medium で呼ぶとフックが止める | pr-guide「見直し」 |
| コミット手順 | 指摘はコードと照らして確かめてから直す | 残す |
| コミット手順 | 直したら `npx vitest related --run` | pr-guide「見直し」 |
| コミット手順 | 見直しから予約まで止めずに進む・見送りの報告・大きい見送りは backlog に起票 | 残す |
| コミット手順 | Claude Code では予約の前に終えるとフックが止める | pr-guide「見直し」 |
| コミット手順 | PR を出す 3 段（pr:prep -- --push・作成・自動マージの予約） | 要点（pr:prep を通して出し、直後にスカッシュの自動マージを予約・生成物は PR に入れない）を残し、細部は pr-guide「PR を出す」 |
| コミット手順 | 分岐の多い関数の知らせの扱い | pr-guide「PR を出す」 |
| コミット手順 | クラウドでは 2・3 を REST | pr-guide「PR を出す」 |
| コミット手順 | auto-rebase が直した・直せないときの手順 | pr-guide「自動マージを待つ間」 |
| コミット手順 | マージの後の main とブランチの揃え方 | pr-guide「マージの後」 |
| コミット手順 | worktree では最初に `npm ci` | 残す |
| 併用ルール | 同じ作業ツリーを同時に編集しない | 残す |
| 併用ルール | ブランチ名・worktree の作成先 | 残す（2 項目を 1 項目にまとめる） |
| 併用ルール | 相互検証はオーナーが頼んだときに行う | 残す |
| 併用ルール | 頼む価値が高いもの（3.2 節） | pr-guide「相互検証」 |
| 併用ルール | 依頼の文面を書く側・見る側の段取り | pr-guide「相互検証」 |
| 併用ルール | 受け取った側: 1 件ずつ照らして確かめる・確かめられない指摘は採らない・確定の結論・凍結・AGENTS.md と食い違う指摘はオーナーに確かめる | 残す（毎回守る安全の規則なので） |
| 併用ルール | 受け取った側: 採る・一部採る・採らないと理由・判断の置き場所と書き方・指摘の本文を入れない | pr-guide「相互検証」 |
| 併用ルール | 1 往復で合意できなければオーナーに上げる | pr-guide「相互検証」 |
| 離席と再開 | drive:sync・クラウドで続ける | 消す（7.1 節の決定 1） |
| 事実と記録 | 全項目 | 残す（そのまま） |
| 文書の書き方 | 型で決まる・現状・記録・凍結 | 残す（そのまま） |
| 文書の書き方 | 設計の型 | 残す。消してよい記述の列挙は design-design-doc-trim.md 3 節を指す。3 節に無い「採った指摘の判断は、要点を決定と理由に入れたら消してよく、採らなかった指摘と理由は残す」は AGENTS.md に残す。参照の切れを見るテストの名前は落とす（テストの知らせが自分で示す） |
| 文書の書き方 | 生成の型 | 残す（PR に入れない・pr:prep と CI が作り直す・分ける・records:minimal。「上のコミット手順」への案内と、「入口（目次と件数）」・records:minimal の働きの括弧書き（説明）は落とす） |
| 文書の書き方 | コードのコメント | 残す（「足した段・前の形・もう無いものとの比べは書かない」は現状の型の定義と design-code-comments.md 3 節に重なるので落とす） |
| 文書の書き方 | 記録は書いた時点の版を指す・見出しを残さない・ID とパスは変えない | 残す（「git で引ける」を落とす） |
| 文書の書き方 | 進み具合は設計書の経過にだけ | 残す（pr:prep が止める対象の括弧書きは、道具の知らせが示すので落とす） |
| 文書の書き方 | 大きさの目安 | 残す（AGENTS.md の目安を足す。5 節） |
| 文書の書き方 | 表の書式・冒頭に書くもの | 残す（そのまま） |
| コミットしないもの | scratch・録画・private | 残す（scratch と private を 1 項目に） |
| 記録の置き場所 | 冒頭の決まりと表 | 残す（表に pr-guide の行を足す） |

「離席と再開」と用語の 4 項目（7.1 節）のほかに落ちた決まりは無い。「落とす」と書いたものは、ほかの所に同じ中身がある説明か案内で、決まりではない。

## 4. 大きさ

- 整理した後の AGENTS.md は 約 14.4KB（今の 73%）。`plan/pr-guide.md` は 約 5.5KB。
- 依頼の目安（今の半分、約 10KB）には届かない。残りの大部分は「記録の置き場所」（約 4.3KB）・「文書の書き方」（約 3.1KB）・「事実と記録」（約 2.5KB）・「コミット手順」（約 2.1KB）で、どれも毎回守る規則か、毎回引く表。これ以上縮めるには中身を変えるか、根拠の規則を手引きへ移すことになるので、この変更ではしない（6 節）。

## 5. 伸びたら知らせる仕組み

### 案 i: `pr:prep` の大きさの検査に、AGENTS.md だけ 16KB の目安を置く（推奨）

- `tools/git/pr-prep-lib.ts` の `oversizedDocs` で、AGENTS.md の目安を 16,000 バイトにする（今の 50KB の目安のままだと、2.5 倍に伸びるまで知らせない）。整理した後の 14.4KB から 1.6KB ほどの余り。超えたら、足す決まりを手引きへ移すか、ほかを縮めるかを、その PR で決める。
- AGENTS.md「文書の書き方」の大きさの項目に、AGENTS.md の目安を書く（全文の案には 16KB で入れてある。案 ii なら消す）。
- `tools/git/` を変えるので、見直しは `/code-review high`。

### 案 ii: 目安を置かない

- 決まりを足す PR の見直しに任せる。採らない理由: 2026-11-01〜12-04 に 22 回変わって伸びてきたので、見直しだけでは止まらなかった。

## 6. 別の論点（この変更ではしない）

- 「事実と記録」の「機構が確定したキャラ」の定義と多人数の編成の扱い（約 700 バイト）は、検証の時だけ読むので `plan/verification-guide.md` へ移せる。ただ、根拠の規則そのものなので、AGENTS.md「事実と記録」と食い違うものはオーナーに確かめる決まりの元でもあり、移すかはオーナーが決める。

## 7. 判断してほしいこと

1. 移す先: 推奨: 案 A（`plan/pr-guide.md` を 1 本作る）。
2. 伸びたら知らせる仕組み: 推奨: 案 i（AGENTS.md だけ 16KB の目安）。
3. 承認の前に、Antigravity に相互検証を頼むか（全員が読む決まりの文書なので）。

## 7.1 決定

1. （2026-12-04、オーナー）「離席と再開」の節は要らないので消す。`plan/cloud-guide.md` の同じ名前の節（AGENTS.md を指す 1 行と、PC が突然止まったときの 1 行）も消す。
2. （2026-12-04、オーナー）用語はオーナーと利用者の 2 項目だけ残し、1 パス目・2 パス目・sim・calc は消す。`plan/requirements.md` の「用語は AGENTS.md」の案内も消す。
3. （2026-12-04、オーナー）移す先は案 A（`plan/pr-guide.md` を 1 本作る）。理由は 2 節。
4. （2026-12-04、オーナー）伸びたら知らせる仕組みは案 i（`pr:prep` の大きさの検査で、AGENTS.md だけ 16KB の目安）。理由は 5 節。
5. （2026-12-04、オーナー）`plan/captures/storage.md`「バックアップ」の離席の前に `npm run drive:sync` を回す行も消す（決定 1 の残り）。同じ中身の、取り込みの手順の 4 と `tools/drive/sync.ts` の冒頭のコメントの「離席の前」も消す。

## 8. 道具と文書の変更

- `AGENTS.md`・`plan/pr-guide.md`（新規）・`plan/cloud-guide.md`・`plan/requirements.md`（7.1 節）。
- `plan/verification-guide.md` の PR を出す行と `packages/core/scripts/records-close.ts` の残りの知らせは、指す先を `plan/pr-guide.md`「PR を出す」にする。
- `tools/git/sync-after-merge-lib.ts` の `RULE_PATHS` に `plan/pr-guide.md` を足す。
- `tools/git/pr-prep.ts` の分岐の多い関数の知らせの指す先を `plan/pr-guide.md`「PR を出す」にする。
- 案 i なら `tools/git/pr-prep-lib.ts` の `oversizedDocs` とその上のコメント（目安の一覧）とテスト。
- `review-flow-lib.ts` の知らせが指す「コミット手順」の 1・2 と、止めずに進む決まりは AGENTS.md に残るので直さない。
- メモリ（リポジトリの外）: `pr-workflow` の auto-rebase の指す先を pr-guide にし、`verify-review-feedback` と索引の指す先を「併用ルール」と pr-guide「相互検証」にする。

## 9. レビュー（2026-12-04、Antigravity）

基準は origin/main（8c4374d）、対象は claude/agents-md-trim（be14d98）。決まりの抜け・線引き・参照の切れは無いとの見立てで、指摘は 6 件。

1. 4 節の節ごとの大きさが 7.1 節の前のまま。
   - 確かめたこと: 4 節の内訳が用語 1.2KB などの古い値だった。
   - 判断: 採る。反映先: 4 節。
2. 1 節の参照の一覧と 8 節の変更の一覧が 7.1 節とずれ、指している文書の一部が抜けている。
   - 確かめたこと: 1 節が「離席と再開」「用語」を指す文書を残る側に数え、`plan/references.md`・`.gitignore`・`tools/cloud/npm-ci.ts` が抜けていた。8 節に `plan/cloud-guide.md`・`plan/requirements.md` が無かった。
   - 判断: 採る。反映先: 1 節・8 節。
3. 対応表などの誤記と書き漏らし（冒頭の 1 文の向き・生成の型で落とした括弧書き・決定の書き方の揺れ・変わった回数）。
   - 確かめたこと: どれもそのとおり。変わった回数は GitHub の commits の API で 2026-11-01〜12-04 に 22 回。
   - 判断: 採る。反映先: 1 節・3 節・5 節。
4. pr-guide「撮影待ちのブランチ」へ AGENTS.md から引けない。
   - 確かめたこと: AGENTS.md の撮影待ちの項目にも、表の pr-guide の行にも無かった。
   - 判断: 採る。反映先: AGENTS.md「コミット手順」の撮影待ちの項目と、表の pr-guide の行。
5. 「見直し」「相互検証」の指す先にパスが無い。マージの後の揃え方を AGENTS.md の PR の項目から引けない（Antigravity にはフックが無い）。
   - 確かめたこと: 2 か所とも「pr-guide」の略称だけだった。マージの後は冒頭の項目にしか書いていなかった。
   - 判断: 採る。2 か所をリンクにし、PR の項目にマージの後に揃えることと pr-guide「マージの後」を足した（元の AGENTS.md にあった決まりの要点なので、中身は増えない）。反映先: AGENTS.md「コミット手順」「併用ルール」。
6. 案 i の `pr-prep-lib.ts` の目安のコメントと、PR を出す手順を「コミット手順」経由で指す 2 か所。
   - 確かめたこと: `plan/verification-guide.md` と `packages/core/scripts/records-close.ts` が「コミット手順」で PR を出すと指す。切れはしないが、手順は pr-guide に移る。
   - 判断: 採る。反映先: 8 節。

7 節の論点には、案 A と案 i を支持する意見だった（根拠: cloud-guide の目的との不一致・verification-guide の大きさ・`isAppendMergeable` と `RULE_PATHS` にそのまま当てはまる・22 回の変更・`oversizedDocs` は知らせるだけで止めない）。

## 経過

- 2026-12-04: 起案。
- 2026-12-04: 「離席と再開」の節と、用語の 4 項目を消す形にした（7.1 節）。
- 2026-12-04: Antigravity の相互検証の指摘 6 件を採った（9 節）。
- 2026-12-04: 案 A と案 i で承認（7.1 節）。実装した。
- 2026-12-04: storage.md の離席の前の行も消した（7.1 節の決定 5）。
