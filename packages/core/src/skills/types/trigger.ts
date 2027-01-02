// スキル定義の型（DSL の語彙）のうち、きっかけ（trigger）と、その判定。読み込みの検査は ../parse/trigger.ts
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type { SummonId } from '../summons.ts';
import type { BuffStat } from './stat.ts';

/**
 * 持続バフが付くきっかけ。
 * battleStart = 戦闘開始時（1 回だけ）、burstUse = 自分がバーストスキルを使った時（割当枠のときだけ）、
 * fullBurstStart = フルバーストタイムが発動した時、fullBurstEnd = フルバーストタイムが終了した時。
 * 固定サイクルでは burstUse と fullBurstStart が同じフレームになる（遅れの表に無いキャラ。III の遅れが負なら発動が先）が、動的サイクル（段階の演出の遅れを入れる）ではずれる。
 * burstStageNEnter = バースト N 段階突入時。1 はゲージ満タン（とリエントリー）、2 / 3 は発動の結果その段階に進んだ時
 * （通常は I / II の発動フレーム）。固定サイクルでは 3 つとも発動フレーム。
 * healed = 自分に回復効果が適用された時（heal 効果の対象になった時。HP は持たず、満タンでも適用とみなす）。
 * burstHit = 自分のバーストの倍率ダメージのヒット（遅れの表の hitFrames のフレーム。分かれたヒット（hitOffsets）はそれぞれのヒットで
 * 発火し、同じ効果は上書き延長で付け直す。plan/design-elegg.md 8.9 節・plan/design-burst-hit-reapply.md 5 節）。burst スロットの timed・付与に
 * だけ書ける（validateBurstHitTriggers）。burstUse の効果の発火（effectFrames）とヒットが違うフレームのキャラで、ヒットから付く効果
 * （ブームインストール）と、分かれたヒットのそれぞれが付け直す効果を書く。
 * allyBurstUse = 味方（自分を含む編成のどの枠）がバーストスキルを使った時。その発動の効果のフレーム（burstUse と同じ effectFrames）に
 * 発火し、同じフレームに 2 つの発動の効果が重なっても 1 回だけ（plan/design-rupee-ws.md 2.1 節）
 */
export type BuffTrigger =
  | 'battleStart'
  | 'burstUse'
  | 'fullBurstStart'
  | 'fullBurstEnd'
  | 'burstStage1Enter'
  | 'burstStage2Enter'
  | 'burstStage3Enter'
  | 'healed'
  // 自分が発動した効果でない回復効果が適用された時（timed・状態の付与に書ける。plan/design-heal-trigger-vocab.md 2.2 節）
  | 'healedByOthers'
  | 'burstHit'
  | 'allyBurstUse';
export const BUFF_TRIGGERS = [
  'battleStart',
  'burstUse',
  'fullBurstStart',
  'fullBurstEnd',
  'burstStage1Enter',
  'burstStage2Enter',
  'burstStage3Enter',
  'healed',
  'healedByOthers',
  'burstHit',
  'allyBurstUse',
] as const satisfies readonly BuffTrigger[];

/** 対象 burstUsers を書けるトリガー */
export const BURST_USERS_TRIGGERS = ['fullBurstStart', 'fullBurstEnd'] as const satisfies readonly BuffTrigger[];

/**
 * 自分の射撃の回数で発火するトリガー。1 回 = 弾薬を 1 消費する 1 トリガー（SG もペレットではなくトリガー）。
 * fullChargeShot はチャージ武器の射撃のうち、部分チャージの発を除いたもの。partialChargeShot はチャージ武器の部分チャージの発
 * （射撃の列の partialShots。敵のジャンプの始まりの発。C-1001）だけ（「フルチャージではない通常攻撃」。plan/design-crust.md 2.1 節）。
 * timed・状態の付与・removeDebuff にだけ書け、数える窓・発火の窓・スタック・確率とは組まない。
 * normalHit は命中の期待値（plan/design-ludmilla-wo.md 2.2・2.3 節。1 発ごとにその発の弾丸命中率。
 * SG は 1 トリガーを 1 回）、coreHit はコアの命中の期待値（弾丸命中率 × コア命中率）を足し、累計が N の倍数を越えた発で発火する
 * （sim/effects/triggers.ts）。弾丸命中率が 1 の枠では normalHit は normalShot と同じ列になる。
 * nonCoreHit はコアでない命中の期待値（命中の期待値 − コアの命中の期待値。plan/design-guillotine-ws.md 2.1 節）を、coreHit と同じく足す。
 * カウンタはリロードでも戦闘中ずっとリセットしない（every: 10 は通算 10・20・30…回目）。
 * lastShot = 残弾を 0 にした射撃（「最後の弾丸で攻撃した時 / 命中した時」）。最大装弾数▲で遅れ、弾丸チャージで出なくなる。
 * 二丁持ちは銃口ごとに最後の 2 発のそれぞれ（C-1400）。lastShotOnce は二丁持ちでもマガジンの最後の発の 1 回だけ（K の S1。
 * plan/design-k.md 2.4 節。V-0848）。
 * weaponChangeShot = 使用武器の変更
 * （weaponChange）で持ち替えた武器で撃った射撃（「命中した敵に」付く徹甲炸裂弾の受けるダメージ▲。
 * その発自身には乗らない。plan/design-true-damage-element.md 9.6 節の論点 12）。循環（cycle）と during には書けない。damage は
 * 1 トリガーの値に畳み込まず、変更後の武器の発ごとに出す（plan/design-neon-bo.md 2.4 節）。
 * pelletHit = 的に当たったペレットの数（plan/design-pellet-hit.md 2 節）。1 発ごとに shotCount × その発の
 * 当たったペレットの割合（SG 以外は normalHit と同じ量）を足し、累計が N の倍数に届いた発で発火する（持ち越し。C-0408）。
 * 1 発の量が N を超えてはいけないので every か everyRef が要り、循環には書けない。
 * teamAmmo = 味方が消費した弾の合計（plan/design-cinderella-cw.md 2.3 節。C-1250）。自分を含む編成の全員の発の、減らした残弾
 * （1 発 1。装弾数無限の発は 0）を足し、累計が N の倍数に届いた発で発火する。自分が撃たないフレームでも、味方の発で発火する。
 * burstGauge と damage（N 回順番に攻撃の hitsRef も書ける。gaugePerHit は書けない。plan/design-little-mermaid.md 2.1 節）にだけ書け、
 * every か everyRef が要る。装弾数無限の発は、流し直しも射撃の列の infiniteAmmoShotFrames で 0 にする。
 * teamHit = 味方全体の命中（plan/design-elegg-bs.md 2.1 節）。自分を含む編成の全員の通常攻撃の発の命中の期待値（normalHit と同じ量）を
 * 足し、累計が N の倍数を越えた発で発火する。自分が撃たないフレームでも、味方の発で発火する。数える窓が自分の状態（during: { state }）の
 * ときだけ書ける
 */
