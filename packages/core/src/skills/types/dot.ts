// スキル定義の型（DSL の語彙）のうち、持続ダメージ（dot）。読み込みの検査は ../parse/dot.ts
import type { LocalizedText } from '../../types.ts';
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type { EffectCondition } from './condition.ts';
import type { StateEndUntil } from './timed.ts';
import type { EffectTrigger } from './trigger.ts';

/**
 * 「最終攻撃力の X% の持続ダメージ」「N 秒間隔」「Y 秒間維持」。発火から維持時間のあいだ、間隔ごとに
 * 倍率ダメージを 1 tick ずつ与える（1 tick の式は damage と同じ。plan/design-nihilister.md 2.1 節）。対象は敵（1 体の前提）。
 * tick の時刻は firstTick で決まる。持続中の再発火は、tick の刻みを変えずに終わりを延ばす（C-0129。sim/frame/plan.ts の dotTickFrames）
 */
export type DotFirstTick = 'atApplication' | 'afterInterval' | 'halfAfterLatest';
export const DOT_FIRST_TICKS = [
  'atApplication',
  'afterInterval',
  'halfAfterLatest',
] as const satisfies readonly DotFirstTick[];

export type DotEffect = {
  kind: 'dot';
  /** 付くフレームの条件（selfState だけ。ジルの硫酸弾。plan/design-skill-stage17.md 2.2 節） */
  condition?: EffectCondition;
  /** { counterFull } も（damage と同じ。perCount の { counter } と組む） */
  trigger: EffectTrigger;
  /** 1 tick の倍率（%）の description_value_NN */
  ref: number;
  /** tick の間隔（秒の即値。説明文の「1秒間隔」は直書き）。維持時間以下 */
  intervalSeconds: number;
  /** 維持秒数の description_value_NN。durationSeconds・durationUntil とちょうど 1 つ */
  durationRef?: number;
  durationSeconds?: number;
  /**
   * 「持続」（battleEnd。firstTick: halfAfterLatest のときだけ。plan/design-skill-stage13.md 2.3 節）。
   * 「〈状態〉解除まで」（StateEndUntil。同じ状態のきっかけ { applied } とちょうど組で書き、ゲージ・敵の状態・スタック・数・遅れ・
   * 条件とは組まない。parse/dot.ts の validateAppliedDot）
   */
  durationUntil?: 'battleEnd' | StateEndUntil;
  /**
   * tick の時刻の形（plan/design-kurumi.md 2.1 節）。省略は atApplication。
   * atApplication = 付いた瞬間と、1.5 秒後から間隔ごと（ニヒリスターの火傷。C-0101）、
   * afterInterval = 付いた 1 間隔後から間隔ごと（クルミのハッキング。C-0130）。
   * halfAfterLatest = 付けるたびに刻みを付け直し、最後に付けた 0.5 間隔後から
   * 間隔ごと（ミハラ：ボンディングチェーンのチェーンバインド。V-0546。plan/design-skill-stage13.md 2.3 節）。
   * k 回目（0 始まり）は最後の付与の round((k + 0.5) × tickIntervalFrames)
   * フレーム後（tickIntervalFrames が無ければ (k + 0.5) × 間隔の秒に達した最初のフレーム）。durationUntil: battleEnd・maxStacksRef と組む
   */
  firstTick?: DotFirstTick;
  /**
   * 付け直しのたびに、付けた時から刻みを数え直す（前の付与の残りの tick は出ない。付けた時の tick は firstTick のとおり）。
   * 省略は C-0129 の形（刻みを変えずに終わりを延ばす）。ハランのウイルス転移（plan/design-chance-dot-damage.md 9 節）。firstTick は
   * atApplication か afterInterval で、名前の付いた状態・スタック・持続の維持・刻みの遅れ・数・遅れ・ゲージとは組まない（条件は組める。ブレッディのあと味。V-1029）
   */
  restartOnReapply?: true;
  /**
   * 同: tick の間隔の実測（ゲーム内のティック。端数を持ち越す）。チェーンバインドの 59.25 は、説明文の「1秒間隔」（58.82 ティック）より長い
   * （V-0326・V-0546）。firstTick: halfAfterLatest のときだけ書ける
   */
  tickIntervalFrames?: number;
  /**
   * 同: 付けるたびに、付けた 1 スタックぶんの 1 ヒットを付けたフレームに出す（tick の刻みは変えない。C-0411）。firstTick: halfAfterLatest の
   * ときだけ書ける
   */
  hitOnApply?: true;
  /**
   * 同 2.2・2.3 節: { counter } の数だけ、発火のフレームから perCountIntervalFrames ごとに 1 スタックずつ付ける（damage の perCount と同じ
   * 見え方。トリガーは { counterFull } だけ）。delayFrames は最初の付与の発火からの遅れ
   */
  perCount?: { counter: CounterId };
  perCountIntervalFrames?: number;
  /**
   * 付く（1 回目の tick の）フレームの、発火からの遅れ（1 以上の整数の実測）。{ counterFull } の perCount と、burstUse（ゲージを溜めない・
   * 名前の付いた状態でない dot）に書ける。ギロチン：ウィンタースレイヤーのバーストは 5（III の 00.00 の 1f 前。plan/design-guillotine-ws.md 8.2 節）
   */
  delayFrames?: number;
  /**
   * 「個別対象ごとに〈名前〉スタックコピー」（plan/design-skill-stage13.md 2.5 節）。付けた時の tick のスタックの数を、
   * 発火のフレームに敵に付いている、同じ枠の別の dot（その state）のスタックの数にする（0 なら付かない。後で元が増減しても変わらない）。
   * tick の値は 1 スタックの倍率 × その数（ミハラ：ボンディングチェーンのプリング・チェーン）。
   * { counter } は「× 〈カウンタ〉数分の持続ダメージ」（plan/design-guillotine-ws.md 2.4 節）。数を、付いたフレーム（発火の delayFrames 後）の
   * 自分のそのカウンタの値（前のフレームの終わり）にする（copyEachTick なら tick のフレームの値）。{ enemyState } の元は、同じ定義の
   * その状態の dot か、敵にスタックで付けるその状態の付与（parse/crossChecks.ts）
   */
  stacksFrom?: { enemyState: NamedStateId } | { counter: CounterId };
  /**
   * stacksFrom の数を、付けた時に 1 回だけでなく tick ごとに写し直す（その tick のフレームの判定で
   * 敵に付いている元のスタックの数。0 の tick は出さない。plan/design-mast.md 2.3 節）。stacksFrom のときだけ書ける。写す時刻を撮影で
   * 決めるための仮説の形（論点 4）
   */
  copyEachTick?: true;
  /**
   * false は「持続ダメージ」でない周期のダメージ（説明文の「ダメージ」「1 秒間隔」。暴風）。tick に
   * 持続ダメージ▲（sustainedDamage）を掛けない（sim/effects/burstDamage.ts の sustained を立てない）。省略は持続ダメージ
   */
  sustained?: false;
  /**
   * 状態異常の名前（「ハッキング」など）。同じキャラの同じ state の dot は 1 つの持続ダメージとして扱い、
   * 発火をまとめて tick を出す（どれで付いても付き直しと同じ。C-0136）。間隔・維持・firstTick・倍率は同じであること。
   * 省略は効果ごとに別の持続ダメージ。値は目録の id（持ち主が敵の状態。plan/design-named-state.md 5.5 節）。条件 enemyState が見る
   */
  state?: NamedStateId;
  /**
   * 最大スタック数の description_value_NN（plan/design-raven-s1.md 2.1 節）。有れば発火のたびに 1 スタック足し
   * （上限で止める）、tick の値は 1 スタックの倍率 × その tick の時点のスタックの数（C-0182）。付け直しで全スタックの時間が
   * 付け直され、まとまりが終われば次は 1 スタックから。firstTick: atApplication（省略も）なら、付けるたびに付けたフレームに付けた
   * 1 スタックぶんの tick を出し、刻みを付けたフレームから数え直す（1.5 秒後から間隔ごと、スタックの数の tick。維持は最後の付与から。
   * 名前の付いた状態・ゲージとは組まない。plan/design-sakura-bis.md 8.3 節）
   */
  maxStacksRef?: number;
  /**
   * バーストの倍率ダメージの分かれたヒットのそれぞれのフレームで 1 回ずつ付ける（maxStacksRef があれば 1 スタックずつ。damage の
   * perBurstHit と同じ見え方で、条件は発火のフレームで 1 回判定する。plan/design-sakura-bis.md 2.2 節）。trigger が burstUse のときだけ書け、
   * 名前の付いた状態・遅れ・刻みの遅れ・数・スタックコピー・付け直しの形・ゲージとは組まない
   */
  perBurstHit?: true;
  /**
   * 発火（付けた）ごとに、射手の 1 ヒットぶんのバーストゲージ（targetBurstEnergyPerShot。フルチャージ
   * 倍率なし）を発火のフレームに足す（C-0181）。トリガーは射撃の回数トリガーか、クールタイムの印・since の無い周期のトリガー（状態の名前は組まない）
   * （C-1504。plan/design-rosanna-co.md 7 節）
   */
  gaugeOnApply?: true;
  /**
   * 付けたときのゲージ（gaugeOnApply）を、発火の
   * フレームの delayFrames 後に足す（1 以上の整数。レイヴンは 6。C-0181・C-0661。plan/design-shot-count-trigger-frame.md 6.6 節。
   * ロザンナ：シックオーシャンは付くまでの遅れと同じ 8。C-1504）。tick の時刻は動かさない
   */
  gaugeOnApplyDelayFrames?: number;
  /**
   * tick の刻み（とスタックの数）を、発火のフレームの d 後を起点に数える（1 以上の整数。レイヴンは 5。
   * 付けたのは撃った 6f 後で、その 1f 前が起点。C-0765。plan/design-shot-count-trigger-frame.md 6.7 節の論点 9）。
   * 付けたときのゲージ（gaugeOnApplyDelayFrames）は動かさない。トリガーは射撃の回数トリガーか、周期のトリガー（発動から付くまでの遅れ。
   * ロザンナ：シックオーシャンの S2。plan/design-rosanna-co.md 2 節）
   */
  tickDelayFrames?: number;
  /**
   * tick ごとに、射手の 1 ヒットぶんのバーストゲージを tick のフレームに足す。スタックの数によらない
   * （C-0181）。firstTick: afterInterval で、維持が間隔の整数倍のときだけ（8 節の 2。解決のときに見る）。トリガーは射撃の回数トリガーか、
   * burstUse（クルミのハッキング。C-0196。plan/design-raven-s1.md 10 節）か、gaugeOnApply と同じ周期のトリガー（firstTick は atApplication も
   * 書ける。C-1504。plan/design-rosanna-co.md 7 節）。条件のある dot は、射撃の回数トリガーと段数なしの selfState だけ（ジルの硫酸弾。C-1802）。同じ state の効果は、どれも同じ値にする（tick は持続ダメージ 1 つの性質なので）
   */
  gaugeOnTick?: true;
  assumes?: LocalizedText;
};
