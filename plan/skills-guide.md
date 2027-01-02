# キャラのスキルを定義する手順

- キャラ 1 体のスキルを `packages/core/data/skills/{resourceId}.json` に定義し、撮影で確かめるまでの手順。方針は 0 節。
- DSL の語彙と検証の規則は `packages/core/src/skills/types/`（語彙の種類ごとのファイル。入口は `skills/types.ts`）、原則は [design-stage4.md](design-stage4.md) 2 節。
- **検証の共通の流れ（起案・撮影計画・撮る・読む・比べる・結論・閉じる・PR）と、確定にできる条件は [verification-guide.md](verification-guide.md)**。ここには、スキル定義に固有の手順だけを書く。

## 0. 方針

- **撮影で確かめるキャラだけ定義する**。説明文だけで解釈が一意に決まる効果（等級のデータ明記）でも、撮影で確かめる。語彙の実装が正しいかは撮影でしか分からないため。
  - 撮影の機会が無いキャラは、効果を書かず notes だけの枠を置いてよい（ダメージに効く効果は未対応、ほかは 1.2 の種類で分ける）。計算は定義の無いときと同じで、画面の「未対応・近似・仮定の一覧」にスロットごとの未対応の中身が出る。
- **1 体 1 PR**。語彙の追加・定義・予測・撮影の結果・結論を 1 本の PR にまとめる。
- **足す語彙はそのキャラに要るものだけ**。ただし、同じ言い回しの他のキャラにもそのまま使える形にする（対象を武器種で絞れる、別のトリガーでも使える、など）。
- **根拠は効果ごとに結論の ID で持つ**。定義のどの効果も、`claims` の欄で結論を指す（3 節）。
- **完了条件**
  - そのキャラの撮影と、定義の予測が合う。
  - そのキャラを含む実戦的な編成のテストで、そのキャラの効果（窓・発動・付与）が意図どおりに出る。
- **Stage 11 までに定義した 15 体**には、凍結の記録（`plan/verification.md`）から結論を写さない。結論を作るのは、最小構成の録画の読み直し（2 節）か、新しい撮影のときだけ（[design-skill-claims-5-2.md](design-skill-claims-5-2.md) 3 節）。機構の結論（stat の効き方）は、根拠の録画にそのキャラの効果が出ていなければ結び付けない。

## 1. 手順

### 1.1 選ぶ

- 所持・育成の状況は、メインのチェックアウト直下の `private/roster.md` で見る。
- 単騎か最小構成で撮れるかを見る。確かめたい効果のほかに、未確定の要素（定義の無い味方のバフ・被弾・確率発動）が混ざらない編成を組めるか。

### 1.2 説明文を分解する