export type ShotCountKind =
  | 'normalShot'
  | 'normalHit'
  | 'coreHit'
  | 'nonCoreHit'
  | 'fullChargeShot'
  | 'partialChargeShot'
  | 'lastShot'
  | 'lastShotOnce'
  | 'weaponChangeShot'
  | 'pelletHit'
  | 'critHit'
  | 'critPelletHit'
  | 'teamAmmo'
  | 'teamHit';
export const SHOT_COUNT_KINDS = [
  'normalShot',
  'normalHit',
  'coreHit',
  'nonCoreHit',
  'fullChargeShot',
  'partialChargeShot',
  'lastShot',
  'lastShotOnce',
  'weaponChangeShot',
  'pelletHit',
  // critHit = クリティカルの命中の期待値（1 発ごとに命中の期待値 ×
  // その発の通常攻撃の会心率。sim/frame/firstPass.ts。plan/design-new-chars-1029.md 5.7 節）を足し、
  // 累計が N の倍数を越えた発で発火する（coreHit と同じ持ち越し）。乱数の
  // きっかけを期待値で持つ（確率のきっかけ chance と同じ考え方）
  'critHit',
  // critPelletHit = 当たったペレットのクリティカルの期待値（1 発ごとに当たったペレットの数 × その発の会心率。二丁持ちの基礎の武器は
  // ヒットごとに 1 ペレットで critHit と同じ量、使用武器変更の shotCount の武器は shotCount × 弾丸命中率で銃口の数を掛けない。
  // plan/design-k.md 2.2 節。V-0848）。1 発の量が N を超えてよく、累計が N の倍数をまたいだ数だけその発で発火する。damage にだけ書け、
  // every か everyRef が要り、数える窓・発火の窓・スタック・確率とは組まない
  'critPelletHit',
  'teamAmmo',
  'teamHit',
] as const satisfies readonly ShotCountKind[];

/** 最後の弾丸の系の回数の種類か（循環・数える窓・発火の窓に書けず、射撃ごとの倍率ダメージに畳み込まない） */
export function isLastShotCount(count: ShotCountKind): boolean {
  return count === 'lastShot' || count === 'lastShotOnce';
}

/** 自分を含む編成の全員の発を数える回数の種類（自分が撃たないフレームでも、味方の発で起きる） */
export const TEAM_COUNT_KINDS = ['teamAmmo', 'teamHit'] as const satisfies readonly ShotCountKind[];

