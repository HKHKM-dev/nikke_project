# ルールファイル（AGENTS.md と手引き）を見直して簡素にする

- 何のための文書か: AGENTS.md と、型が「現状」の手引きを見直し、重なり・古い記述・現状の文書に残った経緯・道具の説明の写し・使われていない手順を減らす案を出す。課題 `rule-files-trim`（5 節）。
- 前の回: [design-agents-md-trim.md](design-agents-md-trim.md)・[design-workflow-simplification.md](design-workflow-simplification.md)〜[-24](design-workflow-simplification-24.md)。そこで扱ったもの・採らなかったもの（併用ルールを縮める・生成物をコミットしない・一度きりの準備の手順を動かす・skill-phrases.md を 50KB の前に分ける など）は繰り返さない。
- この回で見たもの: origin/main（fdb995d）の AGENTS.md・README.md・[requirements.md](requirements.md)・[pr-guide.md](pr-guide.md)・[cloud-guide.md](cloud-guide.md)・[verification-guide.md](verification-guide.md)・[skills-guide.md](skills-guide.md)・[skill-phrases.md](skill-phrases.md)・`plan/captures/` の手引き（protocol・index・storage・tools・guide と `guide/`）。古い記述は `package.json`・`tools/`・`packages/core/` と照らした。
- 状態: 実装（0 節の決定）

## 0. 案の一覧

<!-- prettier-ignore -->
| # | 案 | 減るもの | 判断してほしいこと |
| --- | --- | --- | --- |
| 1 | コード・ファイルと合わない記述を直す | 誤った指し先・道具名・状態（10 か所ほど） | 進めてよいか |
| 2 | 現状の手引きに残った経緯（日付・前の形・段の札・過去の作業）を消す | 約 2KB | 進めてよいか |
| 3 | 手引きの間の重なりを 1 か所にし、ほかは指すだけにする | 約 4KB | 進めてよいか |
| 4 | 道具の冒頭・`--help` の写しを、道具を指す 1 文にする | 約 4KB（verification-guide.md が 33KB → 約 29KB） | 進めてよいか |
| 5 | skill-phrases.md の「書き方」の列から、型の注記と重なる決まりを抜き、例を 1 つにする | 約 4〜5KB（46.6KB → 約 42KB。分ける時期が遠のく） | 進めてよいか |
| 6 | **（決まりの変更）** 旧プロジェクトのアーカイブを robocopy で Drive に写す手順をやめる | storage.md の 1 節（約 0.8KB） | まだ回しているか。やめてよいか |
| 7 | **（決まりの置き場所）** AGENTS.md の「機構が確定したキャラ」の定義を verification-guide.md へ移す（design-agents-md-trim.md 6 節で保留のもの） | AGENTS.md の約 0.7KB | 移すか、残すか |

推奨: 1〜5 を採る。6 はオーナーが回していなければ採る。7 は採らない（残す）。

決定: 推奨どおり 1〜6 を行い、7 は行わない（オーナーが承認。旧アーカイブの robocopy は回していない）。

- 1〜5 は決まりの中身を変えない（直す・消す・指すだけにする）。消す文の中身が、指す先（道具の冒頭・型の注記・記録・設計書）にあることを 1 文ずつ確かめてから消し、無いものは消さない。
- 6・7 は決まりそのもの（する手順・置き場所）に触れるので、簡素化と分けた。
- 段 2 の PR は 2 本に分け、(a) をマージしてから (b) を出す（3 節に両方にまたがる重なりがあるので、一時の抜けを作らない）: (a) `plan/captures/` の手引きと cloud-guide.md・requirements.md、(b) verification-guide.md・skills-guide.md・skill-phrases.md と、5 節で決まりを移す `packages/core/src/skills/types/` の注記。(a) は文書だけなので見直しの段は要らない。(b) は注記の足しが数行を超えたら見直しを 1 回入れる（AGENTS.md「コミット手順」）。

## 1. 古い記述を直す

コード・ファイルと照らして、合わないと確かめたもの。

