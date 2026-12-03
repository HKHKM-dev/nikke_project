# 設計書: skills/types.ts を語彙の種類ごとのファイルに分ける

- 何のための文書か: スキル定義の型（DSL の語彙）を 1 つのファイルに置いている `packages/core/src/skills/types.ts` を、語彙の種類ごとのファイルに分ける変更の、今の構造・案と得失・論点・段・確かめ方
- 対象: `packages/core/src/skills/types.ts` と、そこに何があるかを書いた手引き（`plan/skills-guide.md` ほか）とコードのコメント。型の中身・名前・値と、計算は変えない
- 状態: 完了（10 節）
- 関連: [design-import-cycle.md](design-import-cycle.md)（`types.ts` と `skills/parse/` の循環を無くした。このファイルが `parse/` を読まない決まり）、[design-catalog-doc-split.md](design-catalog-doc-split.md)（同じ進め方で一覧の書く側を分けた）、[design-split-skill-holders.md](design-split-skill-holders.md)（並行する PR の衝突を減らす目的で、同じ分け方（4.2 節の案 1）を見送った）
- 作成日: 2026-12-03
- 調べた時点: main の b7774fd1

## 1. 背景と目的

- `skills/types.ts` は 3,311 行（222KB）で、リポジトリのコードでいちばん大きい。行の半分強はコメント（語彙の決まりと根拠の ID）。
- この 3 か月で 248 回変わった。一緒に変わることが多いのは `frame/firstPass.ts`（77 回）・`skills/holders.ts`（67 回）・`skills/catalogDoc.ts`（62 回）・`apps/web/src/skillLabels.ts`（57 回）で、どれも語彙を 1 つ足すたびに触る所（`npm run code:survey -- --only cochange`）。
- 語彙を足す人は、3,311 行の中から、足す種類（stat・きっかけ・条件・効果の種類）の場所を探して書く。読み込みの検査（`skills/parse/`）は効果の種類ごとのファイルに分かれているのに、型の側は 1 つのファイルにある。
- 目的は、**語彙の種類ごとに、型と決まりのコメントを 1 つの短いファイルで読めるようにすること**。読む側（テストを含めて約 155 ファイル）と計算は変えない。
- 同じ分け方は、並行する PR の衝突を減らす目的では効かないとして見送った（[design-split-skill-holders.md](design-split-skill-holders.md) 4.5・5 節。衝突は同じ宣言の中で起きるので、ファイルを分けても減らない）。この変更の目的は衝突を減らすことではなく、読みやすさにある。衝突が減らない見立ては、この変更でも変わらない。

## 2. 今の構造

### 2.1 ファイルの中身

宣言の並びは、おおよそ次のまとまりになっている（行は 8 行目の版で、先頭のコメントを含む）。

<!-- prettier-ignore -->
| 行 | 中身 |
| --- | --- |
| 1〜12 | 冒頭のコメント・import・`SkillSlot` の再 export・`SKILL_SLOTS` |
| 13〜360 | stat の一覧（`BUFF_STATS`）と、stat の性質の一覧と判定（`FIRING_STATS`・`isFlagStat` など）、`BuffScaling` |
| 361〜513 | 対象（`BuffTarget`・`BUFF_TARGETS`・絞り込みの欄 `FixedTargetFields`・`TargetCountFields` など） |
| 514〜579 | 編成の条件（`BurstStepMixCondition`・`SquadCondition`・`WithCharacterCondition`）、対応状況と notes の種類（`SkillSupport`・`SKILL_NOTE_KINDS`・`INDIRECT_PATHS`） |
| 580〜646 | 常時の効果（`PassiveEffect`）と `WhileCondition` |
| 647〜1185 | きっかけ（`BuffTrigger`・回数・出来事・時間・状態のきっかけ、`EffectTrigger` と判定） |
| 1186〜1418 | 持続の効果（`TimedEffect`）・`Amplifies`・持続の終わり（`DurationUntil`・`GrantDurationUntil`） |
| 1419〜1611 | 条件（`EffectCondition`・自分の HP・状態・カウンタ・敵の状態） |
| 1612〜1915 | 倍率ダメージ（`BurstDamageEffect`・`DamageEffect`・`AccumulateSpec`） |
| 1916〜2155 | 即時の効果（`InstantEffect` の種類と `INSTANT_KINDS`） |
| 2156〜2302 | 使用武器の変更（`WeaponChangeEffect`） |
| 2303〜2363 | 段の循環（`CycleEffect`・`CycleEveryEffect`） |
| 2364〜2499 | 持続ダメージ（`DotEffect`） |
| 2500〜2642 | 射撃と別の攻撃・ゲージ・バースト段階（`AutoAttackEffect`・`BurstGaugeHitEffect`・`ShotPauseEffect`・`AllyGaugeAddEffect`・`CoverHealEffect`・`BurstReentryEffect`・`BurstStepChangeEffect`） |
| 2643〜3108 | 状態（中身・付与・解除・取り消し・延長・スタック・召喚・カウンタ、静的な状態の判定） |
| 3109〜3311 | 効果の全体（`SkillEffect`・`SKILL_EFFECT_KINDS`）、notes の効く先（`NoteEffect`）、定義（`SkillEntry`・`SkillDefinition`） |

