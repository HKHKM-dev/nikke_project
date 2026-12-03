# 設計書: skills/types.ts を語彙の種類ごとのファイルに分ける

- 何のための文書か: スキル定義の型（DSL の語彙）を 1 つのファイルに置いている `packages/core/src/skills/types.ts` を、語彙の種類ごとのファイルに分ける変更の、今の構造・案と得失・論点・段・確かめ方
- 対象: `packages/core/src/skills/types.ts` と、そこに何があるかを書いた手引き（`plan/skills-guide.md` ほか）とコードのコメント。型の中身・名前・値と、計算は変えない
- 状態: 設計（論点は 4 節）
- 関連: [design-import-cycle.md](design-import-cycle.md)（`types.ts` と `skills/parse/` の循環を無くした。このファイルが `parse/` を読まない決まり）、[design-catalog-doc-split.md](design-catalog-doc-split.md)（同じ進め方で一覧の書く側を分けた）
- 作成日: 2026-12-03
- 調べた時点: main の b7774fd1

## 1. 背景と目的

- `skills/types.ts` は 3,311 行（222KB）で、リポジトリのコードでいちばん大きい。行の半分強はコメント（語彙の決まりと根拠の ID）。
- この 3 か月で 248 回変わった。一緒に変わることが多いのは `frame/firstPass.ts`（77 回）・`skills/holders.ts`（67 回）・`skills/catalogDoc.ts`（62 回）・`apps/web/src/skillLabels.ts`（57 回）で、どれも語彙を 1 つ足すたびに触る所（`npm run code:survey -- --only cochange`）。
- 語彙を足す人は、3,311 行の中から、足す種類（stat・きっかけ・条件・効果の種類）の場所を探して書く。読み込みの検査（`skills/parse/`）は効果の種類ごとのファイルに分かれているのに、型の側は 1 つのファイルにある。
- 目的は、**語彙の種類ごとに、型と決まりのコメントを 1 つの短いファイルで読めるようにすること**。読む側（約 75 ファイル）と計算は変えない。

## 2. 今の構造

### 2.1 ファイルの中身

宣言の並びは、おおよそ次のまとまりになっている（行は先頭のコメントを含む）。

<!-- prettier-ignore -->
| 行 | 中身 |
| --- | --- |
| 1〜11 | 冒頭のコメント・import・`SKILL_SLOTS` |
| 12〜360 | stat の一覧（`BUFF_STATS`）と、stat の性質の一覧と判定（`FIRING_STATS`・`isFlagStat` など）、`BuffScaling` |
| 360〜513 | 対象（`BuffTarget`・`BUFF_TARGETS`・絞り込みの欄 `FixedTargetFields`・`TargetCountFields` など） |
| 513〜579 | 編成の条件（`BurstStepMixCondition`・`SquadCondition`・`WithCharacterCondition`）、対応状況と notes の種類（`SkillSupport`・`SKILL_NOTE_KINDS`・`INDIRECT_PATHS`） |
| 579〜646 | 常時の効果（`PassiveEffect`）と `WhileCondition` |
| 646〜1185 | きっかけ（`BuffTrigger`・回数・出来事・時間・状態のきっかけ、`EffectTrigger` と判定） |
| 1185〜1418 | 持続の効果（`TimedEffect`）・`Amplifies`・持続の終わり（`DurationUntil`・`GrantDurationUntil`） |
| 1418〜1611 | 条件（`EffectCondition`・自分の HP・状態・カウンタ・敵の状態） |
| 1611〜1915 | 倍率ダメージ（`BurstDamageEffect`・`DamageEffect`・`AccumulateSpec`） |
| 1915〜2155 | 即時の効果（`InstantEffect` の種類と `INSTANT_KINDS`） |
| 2155〜2302 | 使用武器の変更（`WeaponChangeEffect`） |
| 2302〜2363 | 段の循環（`CycleEffect`・`CycleEveryEffect`） |
| 2363〜2499 | 持続ダメージ（`DotEffect`） |
| 2499〜2642 | 射撃と別の攻撃・ゲージ・バースト段階（`AutoAttackEffect`・`BurstGaugeHitEffect`・`ShotPauseEffect`・`AllyGaugeAddEffect`・`CoverHealEffect`・`BurstReentryEffect`・`BurstStepChangeEffect`） |
| 2642〜3108 | 状態（中身・付与・解除・取り消し・延長・スタック・召喚・カウンタ、静的な状態の判定） |
| 3108〜3311 | 効果の全体（`SkillEffect`・`SKILL_EFFECT_KINDS`）、notes の効く先（`NoteEffect`）、定義（`SkillEntry`・`SkillDefinition`） |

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
| a | `skills/types.ts` は、新しいファイルを `export *` でまとめ直すだけの入口にする。読む側は今のまま | 読む側（約 75 ファイル）の import を変えない。差分が小さく、並行する PR が読む側に足した import と衝突しない。語彙を足しても入口は直さない（`export *`）。どの名前がどこにあるかは、エディタの定義へのジャンプで引く |
| b | 読む側の import を、新しいファイルに直に向ける。入口は無くす | 読む側の import から、どの種類の語彙を使うかが分かる。約 75 ファイルの import を書き換える（並行する PR と衝突しやすい）。`index.ts` の `export *` は全部のファイルを並べることになる |

