// スキル定義の型（DSL の語彙）のうち、即時の効果（instant の種類）と、遮蔽物 HP 回復（coverHeal）。読み込みの検査は ../parse/instant.ts
import type { Element, LocalizedText, NikkeClass, WeaponType } from '../../types.ts';
import type {
  BasicBurstStep,
  BurstStepMixCondition,
  EffectCondition,
  SquadCondition,
  WithCharacterCondition,
} from './condition.ts';
import type { NamedStateId } from '../states.ts';
import type { BuffTarget, FixedTargetFields, TargetAdjacent, TargetCountFields } from './target.ts';
import type { EffectTrigger, ShotCountTrigger } from './trigger.ts';

/**
 * 「バーストスキルクールタイム X 秒▼」。発火の瞬間に対象の残りの CT を X 秒減らす（0 未満にはしない。即時効果）。
 * 同じフレームの発動の後に当てる（plan/design-stage10.md 4 節）。{ applied } のきっかけ（▼・▲）では、対象は自分だけ・条件は selfState
 * だけ（plan/design-mint-prika.md 2.6 節）
 */
export type CooldownReductionEffect = TargetCountFields & {
  kind: 'cooldownReduction';
  trigger: EffectTrigger;
  target: BuffTarget;
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  /** バースト段階の構成の条件 */
  burstStepMix?: BurstStepMixCondition;
  /** 同じ部隊の味方の条件 */
  squad?: SquadCondition;
  /**
   * 発火の条件（plan/design-skill-stage12.md 2.6 節）。鍵は selfState だけ（モランの宝物版の S2「自分が熱血状態なら」）。
   * 発火のフレームに、timed の段 1.5 の条件と同じ件を見る（sim/effects/holders.ts の instantConditionHolds）。使った段階
   * （burstStep。plan/design-red-hood.md 2.1 節）も書け、発火の文脈で見る（sim/effects/triggers.ts の burstStepHolds）
   */
  condition?: EffectCondition;
  /**
   * 「戦闘中 N 回発動」（plan/design-red-hood.md 2.3 節）。戦闘を通して、条件を満たして効いた発火を数え、N 回の後の発火は
   * 無かったことにする（sim/frame/firstPass.ts）。効果ごとに別に数える
   */
  maxFires?: number;
  /**
   * 「バーストスキルクールタイム X 秒▲」（plan/design-mint-prika.md 2.6 節）。発火のフレームの発動の後に、対象の走っている CT の
   * 残りに X 秒を足す（明けている枠には何もしない）
   */
  increase?: true;
  assumes?: LocalizedText;
} & (
    | {
        /** 秒数の description_value_NN */
        ref: number;
        seconds?: never;
      }
    | {
        /** 説明文に直書きの秒数（「クールタイム 20 秒▼」。plan/design-skill-stage12.md 2.5 節）。ref とちょうど片方 */
        seconds: number;
        ref?: never;
      }
  );

/**
 * 「スキル N のクールタイム X%▼」（維持なし。plan/design-centi.md 2.1 節）。発火のフレームの発動の後に、対象（自分）の slot の、クールタイムの
 * 印（TimerTrigger の cooldown）のある周期の残り（次の発動までのフレーム。端数を持つ）を (1 − X / 100) 倍にする（T4 の「いま残っている
 * クールタイムを減らす」の、残りの割合の形。C-1219）。発動は次の発動の時刻に達した最初のフレームで、次の周期はその発動から数える。1 パス目
 * （sim/frame/firstPass/gaugeEffects.ts）が射撃を数えて当てる。きっかけは射撃の回数（毎 N 回だけ）。同じ定義のその slot に印のある周期が要る
 * （parse/crossChecks.ts の validateCooldownTimers）。維持の付いた形は状態の中身の skillCooldownDown
 */
export type SkillCooldownReductionEffect = {
  kind: 'skillCooldownReduction';
  trigger: ShotCountTrigger;
  target: 'self';
  /** 縮めるスロット */
  slot: 'skill1' | 'skill2';
  /** % の description_value_NN（効果のあるスロットの Lv で解く） */
  percentRef: number;
  assumes?: LocalizedText;
};

/**
 * 「弾丸チャージ X%」。発火の瞬間に対象の残弾へ 最大装弾数 × X% を足す（最大で止める。即時効果）。
 * scaling 'flat' は「弾丸チャージ N 発」で、値を発数のまま足す（plan/design-ludmilla-wo.md 2.1 節）
 */
