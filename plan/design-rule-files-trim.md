# ルールファイル（AGENTS.md と手引き）を見直して簡素にする

- 何のための文書か: AGENTS.md と、型が「現状」の手引きを見直し、重なり・古い記述・現状の文書に残った経緯・道具の説明の写し・使われていない手順を減らす案を出す。課題 `rule-files-trim`（5 節）。
- 前の回: [design-agents-md-trim.md](design-agents-md-trim.md)・[design-workflow-simplification.md](design-workflow-simplification.md)〜[-24](design-workflow-simplification-24.md)。そこで扱ったもの・採らなかったもの（併用ルールを縮める・生成物をコミットしない・一度きりの準備の手順を動かす・skill-phrases.md を 50KB の前に分ける など）は繰り返さない。
- この回で見たもの: origin/main（fdb995d）の AGENTS.md・README.md・[requirements.md](requirements.md)・[pr-guide.md](pr-guide.md)・[cloud-guide.md](cloud-guide.md)・[verification-guide.md](verification-guide.md)・[skills-guide.md](skills-guide.md)・[skill-phrases.md](skill-phrases.md)・`plan/captures/` の手引き（protocol・index・storage・tools・guide と `guide/`）。古い記述は `package.json`・`tools/`・`packages/core/` と照らした。
- 状態: 起案（オーナーの判断待ち）

## 0. 案の一覧

<!-- prettier-ignore -->
| # | 案 | 減るもの | 判断してほしいこと |
| --- | --- | --- | --- |
| 1 | コード・ファイルと合わない記述を直す | 誤った指し先・道具名・状態（10 か所ほど） | 進めてよいか |
| 2 | 現状の手引きに残った経緯（日付・前の形・段の札・過去の作業）を消す | 約 2KB | 進めてよいか |
| 3 | 手引きの間の重なりを 1 か所にし、ほかは指すだけにする | 約 4KB | 進めてよいか |
| 4 | 道具の冒頭・`--help` の写しを、道具を指す 1 文にする | 約 4KB（verification-guide.md が 33KB → 約 29KB） | 進めてよいか |
| 5 | skill-phrases.md の「書き方」の列から、型の注記と重なる決まりを抜き、例を 1 つにする | 約 6KB（46.6KB → 約 40KB。分ける時期が遠のく） | 進めてよいか |
| 6 | **（決まりの変更）** 旧プロジェクトのアーカイブを robocopy で Drive に写す手順をやめる | storage.md の 1 節（約 0.8KB） | まだ回しているか。やめてよいか |
| 7 | **（決まりの置き場所）** AGENTS.md の「機構が確定したキャラ」の定義を verification-guide.md へ移す（design-agents-md-trim.md 6 節で保留のもの） | AGENTS.md の約 0.7KB | 移すか、残すか |

推奨: 1〜5 を採る。6 はオーナーが回していなければ採る。7 は採らない（残す）。

- 1〜5 は決まりの中身を変えない（直す・消す・指すだけにする）。消す文の中身が、指す先（道具の冒頭・型の注記・記録・設計書）にあることを 1 文ずつ確かめてから消し、無いものは消さない。
- 6・7 は決まりそのもの（する手順・置き場所）に触れるので、簡素化と分けた。
- 段 2 の PR は 2 本に分ける: (a) `plan/captures/` の手引きと cloud-guide.md・requirements.md、(b) verification-guide.md・skills-guide.md・skill-phrases.md。どちらも文書だけなので見直しの段は要らない。

## 1. 古い記述を直す

コード・ファイルと照らして、合わないと確かめたもの。

