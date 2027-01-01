// スキル定義の型（DSL の語彙）のうち、常時の効果（passive）と持続の効果（timed）、持続の終わり（until）。読み込みの検査は ../parse/timed.ts
import type { Element, LocalizedText, NikkeClass, SkillSlot, WeaponType } from '../../types.ts';
import type { BuffType } from '../buffType.ts';
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import type {
  BasicBurstStep,
  BurstStepMixCondition,
  EffectCondition,
  SquadCondition,
  WhileCondition,
  WithCharacterCondition,
} from './condition.ts';
import type { BuffScaling, BuffStat } from './stat.ts';
import type {
  BuffTarget,
  ExcludeSelf,
  FixedTargetFields,
  FormationRow,
  RankTie,
  TargetAdjacent,
  TargetCountFields,
  TargetDefense,
  TargetSquad,
} from './target.ts';
import type { EffectTrigger, SelfHpAtMostTrigger } from './trigger.ts';

export type PassiveEffect = FixedTargetFields & {
  /** 無条件・常時（段階 A）。トリガー付きの持続バフは 'timed'（段階 B） */
  kind: 'passive';
  target: BuffTarget;
  /** 「同じ部隊の味方全体に」。target が 'allies' のときだけ書ける */
  targetSquad?: TargetSquad;
  /**
   * 「自分の王」「自分のアイドル」（特定のキャラ。plan/design-chime.md 2.1 節）。対象の枠のキャラの resourceId がこれの枠だけ。
   * target が 'allies' のときだけ書ける。編成にいなければ誰にも付かない。編成で決まるので最上位の skills/composition.ts で枠を決める
   */
  targetCharacter?: number;
  /** 「自分を除く…味方全体」。target が 'allies' のときだけ書け、値は 'always' だけ（plan/design-label.md 2.1 節） */
  excludeSelf?: 'always';
  /** 「〈武器〉を所持する味方」。target が 'allies' のときだけ書ける */
  targetWeapon?: WeaponType;
  /** アスカ: 「〈コード〉コードの味方」。targetWeapon と同じ場所に書ける（plan/design-asuka.md 2.2 節） */
  targetElement?: Element;
  /** 「〈クラス〉型の味方」。targetWeapon と同じ場所に書ける（plan/design-skill-stage9.md 1.1 節） */
  targetClass?: NikkeClass;
  stat: BuffStat;
  /** 省略時 'ratio'。'casterAttack' は stat が 'attack' のときだけ許す */
  scaling?: BuffScaling;
  /**
   * description_value_NN の NN（1 始まり）。値は % 表記（"20.1"）。100 で割るのは resolvePassives の責務。
   * passive のフラグの stat（PASSIVE_FLAG_STATS）だけは書かない（値 1）
   */
  ref?: number;
  /** 「▼」。値の符号を反転する（scaling が ratio / flat のときだけ） */
  decrease?: true;
  /** バースト段階の構成の条件 */
  burstStepMix?: BurstStepMixCondition;
  /** 同じ部隊の味方の条件 */
  squad?: SquadCondition;
  /** 編成に特定のキャラがいる条件 */
  withCharacter?: WithCharacterCondition;
  /** 敵の属性の条件（敵の属性がこれのときだけ効果を持つ。静的な条件） */
  enemyElement?: Element;
  /** 「〈前列／後列〉に配置されている時」。自分の枠の列がこれのときだけ効果を持つ（静的な条件。plan/design-rouge.md 2.2 節） */
  row?: FormationRow;
  /**
   * 自分の HP の割合の条件（selfHp だけ。plan/design-skill-stage6.md 1.4 節）。HP の割合が枠の想定
   * （TeamSlotInput.hpRatio）のまま戦闘中一定なら、編成の段（skills/composition.ts の resolveSelfHp）で決まる。HP の割合が動きうる枠
   * （最大HP のみ▲ の対象・現在の HP▼ を持つ枠）では、割合が閾値を下回る間だけ外れる区間の件になる（while と同じ。
   * plan/design-hp-ratio-readers.md 2.1 節）ので、while に書けない stat（敵が持つ stat・静的に読むフラグ）と、1 パス目が射撃の時に読む
   * stat・最大HP の stat（攻撃力・防御力は書ける）には書けない
   */
  condition?: EffectCondition;
  /**
   * 「自分が〈状態〉（のフルスタック）状態の時のみ、…「持続」」（plan/design-skill-stage9.md 1.3 節）。効果を出した
   * 枠（自分）にその状態が付いていて、スタックの条件を満たすフレームの間だけ対象に効く（窓の積。sim/effects/holders.ts）。condition とは
   * 組み合わせない。カウンタの値の条件 { selfCounter: { counter, atLeast } } も（そのカウンタが N 以上の間）
   */
  while?: WhileCondition;
  /** 常に満たすとみなした条件。UI に「仮定」として出す */
  assumes?: LocalizedText;
};