<!-- prettier-ignore -->
| 文書 | いまの記述 | 合わない理由 | 直し |
| --- | --- | --- | --- |
| requirements.md 5 節 | 「README.md『ライセンスとデータの扱い』」 | README.md にその節は無い（「ライセンス」だけで、コミュニティの値の転記には触れていない） | 指し先を消す（転記することは requirements.md の文で足りる） |
| skills-guide.md 1.4 節 | 「紅蓮BS の射撃の較正の `MEASURED_CHARGE_CADENCE` など」 | その名前は `packages/`・`tools/` に無い。較正の表は式（`frame/firing.ts` の `stanceFrames`。C-0217）に置き換わった | 例を、いまある実測の表 `burst/landing.ts` の `MEASURED_BURST_DELAYS` にする（その注記も skills-guide.md 1.4 節を指している） |
| skills-guide.md 1.1 節 | 「所持・育成の状況は `D:\nikke_project\private\owner.md`（worktree には無い）で見る」 | ローカルの絶対パス。所持・育成の一覧の正は `private/roster.md`（design-build-snapshot.md 8 節。protocol.md も roster.md を指す） | 「メインのチェックアウト直下の `private/roster.md`」にする |
| skill-phrases.md の `healedByOthers` の行 | 「シラツルの S1・S2（定義は撮影待ち）」 | `packages/core/data/skills/620.json` はもうあり、`healedByOthers` を使っている | 「（定義は撮影待ち）」を消す |
| skill-phrases.md | 隣の味方の行が `"right"` だけ | `types/target.ts` の `TargetAdjacent` は `true`（両隣）も取る。表の決まり「語彙を足したら 1 行足す」が漏れている | 両隣の行を 1 行足す |
| captures/storage.md「置き場所」 | 「現状あるのは `range/`・`interception/`・`frames/`・`reference/`」 | `raid/` の録画もある。フォルダの有無は変わり続ける | 括弧ごと消す（語彙の正は `recordings.ts` の `RECORDING_FOLDERS`） |
| captures/storage.md「置き場所」 | 「269 本・約 110GB」 | 件数は文書に書かない（AGENTS.md「事実と記録」） | 消す |
| captures/storage.md「運用」4・「バックアップ」 | 「デスクトップのセッションの始めの `npm run drive:sync`」「SessionStart フックが裏で `npm run drive:sync` を回す」 | フックが回すのは `node tools/drive/sync.ts --hook` | コマンドを直す（2 か所） |
| captures/index.md「ゲームの更新の境目」 | 録画番号 `344`・`345` | 番号は 4 桁（同じ節の次の行は `0724`・`0729`） | `0344`・`0345` |
| captures/guide/screen-burst.md・screen-parts.md | リンクの表示が `[../design-mg-fire-rate.md]` | リンク先（`../../`）と表示が合わない | 表示を `design-mg-fire-rate.md` にする |
| captures/tools.md「証拠フレームの切り出し」 | 「全体像は次のコマンドで作った」と生の ffmpeg | 過去の作業の記述。いまは `still.ts --frames`・`--crop` が切り出して Drive に上げる | `still.ts` を指す 1〜2 行にする |
| captures/tools.md と index.md | フレーム落ちの録画の列挙が食い違う（0001・0007 と 0001・0007・0010・0011…） | 同じ事実が 2 か所で違う | index.md の方に寄せ、tools.md は指すだけ |

## 2. 現状の手引きに残った経緯を消す

AGENTS.md「文書の書き方」の現状の型は、決めた日・前の形・移した先の案内を書かない。残っているもの:

- cloud-guide.md「困ったとき」: 「2026-10-30 に `scratch/` で起きた。design-cloud-environment-log.md 12.2 節」
- skills-guide.md: 「受けているバフとスキルの説明の欄は 2026-10-31 に消した」
- verification-guide.md 2.2 節・captures/guide/video.md: 「（Stage 18-C）」「（Stage 19-D）」の札
- captures/guide/video.md: 「以前は VFR と書いていた」
- captures/guide/screen-parts.md: 「2026-09 の読み方は verification.md『録画 0042』」
- captures/guide/range.md: backup-log-old.md の録画 0018〜0022 への案内
- captures/index.md: 道具を作ったときの照合の結果（「確かめた 22 本では…全件一致した」）、旧番号の弾数の表と証拠フレーム、「過去の取り違え…3 回取り違え、訂正した」（同じ文書の 2 か所が「下の『過去の取り違え』」を指しているので、指す側も直す）
- captures/storage.md: 「今までどおり手の robocopy で」「大半は 2026-08-09 撮影（旧プロジェクトの時期）、`臨戦.png` は 2026-10-31 撮影」
- captures/protocol.md: 「設計書の古い編成で撮られることがある（verification.md『録画 0043』）」は規則の文だけ残す