- まとまりの中に、ほかの種類の宣言が混ざっている所がある: 対象のまとまりの中の `isFixedAttackScaling`、条件のまとまりの末尾の `noBuffStateReason`・`isMaxHpStat`（どれも stat の判定）。
- export は約 240 個。外から読むのは `skills/types.ts` だけ（`packages/core/src/index.ts` は `export *` で出す）。
- 読み込むのは `skills/counters.ts`・`states.ts`・`summons.ts`（どれも型だけ）と `../types.ts`。値の import は無い。

### 2.2 決まり

- このファイルは `skills/parse/` を読み込まない（`parse/` がこのファイルの値を読むので、読むと実行時の循環になる。`tools/code/import-cycles.test.ts` が見る。[design-import-cycle.md](design-import-cycle.md)）。
- 循環の検査が見るのは実行時に残る import だけ（`import type` の文は数えない）。

### 2.3 読み込みの検査の分け方

`skills/parse/` は、効果の種類ごとに次のファイルに分かれている: `attack`（autoAttack・shotPause・summon）・`common`・`condition`・`crossChecks`・`cycle`・`damage`・`definition`・`dot`・`effect`・`gauge`（burstGaugeHit・allyGaugeAdd・burstReentry・burstStepChange）・`instant`（即時の効果と coverHeal）・`notes`・`state`・`target`・`timed`（passive と timed）・`trigger`・`weapon`。

## 3. 案

### 3.1 守ること

- 型・値・関数の中身と名前を変えない。コメントは、宣言と一緒にそのまま移す（根拠の ID・設計書の節への参照を含む）。
- 新しいファイルは `skills/parse/` を読み込まない。新しいファイルどうしも、実行時の循環を作らない。
- 生成物・計算の結果は変わらない（型と値の置き場所だけの変更）。

### 3.2 入口

<!-- prettier-ignore -->
| 案 | 中身 | 得失 |
| --- | --- | --- |
| a | `skills/types.ts` は、新しいファイルを `export *` でまとめ直すだけの入口にする。読む側は今のまま | 読む側（テストを含めて約 155 ファイル）の import を変えない。差分が小さく、並行する PR が読む側に足した import と衝突しない。語彙を足しても入口は直さない（`export *`）。どの名前がどこにあるかは、エディタの定義へのジャンプで引く |
| b | 読む側の import を、新しいファイルに直に向ける。入口は無くす | 読む側の import から、どの種類の語彙を使うかが分かる。約 155 ファイル（うちテスト約 80）の import を書き換える（並行する PR と衝突しやすい）。`index.ts` の `export *` は全部のファイルを並べることになる |

### 3.3 分け方

<!-- prettier-ignore -->
| 案 | 中身 | 得失 |
| --- | --- | --- |
| a | `skills/parse/` に合わせ、効果の種類ごとに 15 ファイル（3.4 節） | 語彙を足すとき、`parse/` の同じ名前のファイルと対で触る。1 ファイルは約 60〜520 行。ファイルの数が多い |
| b | 粗く 4 ファイル（語彙の部品: stat・対象・条件・きっかけ／効果の種類の全部／notes／定義） | ファイルが少ない。効果の種類の全部が 1 つ（約 1,700 行）に残り、目的（短いファイルで読む）に届かない |