/** 件の始まり・終わりを動かすフレーム */
export type EdgeShift = { start: number; end: number };

/** 名前の無い timed。「（トリガー）時、（対象）に （stat）X%▲、Y 秒間維持」。同じ効果が持続中に再発火したら上書き延長（窓の和集合） */
export type TimedEffect = TargetCountFields &
  FixedTargetFields & {
    kind: 'timed';
    /** 名前のあるものは StateGrantEffect（types/state.ts）。見分けるのは isStateGrant・isUnnamedTimed */
    state?: undefined;
    contents?: undefined;
    trigger: EffectTrigger;
    target: BuffTarget;
    /** 「同じ部隊の味方全体に」。target が 'allies' のときだけ書ける */
    targetSquad?: TargetSquad;
    /**
     * 「自分の王」「自分のアイドル」（特定のキャラ。plan/design-chime.md 2.1 節）。対象の枠のキャラの resourceId がこれの枠だけ。
     * target が 'allies' のときだけ書ける。編成にいなければ誰にも付かない。編成で決まるので最上位の skills/composition.ts で枠を決める
     */
    targetCharacter?: number;
    /**
     * 「自分を除く」。target が 'topAttack' のときだけ書ける。
     * 'always' は 'allies' にも書ける（「自分を除く…味方全体」。plan/design-persona.md 3.2 節）
     */
    excludeSelf?: ExcludeSelf;
    /** 順位の同値の向き（RankTie）。target が 'topAttack'・'lowestAttack' のときだけ書ける */
    rankTie?: RankTie;
    /**
     * 「〈名前〉状態の」（plan/design-named-state.md 5.4 節）。静的な状態（その枠の定義の
     * 静的な状態。staticStatesOf）を持つ枠だけ。target が 'allies' のときだけ書ける。家族の根を指せば、家族のどの状態の枠にも当たる
     * （skills/states.ts の StateFamily）。どの枠でも静的でない状態（バーストの使用などで付く）なら、発火のフレームにその状態の件を
     * 持つ枠（どの枠の定義が付けた件でもよい。plan/design-rei-tentative.md 2.2 節。timed だけ）
     */
    targetState?: NamedStateId;
    /**
     * 「自分と〈状態〉の味方」（plan/design-new-chars-1029.md 5.1 節）。targetState に当たる枠に、自分の枠を
     * 足す（自分がその状態を持たなくても付く）。targetState か targetAdjacent と組むときだけ書ける（値は true だけ）
     */
    includeSelf?: true;
    /**
     * 「両隣の味方」（plan/design-rouge.md 2.1 節）。編成の枠の順で自分の左右の枠（空枠と、1・5 枠目の外側は無し）だけ。
     * includeSelf で自分を足す（「自分と両隣にいる味方 2 機」）。target が 'allies' のときだけ書け、targetState・targetBurstStep・
     * targetSquad・excludeSelf・targetDefense とは組まない。'right' は「自分の右隣の味方 1 機」（編成の枠の順で自分の次の枠だけ。
     * 空枠と 5 枠目の外側は無し。includeSelf とは組まない。plan/design-belorta-pw.md 2.1 節）
     */
    targetAdjacent?: TargetAdjacent;
    /**
     * 「部隊の一番左側にいる〈絞り込み〉の味方 1 機」（plan/design-trina.md 2.2 節）。武器種・コード・クラスの絞り込み（自分も候補）に
     * 合う枠のうち、編成の枠の順でいちばん左（添字の最も小さい枠。空枠は数えない）の 1 枠だけ。編成で決まるので最上位の
     * skills/composition.ts で枠を決める。target が 'allies' のときだけ書け、targetState・includeSelf・targetAdjacent・targetBurstStep・
     * targetSquad・excludeSelf・targetDefense とは組まない（値は true だけ）
     */
    targetLeftmost?: true;
    /**
     * 「ランダムな味方 N 機」（plan/design-lily.md 2 節）。「〈絞り込み〉の味方 N 機」（target が allies と targetCount・targetCountRef）の
     * 候補（自分も候補）から、発動のたびに N 機をランダムに選ぶ。モデルは期待値で持つ: 候補が k 機（> N）なら、候補の全員に値 × N / k で
     * 付ける（skills/resolve/timed.ts の resolveTimed。k ≤ N なら全員に値のまま）。同じ効果の窓が重なる所は少なめになる（窓の和集合は N / k の
     * まま）ので、窓が重ならないきっかけに書く。値を足し合わせて意味のある stat だけに書け、確率のきっかけとは組まない（値は true だけ）
     */
    targetRandom?: true;
    /**
     * 「基本バースト段階が N の」。対象の枠の CharacterData.burstStep が N の枠だけ。target が 'allies'・'burstUsers' と、timed の
     * 順位の対象（topAttack・lowestAttack。順位は段階の合う枠だけで並べる。plan/design-lowest-attack.md 2.2 節）に書ける
     */
    targetBurstStep?: BasicBurstStep;
    /**
     * 「自分と自分より最終防御力が低い味方」（lowerThanSelf。plan/design-skill-stage7.md 1.4 節）。発火のフレームの
     * 最終防御力で比べ（同値は含まない。自分は含む）、維持の間は対象を変えない。target が 'allies' の timed だけに書ける。
     * 定義を書くときの決まり: 読む側の印 reads: ["defense"] も書く
     */
    targetDefense?: TargetDefense;
    /** 「〈武器〉を所持する味方」。target が self 以外（allies・burstUsers）のときだけ書ける */
    targetWeapon?: WeaponType;
    /** アスカ: 「〈コード〉コードの味方」 */
    targetElement?: Element;
    /** 「〈クラス〉型の味方」 */
    targetClass?: NikkeClass;
    stat: BuffStat;
    /** バフかデバフか（付いた相手にとって。説明文だけで決める） */
    buffType: BuffType;
    /** 省略時 'ratio'。'casterAttack' は stat が 'attack' のときだけ許す（passive と同じ規則） */
    scaling?: BuffScaling;
    /**
     * description_value_NN の NN（1 始まり）。値は % 表記。100 で割るのは resolveTimed の責務。
     * フラグの stat（infiniteAmmo。値 1）と、定数 value を書く stat（CONSTANT_VALUE_STATS）は書かない
     */
    ref?: number;
    /** 説明文に無い値の定数（CONSTANT_VALUE_STATS だけ。ref の代わり。plan/design-a2-bmode-stance.md 3.1 節） */
    value?: number;
    /** 「▼」。値の符号を反転する（scaling が ratio / flat のときだけ） */
    decrease?: true;
    /**
     * 効果のあるスタックの最大数（即値）。有れば発火のたびに 1 スタック足し（上限で止める）、値は 1 スタックあたり。
     * 「N スタック」のほか、「最大 N 個」・「最大 N 段階」・使用回数・コピーした数の上限にも使う。
     * 維持時間の数え方は sim/effects/stacks.ts の STACK_REFRESH。クラウンの ShotCountTrigger.stacksRef（数えるだけのスタックが満ちたら発火）とは別物
     */
    maxStacks?: number;
    /** 最大スタック数の description_value_NN。maxStacks と片方まで */
    maxStacksRef?: number;
    /**
     * 「自分が 〈stat〉 増加状態なら」。発火の瞬間に、効果を持つ枠がその stat の増加状態（常時パッシブか、
     * 効いている窓で合計 > 0。同じフレームに付いた窓も入れる）なら発火する。カウンタは状態に関係なく数える。
     * 「フルバーストタイムなら」（inFullBurst）。鍵はどれも満たすときだけ（AND）
     */
    condition?: EffectCondition;
    /** バースト段階の構成の条件 */
    burstStepMix?: BurstStepMixCondition;
    /**
     * 件の始まりと終わりを動かすフレーム（負は早い側。plan/design-minimal-edge.md 3.3 節）。
     * 検査の感度（records/sensitivity.ts）が写した定義にだけ書く。データの JSON には書けない（読み込みで弾く）
     */
    edgeShift?: EdgeShift;
    /** 同じ部隊の味方の条件 */
    squad?: SquadCondition;
    /**
     * 「X% × 〈状態〉のスタック数」（plan/design-maids.md 2.1 節）。値に、発火のフレームの自分のその状態のスタック数（発火の
     * フレームより前に付いた件。条件 selfState と同じ見え方。damage の perCount と同じ）を掛ける。0 なら出さない。掛けた値は付いた時に
     * 決まり、維持の間は変えない（次の発火で前の件を切る）。出来事のきっかけ（burstUse・バースト N 段階突入時・フルバーストの始まりと
     * 終わり）だけに書け、スタック・確率・発数や出来事の維持・amplifies とは組まない。
     * { counter } は「X% × 〈カウンタ〉数分」（plan/design-guillotine-ws.md 2.3 節）。発火のフレームの自分のそのカウンタの値（前のフレームの
     * 終わり。条件 selfCounter と同じ見え方）を掛ける。きっかけは出来事のきっかけと { counterUp }。維持は durationUntil: battleEnd も書ける
     */
    perCount?: { state: NamedStateId } | { counter: CounterId };
    /** 編成に特定のキャラがいる条件 */
    withCharacter?: WithCharacterCondition;
    /** 敵の属性の条件 */
    enemyElement?: Element;
    /** 「〈前列／後列〉に配置されている時」（静的な条件。plan/design-rouge.md 2.2 節） */
    row?: FormationRow;
    /** 維持秒数の description_value_NN。durationSeconds・durationShots・durationShotsRef・durationUntil とちょうど 1 つ */
    durationRef?: number;
    /** 維持秒数の即値（説明文に「維持時間：10秒」と直書きされている場合） */
    durationSeconds?: number;
    /**
     * 「N 発間維持」の N の即値。付いたフレームから、対象の枠の N 発目の通常攻撃まで続く（N 発目にも効く）。射撃の回数のきっかけでは、
     * きっかけの発の次の発から数える（きっかけの発自身には付かない）。
     * 対象ごとにその枠の射撃を数え、維持中にまた付いたら数え直す。スタック（timed だけ）は付くたびに 1 段増え、持ち主の N 発目で全部
     * 切れる（plan/design-zwei.md 2.3 節）。条件は selfState だけ組める。窓は 1 パス目の射撃の列で決まるので、
     * 1 パス目のループの中で窓を追う stat（攻撃力・射撃に効く stat・状態の stat）には、次の例外のほかは書けない。
     * 例外は、1 パス目の件の列が持ち主の発で窓を閉じる stat（チャージ速度、命中率▲・貫通特化・
     * ペレットの数の固定。plan/design-dorothy-serendipity.md 2.3 節。攻撃力（状態の中身と topAttack を除く）。plan/design-neve.md 2.1 節）。チャージ速度は、溜めの途中で付いても、それまでに溜めたフレームは
     * 残る（plan/design-skill-stage15.md 2.3 節）
     */
    durationShots?: number;
    /** 「N 発間維持」の N の description_value_NN */
    durationShotsRef?: number;
    /**
     * 「〈状態〉の対象に命中させた味方に」（plan/design-killer-wife.md 2.2 節）。発火のフレームから withinRef（秒の
     * description_value_NN。対象に付く状態の維持）の間に、対象の枠（持ち主）が撃った最初の通常攻撃の次のフレームから、維持の秒数だけ付く。
     * その発自身には乗らず、同じ発火の後の命中では付き直さない（V-0717）。命中は持ち主の射撃のフレームで数える（外れと的の部位は見ない）。
     * 秒の維持（durationRef・durationSeconds）とだけ組み、スタック・条件・発数や出来事の維持・強化・確率・遅れ・perCount とは組まない。
     * 定義を書くときの決まり: 対象に付く敵の状態は、ほかに読む効果が無ければ付与で書かず modeling の notes にする
     */
    holderHit?: { withinRef: number };
    /**
     * 「解除条件：フルバーストタイムが終了した時」（plan/design-true-damage-element.md 3.2 節）。付いたフレームから
     * 次のフルバースト終了のフレームまで続く（無ければ戦闘の終わりまで）。1 パス目で窓を追う stat（攻撃力は書ける。
     * plan/design-aigis.md 2.1 節）と、スタック・順位の対象には書けない
     */
    durationUntil?: DurationUntil;
    /**
     * 「（スキルの効果）によるダメージの増加倍率が X% 効果量に対し増加」（plan/design-true-damage-element.md 3.5 節）。
     * 発火の瞬間に自分（発動した枠）に、同じ枠の skill スロットの同じ stat の timed 効果の窓が効いていれば発火し
     * （「自分が〈状態〉なら」）、維持の秒数のあいだ、参照する窓が効いている所はその値の percent% を、切れた所は発動の瞬間の値の
     * (100 + percent)% を同じ stat に足す（参照する効果の▲を、切れても (100 + percent)% で保つ。V-0230）。
     * 値は参照する効果から取るので ref・scaling・decrease は書かない。1 パス目で窓を追う stat と、スタック・条件・発数や出来事の維持・
     * 順位の対象には書けない
     */
    amplifies?: Amplifies;
    /**
     * 射撃の回数のきっかけで、窓をきっかけの射撃のフレームの delayFrames 後から始める（1 以上の整数。
     * 書かなければ次のフレームから。plan/design-shot-count-trigger-frame.md 6 節）。測った遅れを即値で書き、
     * 根拠の結論を claims に結ぶ。
     * 確率のきっかけ・付与には書けない。V-0602: 時間の周期のきっかけ（{ everySeconds }）にも書け、窓を周期の発火の delayFrames 後から
     * 始める（書かなければ発火のフレームから）。クールタイムの印（cooldown）のある周期では、窓を発動の delayFrames 後から始める
     * （書かなければ発動の次のフレームから。plan/design-cooldown-timed-delay.md 1 節）。1 パス目で窓を追う stat には書けない。周期のスキルの
     * ヒットから付く効果で、ヒットそのものに乗らないなら、ヒットの遅れ + 1 を書く
     */
    delayFrames?: number;
    /**
     * 値の固定（plan/design-stat-lock.md 3.1 節）。効いている間、持ち主のこの stat の値はこの効果の値だけになり、ほかの効果（自分の
     * ものも味方のものも、常時の値も）を足さない。「〈stat〉 X% 増加状態で固定」は ref の値で固定し、「〈stat〉増加効果無効」
     * 「〈stat〉減少効果無効」の組は ref を書かない（値 0 の固定。チャージ速度は装備・キューブの分を残す）。stat は LOCK_STATS だけで、自分にだけ・scaling・decrease・スタック・
     * 条件・確率・発数の維持・perCount・amplifies なし。1 つの定義に同じ stat の固定は 1 つまで（parse/crossChecks.ts）
     */
    lock?: true;
    /** 常に満たすとみなした条件。UI に「仮定」として出す */
    assumes?: LocalizedText;
  };