export type ShotCountTrigger = {
  count: ShotCountKind;
  /** N 回ごと（即値）。every / everyRef とも省略なら毎回（1） */
  every?: number;
  /** N の description_value_NN。every とどちらか片方 */
  everyRef?: number;
  /**
   * 周期の中の位置（plan/design-fortune-mate.md 2.1 節。「攻撃回数別の効果」「各段階の効果のみ適用」の段を、段ごとの効果で書く）。
   * 数えた回数が N の倍数 + phase に届いた発で発火する（every 6・phase 2 なら 2・8・14…回目）。1 以上 every 未満の即値（everyRef とは組まない）。
   * 数える窓が自分の状態（during: { state }）のときだけ書け、数え直すと 0 から数える
   */
  phase?: number;
  /**
   * フルスタックの数の description_value_NN。N 回ごとに 1 スタック、満ちたら解除して発火する（N × スタック数 回ごと）。
   * スタック自体に効果が無い場合だけ使う（クラウン S2 のリラックス）
   */
  stacksRef?: number;
  /**
   * plan/design-kurumi-s2.md 2.1 節: 'fullBurst' ならフルバーストの窓（isInFullBurst と同じ [start, end)）の中の
   * 射撃だけを数える。damage・timed・状態の付与・弾丸チャージ（plan/design-privaty-um-s2-full-burst.md 2.2 節）に書ける（damage の
   * gaugeHits・射撃ごとの畳み込み（every = 1）・stacksRef とは組み合わせない）
   */
  during?: ShotCountWindow | StateCountWindow;
  /**
   * 同 2.1 節: during が 'fullBurst' のときは必須。fullBurstStart = フルバーストが始まるフレームで 0 に戻す、never = 戻さない。
   * during が { state } のときは書かない（状態が付くたびに 0 から数え直す）
   */
  reset?: ShotCountReset;
  /**
   * ソーダ：トゥインクルバニー S1 の数え方（V-0443）: 'fullBurst' なら、射撃は窓の外も含めて戦闘中ずっと数え、N の倍数に届いた発が
   * フルバーストの窓（[start, end)）の中のときだけ発火する（窓の外で届いた回は発火せずに過ぎる）。during・reset・stacksRef・
   * chance とは組み合わせない。書ける効果は during と同じ（damage・timed・付与・弾丸チャージ）。
   * 'weaponChange' なら、N の倍数に届いた発が使用武器の変更で
   * 持ち替えた武器の発のときだけ発火する（モラン S1「自分が武器変更状態の場合、通常攻撃が N 回命中した時」。plan/design-skill-stage11.md 2.3 節の H1。V-0530）
   */
  firesDuring?: FiringWindow;
  /**
   * 'weaponChange' なら、N の倍数に届いた発が使用武器の変更で持ち替えた
   * 武器の発のときは発火しない（数えるのは変更の発も。紅蓮：神殺の S2「自分が花無十一日紅・満開状態でなければ」。
   * plan/design-new-chars-1029.md 5.7 節）。firesDuring・
   * during・chance・stacksRef とは組み合わせない。どの効果にも書ける
   */
  firesOutside?: 'weaponChange';
  /**
   * 「〜した時、p% の確率で」の p（%。0 より大きく 100 以下の即値。plan/design-soldier-eg.md 3.1 節）。
   * 1 発ごとに確率 p × その発の回数の量（normalShot は 1、normalHit はその発の弾丸命中率）で付く。モデルは期待値で持ち、
   * 窓の値を「付いている確率 × 値」にする（sim/effects/chance.ts）。count は normalShot か normalHit。timed・状態の付与と、dot（起点ごとの tick に
   * 出る確率の重み。sim/frame/dot.ts の chanceDotTicks）・damage（射撃ごとの倍率ダメージに確率を掛けて畳み込む。damage.ts の perShot）に書ける
   * （plan/design-chance-dot-damage.md 3.1・3.2 節）。every・everyRef・stacksRef・during とは組み合わせない。chanceRef とどちらか片方。
   * 書ける stat の制限は validateChanceTimed、dot と damage の欄の制限は parse/dot.ts・parse/damage.ts
   */
  chance?: number;
  /** 確率（%）の description_value_NN */
  chanceRef?: number;
  /**
   * 「通常攻撃 1 回でペレットが N 個以上命中した時」の N（即値。plan/design-privaty-um-s2.md 2.1 節）。その発の当たったペレットの数
   * （ShotEvent.pellets。期待値か録画で数えた数）が N 以上の発だけを数える。期待値はそのまま N と比べる。count は normalShot、
   * timed にだけ書け、数える窓・発火の窓・スタック・確率とは組まない。minPelletsRef とどちらか片方
   */
  minPellets?: number;
  /** minPellets の description_value_NN */
  minPelletsRef?: number;
};

/** 確率のきっかけを書ける回数の種類 */
export const CHANCE_COUNT_KINDS = ['normalShot', 'normalHit'] as const satisfies readonly ShotCountKind[];

/** 確率のきっかけ（chance / chanceRef）を持つ回数トリガーか */
export function isChanceTrigger(t: EffectTrigger): t is ShotCountTrigger {
  return isShotCountTrigger(t) && (t.chance !== undefined || t.chanceRef !== undefined);
}

/** 回数トリガーの数える窓と、数え直し（plan/design-kurumi-s2.md 2.1 節） */
export type ShotCountWindow = 'fullBurst';
/**
 * 自分のその状態が付いている間の発のうち、付与の条件を満たす発（その発で付いた状態も入れる。C-1123）だけを数え、その状態が付くたびに
 * 0 から数え直す窓（「〈状態〉なら、通常攻撃が命中した時…攻撃命中回数別の効果」。plan/design-grave.md 2.4 節）。
 * 状態の付与と弾丸チャージ（plan/design-fortune-mate.md 2.2 節）・カウンタの増減・倍率ダメージ・解除（plan/design-elegg-bs.md 2.2 節）にだけ書ける。見る状態は、同じ定義の自分に付ける付与の
 * あるもの。発火は 1 パス目の件の一覧が追う（sim/effects/holders/fires.ts の firesOf）
 */
export type StateCountWindow = { state: NamedStateId };