### 3.3 分け方

<!-- prettier-ignore -->
| 案 | 中身 | 得失 |
| --- | --- | --- |
| a | `skills/parse/` に合わせ、効果の種類ごとに 15 ファイル（3.4 節） | 語彙を足すとき、`parse/` の同じ名前のファイルと対で触る。1 ファイルは約 60〜560 行。ファイルの数が多い |
| b | 粗く 4 ファイル（語彙の部品: stat・対象・条件・きっかけ／効果の種類の全部／notes／定義） | ファイルが少ない。効果の種類の全部が 1 つ（約 1,700 行）に残り、目的（短いファイルで読む）に届かない |

### 3.4 案 a のファイル（3.3 節）

`skills/types/` に置く。行はコメントを含む目安。

<!-- prettier-ignore -->
| ファイル | 中身 | 行 |
| --- | --- | --- |
| `stat.ts` | stat の一覧と性質の判定（`BUFF_STATS`〜`isAllyDecrease`・`isMaxHpStat`・`noBuffStateReason`）、`BuffScaling`・`lostHpScaled` など | 約 365 |
| `target.ts` | 対象と絞り込みの欄（`TargetAdjacent`・`BuffTarget`〜`TargetCountFields`。`isCountedTarget` は除く） | 約 140 |
| `condition.ts` | 編成の条件（`BurstStepMixCondition`・`BasicBurstStep`・`SquadCondition`・`WithCharacterCondition`）・`WhileCondition`・`EffectCondition` と判定 | 約 210 |
| `trigger.ts` | きっかけの全部（`BuffTrigger`〜`burstUsersEventOf`）と、状態の側にあった `EndedTrigger`・`CounterFullTrigger` と判定 | 約 565 |
| `timed.ts` | `PassiveEffect`・`EdgeShift`・`TimedEffect`・`Amplifies`・持続の終わり（`DurationUntil`〜`isStateEndUntil`） | 約 290 |
| `damage.ts` | 倍率ダメージ（`BurstDamageType`〜`splitsPerCount`） | 約 305 |
| `instant.ts` | 即時の効果（`CooldownReductionEffect`〜`INSTANT_KINDS`）と `CoverHealEffect` | 約 260 |
| `weapon.ts` | `WeaponChangeEffect` | 約 150 |
| `cycle.ts` | `CycleStep`・`CycleEffect`・`CycleEveryEffect` | 約 60 |
| `dot.ts` | `DotFirstTick`・`DOT_FIRST_TICKS`・`DotEffect` | 約 135 |
| `attack.ts` | `AutoAttackEffect`・`ShotPauseEffect`・`SummonEffect`・`summonCountsOf` | 約 85 |
| `gauge.ts` | `BurstGaugeHitEffect`・`AllyGaugeAddEffect`・`BurstReentryEffect`・`BurstStepChangeEffect` | 約 65 |
| `state.ts` | 状態の中身・付与・解除・取り消し・延長・スタック・カウンタ（`StateContentItem`〜`CounterChangeEffect`）と `isStaticStateGrant`・`isBattleLongGrant` | 約 365 |
| `notes.ts` | 対応状況と notes の語彙（`SkillSupport`・`SKILL_NOTE_KINDS`・`INDIRECT_PATHS`・`INDIRECT_PATH_NAMES`・`ClaimRefs`・`IndirectReads`・`NOTE_EFFECT_*`・`Unknown`） | 約 95 |
| `definition.ts` | `SKILL_SLOTS`、効果の全体（`SkillEffect`・`SKILL_EFFECT_KINDS`）、種類をまたぐもの（3.5 節）、`NoteEffect`・`SkillNote`・`deriveSkillSupport`、`SkillEntry`・`SkillDefinition`・`SkillSupportIndex` | 約 230 |

