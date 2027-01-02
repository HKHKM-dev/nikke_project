# PR と相互検証の手引き

- 何のための文書か: PR を出すときの段取り（pr:prep・作成・自動マージの予約）、見直しの道具、コードの整理の時期、自動マージを待つ間とマージの後にすること、相互検証の段取り。どのエージェントも毎回守る規則は [../AGENTS.md](../AGENTS.md)「コミット手順」「併用ルール」にあり、ここはその場面でだけ要る手順を置く。
- 関連: 見直しの段の要否・確実に回す仕組み・止めずに進める仕組みは [design-review-steps.md](design-review-steps.md)、相互検証の決まりの理由は [design-cross-review.md](design-cross-review.md)、クラウドでの PR の出し方は [cloud-guide.md](cloud-guide.md)「困ったとき」。

## 見直し

Claude Code では、次の順に行う。ほかの道具（Antigravity・Codex・Cursor）は、同じ観点を自分の道具で見る。PR の本文の「見直し」の節（下の 4）は、どの道具も書く。

1. commit し、テストを通す。
2. エージェントを 1 本、`run_in_background: false` で呼び、プラグイン ponytail のスキル `/ponytail-review branch`（ブランチの差分）を回させる。worktree は分けない（印が別の場所に付く）。
   - 頼むこと: `/ponytail-review branch` を Skill で呼ぶ。変えたコードのファイルを全部読む（出力を `head` などで切らない）。ファイルは変えない。指摘と、読んだファイル・読まなかったファイルを返す。
   - PR の狙いは 1〜2 行だけ伝え、問題が無いという見立ては伝えない。
3. 指摘を確かめて直し、commit して `npm run pr:prep` を回す（下の「PR を出す」）。
4. PR の本文に「見直し」の節を置き、読んだファイルの数／変えたファイルの数・指摘の件数と扱い・読まなかった所を書く。

- `/ponytail-review` はコードを直さず、指摘を並べるだけ。指摘は 1 件ずつコードと照らして確かめ、採るものを手で直す。`shortcut:` のコメント（[design-code-comments.md](design-code-comments.md) 3 節の 6）で限界を書いた所は、指摘に挙げない。
- 指摘は易しい英語で出る。オーナーへの報告・PR の本文・設計書には日本語で書く。
- 指摘を直したら、直したファイルに関係するテスト（`npx vitest related --run <ファイル>`）を回す（全部は `pr:prep` が回す）。
- Claude Code では、`/ponytail-review`（PR のリンクや番号を対象にしたものは除く）を呼んだ後、自動マージを予約する前に応答を終えようとすると、フック `tools/git/review-flow.ts` が止める。見直しを 1 回にした理由は [design-review-steps.md](design-review-steps.md) 5 節、別のエージェントに回させる理由は 6 節。
- Claude Code から回した `pr:prep` は、コードを 10 行を超えて変えたブランチに見直しの印（スキルを呼ぶと付く。6 時間まで有効）が無ければ止まる。見直しが要らないか、済んでいるのに印が無いときは `--skip-review` を付け、理由を PR の本文に書く。
- Antigravity と Cursor が読む ponytail の写し（`.agents/plugins/ponytail/`・`.cursor/skills/`）を元のプラグインから取り込み直すときは、表示だけのスキル `ponytail-gain` と `ponytail-help` を入れない（[design-workflow-simplification-26.md](design-workflow-simplification-26.md) 2 節）。

## PR を出す

1. commit してから `npm run pr:prep -- --push`（main をリベースで取り込み（マージはしない）、生成物を作り直して CI と同じ確認を通し、生成物を main の版に戻して push する。中身は `tools/git/pr-prep.ts` の冒頭）。生成物は PR に入れず、マージの後に GitHub の CI が main で作り直す。止まったら、道具が出す直し方に従ってもう一度回す。
   - 分岐の多い関数の知らせ（[design-complexity-notice.md](design-complexity-notice.md) 3 節）が出たら、その PR では分けず、そのままにする（欄の検査・語彙ごとの分岐の並び）か `records/backlog/` に起票するかを、PR の本文に関数ごとに 1 行で書く。
2. `gh pr create`
3. `gh pr merge --auto --squash`（作成直後に自動マージを予約する。マージ方式はスカッシュ）

Claude Code のクラウドでは 2・3 を REST で行う（[cloud-guide.md](cloud-guide.md)「困ったとき」）。

## コードの整理をいつ行うか

計算の結果を変えない整理は、次のように行う。

- 中身を変えない小さい整理（名前・読む向き・重なり）は、気付いた時に 1 つの PR で行う。
- ファイルを移す整理は、コードを触る開いている PR とブランチが無い時に行う。移すだけの段を先に入れ、中身を割る段と分ける。
- どちらも、[design-split-first-pass.md](design-split-first-pass.md) 6.1 節の確かめ方（結果の一致）を通す。

## 撮影待ちのブランチ

