# 解析ツール

- 関連: [protocol.md](protocol.md)（撮影の手順）、[index.md](index.md)（命名規約・台帳・キャラの確かめ方）、[storage.md](storage.md)（置き場所・バックアップ・取り寄せ）、[guide.md](guide.md)（撮影と読み取りの落とし穴）、[../verification-guide.md](../verification-guide.md)（検証の流れ）
- 使い方・引数・座標・既定値・読み方は、ツールの冒頭のコメントが正（`--help` で、それとオプションの一覧を出す）。レシピの一覧と `--opt` は `npm run records:read -- --list`。

## フレーム番号の約束

**フレーム番号は「デコードされたフレームの通し番号（0 始まり）」とする。** ffmpeg では `-fps_mode vfr` が相当する。`tools/captures/` のツールはすべてこの番号で統一している。

録画の区間を読むツール（`hud.ts`・`gauge.ts`・`ammo.ts`・`reticle-ammo.ts`・`reload.ts`・`banner.ts`・`dups.ts`・`aim.ts`）は、`ffmpeg.ts` の `croppedFrames` で読む（`select` で区間を選び、選んだ順に番号を振る）。

`-fps_mode cfr` で 60fps に引き伸ばすと重複フレームが挿入され、フレーム落ちのある録画（0001・0007）では番号がずれる。凍結の verification.md の較正メモの番号（SR の 551→633→715 など）は別の数え方で、今のツールの出力とは直接比べられない（間隔は一致する）。

## 解析ツール

どれも `node tools/captures/<名前>.ts`。

<!-- prettier-ignore -->
| ツール             | 何をするか                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intake.ts`        | 録画の取り込み（リネーム・移動・素性・`records/recordings/NNNN.json`・Drive への同期）。クラウドは `drive:<パス>`                                                               |
| `read.ts`          | レシピ（`recipes/`）で読んで観測値にする（`npm run records:read`）。中間出力は `derived/<録画 id>/` にキャッシュする                                                            |
| `fetch.ts`         | Drive から録画などを取り寄せる。取り込む前の録画の下見は `drive:<record の中のパス>`（[storage.md](storage.md)「クラウド環境での取り寄せ」）                                     |
| `probe.ts`         | ディレクトリの中の `.mp4` の素性と sha256 を表で出す（写しの突き合わせ）                                                                                                        |
| `probe-result.ts`  | 一時停止・戦闘履歴のパネルを探して切り出す（キャラ同定。[index.md](index.md)「誰が写っているかの確かめ方」）                                                                    |
| `still.ts`         | フレーム番号で静止画を切り出す。`--range`・`--frames` は 1 回のデコードで多くのフレームを取り、`--sheet` で番号入りの並べ画にする（`frames/` に書いたら Drive にも上げる）     |
| `hud.ts`           | HUD の総ダメージ（最後の値・増分）。`--gray` で操作枠が気絶して画面が灰色の間の数字も読む（V-0970）。`--screen interception` で迎撃戦の段階の数値（V-0462）、`--screen raid` でソロレイドのボスの名前の下の累計ダメージ（V-0802）、`--screen union` でユニオンレイドの TOTAL DAMAGE のパネル（V-0934）。数字の並びの選び方（カンマの見分け・端のカンマを外す・並びの中心の確かめ）は `hud-glyph.ts`、迎撃戦の読み方は `hud-interception.ts` にあり、どちらもテストがある |
| `gauge.ts`         | 右の BURST バーの充填率（V-0483 の `--subpixel` も）                                                                                                                            |
| `ammo.ts`          | 枠アイコンの上の「残弾/最大」（1〜3 桁の N/M・途中で替わる最大も。AI の味方の射撃フレームはこれでしか読めない）                                                                 |
| `reticle-ammo.ts`  | 照準の左の残弾（操作キャラ。V-0163）。照準の下の「AMMO \| 008」の表示（紅蓮：神殺）は `--style box`（V-0679）                                                                   |
| `reload.ts`        | RELOADING のバーから、リロードごとの完了・伸び・最終弾 → 完了（V-0057）                                                                                                         |
| `timer.ts`         | 残り時間の秒の変わり目・止まり・止まりの無い区間の a・ゲーム内のティック（V-0003・V-0302・V-0379・V-0677）                                                                      |
| `fb-window-k.ts`   | レシピ `fb-window-cores` の観測値から、フルバーストの窓の中の率の比 K・K_out と σ（jackknife と 2 項分布）を出す。`--landings` で使う着地点を選ぶ（V-0492・V-0542）             |
| `banner.ts`        | 左のスキルの帯の立ち上がりと、ヒットまでの差（V-0313・V-0325）                                                                                                                  |
| `dups.ts`          | 重複フレーム（V-0004）                                                                                                                                                          |
| `aim.ts`           | 照準・的・コアの位置と大きさ（コアの検出は試作で、まだ信頼できない）                                                                                                            |

Drive との同期は `npm run drive:sync`（[storage.md](storage.md)「バックアップ」）。

1 ヒットの値を手で読むときは、HUD 総ダメージカウンターを 1 フレームごとに並べて（`still.ts <動画> --range A-B --crop 820,10,280,50 --sheet 6x30 --out <画>.png`）差分を取るのが速い。2 体編成では同じフレームに 2 人分が乗ることがある（録画 0013 の 930,273 = 686,756 + 243,517）ので、単独で増えたフレームを探す。

`hud.ts` の `--from`・`--to` は区間ごとに動画の頭から読み進める（後ろの区間ほど遅い）ので、1 本の録画の多くの区間を読むときは、通しで 1 回読んだ増分を使う。レシピ `hud-jumps`・`buff-edge` は初回に通しで読み、キャッシュ（`derived/<録画 id>/hud-jumps@3`。3 分の録画で数分）に置く（V-0576）。

顔のカードの HP のバーの割合はレシピ `hp-bars`（区間ごとの中央値と、回復などの伸び・縮みの一覧）で読む。区間ごとの会心の数のように、HUD の増分を 1 ヒットの格子に当てて数えるときは、レシピ `buff-edge` の `--opt count`（区間は `--opt between` の格子に合う増分の間か `--opt ranges`）。

## 証拠フレームの切り出し

証拠フレームは `E:/nikke_project_captures/frames/` に置き、公開しない。台帳などの `frames/…` はこのフォルダを指す。録画と一緒に Google Drive へ同期する。

各録画から 2 枚（全体像の 70% / 85% 地点）＋数値の拡大を置いてある。全体像は次のコマンドで作った。

```bash
ffmpeg -v error -i <動画> -vf "select='eq(n,<フレーム>)',crop=1260:420:340:0,scale=900:-1" \
  -fps_mode vfr -frames:v 1 -q:v 3 -y frames/<名前>_f<フレーム>.jpg
```

**証拠フレームには検証に使う部分だけを入れる。**