<!-- prettier-ignore -->
| 文書 | いまの記述 | 合わない理由 | 直し |
| --- | --- | --- | --- |
| requirements.md 5 節 | 「README.md『ライセンスとデータの扱い』」 | README.md にその節は無い（「ライセンス」だけで、コミュニティの値の転記には触れていない） | 指し先を消す（転記することは requirements.md の文で足りる） |
| skills-guide.md 3 節 | 「紅蓮BS の射撃の較正の `MEASURED_CHARGE_CADENCE` など」 | その名前は `packages/`・`tools/` に無い。値はいま `cadence.ts`・`weapons.ts` の表にある | 例を今の表の名前にする |
| skills-guide.md 1 節 | 「`D:\nikke_project\private\owner.md`（worktree には無い）」 | ローカルの絶対パス。クラウドではリポジトリの直下に置かれる | AGENTS.md の表と同じく「メインのチェックアウト直下の `private/owner.md`」 |
| skill-phrases.md の `healedByOthers` の行 | 「シラツルの S1・S2（定義は撮影待ち）」 | `packages/core/data/skills/620.json` はもうあり、`healedByOthers` を使っている | 「（定義は撮影待ち）」を消す |
| skill-phrases.md | 隣の味方の行が `"right"` だけ | `types/target.ts` の `TargetAdjacent` は `true`（両隣）も取る。表の決まり「語彙を足したら 1 行足す」が漏れている | 両隣の行を 1 行足す |
| captures/storage.md「置き場所」 | 「現状あるのは `range/`・`interception/`・`frames/`・`reference/`」 | `raid/` の録画もある。フォルダの有無は変わり続ける | 括弧ごと消す（語彙の正は `recordings.ts` の `RECORDING_FOLDERS`） |
| captures/storage.md「置き場所」 | 「269 本・約 110GB」 | 件数は文書に書かない（AGENTS.md「事実と記録」） | 消す |
| captures/storage.md「バックアップ」 | 「SessionStart フックが裏で `npm run drive:sync` を回す」 | フックが回すのは `node tools/drive/sync.ts --hook` | コマンドを直す |
| captures/tools.md「証拠フレームの切り出し」 | 「全体像は次のコマンドで作った」と生の ffmpeg | 過去の作業の記述。いまは `still.ts --frames`・`--crop` が切り出して Drive に上げる | `still.ts` を指す 1〜2 行にする |
| captures/tools.md と index.md | フレーム落ちの録画の列挙が食い違う（0001・0007 と 0001・0007・0010・0011…） | 同じ事実が 2 か所で違う | index.md の方に寄せ、tools.md は指すだけ |

## 2. 現状の手引きに残った経緯を消す

AGENTS.md「文書の書き方」の現状の型は、決めた日・前の形・移した先の案内を書かない。残っているもの:

- cloud-guide.md「困ったとき」: 「2026-10-30 に `scratch/` で起きた。design-cloud-environment-log.md 12.2 節」
- skills-guide.md: 「受けているバフとスキルの説明の欄は 2026-10-31 に消した」
- verification-guide.md 2.2 節・captures/guide/video.md: 「（Stage 18-C）」「（Stage 19-D）」の札
- captures/guide/video.md: 「以前は VFR と書いていた」
- captures/guide/screen-parts.md: 「2026-09 の読み方は verification.md『録画 0042』」
- captures/guide/range.md: backup-log-old.md の録画 0018〜0022 への案内・「更新の前から同じ」
- captures/index.md: 道具を作ったときの照合の結果（「確かめた 22 本では…全件一致した」）、旧番号の弾数の表と証拠フレーム、「過去の取り違え…3 回取り違え、訂正した」、旧パス `E:/record/nikke/` の案内
- captures/storage.md: 「今までどおり手の robocopy で」「大半は 2026-08-09 撮影（旧プロジェクトの時期）」
- captures/protocol.md: 「設計書の古い編成で撮られることがある（verification.md『録画 0043』）」は規則の文だけ残す
- captures/tools.md: 凍結の較正メモの番号（551→633→715）の読み替え

規則として効いている部分（例: 「見た目での同定は当てにならない」）は 1 文で残し、根拠は ID で指す。

## 3. 手引きの間の重なりを 1 か所にする