- Claude Code では、作業中の変更が無ければ、フック（`tools/git/sync-after-merge.ts` の `--catch-up` が呼ぶ `catch-up.ts`）がトピックブランチを origin/main へリベースする。衝突したら元に戻して知らせるので、`npm run pr:prep` で取り込んで直す。
- 何件かの検証の撮影の依頼をまとめて書くときも、検証ごとにトピックブランチを分け、それぞれ origin/main から作る（撮った分から別々に PR にできる。[design-workflow-simplification-23.md](design-workflow-simplification-23.md) 2 節）。

## 自動マージを待つ間

- 自動マージを待つ PR の衝突と ID の重なりは、GitHub Actions（`.github/workflows/auto-rebase.yml`）が直して PR にコメントする。直したなら手元を `git reset --hard origin/<ブランチ>` で揃え、直せないなら `npm run pr:prep -- --push` で直して自動マージを予約し直す（[design-auto-conflict-fix.md](design-auto-conflict-fix.md)）。

## マージの後

- メインのチェックアウトの main を origin/main へ早送りし、マージ済みのブランチを origin/main に揃える。Claude Code ではフック（`tools/git/sync-after-merge.ts`）が行い、ほかの道具はマージを待って自分で行う。

## 相互検証

- 頼む価値が高いのは、Stage 規模の設計書、確定の結論を棄却・訂正する変更、`packages/core/src/sim/` の機構の変更（[design-cross-review.md](design-cross-review.md) 3.2 節）。
- 見る側は、対象を作った道具とは別の道具にする。どれに頼むかはオーナーが決める。
- 依頼の文面を書く側（受け渡しはオーナー）: 冒頭に「書いた側」の道具の名前を書く。未マージの対象は push し、パスにブランチ名（PR があれば番号）を添える。結論を誘導せず、対象と確かめたい問い・観点を渡す。設計は承認の前に、コードは PR の前の見直しを始める前に頼む（始めた後は止めずに進めるので、受け渡しを挟めない）。マージの後に頼まれたら、直しを新しい PR で出し、判断は元の設計書の節に残す。
- 文書の置き場所: 依頼と返事は `scratch/cross-review/<題>/` に置く。依頼の文面にパスを書き、返事を書いた側も返事のパスを明記して渡す。デスクトップでは、worktree の中ではなく、メインのチェックアウトの直下の `scratch/cross-review/<題>/` を読み書きする（`scratch/` は追跡しないので worktree には無い。`private/` と同じ）。決まりの理由は [design-cross-review.md](design-cross-review.md) 3.6・9 節。
- 文書の名前: 依頼は `request.md`、返事は `reply-<見た側>.md`（`<見た側>` は `agy`（Antigravity）・`codex`・`cursor`・`claude-code`）。往復するときは上書きせず、2 回目から `request-2.md`・`reply-<見た側>-2.md` と連番のファイルにする。
- 書いた後に上げる: デスクトップでは、どの道具も `npm run drive:sync -- --pair scratch` を回し、完了を確かめる（Claude Code の Stop フックは裏で回り、終わったかが分からない）。クラウドの Claude Code は、応答の終わりのフック（`cloud-sync.ts --push`）が上げる。
- 読む前に取る: デスクトップでは、どの道具も `npm run drive:sync -- --pair scratch` を回す。クラウドの Claude Code は `node tools/drive/cloud-sync.ts --pull-rest` を回す。「裏で取っている途中」と返ったら、完了（`~/.cache/nikke-sync/pull-rest.log` の最後の行）を待ってからもう一度回し、そのうえでファイルの有無を判定する。`pgrep -f` と `sleep` で待たない。それでも無ければ、探し回らずにオーナーに「まだ上がっていない」と伝える。
- Claude Code 以外のクラウド: `scratch/` が無いので、相互検証はデスクトップで行う。クラウドで頼むときは、オーナーが依頼の本文を貼って渡し、返事も本文で受け取る。
- 見る側: 最新の origin/main と対象のブランチを基準に、コード・データ・記録と照らして指摘し、確かめた根拠と推測を分けて書く。返事の冒頭に「見た側」の道具の名前を書く。同じ依頼へのほかの道具の返事は、自分の返事を書き終えるまで読まない。追跡するファイル・ブランチ・PR は変えない（直すのは受け取った側）。
- 受け取った側: 指摘を 1 件ずつ確かめ（AGENTS.md「併用ルール」）、採る・一部採る・採らないを決め、採らないときは理由を書く。判断は指摘ごとに「確かめたこと・判断・反映先」で、対象の設計書の節「レビュー（日付、<見た側>）」に残す。検証記録では「分かったこと・分からないこと」の下に `###` で書き（`##` の見出しは増やせない）、設計書も検証記録も無いときは PR の本文に残す。指摘の本文はリポジトリに入れない。
- 見た側どうしで意見が分かれたら、受け取った側が根拠を確かめて決める。決められなければ、両方の言い分をそろえてオーナーに上げる。
- 同じ論点で 1 往復（指摘 → 判断 → 再指摘）しても合意できなければ、両方の言い分と推奨をそろえてオーナーに上げる。