### 3.4 案 a のファイル（3.3 節）

`skills/types/` に置く。行は宣言と先頭のコメントの目安（import と冒頭のコメントは含まない）。

<!-- prettier-ignore -->
| ファイル | 中身 | 行 |
| --- | --- | --- |
| `stat.ts` | stat の一覧と性質の判定（`BUFF_STATS`〜`isAllyDecrease`・`isFixedAttackScaling`・`isMaxHpStat`・`noBuffStateReason`）、`BuffScaling`・`lostHpScaled` など | 約 340 |
| `target.ts` | 対象と絞り込みの欄（`TargetAdjacent`・`BuffTarget`〜`TargetCountFields`。`isFixedAttackScaling`・`isCountedTarget` は除く） | 約 120 |
| `condition.ts` | 編成の条件（`BurstStepMixCondition`・`BasicBurstStep`・`SquadCondition`・`WithCharacterCondition`）・`WhileCondition`・`EffectCondition` と判定 | 約 190 |
| `trigger.ts` | きっかけの全部（`BuffTrigger`〜`burstUsersEventOf`）と、状態の側にあった `EndedTrigger`・`CounterFullTrigger` と判定 | 約 510 |
| `timed.ts` | `PassiveEffect`・`EdgeShift`・`TimedEffect`・`Amplifies`・持続の終わり（`DurationUntil`〜`isStateEndUntil`） | 約 280 |
| `damage.ts` | 倍率ダメージ（`BurstDamageType`〜`splitsPerCount`） | 約 295 |
| `instant.ts` | 即時の効果（`CooldownReductionEffect`〜`INSTANT_KINDS`）と `CoverHealEffect` | 約 250 |
| `weapon.ts` | `WeaponChangeEffect` | 約 145 |
| `cycle.ts` | `CycleStep`・`CycleEffect`・`CycleEveryEffect` | 約 60 |
| `dot.ts` | `DotFirstTick`・`DOT_FIRST_TICKS`・`DotEffect` | 約 135 |
| `attack.ts` | `AutoAttackEffect`・`ShotPauseEffect`・`SummonEffect`・`summonCountsOf` | 約 80 |
| `gauge.ts` | `BurstGaugeHitEffect`・`AllyGaugeAddEffect`・`BurstReentryEffect`・`BurstStepChangeEffect` | 約 60 |
| `state.ts` | 状態の中身・付与・解除・取り消し・延長・スタック・カウンタ（`StateContentItem`〜`CounterChangeEffect`）と `isStaticStateGrant`・`isBattleLongGrant` | 約 340 |
| `notes.ts` | 対応状況と notes の語彙（`SkillSupport`・`SKILL_NOTE_KINDS`・`INDIRECT_PATHS`・`INDIRECT_PATH_NAMES`・`ClaimRefs`・`IndirectReads`・`NOTE_EFFECT_*`・`Unknown`） | 約 75 |
| `definition.ts` | `SkillSlot` の再 export と `SKILL_SLOTS`、効果の全体（`SkillEffect`・`BurstStepMode`・`BurstStepModeField`・`SKILL_EFFECT_KINDS`）、種類をまたぐもの（3.5 節）、`NoteEffect`・`SkillNote`・`deriveSkillSupport`、`SkillEntry`・`SkillDefinition`・`SkillSupportIndex` | 約 215 |

- 各ファイルの冒頭に、何の語彙かと、対になる `skills/parse/` のファイルを 1 行で書く。`skills/types.ts` の冒頭のコメント（DSL の説明・`parse/` を読まない決まり）は、入口に残す。
- ファイルの中の宣言の並びは、今の順のまま。
- 値を出さない（型だけの）ファイル（`weapon.ts`・`cycle.ts`・`gauge.ts`）も、入口では `export *` で出す（`export type *` と使い分けない。語彙を足して値が増えても入口を直さずに済む）。

### 3.5 種類をまたぐものの置き場所