<!-- prettier-ignore -->
| 重なり | ある所 | 正にする所 |
| --- | --- | --- |
| 取り込みの手作業（移す・sha256・JSON を足す・records:check） | storage.md「運用」・`intake.ts` の冒頭 | `intake.ts`。storage.md には道具が扱わないもの（スクショ・採らなかった録画）だけ残す |
| intake が Drive に置いて `backup` を書くこと | storage.md の 3 か所・tools.md・verification-guide.md 5 節・cloud-guide.md | `intake.ts` の冒頭。手引きは 1 か所で指す |
| 衝突のファイル名と `drive:conflicts` | storage.md「バックアップ」・cloud-guide.md「衝突」 | cloud-guide.md（cloud-guide.md の冒頭は storage.md と重ねないと書いている） |
| 「冗長性の現状と限界」の表 | storage.md（上の節の言い直し） | 消す |
| `records:renumber` の Drive での名前の変更 | storage.md・index.md・cloud-guide.md | storage.md「バックアップ」 |
| 撮影の依頼の置き方・欄の並び・見分け方を入れないこと | protocol.md「依頼の型」・verification-guide.md 4 節 | protocol.md |
| 最小構成の原則の言い直し | protocol.md・captures/guide.md（AGENTS.md「事実と記録」の写し） | AGENTS.md。手引きは指すだけ |
| 同名のキャラ（サクラ）と出撃画面のパネルの中身 | index.md の 2 か所・protocol.md・guide/screen-parts.md | index.md「キャラ同定」 |
| 宝物の段階の埋め方 | protocol.md・captures/guide.md・verification-guide.md 5 節（正は `intake.ts`） | `intake.ts` の冒頭を指す 1 文 |
| フルチャージ倍率・オート射撃の確かめ方・バーストの欄の左右 | protocol.md・guide/screen-burst.md | protocol.md（撮る側の手順）。screen-burst.md は読み取りの落とし穴だけ |
| robocopy を Git Bash から回さない | guide/video.md・storage.md | storage.md（6 を採れば両方消える） |
| 並べ画での下見・旧録画の切り出しの ffmpeg | tools.md・video.md、index.md・video.md | tools.md、index.md |
| 生成物の一覧（作り直すもの 9 つ） | verification-guide.md 7 節・AGENTS.md の表 | AGENTS.md の表。verification-guide.md は「生成物を全部作り直して検査する」 |
| 語彙を足したら注記と表に足すこと | skills-guide.md 2 節・skill-phrases.md の冒頭 | skill-phrases.md の冒頭 |
| 読み直しでも確定にできる・撮影で確かめてから確定 | skills-guide.md の 3 か所・verification-guide.md 2.2 節 | verification-guide.md 2.2 節 |
| `records:close` と `pr:prep` の説明 | skills-guide.md 4 節・verification-guide.md 9 節 | verification-guide.md 9 節 |
| 既存のテストの数値が変わったら PR に理由と ID | verification-guide.md 付録 B・skills-guide.md 4 節 | skills-guide.md |

## 4. 道具の説明の写しを、道具を指す 1 文にする

- verification-guide.md は、1 行の箇条書きに道具の動き・オプション・欄の一覧を括弧で詰めた行に大きさが集まっている（1KB を超える行が 6 つ: 予測・records:check・compare と指標・観測値の直し・結論・閉じる）。道具の冒頭のコメントと `--help`（どの道具も `cli.ts` が付ける）、`records/predictions/README.md` にある部分を、そこを指す 1 文にする。エージェントが判断に使う決まり（何を確定にしないか・いつ回すか）は残す。
- verification-guide.md の 2 つの表（1 節・付録 A）を、詰めた形（`| a | b |`）にする（AGENTS.md「文書の書き方」。列をそろえた空白だけで約 1.8KB）。
- captures/tools.md の `hud.ts` の行の、オプションと内部のファイル名の列挙を消す（tools.md の冒頭が「引数はツールの冒頭のコメントが正」と書いている）。

## 5. skill-phrases.md の「書き方」の列を軽くする

- 「書き方」の列の括弧に、欄の条件・組み合わせの制約（「timed だけ。数える窓・発火の窓・スタック・確率とは組まない」など）が入っている。skill-phrases.md と skills-guide.md はどちらも「決まりは `skills/types/` の注記と表の設計書の節にだけ書く」と定めており、写しになっている。
- 行ごとに型の注記を見て、注記に同じ決まりがあるものだけを抜き、列を「キー: 値」の形にする。注記に無いものは、抜く前に注記へ移す（決まりを消さない）。
- 「例」の列で 3 体以上並べている行は 1 体にする。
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

## 経過

- 2026-12-22: 起案（Claude Code）。