- `npm run char -- <resourceId か名前（の一部）>`（`--en` で英語の説明文）で、通常攻撃（会心率を含む）・バースト・スキルの説明文（値を差し込み、`16.16{01}` のように定義の `ref` で指す値の番号を添えたもの）と、効果の分類が重なる定義済みのキャラ（手本の候補）を見る（元は `packages/core/data/characters/{resourceId}.json`）。説明文の 1 行ずつを、次のどれかに分ける。notes は種類 `kind` を付けて書く（[design-skill-note-kinds.md](design-skill-note-kinds.md) 2.1 節）。1 行の notes に種類の違う中身を混ぜない。
  - **語彙にある**: そのまま定義に書ける
  - **語彙を足す**: 足す語彙の案を書く
  - **ダメージに関係しない**（`noDamage`）: どの編成・敵でも与ダメージを変えない（敵の攻撃力▼・不屈・無敵など）。挑発は、付けたときにゲージを溜めることがある（C-0422・C-0480・C-0506。自分にヘイト：敵全体を挑発のティアの S2 は溜めない C-0505。キャラごとに確かめる）（[design-skill-claims-5-2.md](design-skill-claims-5-2.md) 7.2 節）
  - **前提の外**（`outOfScope`）: モデルの前提（静止単体ボス・被弾なし・味方が倒れない・パーツ／阻止部位／バリアなし。[requirements.md](requirements.md) 4.2 節）では起きない・効かない（被弾トリガー・パーツ・阻止部位・敵のバリアなど）
  - **間接に効く**（`indirect`）: それ自体は与ダメージを変えないが、経路（`path`。`hp`・`defense`・`barrier`・`decoy`・`cover`・`pierce`・`pellet`）の値や有無を動かし、その経路を読む効果のある編成でだけ効く（防御力▲・最大HP▲・受ける HP 回復量▲・味方へのバリア・デコイ・遮蔽物の回復・貫通特化など）。読む側（経路の値や有無で値・対象・条件・きっかけが決まる効果と、未対応・前提の外・補足の notes）には `reads` を書く。読む側が同じ定義にある未対応の動かす側は、未対応のまま（[design-indirect-notes.md](design-indirect-notes.md)）
  - **未対応**（`unimplemented`）: 前提の中でダメージに効く（効きうる）のに、今回は定義しないもの。理由（語彙が無い・撮っていない・きっかけが説明文に無い など）を添える。味方の回復は、「回復を受けた時」の効果を持つ味方の発動を変えるので、`heal` で定義しないならここ
  - 扱い方の補足（`modeling`）: 扱っていない効果ではなく、どこから入っているか・近似などの説明
  - 未対応・前提の外の notes には、効いたとしたらどんな効果かを `effect`（`kind`・`stat`・`target`・`trigger`。語彙で書けない欄は `"unknown"`。被弾のきっかけは `damaged`。計算の語彙に無い敵の防御力▼は stat `enemyDefenseDown`・対象 `enemy`、最大HP▲は stat `maxHp`）で書く。補足は、指す効果を `refers`（`"effects[0]"` など）で書き、指す効果が無ければ `effect` を書く。計算は読まず、最小構成の検査が使う（[design-minimal-relevance.md](design-minimal-relevance.md) 3.3 節）
- 語彙に無い効果の見込みは [design-stage16.md](design-stage16.md) 10.0.2 節（乱数を起点にする効果）と [requirements.md](requirements.md) 4.2 節（前提）にもある。

### 1.3 設計書（語彙を足すときだけ）

- `plan/design-<短い名前>.md` を起案する。書くのは、足す語彙・既存の語彙との関係・退化の見込み・リスク。
- 設計書と検証記録には同じことを書かない（[design-workflow-simplification-11.md](design-workflow-simplification-11.md) 1 節）。
  - 設計書: 範囲・説明文の分解・語彙・定義の案・退化の見込み・論点・撮って確かめる問い・経過。撮る前の「検証」の節は「撮影は V-NNNN（編成・予測・撮影の依頼はそちら）」と、撮影ごとの狙い 1 行だけにする。撮った後の「決めたこと」（段の設計書の「読んで分かったこと」も）には、次の PR や論点に効く判断と理由だけを書き、読んだ値と形は C-/V- の ID で指す。
  - 検証記録: 編成・混ざる要素・予測・読み方・結果・撮影の依頼。
- オーナーの承認は対話で得てから実装する（設計書だけの PR は出さない）。
- 語彙が足りているなら設計書は作らず、検証記録だけで進める。
- 調査は、キャラ毎か効果毎にまとめる（語彙の家族ごとに段を起こさない）。検証記録 1 本で問いを持ち、語彙を足すときだけ上の設計書を添える。
- 起こした段（[design-skill-stages.md](design-skill-stages.md)）は、その段の設計書のとおりに進めて閉じる。段の中の PR ごとの経過は段の設計書だけに「PR N を実装した（V-NNNN、C-…）。次は …」の 1 行で書き、段の一覧（[design-skill-stages.md](design-skill-stages.md)）の経過には、段ごとに 1 行（起案・決定・閉じた日と段の設計書）を書き、段の出来事のときだけ直す。設計書の経過の書き方は AGENTS.md「文書の書き方」。