意味の近いファイルに置くと、型だけの参照が 3 組のファイルの間で行き来する（実行時の循環ではないので、検査は落ちない）。

- `target` の `isCountedTarget` が、引数の型に `CoverHealEffect`（instant）と `RemoveDebuffEffect`（state）を読む。instant と state は target を読む。
- `notes` の `NoteEffect`（`SkillEffect['kind']`）と `deriveSkillSupport` が `SkillEffect`（definition）を読む。definition は notes を読む。

<!-- prettier-ignore -->
| 案 | 中身 | 得失 |
| --- | --- | --- |
| a | 3 つ（`isCountedTarget`・`NoteEffect` と `SkillNote`・`deriveSkillSupport`）と、定義を見て回る関数（`staticStatesOf`・`chargeTriggersOf`・`hasReloadEndEffect`・`burstReentryStepOf`・`burstStepChangeOf`）を `definition.ts` に置く | ファイルの間の参照が、型も含めて一方向になる（大まかに stat → 対象・条件・きっかけ → timed・notes → 効果の種類 → definition。効果の種類どうしにも attack → dot → timed・cycle → damage・state → timed・notes の向きがある）。`isCountedTarget` と `NoteEffect` は、意味の近いファイル（target・notes）から離れる |
| b | 意味の近いファイルに置き、型だけの循環を許す | 名前から置き場所を推しやすい。行き来する 3 組は、ほかの参照とつながって、8 ファイル（attack・definition・dot・instant・notes・state・target・timed）が入る型だけの循環 1 つになる（[design-import-cycle.md](design-import-cycle.md) 2.4 節と同じ数え方。そこの 8 組の外） |

### 3.6 手引きとコメント

- `plan/skills-guide.md`（冒頭と 1.4 節）・`plan/skill-phrases.md`（冒頭）・`plan/requirements.md`（範囲）の「`skills/types.ts`」を、`skills/types/`（種類ごとのファイル）に直す。1.4 節の「語彙を足すとき」は、`skills/types/` と `skills/parse/` の同じ種類のファイルを対で触る、と書く。
- コードのコメントで、宣言の場所として「`skills/types.ts` の X」と書いた所（10 か所）を、移した先のファイルに直す。`packages/core/src/types.ts` の `SkillSlot` のコメント（`skills/types.ts` が再 export する）は、入口から出ることは変わらないが、置き場所の `skills/types/definition.ts` に直す。
- `skills/parse/` の各ファイルの 1 行目の「型は ../types.ts」は、対になる `../types/<種類>.ts` に直す（対の無い `common.ts`・`crossChecks.ts`・`effect.ts` は入口のまま）。
- `skills/__tests__/effectKinds.test.ts` の冒頭のコメント（`parse/` の最上位で `types.ts` の値を読まない約束）は、循環を無くした後（[design-import-cycle.md](design-import-cycle.md)）の決まりと合っていないが、この変更とは別の古い記述なので触らない。

## 4. 論点（オーナーの判断）

<!-- prettier-ignore -->
| # | 論点 | 案 | 推奨 |
| --- | --- | --- | --- |
| 1 | 入口 | 案 a（`skills/types.ts` を `export *` の入口にして読む側は今のまま）・案 b（読む側を新しいファイルに直に向ける） | **推奨: 案 a**。差分が小さく、並行する PR と衝突しにくい |
| 2 | 分け方 | 案 a（`skills/parse/` に合わせて 15 ファイル）・案 b（粗く 4 ファイル） | **推奨: 案 a**。語彙を足すとき `parse/` の同じ名前のファイルと対で触れる。いちばん大きいファイル（`trigger.ts`）が約 510 行になる |
| 3 | 種類をまたぐものの置き場所 | 案 a（`definition.ts` に寄せ、型も一方向にする）・案 b（意味の近いファイルに置き、型だけの循環を許す） | **推奨: 案 a**。ファイルの間の向きが 1 つに決まり、新しい語彙をどこに置くか迷わない |

## 5. 段

1 つの PR で行う。並行するスキル定義の PR がこのファイルを触るので、承認から PR までを短くする。