/** 回数トリガーの数える窓が自分の状態か */
export function isStateCountWindow(w: ShotCountWindow | StateCountWindow | undefined): w is StateCountWindow {
  return typeof w === 'object' && w !== null && 'state' in w;
}
export const SHOT_COUNT_WINDOWS = ['fullBurst'] as const satisfies readonly ShotCountWindow[];
/** 回数トリガーの発火の窓（firesDuring）。数える窓（during）はフルバーストだけ */
export type FiringWindow = ShotCountWindow | 'weaponChange';
export const FIRING_WINDOWS = ['fullBurst', 'weaponChange'] as const satisfies readonly FiringWindow[];
export type ShotCountReset = 'fullBurstStart' | 'never';
export const SHOT_COUNT_RESETS = ['fullBurstStart', 'never'] as const satisfies readonly ShotCountReset[];

/**
 * 発動の回数の段階（「使用回数別の効果」「開始回数別の効果」、下位効果のスタック適用）。
 * atLeast 回目以降の発動のたびに発火する。burstUse = 自分がバーストスキルを使った回数、fullBurstStart = フルバーストの回数（編成全体）。
 * fullBurstEnd = フルバーストタイムが終了した回数（編成全体。終わりのフレームで発火する。plan/design-maids.md 2.3 節）。
 * burstStage3Enter = バースト 3 段階に突入した回数（編成全体。文字列のきっかけ burstStage3Enter と同じ II → III の替わり目のフレームで
 * 発火し、III の CT が明けずに II で切れたチェーンも数える。plan/design-neon-bo.md 2.1 節）。
 * 回数は戦闘中ずっと数え、リセットしない（resetAfterSeconds を書いたものを除く）。
 */
export type EventCountKind = 'burstUse' | 'fullBurstStart' | 'fullBurstEnd' | 'burstStage3Enter';
export const EVENT_COUNT_KINDS = [
  'burstUse',
  'fullBurstStart',
  'fullBurstEnd',
  'burstStage3Enter',
] as const satisfies readonly EventCountKind[];

export type EventCountTrigger = {
  count: EventCountKind;
  /** 何回目以降か（1 始まりの即値。説明文の「1 回 / 2 回 / 3 回」） */
  atLeast: number;
  /**
   * 何回目までか（1 始まりの即値。atLeast 以上。plan/design-diesel-ws.md 2.1 節）。
   * 「初めて〈出来事〉が発動した時」は atLeast: 1・atMost: 1。回数は条件と関係なく数える（maxFires とは別物）。省略は上限なし
   */
  atMost?: number;
  /**
   * V-0631（イサベルのターゲットマーキング）: 前の発動から N 秒（ゲーム内の秒）より後に次の発動が来たら、その発動から数え直す
   * （その発動が 1 回目になる）。burstUse にだけ書ける
   */
  resetAfterSeconds?: number;
};

/**
 * 時間の周期のトリガー。戦闘開始から k × everySeconds 秒（k = 1, 2, …）に発火する。射撃・リロード・
 * 的のジャンプ・バーストに関係しない（録画 0081 の S2。C-0091）。CT が説明文にも CDN にも無いアクティブ型のスキル用で、
 * 値は実測の即値。damage・dot・autoAttack・burstGaugeHit と timed に書ける。条件（inFullBurst など）で出ない回も数えは続ける
 * （窓ごとに数え直さない。plan/design-skill-stage15.md 2.3 節）。
 * 1 パス目で窓を追う stat（最大装弾数など）の timed にも書ける（1 パス目が周期のフレームで窓を登録する。sim/frame/firstPass.ts。
 * plan/design-soldier-eg.md 3.2 節）
 */
export type TimerTrigger = {
  everySeconds: number;
  /**
   * 戦闘開始時（フレーム 0）にも 1 回発火する
   * （「戦闘開始時、… 再発動周期 N 秒」。plan/design-true-damage-element.md 3.5 節）。
   * timed にだけ書ける（1 パス目で窓を追う stat は、戦闘開始時と同じくループの前に登録する）。
   * since のある currentHpDown にも書け、状態の付いたフレームにも発火する（plan/design-hp-down-interval.md 2.1 節。V-0729）
   */
  atStart?: true;
  /**
   * 端数を持ち越す（plan/design-new-chars-1029.md 10.2 節の a）。k 回目を k × everySeconds 秒に達した最初の
   * フレームにする（省略は発動のたびに数え直す。C-0502）。「再発動周期」のマリアン：クイーンの S1 の槍（V-0538）
   */
  carry?: true;
  /**
   * 周期の起点を、その状態が自分に付いた最後のフレーム（付いた記録）にする（plan/design-skill-stage19.md 2.1 節。論点 2）。
   * k 回目は起点から k × everySeconds 秒に達した最初のフレーム（carry と同じ数え方）で、その状態が自分に付いている間だけ発火する（外れたら止まり、
   * 次に付いた時は数え直す）。counterChange にだけ書ける（変身の間 0.2 秒ごとのバッテリーの▼）。
   * currentHpDown にも書ける（「現在のHP X%▼」「1 秒間隔」。B モードの間 1 秒ごと。plan/design-hp-down-interval.md 2.1 節）。
   * その状態を自分に付ける付与が同じ定義に要る（parse/crossChecks.ts の validateOwnStateTriggers）
   */
  since?: AppliedTrigger;
  /**
   * この周期は、説明文にきっかけの無いアクティブ型のスキルのクールタイム
   * （録画で読んだ周期。plan/design-arcana-magician.md 2.2 節）。状態の中身の skillCooldownDown が縮めるのは、
   * この印のある周期だけ（即時の skillCooldownReduction も。plan/design-centi.md 2.1 節）。damage・burstGaugeHit・timed・dot にだけ書け
   * （timed は解決で自分のスロットの { skillFired } に置き換わる。同 2.3 節。dot は名前の付いた状態・ゲージとは組まない。
   * plan/design-sakura-bis.md 2.1 節）、
   * carry・atStart・since・periodShorten・gaugePerHit とは組まない。同じスロットの印のある周期は同じ秒
   */
  cooldown?: true;
};

