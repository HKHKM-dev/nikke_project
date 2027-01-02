# 参考資料

- 何のための文書か: 外の資料（類似 OSS・CDN・ダメージ計算式の解説）の目録と要約。既存 OSS はコードを流用せず、仕様・検証の参考にだけ使う（[requirements.md](requirements.md) 2 節）。
- 関連: [game-help.md](game-help.md)（ゲーム内のヘルプとボスの情報の書き起こし）

## 類似 OSS

### Jgaram/nikke-calc

- URL: https://github.com/Jgaram/nikke-calc
- 言語: Python。ライセンス: MIT（コードのみ。ゲームアセットは対象外）
- 内容: 180 秒ボス戦を 1/60 秒刻みで再現する決定論的シミュレータ。乱数シード固定モードと期待値モードの両方あり
- 参考になる点:
  - `calculator/damage.py`（純粋なダメージ式）、`buff_manager.py`（スキルトリガーとバフのライフサイクル）、`timeline.py`（フレーム進行）の分離
  - `data/parsed_skills.json`: 韓国語スキル説明文を手動で機械可読化したもの。DSL 設計の参考
  - `data/boss_presets.json`: ボスのステータス・係数
  - `baseline/`: 数値・バフ発動回数・イベント順序・サイクル位相の 4 層でゴールデンスナップショット回帰テスト
- 多数のフォークあり（Tizmaos-crypto, farly6966, Swiftstar, dino02021 など）

### Moris-kr/nikke-calc

- URL: https://github.com/Moris-kr/nikke-calc
- 言語: TypeScript。ライセンス: MIT（著作権者は Jgaram）
- 内容: Jgaram/nikke-calc の 2026-08 の配布版から始めた移植（GitHub 上のフォークではない）。2026-09 に Python のエンジンを削除して TypeScript に一本化し、Web サイトと MCP サーバーを足した。上流の変更は手で取り込んでいる
- 参考になる点は下の「検証の記録の仕方」

### Infernal-Crack-LED/nikke-sim

- URL: https://github.com/Infernal-Crack-LED/nikke-sim
- 言語: TypeScript（Vite + React、Vitest、Hono）。ライセンス: README に記載なし（流用不可として扱う）
- 内容: ソロレイド 180 秒の 60fps フレームシミュレータ。CLI と Web が同じエンジンを使う
- 参考になる点:
  - `scripts/blablalink-stats.mjs`: Blablalink CDN のパス難読化（djb2 + MD5）の実装例
  - `src/data/sync-skill-levels.ts`: `skill1_detail` / `skill2_detail` / `ulti_skill_detail` から Lv1〜10 の数値配列を抜き出して `data/skill-levels.json` に保存
  - `docs/engine-modeling-gaps.md`, `docs/modeling-priors.md`, `docs/open-questions.md`: モデル化の抜けや前提の整理
  - 説明文パーサ + 手動検証オーバーライド JSON のハイブリッド方式。未実装効果は「モデリングノート」として表示
- 既知の制限（v1）: 敵デバフなし、常に有効射程内、敵 DEF とコア命中率は入力値、貫通・パーツ未対応

### 編成を自動で組む道具（2026-12-16 に、ソースと文書を要約を通して読んだ。要点は [design-optimal-party-build-survey.md](design-optimal-party-build-survey.md) 2.5 節）

- fienn-eda/RapiLab: https://github.com/fienn-eda/RapiLab （MIT。Python + React。手元の PC で計算する）。手持ちから 1 編成か重ならない 5 編成を薦める。`docs/superpowers/specs/` と `docs/decisions.md` に、探索の案を測って採った・棄てた記録がある
- retsamboon19/raid-lab: https://github.com/retsamboon19/raid-lab （MIT。Python。Jgaram/nikke-calc のエンジンを同梱）。重ならない複数の編成の探索
- NikkeLab/nikke-lab-planner: https://github.com/NikkeLab/nikke-lab-planner （MIT。TypeScript）。値の付いた編成の一覧から、重ならない編成をビームサーチで選ぶ部分だけの公開
- Furu1018/shirisuko-squad: https://github.com/Furu1018/shirisuko-squad （MIT）。Jgaram/nikke-calc の日本語版。ブラウザの中で計算する（Pyodide）
- Infernal-Crack-LED/nikke-sim（上の項）にも、1 編成と複数の編成を組む道具がある

