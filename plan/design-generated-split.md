# 生成物の一覧を読める大きさに分ける

- 何のための文書か: 生成物の一覧（`plan/claims.md` など）が大きくなり、GitHub の画面で表示できなくなった。生成物をコミットしているのは GitHub の画面とスマホで読むため（[design-pr-conflicts.md](design-pr-conflicts.md) 3.1 節）なので、読める大きさのファイルに分ける。
- 関連: 生成物の扱い（PR に入れず main で作り直す）は [design-workflow-simplification-15.md](design-workflow-simplification-15.md) 4 節と `tools/git/pr-prep.ts`・`tools/git/ci-generated.ts`。生成物の一覧は `packages/core/scripts/records-data.ts` の `GENERATED_PATHS`。
- 状態: 設計（承認待ち）

## 1. いま

origin/main（5d63ce69）の生成物の大きさ:

<!-- prettier-ignore -->
| ファイル | 大きさ | 中身 |
| --- | --- | --- |
| `plan/claims.md` | 2.6MB | 結論 1590 件。話題 9 節のうち「スキル・キャラ固有」（1129 件）が 1.76MB、「命中率・距離」（110 件）219KB、「射撃」（98 件）198KB、「バーストゲージ」（79 件）175KB、ほかは 84KB 以下 |
| `plan/verifications.md` | 1.08MB | 検証記録 872 件。ほぼ全部が「全件」の節（1 件 約 1.2KB） |
| `plan/captures/recordings.md` | 639KB | 録画の表 約 1430 行（1 行 約 0.45KB）と、旧プロジェクトの録画の表 |
| `plan/skills.md` | 254KB | キャラ 206 体（1 体 約 1.2KB） |
| `plan/minimal.md` | 180KB | 最小構成の検査 |
| `plan/skill-catalog.md`・`plan/residuals.md`・`plan/backlog.md` | 103KB・99KB・49KB | |

`records/minimal/sensitivity.json`（949KB）と `packages/core/data/skills/support.json` は道具が読むデータで、人は読まないので対象の外。

## 2. GitHub が表示できる大きさ

- 公式の文書（docs.github.com の Contents API・Git LFS・github/markup の README）には、ファイルの画面で Markdown を描画する大きさの上限の記述が見つからなかった。数値は推測で決めない。
- 確かめたこと:
  - オーナーの報告: `plan/claims.md`（2.6MB）は表示できない。
  - GitHub の API で Markdown を HTML に描画させる（`gh api repos/<repo>/contents/<path> -H "Accept: application/vnd.github.html"`）と、1MB を超える 2 つ（claims・verifications）は「1〜100MB は raw か object の形でだけ取れる」と断られた。`recordings.md`（639KB）・`skills.md`・`minimal.md` などは描画でき、`recordings.md` は表の最後の行まで HTML に入っていた。
  - API の描画とファイルの画面の描画が同じ上限かは確かめていない（この環境から github.com の画面を取れない）。
- 分かっていないこと: 639KB と 2.6MB の間のどこで画面が描画をやめるか。

## 3. 1 ファイルの目安の大きさ

**推奨: 200KB。** 描画できると確かめた 639KB より十分小さく、スマホで開いても重くない。いまの手書きの目安（50KB）は書く人が読み通すためのもので、生成物は目次から引いて読むので、それより大きくてよい。

- 道具で見張る: `records:check` が、目安を超えた生成物（Markdown）を知らせる（落とさない。生成物は main で CI が作り直すので、落とすと main の CI が止まる）。知らせが出たら、4 節の 1 ファイルの件数を減らす PR を出す。

## 4. 分け方

### 4.1 案

- **案 A: 番号の順に、決まった件数ずつ分ける**（推奨）
  - 結論: 話題ごとに分け、話題の中を番号の順に 100 件ずつのファイルにする。いまは「スキル・キャラ固有」が 12 ファイル、「命中率・距離」が 2 ファイル、ほかは 1 ファイル（計 21）。
  - 検証記録: 番号の順に 100 件ずつ（いまは 9 ファイル。1 ファイル 約 125KB）。
  - 録画: 番号の順に 300 本ずつ（いまは 5 ファイル。1 ファイル 約 130KB）と、旧プロジェクトの録画の 1 ファイル。
  - スキル定義の対応状況: キャラの番号の順に 100 体ずつ（いまは 3 ファイル。1 ファイル 約 85KB）。
  - 番号は消えず（結論・検証記録・録画は棄却や打ち切りでも残る）、新しいものは末尾に足されるので、前のファイルの切れ目は動かない。ファイルが増えるのは最後のファイルが件数に達したときだけ。
- 案 B: 大きさで切る（200KB に達したら次のファイル）。件数の目安を持たなくてよいが、古い結論の本文が伸びると切れ目がずれ、後ろのファイルが全部変わる。リンクの先も動く。
- 案 C: 結論の「スキル・キャラ固有」をキャラごとに分ける。キャラから結論を引くには読みやすいが、結論にはキャラの欄が無く（スキル定義の `claims` から逆に引くしかない）、定義に結び付いていない結論（82 件）と、複数のキャラに結び付く結論の置き場所を決める規則が要る。キャラから結論の ID を引くのは、いまも `plan/skills.md`（キャラごとに結論の ID と状態を並べる）でできる。