/**
 * 召喚の攻撃（plan/design-ein-near-feather.md 1.2 節）。自分のその召喚（展開 kind: 'summon'）の機数で間隔が
 * 決まる周期。進み（0〜1）を、いまの機数の間隔（intervalSeconds。機数 → ゲームの秒）の逆数の速さでフレームごとに積み、1 に届いた
 * フレームで発火する（余りは持ち越す。機数が変わっても進みは保つ）。展開のたびに進みを 0 に戻し、展開から startDelaySeconds の間は
 * 進めない。機数が 0 なら進めない。1 パス目（sim/frame/firstPass.ts）が機数と進みを追って発火のフレームを決める。damage にだけ書ける
 */
export type SummonAttackTrigger = {
  summon: SummonId;
  intervalSeconds: Readonly<Record<number, number>>;
  startDelaySeconds: number;
};

export function isSummonAttackTrigger(t: unknown): t is SummonAttackTrigger {
  return typeof t === 'object' && t !== null && 'summon' in t;
}

/**
 * 「〈名前〉が適用された時」（plan/design-persona.md 3.3 節・plan/design-named-state.md 5.4 節）。
 * 編成のどの枠の付与でも、その状態がこの効果を持つ枠に付いたフレーム（状態の窓の始まり。付き直しでも 1 回）で発火する。
 * damage と timed・状態の付与に書ける（timed・付与は連鎖させない。plan/design-skill-stage4.md 1.1 節）。
 * counterChange と dot にも書ける（その状態の、自分に付ける付与が同じ定義に
 * あること。validateOwnStateTriggers。plan/design-skill-stage19.md 2.1 節。論点 3・4）
 */
export type AppliedTrigger = { applied: NamedStateId };

/**
 * 「〈stat〉増加効果が適用された時」（plan/design-bready.md 2.1 節）。編成のどの枠の効果でも（自分の効果も）、その stat の▲（decrease でない）の
 * 件がこの効果を持つ枠に付いたフレームに発火する。数えるのは timed（対象にこの枠が入るもの）と状態の付与の中身で、付き直しでも付くたびに
 * 1 回（同じフレームに 2 つ付いても 1 回）。状態の付与（対象は自分）にだけ書ける。段は、その stat を付ける効果の段のいちばん後
 * （sim/effects/holders/items.ts の buffAppliedStagesOf）
 */
export type BuffAppliedTrigger = { buffApplied: BuffStat };

/**
 * 「〈名前〉のフルスタック状態の時、スタック解除後」（plan/design-skill-stage3.md 1.3 節）。持ち主（自分）のその状態の件が
 * フルスタックになったフレームに発火し、その状態のスタックを全部外す（次のフレームで閉じる。同じフレームに付いた件も外す）。
 * 回復（heal）・使用武器の変更・弾丸チャージ（ammoRefill）・timed・状態の付与・解除（removeState）・倍率ダメージ（damage。2 パス目は
 * 1 パス目の履歴の消費の記録 fullStacks のフレームで発火する。plan/design-phantom.md 2.2 節）に書ける（1 パス目が回復の前にフルスタックを見つける。
 * sim/frame/firstPass.ts。弾丸チャージは外した後の最大装弾数で数える。plan/design-diesel.md 2.1 節）。その状態は、同じ定義の付与で
 * 自分にスタックで付き、付与はどれも射撃の回数のきっかけ（フルスタックになる件が前のフレームまでに登録される）
 */
export type FullStackTrigger = { fullStack: NamedStateId };

export function isFullStackTrigger(t: unknown): t is FullStackTrigger {
  return typeof t === 'object' && t !== null && 'fullStack' in t;
}

/**
 * 「〈使用武器の変更〉状態が終了した時」（plan/design-skill-stage11.md 2.2.1 節。論点 1）。自分の使用武器の変更（撃ち切りで
 * 終わるもの）が終わって基礎の武器に戻ったフレーム（1 パス目の ShotLog.weaponChangeEnds）に発火する。残弾数減少（ammoDecrease）に
 * だけ書ける
 */
export type WeaponChangeEndTrigger = { weaponChangeEnd: true };

export function isWeaponChangeEndTrigger(t: unknown): t is WeaponChangeEndTrigger {
  return typeof t === 'object' && t !== null && 'weaponChangeEnd' in t;
}

/**
 * 「最大弾数のリロードが完了した時」（plan/design-skill-stage16.md 2.2 節。論点 3）。自分の基礎の武器のリロードを
 * 込め終えたフレームの次のフレーム（1 パス目の ShotLog.reloadEnds。durationUntil: "reloadEnd" の窓の終わりと同じフレーム）に発火する。
 * 解除（removeState）と、timed・状態の付与に書ける（plan/design-skill-stage17.md 2.2 節。ジルの
 * 「戦闘開始時および最大弾数のリロードが完了した時」のマグナム弾・硫酸弾）
 */