規則として効いている部分（例: 「見た目での同定は当てにならない」）は 1 文で残し、根拠は ID で指す。凍結の文書を読むときに今も効く読み替え（index.md の旧パス `E:/record/nikke/`・tools.md の較正メモの番号の数え方）と、range.md の「更新の前から同じ」（的の攻撃が更新の前後で変わらないという事実）は経緯ではないので残す。

## 3. 手引きの間の重なりを 1 か所にする

<!-- prettier-ignore -->
| 重なり | ある所 | 正にする所 |
| --- | --- | --- |
| 取り込みの手作業（移す・sha256・JSON を足す・records:check） | storage.md「運用」・`intake.ts` の冒頭 | `intake.ts`。storage.md には道具が扱わないもの（スクショ・採らなかった録画）と運用の原則（読んでいないものは置いておく・取り込み元に残さない・`L-` の例外）を残す |
| intake が Drive に置いて `backup` を書くこと | storage.md の 3 か所・tools.md・verification-guide.md 5 節・cloud-guide.md | `intake.ts` の冒頭。手引きは 1 か所で指す。cloud-guide.md の上げ終えるまで待つ数値（30 秒ごと・10 回まで・止まる条件）は冒頭に無いので、cloud-guide.md に残す |
| 衝突のファイル名と `drive:conflicts` | storage.md「バックアップ」・cloud-guide.md「衝突」 | cloud-guide.md（cloud-guide.md の冒頭は storage.md と重ねないと書いている） |
| 「冗長性の現状と限界」の表 | storage.md（上の節の言い直し） | 表を消す。その下の `G:` の空きの注意は固有なので、`G:` の説明の近くへ移す |
| `records:renumber` の Drive での名前の変更 | storage.md・cloud-guide.md | storage.md「バックアップ」。E: での降ろし直しと `E:/nikke_sync_trash/captures/` への移しも storage.md へ移す |
| 撮影の依頼の置き方・欄の並び・見分け方を入れないこと | protocol.md「依頼の型」・verification-guide.md 4 節 | protocol.md。「見分け方は『条件』か『予測』に書く」を protocol.md に足す |
| 最小構成の原則の言い直し | protocol.md・captures/guide.md（AGENTS.md「事実と記録」の写し） | AGENTS.md。手引きは指すだけ |
| 同名のキャラ（サクラ）と出撃画面のパネルの中身 | index.md「誰が写っているかの確かめ方」・protocol.md・guide/screen-parts.md | index.md「誰が写っているかの確かめ方」に寄せるのは同じ文の重なりだけ。index.md「命名規約」の識別子の規則、protocol.md の撮る前の確かめ（Lv.400・射撃場のカードに名前が出ない）、screen-parts.md の「⚔ は戦闘力」は固有なので残す |
| 宝物の段階の埋め方 | protocol.md・captures/guide.md・verification-guide.md 5 節（正は `intake.ts`） | `intake.ts` の冒頭を指す 1 文。protocol.md の「宝物を上げた日は撮る前に `build:fetch`」と guide.md の「紫のバッジは宝物と関係ない（V-0033）」は残す |
| フルチャージ倍率・オート射撃の確かめ方・バーストの欄の左右 | protocol.md・guide/screen-burst.md | 同じ文の重なりだけ protocol.md に寄せる。screen-burst.md の読み取りの手順（`gauge.ts --side left` など）と「台帳の『操作』は人が撃ったとは限らない（V-0001）」は残す |
| robocopy を Git Bash から回さない | guide/video.md・storage.md | storage.md（6 を採れば両方消える） |
| 並べ画での下見・旧録画の切り出しの ffmpeg | tools.md・video.md、index.md・video.md | tools.md、index.md。video.md の「`-ss` で頭出ししない・1 フレームずつ切り出さない」と「持続ダメージなどの固定値は別の項目に分けて数える」は固有なので残す |
| 生成物の一覧（作り直すもの 9 つ） | verification-guide.md 7 節・AGENTS.md の表 | AGENTS.md の表。verification-guide.md は「生成物を全部作り直して検査する」 |
| 語彙を足したら注記と表に足すこと | skills-guide.md 1.4 節・skill-phrases.md の冒頭 | skill-phrases.md の冒頭（「注記に決まりを書く」を冒頭に補う） |
| 読み直しでも確定にできる | skills-guide.md 2 節・verification-guide.md 2.2 節 | verification-guide.md 2.2 節。skills-guide.md 0 節の「データ明記でも撮影で確かめる」はスキル定義に固有の上乗せの決まりなので残す（3 節の同じ文だけ 0 節を指す） |
| `records:close` と `pr:prep` の説明 | skills-guide.md 4 節・verification-guide.md 9 節 | verification-guide.md 9 節 |
| 既存のテストの数値が変わったら PR に理由と ID | verification-guide.md 付録 B・skills-guide.md 4 節 | verification-guide.md 付録 B（機構を変えるとき全般の決まり）。skills-guide.md 4 節は指すだけ |