### その他

- ExiaProject/ExiaInvasion: https://github.com/ExiaProject/ExiaInvasion
  - Blablalink にログインして所持ニケの育成データを取得する Chrome 拡張（GPL-3.0）。アカウント連携を検討する際の参考。規約違反の可能性を README で明記している
- NKAS Data: https://nkas.pages.dev/data/
  - Blablalink / Prydwen 由来の JSON を再配布しているページ。データ同梱可否の判断材料
- fuwaguwa/NikkeAPI: https://github.com/fuwaguwa/NikkeAPI
  - prydwen.gg のデータを返す API
- d34d633f/nikke-einkk: https://github.com/d34d633f/nikke-einkk
  - NIKKE の戦闘シミュレータ（Dart。MIT）。ゲームの StaticData を落として復号し、スキルの関数の表（`function_type`・`function_value_type`・`function_standard` など）を読む。データは同梱しない。割合の効果の基準（`function_standard`）の扱いの参考（V-0642）
- SharpnelXu/nikke-mpk-json-converter: https://github.com/SharpnelXu/nikke-mpk-json-converter
  - StaticData の表（mpk）を JSON にする道具。復号を伴うので、開発は非公開に移したと README にある

### DILDORO（dildoro.com）

- URL: https://dildoro.com/
- ダメージ計算機・シミュレーターのサイト（ソロレイド・ユニオンレイド）。ダメージ計算は Jgaram/nikke-calc のフォーク（ページの下に記載）。計算はサーバーでする（`/api/sim`・`/api/sim-heavy`）。ソースは公開されていない（流用不可として扱う）
- 育成の値は Blablalink から取る（ブックマークレットか CSV）。アカウントの値はブラウザにだけ置くと書いている
- 最適編成計算に似た道具（2026-12-16 に画面と更新履歴を読んで調べた）:
  - 「一人入れ替えるなら？」: 選んだ 1 スロットに候補を 1 人ずつ入れて計算し、総ダメージの順に並べる
    - 候補は、アカウントで持っているニケだけ。ほかのデッキのニケを外すかは選べる
    - そのスロットを抜くと欠けるバーストの段が 1 つなら、その段か全段のニケだけを候補にする。2 つ以上欠けるなら絞らない（こちらの `canFullBurst` に近い）
    - 残った候補は、設定した戦闘時間・期待値で 1 回ずつ計算する。短い計算で絞ることはしない。最大 400 編成をまとめて送り、総ダメージだけを使う
  - 「ランカー編成」: いまのボスと弱点が同じ最近のシーズンの、ランキングの記録（1 人の 5 編成を 1 セット）を自分の育成で計算し直し、合計がいちばん大きいセットを持ってくる。手持ちにいないニケが入るセットは飛ばす。外すニケを選べる。結果は自分の編成とは別の枠に入り、行き来して比べる
  - 「プリセット推薦」: 自分で保存した 5 編成のプリセットのうち、いまの育成で合計がいちばん大きいものを持ってくる
  - 「配置モード」: 5 編成のセットを 4 つまで（ユニオンレイドは 3 編成を 35 セットまで）並べて、まとめて計算する
  - 「ラボ」のキューブの最適化: いまの配置などから、1 か所ずつ替えて上がらなくなるまで探し、最後に枠ごとによく合ったキューブどうしの組み合わせを全部回す（200 通り以下なら全部。広く探す設定で 600 件前後）。効かないキューブはニケごとの決まりで先に省く。結果は「今 → 変更後」と枠ごとのチェック欄で出し、選んだものだけ適用する
  - 「ラボ」のコントロール自動探索: ニケごとに使える操作の指定を 1 つずつ変えて、総ダメージが伸びなくなるまで進める
  - 「バースト順の比較」: 同じ段の中のバースト順と「使わない」の組み合わせを計算して、いまより大きい並べ方を出す。ほかに、育成を上げたときの伸びの表がある
  - デッキを一から作る道具（軸の B3 から始めるビームサーチ。幅 8、広げると 16。上限 2400 件。1 回りごとに各スロットを全員と入れ替え、最大 3 回り。同じ 5 人は並べ方を問わず 1 件として覚える）は、画面には出ていない