export type ReloadEndTrigger = { reloadEnd: true };

export function isReloadEndTrigger(t: unknown): t is ReloadEndTrigger {
  return typeof t === 'object' && t !== null && 'reloadEnd' in t;
}

/**
 * 「遮蔽物の HP を回復した時」（plan/design-skill-stage17.md 2.1 節。論点 2）。自分の枠が遮蔽物 HP 回復
 * （coverHeal。自分のものも味方のものも）を受けたフレームに発火する（1 パス目の FrameEvents.coverHealed。届くフレームは回復と同じ
 * sim/effects/heals.ts の healFrameOf）。流し直し（replayEvents）では作らないので、1 パス目が件を登録する timed にだけ書ける。
 * 定義を書くときの決まり: この timed に読む側の印 reads: ["cover"] を書く。撮影で確かめていない味方の遮蔽物 HP 回復は、coverHeal で
 * なく間接の notes（path "cover"）で書く
 */
export type CoverHealedTrigger = { coverHealed: true };

export function isCoverHealedTrigger(t: unknown): t is CoverHealedTrigger {
  return typeof t === 'object' && t !== null && 'coverHealed' in t;
}

/**
 * 「チャージ中の時、N 秒ごとに」（plan/design-skill-stage14.md 2.1 節。論点 3）。自分のチャージ武器の溜めの中で、
 * 溜め始めから k × everySeconds 秒（k = 1, 2, …）に発火する。k 回目は溜め始めの floor(k × everySeconds ÷ 0.017) フレーム後（端数を
 * 持ち越す。damage の perCountIntervalSeconds と同じ刻み）。溜めの進み（溜め始めからのフレーム）は、部分チャージの進みと同じ式
 * （sim/frame/shooter.ts の chargeProgressFrames）で、撃ったフレーム・リロード中・狙えない窓（ハイド）の間は溜めていない（撃つ・リロード・
 * ハイドで切れたら、次の溜め始めから数え直す）。部分チャージの発の溜めでも発火する。1 パス目が溜めを追って発火のフレームを射撃の記録
 * （ShotLog.chargeTicks）に書き、流し直し（sim/effects/triggers.ts の replayEvents）も同じ列を読む。timed と状態の付与にだけ書ける
 */
export type ChargeTickTrigger = { chargeTick: { everySeconds: number } };

export function isChargeTickTrigger(t: unknown): t is ChargeTickTrigger {
  return typeof t === 'object' && t !== null && 'chargeTick' in t;
}

/**
 * 「フルチャージした時」（溜めが満ちた時。plan/design-skill-stage14.md 2.6 節）。自分のチャージ武器の溜めの進みが
 * チャージのフレーム数に届いたフレーム（撃つ発の、満ちてから撃つまでのフレーム前。射撃姿勢維持型でなければ 1f 前）に発火する。
 * 窓は発火のフレームから（射撃の回数のきっかけの「次のフレームから」ではない）なので、その満ちた溜めで撃つ発自身にも乗る（0774 の
 * 戦闘の最初の発から攻撃力▲が乗る。V-0552）。「フルチャージして攻撃した時」（fullChargeShot）とは別。1 パス目が満ちたフレームを射撃の
 * 記録（ShotLog.chargeFullFrames）に書く。timed と状態の付与にだけ書ける
 */
export type ChargeFullTrigger = { chargeFull: true };

export function isChargeFullTrigger(t: unknown): t is ChargeFullTrigger {
  return typeof t === 'object' && t !== null && 'chargeFull' in t;
}

/**
 * 「フルチャージを N 秒以上維持した時、〈状態〉でなければ」（plan/design-manual-operation.md 7.3 節）。操作する枠がフルチャージを保つ計算
 * （TeamInput.holdCharge）でだけ起きる。保つ枠は、満ちた溜めを unless のどの状態も付いていない間は撃たずに保ち、満ちたフレームから
 * 数えて発火する。1 パス目が発火のフレームを射撃の記録（ShotLog.chargeHeldFrames）に書く。状態の付与にだけ書ける
 */
export type ChargeHeldTrigger = { chargeHeld: { seconds: number; unless: NamedStateId[] } };

export function isChargeHeldTrigger(t: unknown): t is ChargeHeldTrigger {
  return typeof t === 'object' && t !== null && 'chargeHeld' in t;
}

/**
 * 「自分の HP が X% 以下である限り」（plan/design-mast.md 8 節の論点 7）。自分の HP の割合が閾値（description_value_NN の X%）以下に
 * 下がったフレームに発火し、durationUntil: "selfHpAbove" で閾値を上回るフレームまで続く。HP の割合 = 枠の想定の割合 × (1 + Σ 最大HP▲ −
 * Σ 最大HP のみ▲) ÷ (1 + Σ 最大HP▲)（Σ 最大HP▲ は最大HP のみ▲ も含む。plan/design-skill-stage6.md 2.4 節の式）で、そのフレームより前に
 * 始まった件から求める（同じフレームに付いた最大HP のみ▲ は次のフレームから。論点 8）。1 パス目の件の一覧が追う（sim/effects/holders.ts）ので、
 * timed にだけ書ける。回復で現在の HP が戻る分は扱わない。
 * 「自分の HP が X% 以下の時」「N 秒間維持」は、同じきっかけを秒の維持（durationRef・durationSeconds）と組む（下がったフレームに
 * 1 回発火して N 秒。閾値以下のまま続く間は、さらに下がっても上がっても発火しない。C-1025。plan/design-ade.md 2.1 節）。秒の維持なら
 * 攻撃力にも書ける。最大HP▲・最大HP のみ▲ は、きっかけが読む HP の割合を動かすので書けない
 */
