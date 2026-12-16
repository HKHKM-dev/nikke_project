# 繰り返しの業務の簡素化の案・第 24 回（2026-12-11 の定期の見直し）

- 何のための文書か: 検証 1 件ごと・PR ごと・セッションごとに繰り返す手順のうち、要らない手順や重なりを洗い出し、簡素化の案を出す。
- 前の回: [design-workflow-simplification.md](design-workflow-simplification.md)・[-2](design-workflow-simplification-2.md)〜[-23](design-workflow-simplification-23.md)。どれも実施済み。そこで扱ったものは繰り返さない。
- この回で見たもの: 第 23 回（#1524）の後の PR（#1525〜#1569）の本文・コミット・コメント。origin の `claude/*` のブランチ（7 本）。[verification-guide.md](verification-guide.md)。`package.json` の npm スクリプトが、現状の文書と最近の検証記録（V-09xx）からどれだけ指されているか。
- 調べ方: origin/main（223a3a6）のクラウドの環境で、GitHub の REST と git の履歴を直に見た（使い捨て。コミットしない）。

## 0. 案の一覧

<!-- prettier-ignore -->
| # | 案 | 減るもの | 判断してほしいこと |
| --- | --- | --- | --- |
| 1 | 結論の下書き（`records:new -- claim`・`records:close`）が、自動の条件の総ダメージ・発の数を根拠にした結論を仮説にする（Stage 18-C） | 下書きが「確定」と書き、`records:check` で落ちてから仮説に直す往復 | 進めてよいか |
| 2 | `combat-table`・`filter-table` の 2 つのスクリプトを 1 つにし、使われていない `records:table` の npm の入口を消す | 同じ形の 2 本のスクリプトと、`records:check` と重なる入口 | 進めてよいか |

推奨: 1・2 を採る。どちらもコードの数十行の直しなので、1 本の PR にする（`packages/core/src/records/` と `packages/core/scripts/` だけなので、見直しは `/code-review medium`）。

決定: 1・2 を行う（オーナーが承認）。推奨と違うのは次の 3 点。

- 1 は、`AUTO_GATEABLE_METRICS` をそのまま export せず、観測値 1 件を判定する関数 `autoUngatedMetric` を claims.ts に置き、`claimTieErrors` と `claimDraft` の両方がそれを呼ぶ（判定の式を 1 か所にするため）。
- 2 の `records:table` の入口は残す。取り込みの道具（`tools/captures/intake.ts`）が `npm run records:table` を呼んでいる。起案のときは文書（.md）だけを探していて、道具からの呼び出しを見落とした（第 4 回・第 10 回も同じ理由で残している）。
- 2 の論点の `fetch-data.ts` の書き出しは寄せない。`fetch-data.ts` は自分の書き出しの関数（`writeData`）で、取ったデータとほかのファイルを一緒に書いており、寄せても減る行がほとんど無い。

## 1. 結論の下書きと Stage 18-C

**いま**

- 自動の条件（`setup.condition` が `auto`）で比べる観測値のうち、1 ヒットの値・命中率の指標（`AUTO_GATEABLE_METRICS`）の外のもの（総ダメージ・発の数など）は、確定の結論の根拠にしない（Stage 18-C）。
- この決まりを見るのは `records:check` の `claimTieErrors`（`packages/core/src/records/claims.ts`）だけである。結論の下書きの `claimDraft`（`packages/core/src/records/drafts.ts`）は見ない。
- そのため、下書きは等級が厳密一致なら「確定」と書き、`records:check` で落ちてから人が仮説に直す。#1567（V-0953）では、C-1687 を下書きで確定にして足し（`5ffb632`）、すぐ後に「C-1687 を仮説にする（自動の条件の発の数は確定の根拠にしない）」（`a6ba9a0`）で直した。
- [verification-guide.md](verification-guide.md) 2.2 節（確定にできる条件。正）の下書きの条件の列にも、この決まりは無い。手引き・README のどこにも書いていないので、エージェントは `records:check` の誤りで初めて知る。

**案**

- `claimDraft` に、理由を 1 つ足す。「自動の条件の <指標> を根拠にしている（Stage 18-C）」。`AUTO_GATEABLE_METRICS` を claims.ts から export して使い、`claimTieErrors` と同じ判定にする。
- `records:close --mark` も `claimDraft` を使うので、同じ理由で確定の候補から外れる（直しは要らない）。
- [verification-guide.md](verification-guide.md) 2.2 節の下書きの条件の列に、1 行足す。「自動の条件で比べる観測値は、1 ヒットの値と命中率の指標のほかを根拠にしていない（Stage 18-C）」。