### 1.4 実装する

- **語彙を足すとき**。1 段ごとに `npm test` を通す。
  1. `skills/types/` の型と、`skills/parse/` の検証（入口は `skills/parse/definition.ts` の `parseSkillDefinition`）、その単体テスト。どちらも語彙の種類ごとのファイルに分かれていて、同じ名前のファイル（`types/trigger.ts` と `parse/trigger.ts` など）を対で触る。効果の種類を足すときは、`types/definition.ts` の `SkillEffect` と `SKILL_EFFECT_KINDS` にも足す。種類ごとのファイルを新しく足すときは、入口の `skills/types.ts` に `export *` の行を足す。ファイルどうしの読む向きと、種類をまたぐものの置き場所（`types/definition.ts`）は `skills/types.ts` の冒頭にある。stat には対の `parse/` のファイルが無い（`types/stat.ts` の一覧と、それを読む性質の判定の一覧を見る）。
  2. 解決（`skills/resolve/` ほか。入口は `skills/resolve.ts`）と、共通のフレームループ（`sim/frame/`）。
  3. **早送りへの知らせ**。1 パス目（`sim/effects/`・`sim/frame/firstPass/`）に、フレームで何かをする仕組み・きっかけ・件の条件を足したら、`QuietWatch`（`sim/frame/quiet/watch.ts`）に知らせる。忘れると、早送りがそのフレームを飛ばして、値が黙ってずれる。
     - 起きるフレームが決まったら `stopAt`、件の付き・切れで起きるなら `watchItemEdges`（見る状態が決まっていれば渡す。渡さないと、全部の件の境目で止まって遅くなる）、射撃の回数なら `count`、件の列の外の値（カウンタ・HP の割合など）で件が変わるなら `changedOutside`。どれにも当てはまらなければ `unsupported`（その部隊は早送りしない。遅くなるだけで、値はずれない）。`watchItemEdges`・`count`・`unsupported` は、フレームのループの前の準備で呼ぶ（ループの中で呼んでも間に合わない）。
     - 射手の状態機械（`sim/frame/` の `shooter.ts`・`cadence.ts`・`firing.ts`）を変えたら、`quiet/kernel.ts` の写しと、`quiet/frames.ts` の状態の受け渡しも直す。
     - 下の「定義を書く」で、その語彙を使う定義を置いた後に、`QUIET_SECONDS=300 npx vitest run --project core-isolated quietFrames`（無作為の部隊で、早送りのある・なしを比べる）が通ることを確かめる。定義が無いうちは、新しい機構を通らない。
  4. **既存のテストが数値を変えずに通る**ことを確かめる（退化）。
  5. CLI の表示（`packages/core/scripts/sim-run/` のラベル `labels.ts` と表 `tables.ts`。足した形はテストにも足す）。画面には効果の一覧を出さない。