### ニケハブ（nikkehub.com）

- URL: https://nikkehub.com/
- 攻略・計算機のサイト。ソロレイドの予想ダメージの計算は、Jgaram/nikke-calc を直した版（サイトの紹介に記載）。編成機の計算はブラウザの中でする（WASM のエンジンと Worker）。サイトのソースは公開されていない
- 「エニックにおすすめを聞く」（画面を動かし、配信されている JavaScript を読んで調べた。中身は [design-optimal-party-build-survey.md](design-optimal-party-build-survey.md) 2.1 節）: 手持ちのニケから、ソロレイドの 5 編成（ユニオンレイドは 3 編成）を 1 から組む
  - ゲストでは、前もって計算した編成か、点数だけで組んだ編成を 1 秒かからずに出す（ダメージの計算で探さない）
  - 育成を読み込むと、自分の育成のダメージの計算で探す（数千件・1〜2 分）。利用者の使用の統計から部隊を作り、重ならない組を選び、入れ替えで直す。育成の足りないニケは候補から外す。厳密な最適ではない
  - 規約は、独自のコードと計算方式の実装の複製・転用を禁じている
  - 含めるニケ・除外するニケ・編成と枠の固定を指定できる。「各チームに弱点の属性のニケを 1 人以上」の切り替えがある
  - 編成ごとに、ニケごとのダメージ・フルバーストの回数・ギミックの担当・回復とバリアの役を出す。編成案を複数作って見比べられる

### Let's Doro（letsdoro.com）

- URL: https://letsdoro.com/
- 協同作戦の募集・ソロレイドとユニオンレイドのデッキの計算・育成の効率の表のサイト。計算はサーバーでする。ソースは公開されていない
- 「最適デッキを探す」（2026-12-16 に、ゲストの条件で画面を動かして調べた）:
  - 材料は、サーバーごとのランキング上位 50 人が使った部隊（5 人の組）。部隊ごとに、使われた回数と平均のダメージを持つ。「使用 5 回以上の部隊のみ」に絞れる
  - その部隊を自分の育成で計算し直し、ニケが重ならない 5 部隊の組を、合計の大きい順に出す。押してから数秒で出る
  - 1 位の組を画面に入れ、「候補 20」の一覧で、2 位より下の組を 1 位との差（%）と違う行の数つきで見比べて差し替えられる
  - 除外するニケ・含めるニケを指定できる。5 部隊を組めない手持ちでは、組める最大の数を出す。計算できなかった部隊の数を出す
  - ユニオンレイドでは、挑むボスの属性を選んで探す
- ほかに、キューブの推薦、強化の順の表（ニケ・部隊・5 部隊の単位）がある

### MIMIR（nikkemimir.xyz）

- URL: https://nikkemimir.xyz/
- 手で組むデッキビルダー（シーズンごとのボス。置いたニケを一覧から隠す・編成ごとの I/II/III の充足を出す）と、ほかの人が組んだデッキのライブラリ。自動で組む機能は見当たらない（2026-12-16）。組んだデッキは DILDORO に渡して計算する

## 検証の記録の仕方（2026-09-27 に調べた）

[design-stage20-reviews.md](design-stage20-reviews.md) 10 節（Stage 20 の設計の別紙）の材料。コードは流用しない。

### Jgaram/nikke-calc・Moris-kr/nikke-calc

- 回帰: `baseline/` に編成ごとの JSON を置く。4 層（数値・バフの発動回数・イベントの順序・サイクルの位相）で、絶対時刻は持たない。更新は、差分を人が確かめてからにする。「変化の検知であって正しさの検証ではない」と明記し、正しさはキャラごとのシナリオ文書のチェックリストが受け持つ（`docs/HARNESS.md`）
- 実測値の決まった置き場所は無い。`docs/DATA_VERIFY.md`（項目ごとの確認の有無と日付）、データ JSON の `_note`、スキル定義の `note` などに散っている。未確定の項目には「確定に必要な測定」と「外れた場合の影響」を書く
- 正本の宣言: AGENTS.md の表で問いごとの正本を決め、写しは文書の検査で正本と突き合わせる。件数は文書に書かず、生成する
- Moris-kr は、実測値を名前付きの単体テストに固定し、外から取ったデータに取得日・制約・エンジンのハッシュを付けている