export type SelfHpAtMostTrigger = { selfHpAtMostRef: number };

export function isSelfHpAtMostTrigger(t: unknown): t is SelfHpAtMostTrigger {
  return typeof t === 'object' && t !== null && 'selfHpAtMostRef' in t;
}

/**
 * 「スキル N を発動した時」（plan/design-centi.md 2.2 節）。自分のそのスロットの、クールタイムの印（TimerTrigger の cooldown）のある周期の
 * 発動（1 パス目がフレームの順に追った記録。縮んだ発動も入る）の次のフレームに発火する（1 パス目の FrameEvents.skillFired。発動を決めるのが
 * 件の登録の後なので）。流し直し（replayEvents）では作らないので、1 パス目が件を登録する timed にだけ書ける。同じ定義のそのスロットに
 * 印のある周期が要る（parse/crossChecks.ts の validateCooldownTimers）。印のある周期の timed は、解決で自分のスロットのこのきっかけに
 * 置き換わり、遅れ（delayFrames）を発動のフレームから数える（skills/resolve/timed.ts の resolveTimedTrigger・sim/effects/holders/items.ts の startOfFire）。
 * このきっかけを直に書いた timed には遅れを書けない
 */
export type SkillFiredTrigger = { skillFired: 'skill1' | 'skill2' };

export function isSkillFiredTrigger(t: unknown): t is SkillFiredTrigger {
  return typeof t === 'object' && t !== null && 'skillFired' in t;
}

/**
 * 「両隣の味方のうち 1 機が HP X% 以下になった時」（plan/design-adjacent-allies.md 2.3 節）。発動者の左右の枠（空枠は数えない）の
 * どちらかの HP の割合が閾値（description_value_NN の X%）以下に下がったフレームに発火する（同じフレームに 2 機とも下がっても 1 回）。
 * 割合は { selfHpAtMostRef } と同じ（sim/effects/holders/hpViews.ts の selfHpRatioAt。回復で戻る分も入れる）。1 パス目の件の一覧が追う。
 * 秒の維持の timed と状態の付与にだけ書け、最大HP▲・最大HP のみ▲ は書けない
 */
export type AdjacentHpAtMostTrigger = { adjacentHpAtMostRef: number };

export function isAdjacentHpAtMostTrigger(t: unknown): t is AdjacentHpAtMostTrigger {
  return typeof t === 'object' && t !== null && 'adjacentHpAtMostRef' in t;
}

/**
 * 「両隣の味方のうち 1 機の HP が最大になった時」（plan/design-adjacent-allies.md 2.4 節）。左右の枠のどちらかの HP の割合が、
 * 100% 未満から 100% に上がったフレームに発火する（被弾の無い前提では、最大HP のみ▲ が外れた時）。書ける効果は
 * { adjacentHpAtMostRef } と同じ
 */
export type AdjacentHpFullTrigger = { adjacentHpFull: true };

export function isAdjacentHpFullTrigger(t: unknown): t is AdjacentHpFullTrigger {
  return typeof t === 'object' && t !== null && 'adjacentHpFull' in t;
}

/**
 * 「〈状態〉N スタックごとに」（plan/design-guillotine-ws.md 2.2 節）。自分のその状態のスタック数（条件 selfState と同じ件の段の最大）が
 * N の倍数を越えたフレームに発火する（1 つのフレームで 2 つの倍数を越えても 1 回）。スタックが減って越え直しても発火する。
 * counterChange にだけ書ける。その状態は、同じ定義の付与で自分にスタックで付く（parse/crossChecks.ts の validateOwnStateTriggers）
 */
export type StateStacksTrigger = { stateStacks: NamedStateId; everyRef: number };

export function isStateStacksTrigger(t: unknown): t is StateStacksTrigger {
  return typeof t === 'object' && t !== null && 'stateStacks' in t;
}

/**
 * 「〈カウンタ〉が上がった時」（勇者レベルアップ時。plan/design-guillotine-ws.md 2.2 節）。自分のそのカウンタが増えたフレームの次の
 * フレームに発火する（{ counterFull } と同じく、前のフレームの終わりの値を見る。perCount の { counter } は上がった後の値を読む）。
 * 上限で止まって増えなかったフレームと、戦闘開始時の増減では発火しない。弾丸チャージ・回復・timed（stat のあるもの）に書ける
 */
export type CounterUpTrigger = { counterUp: CounterId };

export function isCounterUpTrigger(t: unknown): t is CounterUpTrigger {
  return typeof t === 'object' && t !== null && 'counterUp' in t;
}