- **定義を書く**
  - `data/skills/{resourceId}.json` を置く。定義のあるキャラの一覧はディレクトリから決まる（道具とテストは `scripts/defined-skills.ts`、画面は生成物の `data/skills/support.json`）。手元の画面で新しい定義を読むには `npm run records:minimal` を回す（生成物を作り直したまま残す。`records:check` は PR のブランチの版に戻す）。
  - 数値は書かず、`ref` で説明文の値を指す。
  - スロットの対応状況（`support`）は書かない。効果の有無と、未対応（`unimplemented`）の notes の有無から読み込みで決まる（`supported`・`partial`・`unsupported`・`noEffect`。[design-skill-note-kinds.md](design-skill-note-kinds.md) 2.2 節）。効果の無いスロットには、理由の notes が要る。
  - いつも満たすとみなした条件は、効果の `assumes` に書く。
  - **バフかデバフか**（`buffType`）を、`timed` の全部（名前 `state` のある状態の付与も）に書く。付いた相手にとってどうかを、説明文だけで決める。計算でどう扱うかは見ない。計算に入れていない中身も、説明文にあれば見る。同じ名前の付与は同じ値にする。
    - `buff`: 有利なことだけが書いてある（能力の▲・回復・免疫・無敵・標的からの除外・貫通特化・装弾数無限・有利な値への固定）
    - `debuff`: 不利なことだけが書いてある（能力の▼・気絶・敵の受けるダメージ▲）
    - `unknown`: 1 つの効果に、有利と不利の両方が書いてある（「〜と引き換えに」「〜代わりに」）
    - `none`: どちらとも書いていない（攻撃の機能・モードや弾の目印・挑発・バリアとデコイの本体・増加と減少の両方の無効）
    - 値を読む判定（デバフ解除・免疫・スタック可能な効果の増減）と、録画で確かめるまでの例外は `skills/buffType.ts` にだけ置く。
  - 説明文の言い回しと語彙の対応は [skill-phrases.md](skill-phrases.md) の表で引く（語彙を足したときの決まりの置き方も、その冒頭）。
  - 根拠の結論の ID は、効果と notes の `claims` に書く（3 節）。結論を作ったとき（[verification-guide.md](verification-guide.md) 8 節）に書き足す。解釈の結論を先に `仮説`・等級 `推論` で作って ID を書いてもよい。
  - `checkedAt` は説明文を読んだ日。
- **テスト**
  - DSL の単体テストは `skills/__tests__/<名前>.test.ts`。定義の検証エラーと、Lv ごとの解決値を見る。
  - 定義済みのキャラ全部を見て ID を並べるテスト（`trina.test.ts`・`jackal.test.ts` の印の付くバースト）は、インラインのスナップショット。キャラを足して落ちたら、出た差分が意図どおりかを見て `npx vitest run <ファイル> -u` で書き換える。
  - 編成のテストは `__tests__/<名前>Team.test.ts`。そのキャラを含む実戦的な編成で、そのキャラの効果（窓・発動・付与）を見る（例は `a2Team.test.ts`）。射撃の列がどのグループにも 1 回ずつ入ることは、計算（`runSimulation`・`simTeamResult`）が毎回確かめるので、テストには書かない。効果を見ない編成を回すだけなら `describeRuns`（計算を通ることを見る。ほかのテストで回す編成は渡さない）。
  - データの読み込み（キャラ・定義・マスタ）は `__tests__/data.ts`（`characterOf`・`rawDefinition`・`readData`）、枠・編成・敵は `__tests__/teamHelpers.ts`（`fixedSlot`・`fixedTeam`・`fixedEnemy`・`rangeEnemyWithEvents`）の道具を使い、テストの中に同じ道具の写しを作らない。そのテストの枠が既定と違う所は、`fixedSlot` の options に書く。
  - **テストに実測値を直書きしない**。実測との比較は観測値と照合ランナーで行う（[verification-guide.md](verification-guide.md) 6・7 節）。
- **キャラ固有の分岐をコアに置かない**。実測でしか決まらない値（バーストの遅れの `burstDelays.ts` の `MEASURED_BURST_DELAYS` など）は、表の 1 行にして結論の ID を添える。表の注記（遅れの表・状態の目録も）は、キャラ名（とスロット）と、値や定義から読めないこと（未測定・モデルの都合で実測と違う値にした理由など）だけにする。数値の出どころは結論で引く。

## 2. 検証の流れ（スキル定義に固有のこと）

- 起案から PR までは [verification-guide.md](verification-guide.md) のとおり。スキルの検証では、話題を `スキル・キャラ固有` にし、問いを「<キャラ> のスキルを <解釈> と読んで、モデルは実測と合うか」にする（解釈が割れる行ごとに仮説を分ける）。
- 既存の録画で確かめられるときは、1.4 の実装の後、既に読んだ観測値か読み直した観測値と比べ、合わない点だけを追加で撮る（確定にできる条件は [verification-guide.md](verification-guide.md) 2.2 節。紅蓮BS の例は [design-stage11-scarlet-bs.md](design-stage11-scarlet-bs.md) 1 節）。
- 効果が合わなかったときは、根拠のある別の解釈で定義を直すか、未解明のまま効果を定義から外す・スロットを `partial` にして notes に書く。
- PR の題名は `スキル: <キャラ名>（V-NNNN、C-NNNN）`（`records:close` が案を出す）。

