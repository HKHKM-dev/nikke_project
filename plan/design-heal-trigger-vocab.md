# 設計書: 回復のきっかけの語彙（ナユタ S1 の自分の回復・シラツルの誓約解除）

- 関連: [design-nayuta.md](design-nayuta.md) 5 節の論点 3、[design-heal-vocabulary.md](design-heal-vocabulary.md)（回復を 1 つの `heal` にまとめる）、[design-hp-heal-restore.md](design-hp-heal-restore.md)（量で追う回復 `casterFinalMaxHp`）、[design-mint-prika.md](design-mint-prika.md) 2.6・2.7 節（即時効果の `{ applied }` と、回復の発火の条件）、[design-stage11.md](design-stage11.md) 3.3 節（回復は件の登録の前に当てる）、V-0666（ナユタ）・V-0899（シラツル）
- 作成日: 2026-12-03
- 状態: 起案（オーナーの承認待ち）

## 0. 範囲

回復のきっかけの語彙が無いため `unimplemented` の notes になっている 2 件を片付ける。

| キャラ・スロット      | 説明文（回復のきっかけの部分）                                                                                                                                                                                                                            | いまの notes                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ナユタ（223）S1       | 記憶吸収が適用される時、自分にスキル発動者の最終最大HP の 25% 回復                                                                                                                                                                                        | heal のきっかけに `{ applied }` が書けない                                           |
| シラツル（620）S1・S2 | S1: 自分が発動した効果でない回復効果が適用された時、自分に誓約違反立証（最大 3 個・持続）。S2: 誓約違反立証が最大数なら、自分に誓約解除（持続）。S1 の回復独占誓約は「自分が誓約解除状態でない時のみ」で、S2 の回復は「回復独占誓約状態の味方全体」に付く | きっかけ（自分が発動した効果でない回復）と「〈状態〉でない時のみ」の持続の語彙が無い |

## 1. いまの語彙で書けるもの・書けないもの

- 即時効果の `{ applied }` は、CT▼▲（`cooldownReduction`）にだけ書ける（`parse/instant.ts` の `parseInstantEffect`）。1 パス目の発火の追跡（`frame/firstPass/instants.ts` の `instantTracker`）は、種類によらず `{ applied }` を件の一覧の `appliedAt` で読める。
- ただし回復は、件の登録（`lists.registerFrame`）の**前**に当てる（`frame/firstPass/frameEvents.ts` の `applyHeals`。同じフレームの `healed` のきっかけが読むため）。`appliedAt` は登録の後でないと、そのフレームに付いた状態を返さない。CT▼▲ は登録の後のループ（`applyInstants`）で当てるので読める。
- 回復の発火の条件 `condition.selfState: { state, present: false }`（「自分が〈状態〉でなければ」）は、`heal` に書ける（`CONDITION_KEYS_OF.selfStateOnly`）。
- 常時の効果（`passive`）の `while.selfState` は `present: false` を書けない（「〜でない時のみ」の使い手がいなかった）。
- きっかけ `healed`（回復効果が適用された時）は、回復の出どころを区別しない（自分が発動した回復でも起きる）。
- 状態の付与は、`{ applied }` のきっかけと、条件 `selfState: { state, stacks: "full" }` を書ける。

## 2. 案

### 2.1 heal のきっかけ `{ applied }`（ナユタ）

- `heal` に `{ applied: 〈状態〉 }` を書けるようにする（CT▼▲ と同じく、`parseAppliedTrigger` で読む。出どころの枠に状態が付いた時。`{ applied }` の付与で付いた記録は数えない）。
- 当てるフレーム（論点 1）:
  - **A1（推奨）: 状態が付いたフレームの次のフレーム**。回復は件の登録の前に当てるので、次のフレームの `applyHeals` で、前のフレームに付いた記録（`appliedAt(…, f − 1)`）を読む。回復を受けた枠の `healed` も次のフレーム。射撃の回数起点の回復がほかの枠に次のフレームに届く規則（`healFrameOf`。V-0490）と同じ向きのずれ。
  - A2: 同じフレームに当てる。件の登録の後にもう一度回復を当て、`healed` のきっかけを読む件をもう一度登録する。1 パス目の手順が 1 段増え、回復と `healed` の順番で閉じる決まり（design-stage11.md 3.3 節）が崩れる。
- 1 フレームの違いは録画で見分けられない（回復の数字の読みは ±3f。V-0501）。ナユタ自身に回復を受けた時の効果が無いので、ナユタだけの編成では与ダメージに効かない（HP の割合を読む効果と組んだ時だけ効く）。

### 2.2 きっかけ「自分が発動した効果でない回復効果が適用された時」（シラツル）

- **B1（推奨）: 文字列のきっかけ `healedByOthers` を足す**。`healed` と同じく、その枠が回復を受けたフレームに起きるが、出どころの枠が自分の回復は数えない。1 パス目の出来事（`FrameEvents`）に、枠ごとの「ほかの枠の回復を受けた」を足し、流し直し（`replayEvents`）は回復の記録（`HealRecord` の `sourceSlotIndex`）から作る。書けるのは `healed` と同じ効果（timed・状態の付与など）。
- B2: `healed` をオブジェクト `{ healed: { from: "others" } }` にする。いまの `healed` の書き方（文字列）と 2 通りになる。
- 遮蔽物 HP 回復（`coverHealed`）は回復効果に数えない（いまの `healed` と同じ）。

### 2.3 「〈状態〉でない時のみ」の持続（シラツル）

