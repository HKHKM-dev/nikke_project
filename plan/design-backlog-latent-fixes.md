# 設計書: 効く組の無い計算の食い違い（backlog 5 節の 4 件）を直すか残すか

- 関連: [design-full-charge-fold.md](design-full-charge-fold.md) 3.2 節（部分チャージの発から外す項）、[design-stat-lock.md](design-stat-lock.md) 3.4 節（値の固定を当てる所）、[design-sakura-bis.md](design-sakura-bis.md) 8.3 節（スタックする dot の `atApplication`）、[backlog.md](backlog.md) 5 節
- 作成日: 2026-11-29
- 状態: 完了

## 1. 範囲

- backlog 5 節に残っていた 4 件は、どれも「いまの定義には効く組が無い」ので残していた。使い手が出たときに見落とさないよう、1 件ずつ、直す手間・壊す危うさ・テストで留められるかを見て「いま直す」か「残す」かを決める。
- 残すものは、効く組を読み込み（`skills/parse/`）で止める形にし、止めていることをテストで留める。止めていれば、使い手が定義を書いた時点で読み込みが落ち、食い違ったまま計算されることは無い。

## 2. 決定と理由

### 2.1 照合の指標が部分チャージの発を見ない（直す）

- 決定: 照合の指標 `hitDamage`（と、それを使う `hitDamageAtShot` など）・`fixedShareHitDamage` の比・`perShotHitDamage` は、引数のフレームが枠の部分チャージの発なら、2 パス目と同じくその発の値（`partialChargeTriggerDamage` を通した 1 トリガーの値）から 1 回の値を出す（`records/observations/metrics/damage.ts` の `shotTriggerAt`）。部分チャージの発でないフレームは区間の値のまま。
- 理由: 2 パス目（`sim/engine.ts` の `shotParts`）は部分チャージの発を、チャージの進みで縮めた通常攻撃の値と、フルチャージの発にだけ乗る項（`fullChargeShot` の射撃ごとの倍率ダメージ・固定ダメージ）を外した値で出す。指標がこれと違う値を出すと、モデルに無いダメージと比べてしまう。直しは指標の中の 1 か所で、2 パス目の関数をそのまま呼ぶので壊す危うさが小さい。
- `hitDamage` も同じ食い違いを持っていた（通常攻撃の値をフルチャージの値で出す）ので、同じ関数で直した。いまの比べる観測値はどれも部分チャージの発から離れたフレームを指すので、残差は変わらない（3 節）。
- テスト: `__tests__/fullChargeFold.test.ts`（部分チャージの発のフレームで、`hitDamage` が縮めた通常攻撃の値を出し、`perShotHitDamage` がフルチャージの発ごとの追加ダメージを出さない）。

### 2.2 値の固定を当て直さない所（直す。2 パス目の 2 つは効かないことを確かめて残す）

- 食い違いは 3 つ。どれも、固定（timed の `lock`）を当てるのが持ち主の和を作る 3 か所（`skills/holders/views.ts` の `firingBuffs`・`damageBuffsAt`、`skills/timeline.ts` の `buildSegments`）だけで、ほかの所は止めた▲も数えることから来る。
  1. 条件 `selfBuffed` ときっかけ `{ buffApplied }` は、固定で止めた▲も「付いた」「増加状態」と数える。
  2. 区間の表示は、止めた常時の効果（スキルの passive）の量を 0 にしない。
  3. `frame/plan.ts` の `withSameActivationEffects`・`withEarlierSequentialEffects` は、区間の和（固定を当てた後）に burst スロットの小片を足すとき、固定を当て直さない。
- 決定 1: 読み込みで止める。値の固定のある定義は、同じ stat を条件 `selfBuffed` ときっかけ `{ buffApplied }` で見られない（`skills/parse/crossChecks.ts` の `validateLockReaders`）。
  - 理由: 固定は自分にだけ付き（対象 `self`。design-stat-lock.md 3.1 節）、`selfBuffed` は効果の出どころの枠、`{ buffApplied }` は持ち主自身に付いた▲を見るので、効く組は定義 1 件の中で閉じる。読む所を固定に合わせて直すには、付いた記録（`skills/holders/fire.ts`）と段 1 の件の判定（`conditions.ts`）の両方に、持ち主の固定の窓を引く読み口を足す必要があり、使い手のいない今は手間に見合わない。出たら、読む所が固定の窓の中の▲を数えない形にして、この検査を外す。
- 決定 2: 直す。固定で止めた常時の効果も、区間の効果の一覧に残して足した量を 0 にする（`buildSegments`。timed の効果と同じ。design-stat-lock.md 7 節の論点 3）。
  - 理由: 一覧の量は表示だけが読み（最大HP の量だけは `hpViews.ts` が読むが、固定の stat ではない）、計算は変わらない。直しは 1 行。育成の効果層（OL・キューブ）は区間の一覧に出ないので、直すものは無い。