1. 宣言をファイルに移す（行の範囲ごとに切り出す道具を一度だけ使い、手で書き写さない）。各ファイルに要る import を足す。
2. `skills/types.ts` を入口にする（論点 1 の判断に従う）。
3. 手引きとコメントを直す（3.6 節）。

## 6. 確かめ方

- `npm run typecheck`・`npm run lint`・`npm test`・`npm run build` が通る。`tools/code/import-cycles.test.ts` が循環を見つけない。`tools/git/design-section-refs.test.ts` が通る（移したコメントの設計書の節への参照）。
- **抜けと重なりが無い**: 変更の前の `types.ts` の宣言（先頭のコメントを含む）の文字列の集まりと、新しいファイルの宣言の文字列の集まりが同じ。
- **出すものが同じ**: 変更の前と後で、`skills/types.ts` から出る名前の一覧（値と型）が同じ。値は中身も同じ（`BUFF_STATS` などの一覧を前後で比べる）。
- 生成物（`npm run records:check`）に差分が出ない。
- **トップレベルの宣言でない文**（`export type { SkillSlot }`・`void _allEffectKinds`）も、移した先にあること。
- **パッケージの公開面**: `packages/core/src/index.ts`（`@nikke/core`）から出る名前の一覧が前後で同じ。
- `npm run code:survey -- --only unused,cycles,cochange` を前後で回し、読まれない export と実行時の循環が増えないことを見て、結果を設計書に書く。一緒に変わるファイルは、マージの後の履歴が溜まるまで変わらない。履歴が溜まると、`skills/parse/<種類>.ts` と `skills/types/<種類>.ts` の組が新しく出る（入口を通して読むので、直に読まない組に数えられる）。関数の長さ（`long`）は、このファイルに長い関数が無いので見ない。

## 7. リスク

- **並行する PR との衝突**: スキル定義の PR が `types.ts` に語彙を足していると、この PR の後のリベースで、足した行が入口（移した後の `types.ts`）に当たって衝突する。直し方は、足した宣言を対の `skills/types/` のファイルへ移すこと。移した行の衝突は、自動の直し（`.github/workflows/auto-rebase.yml`）では直りにくいので、並行するブランチの側で `npm run pr:prep` で直す前提にする。PR を出す前に、開いている PR と push 済みのブランチが `types.ts` を触っていないかを見る。
- **履歴のたどりにくさ**: 分けた後は、移した宣言の前の履歴を `git log -L`・`git blame` でたどりにくくなる（[design-split-skill-holders.md](design-split-skill-holders.md) 4.5 節）。移した commit を 1 つにし、`git blame -C -C` で元のファイルをたどれるようにする（移すだけで中身を変えない）。
- **実行時の読み込みの順**: 最上位で別のファイルの値を使う所が 5 つある（`SKILL_EFFECT_KINDS` が `INSTANT_KINDS` を、`NOTE_EFFECT_TRIGGERS` が `BUFF_TRIGGERS`・`SHOT_COUNT_KINDS` を、`NOTE_EFFECT_STATS` が `BUFF_STATS` を、`NOTE_EFFECT_TARGETS` が `BUFF_TARGETS` を読む）。ファイルの間に実行時の循環が無ければ、読む側より先に出来ている（6 節の検査で見る）。

## 8. 扱わないもの

- 型の中身・名前・コメントの文の見直し。
- 読み込みの検査（`skills/parse/`）と、語彙を一緒に触る側（`catalogDoc.ts`・`skillLabels.ts` など）の分け方。
- `skills/types.ts` の外の型だけの循環（[design-import-cycle.md](design-import-cycle.md) 2.4 節）。

## 9. レビュー（2026-12-03、Antigravity）

設計の承認の前に見てもらった。4 節の推奨は 3 つとも妥当という所見で、数字・宣言の割り当て・循環の数え方・直す所の洗い出しに指摘があった。どれもコードと履歴で確かめ、採った。