export type AmmoRefillEffect = TargetCountFields & {
  kind: 'ammoRefill';
  trigger: EffectTrigger;
  target: BuffTarget;
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  /** % の description_value_NN（scaling 'flat' なら発数） */
  ref: number;
  scaling?: 'flat';
  /** 敵の属性の条件（静的な条件。「対象が〈コード〉なら自分に弾丸チャージ」。plan/design-eve.md 2.2 節） */
  enemyElement?: Element;
  assumes?: LocalizedText;
};

/**
 * 「HP を X% 回復」。対象に「回復を受けた」出来事（トリガー healed）を起こす。scaling 'casterFinalMaxHp' の回復は、対象の現在の HP を
 * 戻して HP の割合を上げる（plan/design-hp-heal-restore.md 2.2 節）。ほかの回復は割合を変えない。
 * 回復は heal の窓が始まるはずのフレーム（射撃の回数起点なら次のフレーム）に起きる。トリガーに healed は書けない（連鎖させない）
 * V-0024: 維持時間（吸収回復などの「N 秒間維持」）を書くと、同じ効果の窓が付いている対象への付き直しでは healed を起こさず、
 * 窓を延ばすだけにする（plan/design-heal-window.md 1.1 節、C-0082）。書かなければ付くたびに healed を起こす。
 * きっかけ { applied } の回復は、状態が付いたフレームの次のフレームに起きる（plan/design-heal-trigger-vocab.md 2.1 節）
 */
export type HealEffect = TargetCountFields &
  FixedTargetFields & {
    kind: 'heal';
    trigger: EffectTrigger;
    /**
     * heal にだけ書ける対象（HEAL_ONLY_TARGETS。N 機を選ぶ。N は targetCount / targetCountRef）も書ける。lowestHpRatio = 残りの HP の
     * 割合、lowestHp = 残りの HP の値（割合 × 最終最大HP）の低い順、topDefense = 最終防御力の高い順（plan/design-heal-target-rank.md
     * 2.2・2.3 節）。どれも発火のフレームの値で並べ、同値は枠の若い順。自分も候補。武器種・コード・クラスの絞り込みとは組まない
     */
    target: BuffTarget;
    /** 「自分を除く味方全体」。target が allies のときだけ書け、値は always だけ（plan/design-heal-target-rank.md 2.1 節） */
    excludeSelf?: 'always';
    /**
     * 「残りの HP の割合が最も低い味方 N 機が HP X% 以下なら、対象に」の X の description_value_NN（target が lowestHpRatio の
     * ときだけ）。選んだ N 機のうち、発火のフレームの HP の割合が X% 以下の枠だけに回復する（plan/design-heal-target-rank.md 2.4 節）
     */
    targetHpAtMostRef?: number;
    targetWeapon?: WeaponType;
    targetElement?: Element;
    /** 「〈クラス〉型の味方」（エヌ：ミラクルフェアリーの S1・バースト） */
    targetClass?: NikkeClass;
    /**
     * 「基本バースト段階が N の」（timed の targetBurstStep と同じ。対象 burstUsers・
     * allies だけ。エイダの S1 の吸収回復。plan/design-skill-stage15.md 2.3 節）
     */
    targetBurstStep?: BasicBurstStep;
    /**
     * 「両隣の味方」（timed の targetAdjacent と同じ。target が 'allies' のときだけ。plan/design-rouge.md 2.1 節・
     * plan/design-adjacent-allies.md 2.1 節）
     */
    targetAdjacent?: TargetAdjacent;
    /** 「自分と両隣」（targetAdjacent と組むときだけ） */
    includeSelf?: true;
    /** 回復量（%）の description_value_NN */
    ref: number;
    /**
     * 「スキル発動者の最終最大HP の X% 回復」。維持を書けば持続回復（1 秒間隔。刻みは持続ダメージと同じ。
     * plan/design-hp-heal-over-time.md 2.1 節）で、書かなければ 1 回の回復。発動者の最終最大HP（発火のフレーム、持続回復は刻みのフレームより前に付いた
     * 最大HP の件）× X を対象の現在の HP に足し、HP の割合を上げる（sim/effects/holders/hpViews.ts の selfHpRatioAt。plan/design-hp-heal-restore.md 2.2 節）。
     * attackDamage は「攻撃ダメージの X% 回復」（吸収回復。維持が要る）: 対象が窓の中で与えたダメージ × X を、対象の現在の HP に足す
     * （sim/frame/firstPass/lifesteal.ts。plan/design-hp-heal-over-time.md 2.3 節）
     */
    scaling?: 'casterFinalMaxHp' | 'attackDamage';
    /** 維持秒数の description_value_NN（任意。durationSeconds と両方は書けない） */
    durationRef?: number;
    durationSeconds?: number;
    /** 「持続」の持続回復（scaling を書いたときだけ）。戦闘の終わりまで 1 秒ごとに回復する */
    durationUntil?: 'battleEnd';
    /** この持続回復を中身に持つ状態（プリカのパフォーマンス）。その状態の維持の延長（stateExtend）で、回復の終わりも延びる */
    ofState?: NamedStateId;
    /** バースト段階の構成の条件（アニス：スター S2 のみんなの星。plan/design-heal-vocabulary.md 2.1 節） */
    burstStepMix?: BurstStepMixCondition;
    /** 同じ部隊の味方の条件 */
    squad?: SquadCondition;
    /**
     * 発火の条件（鍵は selfState だけ。ミントの S1 の「自分がダンス状態なら」。plan/design-mint-prika.md 2.7 節）。発火のフレームに
     * 即時効果の条件と同じ件を見る（sim/effects/holders.ts の instantConditionHolds）
     */
    condition?: EffectCondition;
    /** F5（plan/design-heal-vocabulary.md 3.3 節）: 編成に特定のキャラがいる条件 */
    withCharacter?: WithCharacterCondition;
    /**
     * 射撃の回数のきっかけで、回復をきっかけの射撃のフレームの delayFrames 後のフレームの始めに起こす（1 以上の整数。
     * どの枠にもそのフレームから効き、C-0628 の枠の順の規則は当てない。plan/design-shot-count-trigger-frame.md 6 節）
     */
    delayFrames?: number;
    assumes?: LocalizedText;
  };

