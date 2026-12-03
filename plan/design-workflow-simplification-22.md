# 繰り返しの業務の簡素化の案・第 22 回（2026-12-03 の定期の見直し）

- 何のための文書か: 検証 1 件ごと・PR ごと・セッションごとに繰り返す手順のうち、要らない手順や重なりを洗い出し、簡素化の案を出す。
- 前の回: [design-workflow-simplification.md](design-workflow-simplification.md)・[-2](design-workflow-simplification-2.md)〜[-21](design-workflow-simplification-21.md)。どれも実施済み。そこで扱ったものは繰り返さない。
- この回で見たもの: 第 21 回（#1455）の後にマージした PR（#1456〜#1470）の本文・コミット・コメント。フック（`tools/git/review-flow.ts`・`sync-after-merge.ts`・`catch-up.ts`・`pr-prep.ts`）の止め方。相互検証の受け渡し（#1466・#1470、[design-cross-review.md](design-cross-review.md)）。AGENTS.md・[cloud-guide.md](cloud-guide.md)・[verification-guide.md](verification-guide.md) の手順。いまのクラウドのセッションで、`gh` の各コマンドが動くか。前の回で採らなかった案。
- 調べ方: origin/main（4b2bdbd）のクラウドの環境で、GitHub の REST と git の履歴を直に見た（使い捨て。コミットしない）。

## 0. 案の一覧

<!-- prettier-ignore -->
| # | 案 | 減るもの | 判断してほしいこと |
| --- | --- | --- | --- |
| 1 | クラウドの PR の出し方を REST にそろえ、フックが REST の自動マージの予約を数える | クラウドで書いてある手順が動かないこと。自動マージを予約した後に、応答の終わりがフックで 1 回止まること | 進めてよいか |
| 2 | マージの後の片付け（`sync-after-merge.ts`）の `gh pr` を REST にする | クラウドで、マージ済みのブランチを main に揃える処理とマージ待ちが動かないこと | 進めてよいか |
| 3 | マージの後に頼んだ相互検証の扱いを AGENTS.md に書く | 頼むたびに、直しの PR の形と判断の置き場所を決め直すこと | 進めてよいか |

推奨: 1・2・3 を採る。1 と 2 はどちらも `tools/git/` のクラウドへの対応なので、1 本の PR にする（見直しは `/code-review high`）。

決定: 推奨のとおり、1・2・3 を行う（オーナーが承認）。

## 1. クラウドの PR の出し方

**いま**

- いまのクラウドのセッションでは、GitHub の MCP の道具が無く、`gh` は REST（`gh api`）だけが通る。GraphQL を使うコマンド（`gh pr create`・`gh pr merge`・`gh pr view`・`gh pr list`）は 403 で落ちる（このセッションで確かめた）。PR は `gh api repos/{owner}/{repo}/pulls` の POST で作り、自動マージは `gh api -X PUT repos/{owner}/{repo}/pulls/<番号>/ccr/auto_merge -f merge_method=squash` で予約する。
- 書いてある手順は、どれもこの形に合っていない。
  - AGENTS.md「コミット手順」の PR を出す手順の 2・3: `gh pr create`・`gh pr merge --auto --squash`。
  - [cloud-guide.md](cloud-guide.md)「困ったとき」: 「クラウドでは `gh` のトークンが使えない。PR は GitHub の MCP の道具で出す」。
  - Claude のメモリ（`pr-workflow.md`）: 「クラウドは GitHub の MCP（`create_pull_request`・`enable_pr_auto_merge`）で出す」。
- フック `review-flow-lib.ts` の `flowEvent` は、自動マージの予約を、Bash の `gh pr merge --auto` と MCP の `enable_pr_auto_merge` でだけ数える。クラウドで REST で予約すると、見直しを始めた印が消えない。そのため、PR を出し終えて応答を終えようとすると、Stop のフックが 1 回止める（もう一度終えれば通る）。コードから読んだ推測で、止まった回を記録で確かめてはいない。

**案**

- AGENTS.md の手順の 2・3 に「（クラウドでは REST で出す。[cloud-guide.md](cloud-guide.md)「困ったとき」）」を足す。コマンドは cloud-guide.md にだけ書く。
- cloud-guide.md の 1 行を、REST の 2 つのコマンドに書き換える。本文は長いので `-F body=@<ファイル>` で渡すことも書く。
- `flowEvent` は、Bash の `gh api` で `pulls/<番号>/ccr/auto_merge` を PUT したもの（`-X PUT`・`--method PUT`）も予約として数える（DELETE は数えない）。テストを足す。MCP の `enable_pr_auto_merge` の判定と `.claude/settings.json` の matcher は残す（デスクトップの GitHub の MCP が使えるかを、クラウドからは確かめられない）。
- メモリの `pr-workflow.md` の「クラウド」の行を、同じ形に直す（リポジトリの外。メモリはこのセッションの終わりに Drive へ戻る）。

**論点**

- PR を出すのと自動マージの予約を 1 つの道具（例: `npm run pr:open`）にまとめ、デスクトップとクラウドで同じコマンドにする案もある。ただ、REST には自動マージの予約の口が無く（`ccr/` の口はクラウドだけ）、道具の中でデスクトップとクラウドを分けることになる。手順の書き換えとフックの判定の足しで足りるので、道具は作らない。

**推奨**: 採る。

## 2. マージの後の片付けを REST にする