## 4. 道具の説明の写しを、道具を指す 1 文にする

- verification-guide.md は、1 行の箇条書きに道具の動き・オプション・欄の一覧を括弧で詰めた行に大きさが集まっている（1KB を超える行が 6 つ: 予測・records:check・compare と指標・観測値の直し・結論・閉じる）。道具の冒頭のコメントと `--help`（どの道具も `cli.ts` が付ける）、`records/predictions/README.md` にある部分を、そこを指す 1 文にする。エージェントが判断に使う決まり（何を確定にしないか・いつ回すか）は残す。
  - 道具の冒頭にも `--help` にも無いので残すもの: `NIKKE_NO_RESIDUAL_CACHE=1`（`residual-cache.ts` にだけある）、`records:close` が最小構成の警告だけの仮説をまとめて確定にする振る舞い（`promoteTogether`）、時刻の指標の幅は動画とゲームの時刻のずれを見込んで決める、予測を出し直すかは撮影計画の都合で決める、比べを足すのは別の入力でも比べたいときだけ、補助関数を `metrics/context.ts` に置く理由（循環を避ける）。
- verification-guide.md の 2 つの表（2.1 節・付録 A）を、詰めた形（`| a | b |`）にして `<!-- prettier-ignore -->` を付ける（AGENTS.md「文書の書き方」。列をそろえた空白だけで約 2.2KB）。
- captures/tools.md の `hud.ts` の行の、オプションと内部のファイル名の列挙を消す（tools.md の冒頭が「引数はツールの冒頭のコメントが正」と書いている）。

## 5. skill-phrases.md の「書き方」の列を軽くする

- 「書き方」の列の括弧に、欄の条件・組み合わせの制約（「timed だけ。数える窓・発火の窓・スタック・確率とは組まない」など）が入っている。skill-phrases.md と skills-guide.md はどちらも「決まりは `skills/types/` の注記と表の設計書の節にだけ書く」と定めており、写しになっている。
- 行ごとに型の注記を見て、注記に同じ決まりがあるものだけを抜き、列を「キー: 値」の形にする。注記に無いものは、抜く前に注記へ移す（決まりを消さない）。
  - 例: `rankTie` の「向きは効果ごとに違うので、録画で確かめた効果にだけ書く」は `types/target.ts`・`types/timed.ts` の注記に無い。
- 「例」の列で 3 体以上並べている行は 1 体にする（2〜3 行）。
- 設計書の列の「同」「同上」が、途中に差し込まれた行のために別の設計書を指している 12 行を、正しい設計書の名前に直す（例: `design-bready.md` の行が直前の `design-rei-tentative.md` を指している）。
- 括弧の中には注記と重ならない短い補足も混ざるので、減るのは 4〜5KB の見込み。
- 設計書の列のリンク（`[design-x.md](design-x.md)`）を名前だけにする案は採らない。クリックで開けなくなる。
- 50KB を超えたら大分類ごとに分ける決まり（design-workflow-simplification-16.md）は変えない。この案で分ける時期が遠のくだけ。

## 6. （決まりの変更）旧プロジェクトのアーカイブの robocopy をやめる

- storage.md「旧プロジェクトのアーカイブ」は、`E:/old_nikkecalc/` を手の robocopy で Drive に写す手順と注意（約 0.8KB）。index.md は `E:/old_nikkecalc/` を「移動もコピーもしない」書き足さない旧アーカイブとしている。
- 書き足さないのなら、写し終えた後に繰り返す理由が無い。写し終えていれば、節を「Drive の `old_nikkecalc` に写してある」の 1 行にする。
- 手順をやめることになるので、オーナーがいまも回しているかを確かめてから決める。
- 同じ storage.md の「準備（オーナーが 1 回だけ）」は、一度きりの手順を動かさないと決めてある（design-workflow-simplification-2.md 9 節）ので触れない。