**論点**

- `judgment` の上書き（指標なし・許容外など）で、この理由を外せるようにはしない。`records:check` が誤りにするので、上書きしても通らない。

**推奨**: 採る。

## 2. 表を作り直すスクリプト

**いま**

- `packages/core/scripts/combat-table.ts`（戦闘力の表）と `filter-table.ts`（絞り込みの表）は、同じ形の 23〜24 行のスクリプトである。どちらも `index.json` のキャラのデータを読み、表を 1 つ書く。`npm run fetch-data` も同じ 2 つの表を書くので、これらを回すのは、キャラのデータを手で直したときか、表の形を変えたときだけである。
- 表とキャラのデータがずれると、テスト（`combatTable.test.ts`・`filterTable.test.ts`）が落ち、テストの題がそれぞれのスクリプトを案内する。どちらもキャラのデータから作るので、データを手で直せばふつうは両方ずれ、2 つを続けて回すことになる。
- `npm run records:table`（録画の台帳の表）は、`records:check` が中で同じスクリプトを回す。現状の文書・手引き・最近の検証記録のどれからも指されていない。

**案**

- 2 つを 1 つのスクリプト `packages/core/scripts/data-tables.ts`（`npm run data:tables`）にし、両方の表を書く。2 つのテストの題の案内と、[design-combat-power-sort.md](design-combat-power-sort.md)・[design-character-filter.md](design-character-filter.md) の該当の行、`combatTable.ts`・`filterTableBuild.ts` の冒頭のコメントを直す。
- ルートの `records:table` の入口を消す（スクリプト `records-table.ts` は `records:check` が使うので残す）。

**論点**

- `fetch-data.ts` の書き出しも、新しいスクリプトの関数に寄せられる。ただ `fetch-data.ts` は取ったばかりのデータから書くので、読む元が違う。書く関数だけを共有し、読み方は分けたままにする。

**推奨**: 採る。

## 3. 見たが案にしなかったもの

- **番号を押さえる commit**: #1525〜#1569 で 38 回（C- 20・V- 15・録画 3）。道具が自動で commit して push する（第 1 回の 4 節の決定）。エージェントの手間にはならない。
- **「生成物を main の版に戻す」の commit**: 6 件。第 22・23 回と同じく、道具が自動で戻し、スカッシュマージで消える。
- **手引きの項目の長さの直し**: 3 件（#1553 の `007af92`、#1559、#1565 の `c38c5d7`）。`pr:prep` の目安（第 11 回の 2 節）が知らせ、1 回の commit で直している。決まりのとおりに働いている。
- **設計書・課題の状態の行の直し**: 2 件（#1539 の `7aac220`、#1549 の `e4bceac`）。状態だけにするかは中身を読んで決めるもので、機械では見分けられない。
- **段の見直し（C 段・D 段）の進め方**: #1543・#1555・#1556・#1559・#1564・#1565・#1568 で、仮説を 1 件ずつ `records:new -- claim --update --dry-run` で見た。優先度の段（#1525）を入れた後の一度きりの見直しで、C・D 段は済んだ。E 段より下を同じように見直すと決まったら、何件かの結論をまとめて dry-run する形を考える。
- **相互検証の受け渡し**: #1525・#1526・#1528・#1536・#1538・#1539・#1569 で使った。段取りは #1534 で [pr-guide.md](pr-guide.md)「相互検証」に書いたばかりなので、使った回が増えてから見直す。
- **使われていない道具**: 現状の文書から指されていない npm スクリプトのうち、`code:survey`（作り替えの候補の洗い出し）・`artifact:build`（Web 版をアーティファクトに出す）・`build:import`（育成データの取り込み。`build:fetch` から案内する）・`test:watch`・`preview`・`format:check` は、使う場面がはっきりしているので残す。
- **前の回で、状況が変われば採るとしたもの**:
  - [skill-phrases.md](skill-phrases.md) は 46.1KB（第 23 回は 45.3KB）。50KB を超えたら分ける。
  - [verification-guide.md](verification-guide.md) は 32.0KB で、手書きの文書の目安（50KB）の中にある。

## 4. 経過

- 2026-12-11: 起案した。
- 2026-12-16: オーナーが 1・2 を承認した。1 本の PR で行った（2 の `records:table` の入口は残した）。