/**
 * 「バーストゲージのチャージ X%」。編成のバーストゲージへ最大値の X% を足す（即時効果）。射撃の回数トリガーは
 * 発と同じフレームのゲージに足し（V-0034: バーは発のフレームで 1 回に跳ぶ）、ほかのトリガーは発火の次のフレームに足す。
 * ゲージが溜まる状態のときだけ足し（射撃のゲージと同じ）、チャージ速度は掛けない（仮定。plan/design-helm.md 2.2 節）。
 * ゲージは編成で 1 本なので、対象は allies だけ書ける（対象の数によらず 1 回だけ足す）
 */
export type BurstGaugeEffect = TargetCountFields & {
  kind: 'burstGauge';
  trigger: EffectTrigger;
  target: 'allies';
  /** 絞り込みの欄は即時効果の型をそろえるためだけにある（検証で弾く） */
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  /** % の description_value_NN */
  ref: number;
  assumes?: LocalizedText;
};

/**
 * 「残弾数 X% 減少」（plan/design-skill-stage11.md 2.2 節）。発火の瞬間に、対象（自分）の基礎の武器の残弾から
 * 残弾 × X% を減らす（端数は切り上げ。100% なら 0）。0 になったらリロードを始める（即時効果）。書けるきっかけは trigger の欄
 */
export type AmmoDecreaseEffect = TargetCountFields & {
  kind: 'ammoDecrease';
  /** 使用武器の変更の終わり・バースト使用時・{ ended }（plan/design-grave.md 2.1 節）・{ applied }（plan/design-manual-operation.md 7.3 節） */
  trigger: EffectTrigger;
  target: 'self';
  /** 絞り込みの欄は即時効果の型をそろえるためだけにある（検証で弾く） */
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  /** % の description_value_NN */
  ref: number;
  assumes?: LocalizedText;
};