/** 増やす相手の効果（同じ枠の skill スロットの、同じ stat の timed 効果）と、その値に対する割合（%） */
export type Amplifies = { skill: SkillSlot; percent: number };

/**
 * 維持の終わりの出来事。
 * battleEnd = 戦闘の終わりまで（トリガー付きの「持続」。plan/design-persona.md 3.4 節）。窓の終わりが時刻表に依らないので、
 * fullBurstEnd と違い 1 パス目で窓を追う stat とスタックにも書ける。
 * reloadEnd = 持ち主（自分）のリロードが最大装弾数まで込め終わったフレームまで（「最大弾数リロード完了時に解除」。
 * plan/design-cinderella-s1-charge.md 1.1 節）。窓の終わりは 1 パス目の射撃の列（ShotLog.reloadEnds）から作るので、1 パス目で窓を
 * 追う stat にも書ける。timed の対象が自分のときだけ（スタックには書けない）。自分に付く、スタックしない状態の付与にも書ける
 * （「過熱I：…」「最大装弾リロード完了時に解除」。plan/design-grave.md 2.2 節）。込めの途中で装弾数無限が付くと、そこで込め終わる（C-1124）。
 * selfHpAbove = 発動者の HP の割合が閾値を上回るフレームまで（きっかけ { selfHpAtMostRef } とだけ組む。
 * timed だけ。順位の対象 topAttack にも書ける。plan/design-mast.md 8 節）
 */