- 各ファイルの冒頭に、何の語彙かと、対になる `skills/parse/` のファイルを 1 行で書く。`skills/types.ts` の冒頭のコメント（DSL の説明・`parse/` を読まない決まり）は、入口に残す。
- ファイルの中の宣言の並びは、今の順のまま。

### 3.5 種類をまたぐものの置き場所

今の並びのまま分けると、型だけの参照が 3 組で循環する（実行時の循環ではないので、検査は落ちない）。

- `target` の `isCountedTarget` が、引数の型に `CoverHealEffect`（instant）と `RemoveDebuffEffect`（state）を読む。instant と state は target を読む。
- `notes` の `NoteEffect`（`SkillEffect['kind']`）と `deriveSkillSupport` が `SkillEffect`（definition）を読む。definition は notes を読む。

<!-- prettier-ignore -->
| 案 | 中身 | 得失 |
| --- | --- | --- |
| a | 3 つ（`isCountedTarget`・`NoteEffect` と `SkillNote`・`deriveSkillSupport`）と、定義を見て回る関数（`staticStatesOf`・`chargeTriggersOf`・`hasReloadEndEffect`・`burstReentryStepOf`・`burstStepChangeOf`）を `definition.ts` に置く | ファイルの間の参照が、型も含めて一方向になる（stat → 対象・条件・きっかけ → 効果の種類 → definition）。`isCountedTarget` と `NoteEffect` は、意味の近いファイル（target・notes）から離れる |
| b | 意味の近いファイルに置き、型だけの循環を許す | 名前から置き場所を推しやすい。型だけの循環が 3 組増える（[design-import-cycle.md](design-import-cycle.md) 2.4 節の 8 組の外） |

### 3.6 手引きとコメント

- `plan/skills-guide.md`（冒頭と 1.4 節）・`plan/skill-phrases.md`（冒頭）・`plan/requirements.md`（範囲）の「`skills/types.ts`」を、`skills/types/`（種類ごとのファイル）に直す。1.4 節の「語彙を足すとき」は、`skills/types/` と `skills/parse/` の同じ種類のファイルを対で触る、と書く。
- コードのコメントで、宣言の場所として「`skills/types.ts` の X」と書いた所（約 10 か所）を、移した先のファイルに直す。
- `skills/__tests__/effectKinds.test.ts` の冒頭のコメントは、`types.ts`（入口）の値を読む話なので変えない。

## 4. 論点（オーナーの判断）

<!-- prettier-ignore -->
| # | 論点 | 案 | 推奨 |
| --- | --- | --- | --- |
| 1 | 入口 | 案 a（`skills/types.ts` を `export *` の入口にして読む側は今のまま）・案 b（読む側を新しいファイルに直に向ける） | **推奨: 案 a**。差分が小さく、並行する PR と衝突しにくい |
| 2 | 分け方 | 案 a（`skills/parse/` に合わせて 15 ファイル）・案 b（粗く 4 ファイル） | **推奨: 案 a**。語彙を足すとき `parse/` の同じ名前のファイルと対で触れる。いちばん大きいファイルが約 565 行になる |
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
- `npm run code:survey -- --only cochange,long` を前後で回し、結果を 9 節に書く（一緒に変わるファイルは、マージの後の履歴が溜まるまで変わらない）。

## 7. リスク

- **並行する PR との衝突**: スキル定義の PR が `types.ts` に語彙を足していると、この PR の後のリベースで、足した行が入口（移した後の `types.ts`）に当たって衝突する。直し方は、足した宣言を対の `skills/types/` のファイルへ移すこと。いま開いている PR（#1475〜#1477）は `types.ts` を触っていない。
- **実行時の読み込みの順**: `NOTE_EFFECT_STATS = BUFF_STATS` のように、最上位で別のファイルの値を使う所がある。ファイルの間に実行時の循環が無ければ、読む側より先に出来ている（6 節の検査で見る）。

## 8. 扱わないもの

- 型の中身・名前・コメントの文の見直し。
- 読み込みの検査（`skills/parse/`）と、語彙を一緒に触る側（`catalogDoc.ts`・`skillLabels.ts` など）の分け方。
- `skills/types.ts` の外の型だけの循環（[design-import-cycle.md](design-import-cycle.md) 2.4 節）。