/**
 * 「現在のHP X%▼」（plan/design-scarlet.md 2.1 節）。発火のたびに、自分の現在の HP を X% 下げる（HP の割合に (1 − X) を掛ける。
 * 最大HP は変えない。即時効果）。自分の HP の割合を読む効果（きっかけ { selfHpAtMostRef }・条件 selfHp の atMost）が、発火の次のフレーム
 * から読む（sim/effects/holders/hpViews.ts の selfHpRatioAt）。回復（heal の scaling 'casterFinalMaxHp'）で戻る。対象は自分だけ。
 * 「1 秒間隔」は、状態の付いた時から数える周期 { everySeconds, since } で書く
 * （付いたフレームにも起きるなら atStart。plan/design-hp-down-interval.md 2.1 節。V-0729）
 */
export type CurrentHpDownEffect = Omit<AmmoDecreaseEffect, 'kind'> & { kind: 'currentHpDown' };

/**
 * 「フルバーストタイム（の持続時間）X 秒▲」（plan/design-skill-stage21.md 2.1 節）。フルバーストの窓を X 秒延ばす
 * （即時効果）。窓の外の発火（バースト 3 段階突入時。ソーダ：トゥインクルバニー）は次に作る窓に予約し、窓を作る発動のバースト使用時の
 * 発火（D）はその発動が作る窓に足す。件の一覧が窓の終わりを読むので、窓の終わりは窓を作る時に決め、後から動かさない。窓は編成で
 * 1 つなので、対象は allies だけ書ける（対象の数によらず 1 回だけ足す）。固定サイクルでは足さない（状態機械を回さない）。
 * 条件の無いバーストの「フルバーストタイム X 秒▲▼」は CDN の burst_duration に入っているので書かない
 */
export type FullBurstExtendEffect = TargetCountFields & {
  kind: 'fullBurstExtend';
  /** バースト 3 段階突入時（burstStage3Enter）かバースト使用時（burstUse）だけ */
  trigger: EffectTrigger;
  target: 'allies';
  /** 絞り込みの欄は即時効果の型をそろえるためだけにある（検証で弾く） */
  targetWeapon?: WeaponType;
  targetElement?: Element;
  targetClass?: NikkeClass;
  /** 秒の description_value_NN */
  ref: number;
  /** 発火の条件。鍵は selfState だけ（ゴールデンチップの段・気絶免疫状態なら）。発火のフレームに見る */
  condition?: EffectCondition;
  assumes?: LocalizedText;
};

export type InstantEffect =
  | CooldownReductionEffect
  | AmmoRefillEffect
  | HealEffect
  | BurstGaugeEffect
  | AmmoDecreaseEffect
  | FullBurstExtendEffect
  | CurrentHpDownEffect;
export type InstantKind = InstantEffect['kind'];
export const INSTANT_KINDS = [
  'cooldownReduction',
  'ammoRefill',
  'heal',
  'burstGauge',
  'ammoDecrease',
  'fullBurstExtend',
  'currentHpDown',
] as const satisfies readonly InstantKind[];

/**
 * 「遮蔽物 HP 回復」（plan/design-skill-stage15.md 2.2 節）。回復量はダメージに効かないので計算は読まない。
 * 対象の枠ごとに「遮蔽物 HP 回復を受けた」出来事を起こし、その枠の timed のきっかけ { coverHealed: true }（「遮蔽物の
 * HP を回復した時」）が読む（plan/design-skill-stage17.md 2.1 節）。起きるフレームは回復（heal）と同じ（healFrameOf）。
 * 対象は自分（ティアの S2）か味方全体（ナガの S1）。遮蔽物 HP が最も低い味方 N 機（plan/design-skill-stage17.md 3.2 節。論点 3）
 * （lowestCoverHp。リターの S2）は、モデルが遮蔽物 HP を持たないので、編成（空枠を除く）が N 体以下の時だけ全員を選び、N 体より多い時は
 * 選び方を確かめていないので誰も選ばない（未実装。定義の notes に未対応で書く）
 */
export type CoverHealEffect = TargetCountFields & {
  kind: 'coverHeal';
  trigger: EffectTrigger;
  target: 'self' | 'allies' | 'lowestCoverHp';
  /** 回復量（%）の description_value_NN（表示用） */
  ref: number;
  /**
   * 時間の周期のきっかけ（CT ごとのアクティブ）の発動から、回復を受けた出来事までのフレーム（1 以上の整数。測った遅れを
   * 即値で書き、根拠の結論を claims に結ぶ。C-0453 の倍率ダメージの delayFrames と同じ）。時間の周期のきっかけにだけ書ける
   */
  delayFrames?: number;
  assumes?: LocalizedText;
};