### 4.2 置き場所とファイル名

入口のパスは今のまま残し、中身をその名前のフォルダに置く。ほかの文書・コードのリンク（入口を指すもの）は切れない。

<!-- prettier-ignore -->
| 入口 | 中身のフォルダ | ファイル名 |
| --- | --- | --- |
| `plan/claims.md` | `plan/claims/` | `<話題の略名>-<2 桁の通し番号>.md`（`skill-01.md`・`hit-rate-01.md` など） |
| `plan/verifications.md` | `plan/verifications/` | `<2 桁の通し番号>.md` |
| `plan/captures/recordings.md` | `plan/captures/recordings/` | `<2 桁の通し番号>.md`・`legacy.md` |
| `plan/skills.md` | `plan/skills/` | `<2 桁の通し番号>.md` |

- 通し番号にするのは、最後のファイルの範囲が伸びるたびに名前が変わらないようにするため。範囲は入口の表と、各ファイルの冒頭に書く。
- 話題の略名: `shooting`・`burst-gauge`・`burst-stage`・`formula`・`growth`・`hit-rate`・`skill`・`enemy`・`reading`（`CLAIM_TOPICS` と同じ順で対応表をコードに置く）。

### 4.3 入口に残すもの

- 今の冒頭（生成物であること・状態と等級の決まり・関連）と件数の行は、入口に残す。
- 結論: 話題ごとに、状態ごとの件数と、ファイルへのリンクと、各ファイルの ID の範囲（C-0003〜C-0412 など）の表。問い（機構・定数）から話題を選んで読む、いまの使い方はそのまま。ID から引くときは範囲の表でファイルを選ぶ（`records/claims/C-NNNN.json` を直に開いてもよい）。
- 検証記録: 「開いている検証」の節は今の形のまま入口に残し（開いているものはふつう数件）、全件はファイルへのリンクと ID の範囲・状態ごとの件数の表にする。
- 録画: ファイルへのリンクと範囲の表。
- スキル定義: 件数の行と、ファイルへのリンクと、各ファイルのキャラの名前の一覧（キャラから引くため。206 体で 約 10KB）。
- 中身のファイルの冒頭には、何の一覧の何番目かと、入口へのリンクだけを書く（決まりは入口に 1 か所）。

### 4.4 目安を超えないもの

`plan/minimal.md`（180KB）・`plan/skill-catalog.md`・`plan/residuals.md`・`plan/backlog.md` は 200KB を下回るので分けない。3 節の見張りで超えたら、同じ形で分ける。

## 5. 道具の変更

- 生成物を、決まったファイルの一覧（`GENERATED_PATHS`）と、丸ごと生成物のフォルダ（`GENERATED_DIRS`。上の 4 つ）で表す。パスが生成物かは 1 つの関数（`isGenerated`）で決め、`pr-prep`・`catch-up`・`ci-generated`・`generated.ts`（HEAD の版へ戻す）・`design-section-refs`・大きさの検査がこれを使う。
- 生成するときは、フォルダの中で今回書かなかった `.md` を消す（件数の目安を変えてファイルが減っても、古いファイルが残らない）。
- HEAD の版へ戻す（`generated.ts`）・main の版を取る（`pr-prep`）ときは、フォルダの中の追跡していない新しいファイルも消す（`git checkout` は新しいファイルを消さないので、PR に紛れ込む）。
- CI の書き出し（`--export`）はフォルダを丸ごと写し、commit のジョブ（`--commit`）はフォルダの中身を artifact と同じにする（artifact に無いファイルは消す）。artifact から読むのは生成物のパスとフォルダの中だけ、という今の決まりは保つ。
- 生成物どうしのリンク（結論から `minimal.md` へ、検証記録の一覧から `records/verifications/` へ など）は、フォルダが 1 段深くなる分を直す。
- 文書: AGENTS.md「記録の置き場所」の表の該当の行に中身のフォルダを足す。plan/verification-guide.md などで入口を指すところは変えない。

## 6. 確かめ方

- テスト: 分け方（件数ごとの切れ目・ファイル名・入口の表）・古いファイルの削除・`isGenerated`・CI の書き出しと戻し（消えたファイルが消える）。
- マージの前: 手元で作り直し、各ファイルが 200KB 以下で、入口から全部のファイルへのリンクが張れていることを確かめる。
- マージの後: main で CI が作り直した版を、GitHub の API の描画（2 節の方法）で全部確かめ、オーナーにスマホで入口と一番大きいファイルを開いて見てもらう。

## 7. 判断してほしいこと

1. 1 ファイルの目安を 200KB にしてよいか（3 節）。
2. 分け方は案 A（番号の順に決まった件数ずつ）でよいか（4.1 節）。
3. 対象を claims・verifications・recordings・skills の 4 つにし、200KB を下回るものは見張りだけにしてよいか（4.4 節）。

推奨: 1 は 200KB、2 は案 A、3 は 4 つだけ分ける。

## 経過

- 2026-12-02 設計を起案。