/** JSON に書くトリガー。文字列は BuffTrigger、オブジェクトは回数トリガー・時間の周期のトリガー・効果名のトリガーなど */
export type EffectTrigger =
  | BuffTrigger
  | ShotCountTrigger
  | EventCountTrigger
  | TimerTrigger
  | AppliedTrigger
  | FullStackTrigger
  | WeaponChangeEndTrigger
  // { reloadEnd }（removeState と timed・状態の付与が受ける）
  | ReloadEndTrigger
  // { coverHealed }（timed だけが受ける。parseCoverHealedTrigger）
  | CoverHealedTrigger
  // { chargeTick }・{ chargeFull }（timed・状態の付与だけが受ける。parseChargeTrigger）
  | ChargeTickTrigger
  | ChargeFullTrigger
  // { chargeHeld }（状態の付与だけが受ける。parseChargeHeldTrigger）
  | ChargeHeldTrigger
  // { selfHpAtMostRef }（timed だけが受ける。parseSelfHpAtMostTrigger）
  | SelfHpAtMostTrigger
  // { skillFired }（timed だけが受ける。parseSkillFiredTrigger）
  | SkillFiredTrigger
  // { adjacentHpAtMostRef }・{ adjacentHpFull }（timed・状態の付与だけが受ける。parseAdjacentHpTrigger）
  | AdjacentHpAtMostTrigger
  | AdjacentHpFullTrigger
  // { counterFull }（damage・dot・counterChange・状態の付与だけが受ける。parseCounterFullTrigger）
  | CounterFullTrigger
  // { counterUp }（ammoRefill・heal・timed だけが受ける）・{ stateStacks }（counterChange だけが受ける）
  | CounterUpTrigger
  | StateStacksTrigger
  // { summon }（damage だけが受ける。parseSummonAttackTrigger）
  | SummonAttackTrigger
  // { ended }（counterChange・ammoDecrease・状態の付与・damage・timed・敵の状態の消去だけが受ける。plan/design-grave.md 2.1 節・
  // plan/design-asuka-wille.md 2.1 節）
  | EndedTrigger
  // { buffApplied }（状態の付与だけが受ける。parseBuffAppliedTrigger）
  | BuffAppliedTrigger;

export function isAppliedTrigger(t: unknown): t is AppliedTrigger {
  return typeof t === 'object' && t !== null && 'applied' in t;
}

export function isBuffAppliedTrigger(t: unknown): t is BuffAppliedTrigger {
  return typeof t === 'object' && t !== null && 'buffApplied' in t;
}

export function isTimerTrigger(t: unknown): t is TimerTrigger {
  return typeof t === 'object' && t !== null && 'everySeconds' in t;
}

export function isShotCountTrigger(t: EffectTrigger): t is ShotCountTrigger {
  return typeof t === 'object' && 'count' in t && (SHOT_COUNT_KINDS as readonly string[]).includes(t.count);
}

export function isEventCountTrigger(t: EffectTrigger): t is EventCountTrigger {
  return typeof t === 'object' && 'count' in t && (EVENT_COUNT_KINDS as readonly string[]).includes(t.count);
}

/**
 * 発火の文脈 burstUsers を持つきっかけ（フルバーストの開始・終了）なら、その出来事。
 * その出来事の回数のきっかけ（{ count: 'fullBurstStart' | 'fullBurstEnd' }。plan/design-diesel-ws.md 2.2 節）も。ほかは undefined。
 * 解決済みのきっかけ（skills/resolve/trigger.ts）も同じ形なので、読み込みと発火の両方が使う
 */
export function burstUsersEventOf(trigger: object | string): (typeof BURST_USERS_TRIGGERS)[number] | undefined {
  const kind =
    typeof trigger === 'object' && trigger !== null && isEventCountTrigger(trigger as EffectTrigger)
      ? (trigger as EventCountTrigger).count
      : trigger;
  return (BURST_USERS_TRIGGERS as readonly unknown[]).includes(kind)
    ? (kind as (typeof BURST_USERS_TRIGGERS)[number])
    : undefined;
}

/**
 * 「〈名前〉状態が終了した時」（plan/design-skill-stage4.md 1.3 節の形）。自分のその状態の件（段によらない）が外れた最初の
 * フレームに発火する。counterChange・ammoDecrease・状態の付与・damage・timed・敵の状態の消去に書ける（plan/design-grave.md 2.1 節・
 * plan/design-asuka-wille.md 2.1 節）。見る状態は、同じ定義の
 * 自分に付ける付与のあるもの
 */
export type EndedTrigger = { ended: NamedStateId };

/**
 * 「〈カウンタ〉が最大になった時」（plan/design-skill-stage11.md 2.4 節）。自分のそのカウンタが上限に届いたフレームの
 * 次のフレームに発火する（条件 selfCounter と同じく、前のフレームの終わりの値を見る）。書けるのは counterChange・damage・dot・状態の付与
 * （どれに書けるかは skills/parse/ の各種類が検査する）
 */
export type CounterFullTrigger = { counterFull: CounterId };

/** { counterFull } のトリガーか */
export function isCounterFullTrigger(t: unknown): t is CounterFullTrigger {
  return typeof t === 'object' && t !== null && 'counterFull' in t;
}

/** { ended } のトリガーか */
export function isEndedTrigger(t: unknown): t is EndedTrigger {
  return typeof t === 'object' && t !== null && 'ended' in t;
}
