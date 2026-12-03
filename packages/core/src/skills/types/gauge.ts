// スキル定義の型（DSL の語彙）のうち、バーストゲージ・バースト段階に効く効果（burstGaugeHit・allyGaugeAdd・burstReentry・burstStepChange）。読み込みの検査は ../parse/gauge.ts。入口は ../types.ts
import type { LocalizedText } from '../../types.ts';
import type { BasicBurstStep, BurstStepMixCondition, SelfStateCondition, SquadCondition } from './condition.ts';
import type { ShotCountTrigger, TimerTrigger } from './trigger.ts';

/**
 * トリガーが発火するたびに、射手の 1 ヒットぶんのバーストゲージ（targetBurstEnergyPerShot。フルチャージ倍率は
 * 乗らない）を発火のフレームのゲージに足す。ダメージは出さない（I-DOLL・フラワーの S2。C-0178）。
 * トリガーは時間の周期のトリガー（{ everySeconds }。plan/design-flower-s2-gauge.md 2 節）か、射撃の回数の
 * トリガー（{ count }。stacksRef は書けない。発火した射撃のフレームに足す。plan/design-moran.md 2 節）
 */
export type BurstGaugeHitEffect = {
  kind: 'burstGaugeHit';
  trigger: TimerTrigger | ShotCountTrigger;
  /**
   * 周期のスキルのヒットのゲージ（C-0404・C-0409）: 発火のフレームの delayFrames 後に足す（1 以上の整数）。
   * 同じスキルの倍率ダメージの delayFrames（C-0453）と揃える（plan/design-timer-ceil.md 7 節）。
   * 射撃の回数のトリガーにも書け、発火した射撃のフレームの
   * delayFrames 後のゲージに足す（モラン S2 の挑発。C-0480。plan/design-shot-count-trigger-frame.md 6 節）
   */
  delayFrames?: number;
  assumes?: LocalizedText;
};

/**
 * 「味方全体のバーストゲージのチャージ速度 N%▲」の味方の分（plan/design-anis-star-ally-gauge.md 2 節）。
 * 持つ枠のほかの枠のゲージ 1 回（通常攻撃の弾のヒットと、射撃ごとの倍率ダメージのゲージのヒット）ごとに、持つ枠の 1 発のゲージ × N%
 * （ref）を足す。持つ枠の 1 発のゲージは、持つ枠の最初の発が着弾する前は burstEnergyPerShot、着弾から targetBurstEnergyPerShot
 * （C-0244・C-0245・C-0246・C-0620）。持つ枠自身の分は passive の burstGaugeSpeed（対象 self）で書く。1 つの定義に 1 つまで。
 * while があれば、持つ枠にその状態が付いている間（条件 selfState と同じ見え方）に着いた回にだけ足す（グレイブの S1 の放熱。
 * plan/design-grave-heat-gauge.md 2.1 節）。状態はスタックの条件を持たない
 */
export type AllyGaugeAddEffect = {
  kind: 'allyGaugeAdd';
  ref: number;
  while?: { selfState: SelfStateCondition };
  assumes?: LocalizedText;
};

/**
 * 「バースト再突入 N 段階に変更」（plan/design-anis-star-rest.md 3 節）。持つ枠のバーストの次の段階（CDN の
 * change_burst_step。BurstUnit.nextStep）を step に差し替える。I を撃った後にもう一度 I に入れば、このチェーンで未使用の
 * 別の I の枠が撃つ。編成の条件（burstStepMix・squad）を付けられる。どのスロットにも書けるが、1 つの定義に 1 つまで
 */
export type BurstReentryEffect = {
  kind: 'burstReentry';
  step: BasicBurstStep;
  burstStepMix?: BurstStepMixCondition;
  squad?: SquadCondition;
  assumes?: LocalizedText;
};

/**
 * 「戦闘補助：バースト N に変更」（plan/design-skill-stage12.md 2.5 節）。持つ枠のバーストの段（BurstUnit.burstStep）を、
 * バーストのチェーンを組む前に step に差し替える（次の段階は段の順のまま。burstReentry があればそれ）。差し替えた段はチェーンにだけ効き、
 * ほかのキャラの burstStepMix・targetBurstStep（「基本バースト段階が N の」）は差し替える前の段で数える。編成で決まる静的な効果で、
 * 編成の条件（burstStepMix・squad）を付けられる。どのスロットにも書けるが、1 つの定義に 1 つまで
 */
export type BurstStepChangeEffect = {
  kind: 'burstStepChange';
  step: BasicBurstStep;
  /** 変更の名前（説明文の「戦闘補助」）。書けば、同じ定義の編成の条件の付いた効果に burstStepMode を付ける */
  name?: LocalizedText;
  burstStepMix?: BurstStepMixCondition;
  squad?: SquadCondition;
  assumes?: LocalizedText;
};
