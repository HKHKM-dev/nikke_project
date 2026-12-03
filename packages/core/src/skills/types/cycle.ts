// スキル定義の型（DSL の語彙）のうち、段の循環（cycle）と、その間隔の変更（cycleEvery）。読み込みの検査は ../parse/cycle.ts。入口は ../types.ts
import type { LocalizedText, SkillSlot } from '../../types.ts';
import type { BurstStepMixCondition } from './condition.ts';
import type { SkillDamageType } from './damage.ts';
import type { EffectTrigger, ShotCountTrigger } from './trigger.ts';

/** 段の中身。DamageEffect から trigger を除いた形（今は倍率ダメージだけ） */
export type CycleStep = {
  kind: 'damage';
  /** description_value_NN の NN（1 始まり）。値は % 表記 */
  ref: number;
  damageType: SkillDamageType;
  /**
   * V-0030: この段のヒットのうちバーストゲージを溜めるものの、段を出した射撃からの遅れ（フレーム。昇順）。
   * 1 ヒットで射手の targetBurstEnergyPerShot（フルチャージ倍率なし）を溜める。省略は溜めない
   */
  gaugeHits?: number[];
  /**
   * 段のダメージを、段を出した射撃の delayFrames 後に出す（1 以上の整数。
   * plan/design-shot-count-trigger-frame.md 6.6 節）。紅蓮BS は A 10・B 9・C 9（C-0651。
   * 射撃のフレームは撃ったフレーム。C-0661）。gaugeHits は射撃から数えたまま
   */
  delayFrames?: number;
  assumes?: LocalizedText;
};

/**
 * 「攻撃回数別の効果」「各段階の効果のみ適用」の循環。trigger の回数（射撃の通算カウンタの every の倍数）ごとに
 * steps を 1 段ずつ順に発動し、最後の次は最初に戻る。段のポインタはカウンタと別に 1 つだけ持ち、戦闘中ずっと続く
 * （リロードでもフルバーストでも戻さない）。録画 0046・0047 で確認（plan/design-stage11-scarlet-bs.md 0.3 節）。
 * 回数トリガーの「N 回ごとに同じ効果」（damage の every）とは別物
 */
export type CycleEffect = {
  kind: 'cycle';
  /** 1 段進むきっかけ。射撃の回数トリガーだけ（every = 段の間隔。「3 回 / 6 回 / 9 回」なら 3。stacksRef・lastShot は不可） */
  trigger: ShotCountTrigger;
  /** 段の中身（2 つ以上） */
  steps: CycleStep[];
  assumes?: LocalizedText;
};

/**
 * 「スキル N の（フルチャージ）攻撃回数の条件が … に変更」。維持時間のあいだ、自分のスロット slot の cycle を
 * every 回ごとに進める（通算カウンタの every の倍数。1 なら毎回）。カウンタ自体は変えない（録画 0047 の 5 回の FB で確認）。
 * 対象は常に自分。件は持ち主ごとの一覧の履歴（cycleEvery の件）に置き、区間には入れない。
 * slot に cycle が無ければ、そのスロットの射撃の回数のきっかけ（{ count }）
 * のすべてを、窓の間 every 回ごと（通算の回数の every の倍数。cycle と同じ数え方。
 * plan/design-skill-stage12.md 2.4 節）に発火させる（「スキル2粘着榴弾発動回数条件 N 回▼」。
 * C-0727）。decreaseRef は「N 回▼」の N の description_value_NN で、窓の中の間隔はきっかけの回数 − N（every とちょうど片方）
 */
export type CycleEveryEffect = {
  kind: 'cycleEvery';
  trigger: EffectTrigger;
  /** 対象の cycle（か射撃の回数のきっかけ）を持つ自分のスロット */
  slot: SkillSlot;
  /** 変更後の段の間隔（即値。説明文の「1 回 / 2 回 / 3 回」は 1）。decreaseRef とちょうど片方 */
  every?: number;
  /** 「回数条件 N 回▼」の N の description_value_NN（対象のきっかけの回数から引く） */
  decreaseRef?: number;
  /** バースト段階の構成の条件（ラピ：レッドフードの「バーストⅢで使用した時」） */
  burstStepMix?: BurstStepMixCondition;
  /** 維持秒数の description_value_NN。durationSeconds とちょうど片方 */
  durationRef?: number;
  durationSeconds?: number;
  assumes?: LocalizedText;
};