## 3. 結論の書き方

- 結論は `records/claims/C-NNNN.json`。話題は `スキル・キャラ固有` にする。
- 1 件に書く解釈は 1 つ（例: 「クラウンの S2 の回復は、HP が満タンでも適用されたことになる」）。1 件で同じスロットの複数の効果を指してよい。
- **効果との対応は定義の側に書く**。効果と notes の `claims` に、根拠の結論の ID を並べる（例: `"claims": ["C-0413", "C-0461"]`）。
  - 正は定義の `claims`。効果を並べ替えたり足したりしても、ID は効果と一緒に動くので古くならない。結論の側からは生成物で引く: [claims.md](claims.md) の「定義」の行と、キャラ × スロットの一覧 [skills.md](skills.md)（どちらも `npm run records:check -- --keep-generated` で手元に作り直す）。
  - 結論の `model` には、定義のファイル（`data/skills/830.json`）と、定義の外の置き場所（コード・定数）を書く。効果の場所（`skill1 の effects[0]`）は書かなくてよい（書いたときは、下の検査で突き合わせる）。
  - notes にも `claims` を書ける（「ダメージに関係しない」「同じ部隊の味方がいない編成では起きない」などの判断の根拠）。`assumes` は効果の `claims` で指す。
  - 1 つの効果を複数の結論が裏付けてよい（1 tick の値の結論と、tick の時刻の結論など）。
  - notes・assumes の文には、説明に要るとき（値の出どころなど）のほかは ID を書かない。結び付きは `claims` で持つ。
  - notes と assumes の文は画面に出る。録画の番号や本数は書かず、「実機」「実測」「確かめた範囲」で書く（根拠は `claims` で持つ）。
- **検査**（`npm run records:check` と `npm test`。`packages/core/src/records/skills.ts`）
  - `claims` の形（`C-` と 4 桁以上の数字・1 つ以上・重複なし）は、定義の読み込み（`parseSkillDefinition`）で弾く。
  - 指した結論が無い・`棄却` なら落ちる。棄却したら、置き換えた結論の ID に差し替える。
  - `棄却` でない結論の `model` が定義の場所（`skill1 の effects[0]`・`treasureSkills.burst の effects[1]`・`skill1 の notes`・`全スロットの notes`）を書いていれば、その場所が定義にあり、その `claims` がその結論を指していないと落ちる。ファイルだけを書いていれば、そのファイルのどこかの `claims` が指していないと落ちる。
  - `claims` の無い効果は落とさない（Stage 11 までの定義。0 節）。skills.md に「根拠なし」と出る。
- 説明文をそのまま読んだだけの効果（倍率・秒数・トリガー・対象が一意なもの）は、1 件にまとめてよい（例: 「<キャラ> の burst の効果は説明文どおり」）。

## 4. PR の前の確かめ

- [ ] 説明文の全行が、定義の効果か notes のどちらかに入っている
- [ ] 効果の `assumes` と、notes の種類（`kind`）が実態と合っている（[skills.md](skills.md) の対応状況が意図どおり）
- [ ] 定義のどの効果にも `claims` がある（[skills.md](skills.md) のそのキャラに「根拠なし」の効果が残っていない）
- [ ] 既存のテストの数値が変わっていない（変わったときは [verification-guide.md](verification-guide.md) 付録 B）
- [ ] 実戦的な編成で、そのキャラの効果が意図どおりに出るテストがある
- 閉じる前の検査と CI と同じ確認は [verification-guide.md](verification-guide.md) 9 節。最小構成の警告で落ちたら、効かない理由を結論の `minimal` に印として書くか、仮説にする（[design-minimal-relevance.md](design-minimal-relevance.md) 11.3 節）