**いま**

- `sync-after-merge.ts` は、PR の状態を `gh pr view`・`gh pr list` で読む。クラウドではどちらも落ちる（読めないときは何もしない作り）。そのため、クラウドでは次の処理が動かない。
  - 2（いまのブランチの PR がマージ済みなら、ブランチを origin/main に揃える）。
  - `--wait-merge`（応答の終わりに、自動マージを待って揃える裏の処理を起こす）。
- クラウドのセッションは、マージの後も同じセッションで次の作業を続けることがある。揃わないまま続けると、マージ済みのコミットを持ったまま次の PR を出すことになる。たとえば `claude/nikke-damage-styling-lrz7em` の #1463・#1464・#1467 は、前の PR のコミットを持ったまま次の PR を出し、main をマージで取り込んでいる（PR のコミットは 16・19・24）。ただし、このセッションがクラウドだったか、フックが動けば揃ったか（作業中の変更が無かったか）は確かめていない（推測）。
- `gh run list`（CI の終わりを見る）は REST なので、クラウドでも動く（確かめた）。

**案**

- `gh pr view <ブランチ>`・`gh pr view <番号>`・`gh pr list` を、`gh api` の REST に置き換える。
  - ブランチの PR: `repos/{owner}/{repo}/pulls?state=all&head={owner}:<ブランチ>&per_page=1`（`{owner}` は `gh` が置き換える。確かめた）。
  - 番号の PR: `repos/{owner}/{repo}/pulls/<番号>`。
  - 開いている PR の一覧（3。デスクトップだけ）: `repos/{owner}/{repo}/pulls?state=open&per_page=100`。
- REST の形（`state` が open・closed と `merged_at`、`auto_merge`、`merge_commit_sha`、`head.ref`・`base.ref`・`head.sha`）を、いまの判定（`shouldWaitMerge`・`mergeWaitState`・`openPrBranches`）が読む形に直す。判定の関数は、REST の形を直に読むように書き換え、テストもその形にする。
- デスクトップでも同じ REST を使う（`gh api` はデスクトップでも通る）。分けないので、両方で同じ道を通る。

**論点**

- 開いている PR の一覧は、REST では 1 回に 100 件まで。いまの `--limit 200` より少ないが、開いている PR がそこまで増えることは無い（今日は 0 件）。
- 3（origin のブランチを消す）は、クラウドでは安全確認で止まるので、いまのまま行わない。

**推奨**: 採る。

## 3. マージの後に頼んだ相互検証

**いま**

- AGENTS.md「併用ルール」は、相互検証を「コードは PR の前の見直しを始める前に頼む」と書く。始めた後は止めずに進めるので、受け渡しを挟めないため。
- 直近の 2 回（#1465 → #1466、#1468 → #1470）は、どちらもオーナーがマージの後に Antigravity に頼んだ。どちらも次の形で進めた。
  - 直しを新しい PR（`claude/<元のトピック>-review`）で出した。
  - 指摘ごとの判断を、元の設計書の「レビュー（日付、Antigravity）」の節に書いた。
  - 元の設計書の決定に「マージの後に、オーナーが相互検証を頼んだ」を足した（[design-normal-candidates-speed.md](design-normal-candidates-speed.md) 7 節の 5）。
- この形は AGENTS.md に無いので、頼まれるたびにエージェントが決め直している。

**案**

- AGENTS.md「併用ルール」の依頼の項の終わりに、1 文を足す。「マージの後に頼まれたら、直しを新しい PR で出し、判断は元の設計書の節に残す。」

**論点**

- 直しは数行のことが多く（#1470 は 1 コミット）、見直しは AGENTS.md「コミット手順」の線のとおり（数行なら要らない）でよい。足す文には書かない。
- AGENTS.md は 19.0KB で、この文で約 0.1KB 伸びる。

**推奨**: 採る。

## 4. 見たが案にしなかったもの

- **自動マージの前に止まった回**: #1456〜#1470 に、Actions（`auto-rebase.yml`）のコメントは無かった。衝突と番号の重なりの直しは、この間は起きていない。
- **取り込み（`intake.ts`）の番号を押さえる commit に、生成物の入口（`plan/captures/recordings.md`）が入る**: `pr:prep` が「生成物を main の版に戻す」の commit を足す（#1457 で 1 回）。道具が自動で戻し、スカッシュマージで消えるので、エージェントの手間にはならない。#1469 の見直しでも見送っている。
- **相互検証のための待ち**: #1461・#1462 は、設計の段で Antigravity と 2 回往復した。受け渡しはオーナーがするので、エージェントの側で減らせる手順は無い。
- **前の回で、状況が変われば採るとしたもの**: どれも条件をまだ満たさない。
  - [captures/guide.md](captures/guide.md) は 47.0KB（第 21 回は 46.5KB）。50KB を超えたら分ける。
  - [skill-phrases.md](skill-phrases.md) は 44.7KB（第 21 回と同じ）。
  - Antigravity の併用ルールは、使わなくなったら見直す。いまは相互検証で使っている（3 節）。

## 5. 経過

- 2026-12-03: 起案した。
- 2026-12-03: オーナーが 1・2・3 を承認した。1 本の PR で実装した。REST の予約の判定は `review-flow-lib.ts` の `reservesAutoMerge`、PR の読み方は `sync-after-merge.ts` の `branchPulls`・`pull`。