- **C1（推奨）: 足さない**。誓約解除で止まるもののうち、与ダメージの経路にあるのは S2 の回復（回復を受けた時の効果を持つ味方の発動を変える）だけで、これは回復の発火の条件 `condition.selfState: { state: "oathReleased", present: false }` で書ける（1 節）。S1 の回復独占誓約（最大HP▲）は、それ自体は与ダメージを変えない間接の notes（HP の経路）のままで、定義しないので `while` の `present: false` は要らない。
- C2: `while.selfState` に `present: false` を足し、S1 の最大HP▲も定義する。使い手がシラツル 1 体で、最大HP▲を読む効果と組む編成が無い。

### 2.4 シラツルの定義（撮るまで入れない）

語彙が揃った後の書き方は次のとおり。根拠が無い（ほかの味方の回復を受ける録画が無い。V-0899「分からないこと」）ので、撮るまで定義しない（AGENTS.md「事実と記録」）。notes を「語彙はあるが撮っていない」の形に直す。

- S1: 状態 `oathViolationEvidence`（自分・`trigger: "healedByOthers"`・最大 3 スタック・持続・中身は与える HP 回復量▼）。
- S2: 状態 `oathReleased`（自分・`trigger: { applied: "oathViolationEvidence" }`・`condition.selfState: { state: "oathViolationEvidence", stacks: "full" }`・持続）。S2 の回復（フルチャージ 3 回ごと）に `condition.selfState: { state: "oathReleased", present: false }`。誓約違反立証の免疫は、誓約解除が戦闘の終わりまで続くので計算に効かない。
- 撮影の案（3.2 節）は V-0899 の「次に撮るもの」と backlog 1.3 節に書く。

## 3. 検証

### 3.1 ナユタ（読み直し。撮り足さない）

- 問い: ナユタの S1 の自分の回復は、記憶吸収が付くたび（3 秒ごと。上限の 30 スタックの後も）に起きるか。
- 録画 0948・0949（ナユタ単騎・操作・射撃場 3 分モード。V-0666）。操作枠の上の回復の数字（緑）を、V-0501 の読み方（純緑の画素の数）で読む。ナユタのほかの回復（S1 の HP 回復均等分配）は被弾で HP が減った時だけで、射撃場の単騎（操作枠）では的の攻撃が当たりうるので、量（最終最大HP の 25%）で分ける。
- 予測（読む前に固定する）: H1（2.1 節 A1）は戦闘開始から 3 秒ごと（177 ティックごと）に 59 回。H-cap（上限の後は起きない）は 30 回。指標は `healVideoFrame`・`healFrameCount`（V-0501）。C-0940（`{ applied }` は上限の後も起きる）からは H1 を見込む。

### 3.2 シラツル（撮影の案。いまは撮れない）

- 見たいこと: ほかの味方の回復を 3 回受けた後に、シラツルの S2 の回復（最終最大HP の 1.32%）が止まり、誓約解除の持続回復（0.24%・1 秒間隔）が始まるか。シラツル自身の回復は誓約違反立証を付けないか。
- 編成の案: シラツル（操作）+ 機構が確定した回復を持つ味方 1 体。ほかの味方の回復は、手で撃つバーストの回復だけにし、1 回目を、シラツルのフルチャージ 9 回（自分の回復 3 回）の後に撃つ（自分の回復も数えるなら、1 回目のバーストの前に誓約解除になる）。操作枠の上の回復の数字の量（発動者の最終最大HP の何 %）で、どの回復かを分ける（V-0456）。候補のキャラは撮影の依頼の時に決める。

## 4. 実装

- 型（`skills/types.ts`）: `HealEffect.trigger` に `AppliedTrigger`（型はすでに `EffectTrigger` に含まれる）。`BuffTrigger` に `healedByOthers`。
- 読み込み（`parse/instant.ts`）: `heal` も `parseAppliedTrigger` で読む。`{ applied }` の回復の対象は自分だけにするか（論点 4）。
- 1 パス目（`frame/firstPass/instants.ts`・`frameEvents.ts`）: `{ applied }` の回復は前のフレームの `appliedAt` を読む（A1）。`healedByOthers` の出来事を回復と同じ所で立てる。
- 流し直し（`skills/triggers.ts` の `replayEvents`）と発火（`createTriggerTracker`）に `healedByOthers`。
- 分類（`skills/catalog.ts`・`catalogDoc.ts`）と `plan/skill-phrases.md` に 2 行（`{ applied }` の回復・`healedByOthers`）。
- テスト: 読み込み（書ける・書けない）、1 パス目（`{ applied }` の回復が次のフレームに起き、`healed` を起こす。`healedByOthers` が自分の回復で起きない）、ナユタの定義の回復の回数。

## 5. 論点

1. **heal の `{ applied }` を当てるフレーム**（2.1 節）。推奨: A1（次のフレーム）。
2. **「自分が発動した効果でない回復」のきっかけの形**（2.2 節）。推奨: B1（文字列 `healedByOthers`）。
3. **「〈状態〉でない時のみ」の持続**（2.3 節）。推奨: C1（足さない。S2 の回復は発火の条件 `present: false` で書く）。
4. **heal の `{ applied }` の対象**。推奨: 限らない（CT▼▲ と違い、回復は味方全体に付く書き方が自然）。使い手はナユタ（自分）だけ。代わりの案: 自分だけに限る（使い手が増えたら広げる）。

## 経過

- 2026-12-03: 起案。
