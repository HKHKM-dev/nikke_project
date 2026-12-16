# 設計書: シラツルの誓約解除で誓約違反立証を外す（解除のきっかけ `{ applied }`）

- 関連: [design-heal-trigger-vocab.md](design-heal-trigger-vocab.md) 2.4 節（シラツルの定義）、[design-skill-stage1.md](design-skill-stage1.md) 1.2 節（解除 `removeState`）、[design-skill-stage4.md](design-skill-stage4.md) 1.1 節（`{ applied }` の段）、[design-mint-prika.md](design-mint-prika.md) 2.3・2.5 節（`{ applied }` の条件と延長）、V-0931・V-0963
- 作成日: 2026-12-17
- 状態: 承認待ち

## 0. 範囲

V-0963（録画 1551・1552）で、シラツル（620）の誓約違反立証のスタック（与えるHP回復量▼）は、誓約解除になると外れ、その後ほかの味方の回復を受けても付き直さないと分かった。いまの定義（`data/skills/620.json` の skill1 の effects[0]）は誓約違反立証を戦闘の終わりまで外さないので、誓約解除の後のシラツルのバーストの回復を 0.7 倍に出す。これを直す。

与ダメージへの影響は、HP を読む効果のある編成で、シラツルが誓約解除になった後のバーストの回復の量だけ（notes の indirect の hp）。

## 1. いまの語彙で書けるもの・書けないもの

- 付き直さない（誓約違反立証免疫）は書ける。付与の条件 `selfState: { state: "terminatedContract", present: false }` を誓約違反立証の付与に足す。
- 外すのは書けない。
  - 解除（`removeState`）は、きっかけ `{ applied }` を受けない（`parse/state.ts` の `parseRemoveStateEffect`）。
  - 誓約解除は `{ applied }` の付与で付く。`{ applied }` の付与で付いた記録は、ほかの `{ applied }` を起こさない（連鎖させない。`holders/fire.ts` の `dispatchApplied` が `chainedApplications` を飛ばす）。なので「誓約解除が付いた時」をきっかけにしても発火しない。
  - フルスタックのきっかけ `{ fullStack }`（スタックを全部外す）は、付与が射撃の回数のきっかけの状態にしか書けない。誓約違反立証のきっかけは `healedByOthers`。
  - 状態の付与の維持の終わりに「ほかの状態が付くまで」は無い（`{ stateEnd }` はほかの状態が終わった時で、スタックする付与には書けない）。

## 2. 案

### 2.1 外し方

- **A（推奨）: 解除 `removeState` に `{ applied }` を書けるようにする**。発火は、ほかの `{ applied }` の効果と同じく `dispatchApplied` が付いた記録から行う（`{ applied }` の付与で付いた記録からは発火しない決まりはそのまま）。閉じるのは解除のいまの決まりどおり、発火のフレーム f の次（f + 1）。条件は、付与の `{ applied }` と同じく前のフレームまでに付いた件を見る。
  - シラツルの定義: S2 に解除を足す。`{ kind: "removeState", state: "proofOfViolation", trigger: { applied: "proofOfViolation" }, condition: { selfState: { state: "proofOfViolation", stacks: "full" } }, target: "self" }`。きっかけと条件は誓約解除の付与と同じなので、誓約解除が付くのと同じ時に発火する。
- B: 状態の付与の維持の終わりに「〈状態〉が付くまで」（`{ stateStart }`）を足し、誓約違反立証の維持にする。スタックする付与の維持の終わりを、ほかの状態の記録から作る仕組みが新しく要り、A より広い。
- C: 直さない。定義の assumes を直し、外れることを未実装と書く。根拠のある変更なので採らない（AGENTS.md「事実と記録」）。

### 2.2 付き直さない

- 誓約違反立証の付与に条件 `selfState: { state: "terminatedContract", present: false }` を足す（1 節）。誓約解除は戦闘の終わりまで続くので、免疫の窓は誓約解除の窓と同じ。

### 2.3 比べ方

- 回復の量を出す指標が無い（`metrics/skillHits.ts` の回復の指標は回数と時刻だけ）。枠の n 回目の回復の名目の量（発動者の最終最大HP × 割合 × (1 + 与えるHP回復量)）を出す指標 `healAmount` を足し、録画 1551・1552 のシラツルのバーストの回復（`1551-01`・`1552-01` の値）と比べる観測値を足す。手で押したバーストの時刻は、V-0931 と同じく入力の観測値にする。

## 3. 実装

- 読み込み（`parse/state.ts`）: `parseRemoveStateEffect` が `{ applied }` を受ける（`parseAppliedTrigger`）。対象は自分だけ（使い手がシラツルだけ）。
- 件の一覧（`skills/holders/`）: `{ applied }` の解除を `dispatchApplied` の出どころに入れ、発火したら解除と同じく f + 1 で件を閉じる。段は見る状態の付与の段の後（`appliedStagesOf`）。
- 定義（`data/skills/620.json`）: 2.1 節 A の解除と、2.2 節の条件。assumes を直し、結論の ID を書く。
- 指標（`metrics/skillHits.ts`）: `healAmount`（2.3 節）。
- テスト: 読み込み（`{ applied }` の解除が書ける・自分以外は書けない）、件の一覧（付いた次のフレームに閉じる・`{ applied }` の付与で付いた記録では発火しない）、シラツルの編成で誓約解除の後のバーストの回復の量。

## 4. 論点

1. **外し方**（2.1 節）。推奨: A（解除に `{ applied }`）。
2. **`{ applied }` の解除の対象**。推奨: 自分だけ（使い手が増えたら広げる）。代わりの案: 解除のいまの対象（自分・味方全体・敵）を全部受ける。
3. **比べ方**（2.3 節）。推奨: 指標 `healAmount` を足して、バーストの回復の量をモデルと比べる。代わりの案: 指標を足さず、観測値は記録にとどめる（結論は確定にできず仮説のまま）。

## 経過

- 2026-12-17: 起案。