- **1. 読む側の数**: 確かめたこと: 約 75 は、テストを除いた数だった。テストを含めると約 155（うちテスト約 80）。判断: 採る。反映先: 1 節・3.2 節。
- **2. 2.1 節の行の範囲と、まとまりに混ざる stat の判定**: 確かめたこと: 表の範囲が隣どうしで 1 行重なっていた（先頭のコメントの始まりを、前の宣言の終わりの行で数えていた）。`isFixedAttackScaling` が対象のまとまりに、`noBuffStateReason`・`isMaxHpStat` が条件のまとまりにある。判断: 採る。反映先: 2.1 節。
- **3. 割り当ての抜け**: 確かめたこと: `isFixedAttackScaling` は 3.4 節の表に無く、行の範囲で切ると `target.ts` に入るところだった。`export type { SkillSlot }`・`BurstStepMode`・`BurstStepModeField` も表に無かった。判断: 採る。`isFixedAttackScaling` は `stat.ts`、残りは `definition.ts`。反映先: 3.4 節。
- **4. 行の目安**: 確かめたこと: 表の行は、宣言の前の空行も含めて数えていて、割り当ての抜け（3）もあった。判断: 採る。宣言と先頭のコメントで数え直した。反映先: 3.3・3.4・4 節。
- **5. 型だけのファイルの出し方**: 確かめたこと: `weapon.ts`・`cycle.ts`・`gauge.ts` は値を出さない。判断: 採る。どれも `export *` で出すと書いた。反映先: 3.4 節。
- **6. 案 b の循環の数え方**: 確かめたこと: ファイルの組で 3 つの行き来は、ほかの参照とつながって、8 ファイルの強連結成分 1 つになる。[design-import-cycle.md](design-import-cycle.md) 2.4 節の「8 組」は強連結成分で数えている。判断: 採る。反映先: 3.5 節。
- **7. 一方向の図の省略**: 判断: 採る。notes の位置と、効果の種類どうしの向きを足した。反映先: 3.5 節。
- **8. `code:survey` の節**: 確かめたこと: `long` は関数の長さを見る節で、このファイルの関数は短く、前後で変わらない。判断: 採る。`unused,cycles,cochange` に替え、`cochange` に入口を通す組が出ることも書いた。反映先: 6 節。
- **9. 確かめ方の対象**: 確かめたこと: トップレベルに宣言でない文が 2 つある（`export type { SkillSlot }`・`void _allEffectKinds`）。パッケージの入口（`index.ts`）も `export *` で出す。判断: 採る。反映先: 6 節。
- **10. `parse/` の 1 行目の「型は ../types.ts」**: 確かめたこと: 17 ファイルともそう書いてある。判断: 採る。対のあるファイルは対の `types/` のファイルに直す。反映先: 3.6 節。
- **11. `effectKinds.test.ts` のコメントを変えない理由**: 確かめたこと: コメントは、循環を無くす前の約束の話で、3.6 節に書いた理由と合っていなかった。判断: 採る。理由を「この変更とは別の古い記述」に改めた（コメントは直さない）。反映先: 3.6 節。
- **12. 開いている PR**: 確かめたこと: #1475〜#1477 はマージ済み。指摘にあった `claude/heal-trigger-vocab` も、その後にマージされた（`types.ts` の `healedByOthers`）。いま `types.ts` を触る開いた PR とブランチは無い。判断: 採る。PR を出す前に見直すと書いた。反映先: 7 節。
- **13. 前の見送りとの関係・履歴・自動の直し・最上位の値の参照**: 確かめたこと: [design-split-skill-holders.md](design-split-skill-holders.md) は、衝突を減らす目的で同じ分け方を見送っている（4.5・5 節）。履歴のたどりにくさもそこに書いてある。最上位で別のファイルの値を使う所は 5 つ。判断: 採る。前の見送りとは目的が違う（読みやすさ）ことと、衝突が減らない見立ては変わらないことを書いた。反映先: 冒頭の関連・1 節・7 節。

## 10. 作り（2026-12-03）

論点は 3 つとも推奨の案で承認された（論点 1・2・3 とも案 a）。

