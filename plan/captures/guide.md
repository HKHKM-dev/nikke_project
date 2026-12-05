# 撮影と読み取りの手引き

- 関連: [protocol.md](protocol.md)（撮影の手順。撮影する側の注意はそちら）、[index.md](index.md)（命名規約・台帳・キャラ同定）、[tools.md](tools.md)（解析ツール）、[storage.md](storage.md)（置き場所・バックアップ）、[../claims.md](../claims.md)（結論の一覧）、[../verification-guide.md](../verification-guide.md)（検証の流れ）、[../verification.md](../verification.md)（2026-09-26 までの記録。凍結）
- 位置づけ: 撮影と読み取りで繰り返し効く注意を、話題別に引ける索引（この入口と `guide/` のファイル）。**根拠と数値はリンク先が正**で、ここは 1〜2 行の要約にとどめる。食い違ったらリンク先に合わせてここを直す。
- 足し方: 新しい知見は、まず検証記録（数値は観測値）に根拠つきで書き、撮影や読み取りで繰り返し効くものだけを、下の「何はどこ」の表で選んだファイルに 1〜2 行で足す（AGENTS.md「事実と記録」）。根拠は結論・検証記録・観測値の ID で指し、数値を書き写さない。

## 何はどこ

項目は、何を読むときに効くかでファイルを選んで足す。

<!-- prettier-ignore -->
| ファイル | 置く注意 |
| --- | --- |
| この入口 | 原則（編成の選び方・宝物・会心の偏りなど、どの録画にも効くもの）とデータの取得 |
| [guide/range.md](guide/range.md) | 射撃場の条件（的の反撃・ジャンプと着地点・ジャンプの時刻の測り方・距離・コンテナ・スペック固定など、的と地形と設定の性質） |
| [guide/screen-damage.md](guide/screen-damage.md) | ダメージの数値（HUD の総ダメージの増分・1 ヒットの値・会心とコア・倍率ダメージ・▲の窓・迎撃戦とリザルト・HUD の増分を使う発の数え方） |
| [guide/screen-burst.md](guide/screen-burst.md) | バーストと時間（バースト欄・CT・段の切り替わり・FB・ゲーム内の時間・ゲージ・オート射撃とオートバースト） |
| [guide/screen-parts.md](guide/screen-parts.md) | ダメージとバースト以外の画面の表示（キャラ名・HP・頭の上のカウンタ・出撃画面と戦闘履歴・残弾・回復・バリア・バフのアイコン・照準円・左のスキルの帯・チャージの進み・残弾や照準で拾う射撃） |
| [guide/video.md](guide/video.md) | 動画と道具（フレームの数え方・ゲーム内の時間との対応・録画の詰まり・解析ツールの使い方） |

迷ったとき:

- 的や地形の性質なら range、録画の時間やフレームや道具の使い方なら video。
- 発を数える話は、HUD の総ダメージの増分を使うなら screen-damage、残弾・照準・アイコン・バーだけで拾うなら screen-parts。

## 原則

- 観測したい事象に影響しうる未確定の要素が最も少ない編成で測る（最小構成。単騎で見えるものは単騎）。未確定の要素が 2 つ以上混ざる録画からは結論を作らない（[../../AGENTS.md](../../AGENTS.md)「事実と記録」）。
- 予測と合わない数値が出たら、**まず宝物を疑う**。宝物はスペック固定でも反映され、CDN の roledata には宝物版スキルが無い（C-0030、[../design-stage9.md](../design-stage9.md)）。
- 宝物の段階は画面から読まない（出撃画面のカードの右上の紫のバッジは宝物と関係ない。V-0033）。取り込みが育成のスナップショットから埋め（C-0744）、決まらない枠だけオーナーに確かめる（[protocol.md](protocol.md)「撮った後（取り込み）」）。
- 単騎の与ダメージの合計は、会心の偏りだけで動く（紅蓮BS 単騎 180 秒で 1σ 約 1.3%）。モデルと比べるときは合計だけでなく、回数（射撃・段）と、会心を期待値に置き換えた合計も見る（V-0001）。

## データの取得

- スキル文の用語（分配ダメージ・フォーカス・デコイ など）の意味は、ゲーム内のツールチップの画像を見る（`E:/nikke_project_captures/reference/tooltips/<用語>.png`、[storage.md](storage.md)「参照資料」）。未実装キャラのスキルは先行公開の画像（同 `prerelease/`）にあるが、実装時に数値が変わることがある。
- 宝物版スキルは CDN の `/equip/favorite_rare_map.json` と `/equip/{locale}/favorite_{id}.json`（[../design-stage9.md](../design-stage9.md) 0.1 節）。
- 装備・キューブ・コレクションなどのマスタの所在と、CDN に無いもの（OL の Lv 別の数値など）は [../design-stage12.md](../design-stage12.md) 0.2 節。
- 実ビルドは `npm run build:fetch` で ShiftyPad の API から取る（[../design-stage12.md](../design-stage12.md) 11.1 節）。取ると `private/builds/` に `--build` にそのまま渡せるスナップショットと前回との差ができる（[../design-build-snapshot.md](../design-build-snapshot.md)）。コミットしない。ShiftyPad のキャラページの攻撃力は、一部のキューブ・コレクションが抜けるので正解値に使えない（verification.md「Stage 12 › 実測」）。
- `burst_duration` はフルバースト時間（[../design-stage8.md](../design-stage8.md) 0.2 節）。