## 7. （決まりの置き場所）「機構が確定したキャラ」の定義

- design-agents-md-trim.md 6 節で、verification-guide.md へ移すかをオーナーの判断に残したもの。
- 推奨は残す。結論を確定にできるかを決める根拠の規則で、多人数の録画を根拠にしてよいかの判断のたびに要る。AGENTS.md はいま 14.3KB で目安（16KB）の内にあり、移す差し迫った理由が無い。

## 8. 採らないもの

- skills-guide.md の「Stage 11 までに定義した 15 体」の特例を「`claims` の無い定義」と言い換える: 範囲が同じかを確かめられていない。言い換えると決まりの対象が変わりうるので、この回では出さない。
- 撮影の準備（storage.md の rclone・サービスアカウント、cloud-guide.md の受け口）を設計書へ寄せる: 一度きりの手順は動かさないと決めてある（design-workflow-simplification-2.md 9 節）。
- 併用ルール・相互検証の段取りを縮める: 前の回で続けて採らなかった（design-workflow-simplification-19.md 4 節・-24.md 3 節）。

## 9. レビュー（2026-12-22、Antigravity）

指摘ごとに、確かめたこと・判断・反映先。

1. 「読み直しでも確定にできる・撮影で確かめてから確定」を verification-guide.md 2.2 節に寄せると決まりが緩む: skills-guide.md 0 節の「データ明記でも撮影で確かめる」は 2.2 節に無い上乗せの決まりだと確かめた。採る。3 節の表の行を直した。
2. 「既存のテストの数値が変わったら」の正が逆: 付録 B は機構を変えるとき全般の決まりで、skills-guide.md はスキル定義のときしか読まないと確かめた。採る。3 節の表の行を直した。
3. 4 節で指す先に無い決まりがある: `NIKKE_NO_RESIDUAL_CACHE` は `residual-cache.ts` にだけあり、`promoteTogether` の振る舞いは `records-close.ts` の冒頭に無いと確かめた。採る。道具のコメントへ移さず、手引きに残すものとして 4 節に並べた（コードに触れない）。
4. 3 節の正にする所に無い記述（10 件）: 1 件ずつ元の文書と正にする所を見比べ、どれも正にする所に無いと確かめた。採る。3 節の表の各行に、残すもの・移すものを書いた。index.md の「キャラ同定」は見出しの名前の誤りなので直した。index.md の `records:renumber` の行は Drive の名前の変更に触れていないので、ある所から外した。
5. 1 節の 2 行の誤り: `MEASURED_CHARGE_CADENCE` の節は 1.4 節で、較正は `frame/firing.ts` の式に置き換わったこと、所持の一覧の正が `private/roster.md` であることを確かめた。採る。1 節の表を直した。
6. 見落とし（skill-phrases.md の「同」のずれ 12 行・storage.md の 2 か所・index.md の 3 桁の番号・リンクの表示）: `design-bready.md` の行などで確かめた。採る。1 節・2 節・5 節に足した。
7. PR (b) は `.ts` の注記に触れるので「文書だけ」ではない・(a) を先に: 5 節で注記に無い決まり（`rankTie` など）を移すと `types/` を変えると確かめた。採る。0 節の PR の段取りを直した。
8. 経緯として消すとしたもののうち、凍結の文書の読み替え 2 件と「更新の前から同じ」は今も効く・「過去の取り違え」を指す 2 か所: 確かめた。採る。2 節を直した。
9. 節番号と見積もりの誤記（1.4 節・2.1 節・表の空白は約 2.2KB・skill-phrases.md は 4〜5KB の見込み）: 確かめた。採る。3〜5 節と 0 節の表を直した。

## 経過

- 2026-12-22: 起案（Claude Code）。
- 2026-12-22: 相互検証（Antigravity）の指摘を 9 節のとおり反映した。
- 2026-12-22: オーナーが承認（0 節の決定）。PR (a)（`plan/captures/` の手引き・cloud-guide.md・requirements.md）を出した。
- 2026-12-22: PR (b)（verification-guide.md・skills-guide.md・skill-phrases.md と `skills/types/` の注記）を出した。課題 `rule-files-trim` を閉じた。