- **形**: `skills/types/` に 15 ファイルを置き、`skills/types.ts` は冒頭のコメントと `export *` の 15 行だけの入口にした。行の数（import と冒頭のコメントを含む）は、いちばん大きい `trigger.ts` が 572 行、いちばん小さい `cycle.ts` が 66 行。
- **移し方**: 宣言の文（先頭のコメントを含む）を、TypeScript の構文木から切り出して移した（手で書き写していない）。各ファイルの import は、移した宣言が読む名前から作った（型の位置でだけ読む名前は `import type` か `type` の印）。
- **手引きとコメント**: 3.6 節のとおり直した。
- **読む向きの検査**: `skills/__tests__/typesLayers.test.ts` が、`skills/types/` のファイルどうしの import（`import type` も含む）に循環が無いことを見る。`tools/code/import-cycles.test.ts` は `import type` を数えないので、3.5 節の案 b の形（型だけの読み戻し）に戻っても落ちないため。

**見直し**: 整理の観点（`/simplify`）で、入口の冒頭のコメントの重なりを 1 か所にまとめ、各ファイルの冒頭から入口の案内を外し、`stat.ts`・`definition.ts` の冒頭を中身に合わせた。`notes.ts`・`target.ts` の冒頭に、`definition.ts` に置いたもの（`SkillNote`・`NoteEffect`・`deriveSkillSupport`・`isCountedTarget`）を書いた。読む向きの検査（上）を足し、`plan/skills-guide.md` 1.4 節に、新しいファイルを足すときの入口の行と、読む向き・置き場所の在りかを足した。見送ったもの:

- 型だけを出す 3 ファイル（`weapon.ts`・`cycle.ts`・`gauge.ts`）を入口で `export type *` にする案。実行時の空の読み込みが 3 つ減るだけで、値を足したときに出し忘れる（3.4 節）。
- 定義を見て回る関数（`staticStatesOf` など）を `skills/types/` の外に出す案。承認した 3.5 節の案 a のまま。

バグの観点（`/code-review high`。コメントを直した所に `frame/` がある）で、この変更が足したバグの指摘は無かった。読む向きの検査が、型の中の `import('./x.ts')` を拾っていなかったので拾うようにし、入口のコメントを、検査が見るもの（循環しないこと）といまの向きに分けて書いた。見送ったもの:

- 検査で段の順（stat が target を読まないなど）まで見る案。決まりは循環しないことで、いまの向きはその結果として書いている。
- この節の数（文・名前・値の数）を書かない案。AGENTS.md の「件数は文書に書かず」は記録の一覧の件数の話で、ここは確かめた時の値（記録）。
- `effectKinds.test.ts` の冒頭の古いコメント（3.6 節。この変更の外）。

**確かめた結果**（6 節。基の版は main の e9edf55e）:

- `npm run typecheck`・`npm run lint`・`npm test`・`npm run build` が通る。`tools/code/import-cycles.test.ts` と `tools/git/design-section-refs.test.ts` も通る。
- **抜けと重なり**: 変更の前の `types.ts` の文（243。`export type { SkillSlot }`・`void _allEffectKinds` を含む）と、新しいファイルの文の集まりが、冒頭のコメントを除いて同じ。
- **出すもの**: `skills/types.ts` から出る名前（239。値か型かも）が前後で同じ。値（114）は、一覧の中身と関数の本体の文字列が前後で同じ。パッケージの入口（`index.ts`）は `skills/types.ts` を `export *` で出すだけなので、同じ。
- `npm run code:survey -- --only unused,cycles`: 実行時の循環は前後とも 0。読まれない export（どこからも）は 412 から 406 に減った。減った 6 つ（`FixedTargetFields`・`isReloadEndTrigger`・`IndirectReads`・`NoteEffectTrigger`・`NoteEffectStat`・`NoteEffectTarget`）は、前は同じファイルの中だけで読まれていて、いまは別のファイルから読まれる。一緒に変わるファイル（`cochange`）は、マージの後の履歴が溜まってから見る。

## 11. 経過

- 2026-12-03: 起案。Antigravity の相互検証を受けて直した（9 節）。オーナーが論点 1・2・3 とも案 a で承認した。実装した（10 節）。
- 2026-12-03: オーナーの指示で、3.6 節で触らないとした `effectKinds.test.ts` の冒頭のコメントを、今の決まり（`tools/code/import-cycles.test.ts` が見る）に直した。