### Infernal-Crack-LED/nikke-sim

- 未解決の問い・モデル化の前提・エンジンの表現力の抜けを、別々の文書に分ける（`docs/open-questions.md`・`docs/modeling-priors.md`・`docs/engine-modeling-gaps.md`）。問いには「何を撮れば決着するか」を書き、解決したら追記専用の `docs/answered-questions.md` へ移す
- 文書を「現状型（古い記述は消す）」と「変更履歴型（追記だけ）」に分ける（`docs/CONVENTIONS.md`）
- 回帰では、動画で数えた真の値（新しい測定なしに更新しない）と、スナップショット（意図した変更と同時にだけ更新する）を分ける（`scripts/regression.ts`）
- 検証度をキャラごとに 2 軸（構造の忠実さ・数値の実証）で持つ（`data/kit-status.json`）。モデル化していない説明文は原文のまま残し、画面に出す
- 注意: 番号は生涯固定という規則があるが、U37・U40・U41 が未解決と解決済みで別の問いに使われている（2026-09-27 に確認）

### 旧プロジェクト

- 数値の正は xlsx（単騎・編成・1 発などのシート）。1 発のシートは条件・日付・出典（録画と時刻）を列で持ち、いちばん扱いやすかった。ほかのシートは備考欄の自由記述で、日付の抜けが多かった
- 結論ごとに根拠の等級 A〜E を付ける（A は「1 発の実測の比が理論値と厳密に一致」、E は「説明文の読み・推論」）
- 無効になった実測は消さずに印を付けて、突き合わせから外す。乖離の一覧は生成物にし、版と日付を冒頭に書く
- 撮る前に、仮説ごとに何が見えるかを書く
- 困った点:
  - 時系列の記録が 1 本 47 万字まで育ち、開いて読めなくなった
  - 参照の連鎖と、古い数値の引き写し
  - 運用の規則・検査・hook の積み増し（規則の文書 74KB・機械検査 26 種・hook 11 本）

## Blablalink 公開 CDN

- ベース: `https://sg-tools-cdn.blablalink.com`
- キャラ一覧: `/character/{locale}/nikke_list_{locale}_v2.json`
- キャラ詳細: `/roledata/{resourceId}-v2-{locale}.json`
- 認証不要。`User-Agent` ヘッダは必要
- パスは各セグメントを djb2 ハッシュ + MD5 で `ab-01/cd-02/hash.json` 形式に変換する難読化あり。実装例は上記 nikke-sim のスクリプト
- 取得できる内容: レベル別 攻撃/HP/防御曲線、ステータス強化、会心率/会心ダメ、属性、武器種、スキル説明文と Lv 別数値

## ダメージ計算式の解説

- 吟味.net 防御力の影響と計算方法: https://ginmy.net/nikke_def_test
- 吟味.net 攻撃力増加バフの検証: https://ginmy.net/nikke_atkbuff_test
- 吟味.net 攻撃ダメージ増加の検証: https://ginmy.net/nikke_atkdamagebuff_test
- DayWrite ダメージ計算式とダメージの種類: https://www.daywrite.space/archives/2063
- NIKKE wiki JP ゲームシステム: https://wiki3.jp/nikke/page/26
- 射撃場の敵の防御力（はぴくろ）: https://note.com/hapiclo_leaves/n/nc37e129024a7
- NIKKE 覚え書き「武器」（anaut）: https://note.com/unifla/n/nfcdb98ee9226

## 戦闘力の式の解説

- nikke.gg「Combat Power (CP)」: https://nikke.gg/combat-power-cp/ 。攻撃力・HP・防御力・会心・スキル Lv からの式（係数と取得の値との突き合わせは V-0685）

## ユニオンレイドの解説