export type DurationUntil = 'fullBurstEnd' | 'battleEnd' | 'reloadEnd' | 'selfHpAbove';
export const DURATION_UNTILS = [
  'fullBurstEnd',
  'battleEnd',
  'reloadEnd',
  'selfHpAbove',
] as const satisfies readonly DurationUntil[];

/**
 * 状態の付与の維持の「解除条件：〈カウンタ〉が 0 になった時」（plan/design-skill-stage19.md 2.1 節。論点 2）。自分のそのカウンタが
 * 0 に届いたフレームの次のフレームで件を閉じる（それまでは戦闘の終わりまで。解除不可の印があっても閉じる）。自分にだけ付き、スタックせず、
 * きっかけは同じカウンタの { counterFull } の付与にだけ書ける（アークレンジャー・ブラックの変身）
 */
export type CounterEmptyUntil = { counterEmpty: CounterId };

/**
 * 状態の付与の維持の「自分の HP が X% 以下の時、〈状態〉解除」（plan/design-hp-down-interval.md 2.2 節）。X は % の
 * description_value_NN。付いたフレームの次のフレームから、持ち主（自分）の HP の割合（sim/effects/holders/hpViews.ts の selfHpRatioAt。現在の HP▼ は
 * 発火の次のフレームから読む）が閾値以下と読めたフレーム g に、件を g + 1 で閉じる（g には付いている。解除 removeState と同じ）。それまでは
 * 戦闘の終わりまで。発火のフレームにすでに閾値以下なら付かない（V-0729）。自分にだけ付き、スタックせず、条件を持たない
 */
export type SelfHpAtMostUntil = SelfHpAtMostTrigger;

/** 状態の付与の維持の終わり（timed と同じ出来事と、オブジェクトの形の解除条件） */
export type GrantDurationUntil = DurationUntil | CounterEmptyUntil | SelfHpAtMostUntil | StateEndUntil;

/**
 * 同（論点 4）: dot の「〈状態〉解除まで」。きっかけ { applied } の状態の、自分の件の終わり（付いたフレームを含む件）より後の tick を出さない
 * （それまでは戦闘の終わりまで）。きっかけは同じ状態の { applied } だけ（アークレンジャー・ブラックの S2 のアークブラックコレダー）。
 * 状態の付与の維持にも書ける（「〈状態〉の時に限り…持続」。plan/design-grave.md 2.5 節）。見る状態の自分の件が外れたフレームで
 * 閉じる（そのフレームには付いていない）。自分にだけ付き、スタックしない。見る状態は、同じ定義の自分に付ける付与のあるもの
 */
export type StateEndUntil = { stateEnd: NamedStateId };

/** 維持が { stateEnd } か */
export function isStateEndUntil(u: unknown): u is StateEndUntil {
  return typeof u === 'object' && u !== null && 'stateEnd' in u;
}