- 決定 3: 直さない。2 つの関数が足した和を読むのは、バーストの倍率ダメージと、下位効果のスタック適用の追加ダメージだけ。固定できる stat（チャージ速度・リロード速度）を読むのは、1 パス目の射撃の長さ（`frame/firing.ts`）と通常攻撃のチャージダメージ（`applyChargeBuffs` のチャージ速度の超過分）だけで、どちらも固定を当てた和を読む。倍率ダメージの式はこの 2 つの stat を読まないので、当て直さなくても値は変わらない。
  - 固定できる stat を倍率ダメージが読むようになったら（stat を足すか、倍率ダメージの式に入れたら）、2 つの関数の後で固定を当て直す。
- テスト: `skills/__tests__/statLock.test.ts`（読み込みの検査と、止めた常時の効果の量）。

### 2.3 倍率ダメージと持続ダメージの発火のフレームの選び方（残す。読み込みで止まっている）

- 食い違い: 2 パス目の倍率ダメージ（`frame/plan.ts` の `damageEffectHits`）と持続ダメージ（`dotHits` の `dotApplicationFrames`）は、発火のフレームをきっかけの種類ごとに別々に選ぶ。持続ダメージは〈状態〉の終わり（`{ ended }`）・フルスタックの消費（`{ fullStack }`）・自分の状態の数える窓（`during: { state }`）・回数の間隔の変更（`cycleEvery` の `shotCounts`。`everyAt`）を受けない。
- 決定: 残す。4 つとも持続ダメージの読み込みで止まっている。`{ ended }`・`{ fullStack }`・`during` は持続ダメージのきっかけの読み込み（`parseTrigger` の options）が受けず、`everyAt` は `cycleEvery` の検査（`crossChecks.ts` の `validateCountTriggersEvery`）が、変える先のスロットの射撃の回数のきっかけを damage・shotPause・counterChange に限る。止めていることを `skills/__tests__/sakuraBis.test.ts` に留めた。
- 理由: 持続ダメージの付くフレームを選ぶのは、2 パス目の `dotHits` のほかに、名前の付いた状態の件（`skills/holders/sources.ts` の `createEnemyStateSources`）と 1 パス目のゲージ（`frame/firstPass/gaugeEffects/dot.ts`）があり、どちらも同じ 4 つを受けない。2 パス目の選び方だけを倍率ダメージと 1 つにすると、この 2 か所とずれる新しい食い違いを作る。3 か所を揃える直しは使い手のいない今は手間に見合わない。
- 使い手が出たら: 発火のフレームを選ぶ関数を 1 つにして `damageEffectHits` と `dotHits` から呼び、名前の付いた状態の件と 1 パス目のゲージにも同じきっかけを追わせ、読み込みの制限を外す。

### 2.4 スタックする dot の `atApplication` の刻み（残す。読み込みで止まっている）

- 食い違い: スタックする dot の `atApplication`（付けるたびに 1 スタックぶんの tick と、刻みの数え直し。`frame/dot.ts` の `stackingApplicationTicks`）は 2 パス目の tick だけが持つ。付いている区間（`dotActiveSpans`）と 1 パス目のゲージ（`dotTickTracker`）は、刻みを最初の付与から数える規則のまま。
- 決定: 残す。この形の dot は、名前の付いた状態（`state`）とゲージ（`gaugeOnApply`・`gaugeOnApplyDelayFrames`・`gaugeOnTick`）を持てない（`skills/parse/dot.ts` の `parseDotTickShape`）。止めていることは `skills/__tests__/sakuraBis.test.ts` に留めてある。
- 理由: `dotTickTracker` は「返した tick は変わらない」約束で 1 パス目のゲージを tick のフレームに予約する（ループの中で予約する）。刻みを付けるたびに数え直すと、前に返した tick のうち次の付与より後のものが取り消しになり、この約束が崩れる。直すには、予約を取り消せる形にゲージの予約を作り直す必要があり、使い手のいない今は手間に見合わない。
- 使い手が出たら: 付いている区間は `restartDotTicks` と同じ刻みで終わりを出し、ゲージは次の付与で後の予約を取り消せる追跡にして、3 か所の刻みを揃え、読み込みの制限を外す。

## 3. 確かめたこと

- `npm test` と `npm run records:check` が通る。
- `npm run records:residual -- --all --base origin/main --exact` で、全部の観測値の予測と判定が変わらない（丸めの下の変わりも無い）。

## 4. 経過

- 2026-11-29: 起案・実施。2.1 節と 2.2 節の決定 1・2 を直し、2.2 節の決定 3・2.3 節・2.4 節を残した。backlog 5 節の行は、残した 2 件（2.3・2.4 節）だけにした。