- NIKKE wiki JP「ユニオンレイド」: https://wiki3.jp/nikke/page/2096 。ルール・開催の回の一覧・報酬。回ごとのページ（例: 第 46 回 https://wiki3.jp/nikke/page/9137 ）に、ボスと弱点・ハードの Level 1〜3 の HP・ボスごとの注意がある
- ゲームウィズ「ユニオンレイドのボス攻略とおすすめ編成」: https://gamewith.jp/nikke/article/show/385054 。今の回の期間とボス（級・弱点・適した距離・仕掛け）
- ゲームエイト「ユニオンレイドのおすすめ編成と報酬」: https://game8.jp/nikke/510135 。ルールとボスごとの仕掛け
- 公式の告知（ハード難易度の改善）: https://x.com/NIKKE_japan/status/1925825529778725079 。ハードのボスの選択・Level 4 からの HP 無制限・討伐で入場回数が減ること
- ゲーム内のヘルプの書き起こしは [game-help.md](game-help.md)「ユニオンレイド」

## ソロレイド解説動画（第33回〜第44回）

- PESU MY（`@pesumy6416`）による第 33 回〜第 44 回ソロレイド（チャレンジモード）の攻略・行動解説動画から、行動パターン・ギミック仕様・第 1 戦闘の 1fps タイムラインを抽出した参考メモ（[game-help/raid-rush-20261231.md](game-help/raid-rush-20261231.md) の 12 体に対応）。
- 外部資料のため、ここに書いた数値・秒数・挙動は未検証の参考情報として扱い、モデルや結論の確定は自前録画と検証記録で行う。元動画と自動字幕は `E:/nikke_project_captures/reference/youtube/`（[captures/storage.md](captures/storage.md)「参照資料」）。

<!-- prettier-ignore -->
| 回 | ボス | 有利属性 | 動画 ID | 要約・1fps タイムライン |
| --- | --- | --- | --- | --- |
| 第33回 | オンリーワン | 水冷 | https://www.youtube.com/watch?v=NWP-fv5FX14 | [sr33-only-one.md](references/solo-raid-33-44/sr33-only-one.md) |
| 第34回 | アルトルイア（電撃） | 鉄甲 | https://www.youtube.com/watch?v=7bZJCXAbDLg | [sr34-altruia-electric.md](references/solo-raid-33-44/sr34-altruia-electric.md) |
| 第35回 | クリスタルチャンバー | 灼熱 | https://www.youtube.com/watch?v=NtMHWm4t04E | [sr35-crystal-chamber.md](references/solo-raid-33-44/sr35-crystal-chamber.md) |
| 第36回 | エゴビスタ | 電撃 | https://www.youtube.com/watch?v=QrJ6Myyo1P8 | [sr36-egovista.md](references/solo-raid-33-44/sr36-egovista.md) |
| 第37回 | ウルトラ | 水冷 | https://www.youtube.com/watch?v=AruO3NMxHAA | [sr37-ultra.md](references/solo-raid-33-44/sr37-ultra.md) |
| 第38回 | アニヒリオ（再開後） | 風圧 | https://www.youtube.com/watch?v=TSDq5EebcOA | [sr38-annihilio.md](references/solo-raid-33-44/sr38-annihilio.md) |
| 第39回 | アイランドイーター | 鉄甲 | https://www.youtube.com/watch?v=hUIGI-mNVKY | [sr39-island-eater.md](references/solo-raid-33-44/sr39-island-eater.md) |
| 第40回 | ラグジュリアス・スパイダー | 灼熱 | https://www.youtube.com/watch?v=T8p8zMUvQkI | [sr40-luxurious-spider.md](references/solo-raid-33-44/sr40-luxurious-spider.md) |
| 第41回 | リバーレリオ・ボディ | 水冷 | https://www.youtube.com/watch?v=-OJAzs96wjQ | [sr41-liberalio-body.md](references/solo-raid-33-44/sr41-liberalio-body.md) |
| 第42回 | アルトルイア（水冷） | 電撃 | https://www.youtube.com/watch?v=Zyz6MTqaqqE | [sr42-altruia-water.md](references/solo-raid-33-44/sr42-altruia-water.md) |
| 第43回 | 勝利の女神 | 灼熱 | https://www.youtube.com/watch?v=e6i2FCFtXFc | [sr43-goddess-of-victory.md](references/solo-raid-33-44/sr43-goddess-of-victory.md) |
| 第44回 | ノスタルジア | 風圧 | https://www.youtube.com/watch?v=hIR7V68J654 | [sr44-nostalgia.md](references/solo-raid-33-44/sr44-nostalgia.md) |
