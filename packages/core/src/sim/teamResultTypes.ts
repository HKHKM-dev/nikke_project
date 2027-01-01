// 編成の結果の型（TeamResult）。作るのは sim/teamResult.ts の simTeamResult。
import type { BurstSchedule, BurstSummary } from './burst/schedule.ts';
import type { TriggerDamage, ModelNote, EnemyEvent } from './damage.ts';
import type { BuildEffect } from '../buildEffects.ts';
import type { InstantApplication } from './frame/firstPass.ts';
import type { AutoConditionSummary, LandingFrameSpan } from './frame/landing.ts';
import type { BuffTotals } from './effects/buffs.ts';
import type { BurstHitResult, SkillHitResult } from './effects/burstDamage.ts';
import type { ResolvedDamageEffect, AppliedEffect, AppliedTimedEffect } from '../skills/resolve.ts';
import type { HolderHistory } from './effects/holders.ts';
import type { SlotEffectSummary, SlotCycleSummary, SlotStateSummary } from './effects/summaries.ts';
import type { BuffTimeline } from './effects/timeline.ts';
import type { TreasurePhase } from '../skills/treasure.ts';
import type { SkillSlot, SkillSupport } from '../skills/types.ts';
import type { CharacterData } from '../types.ts';

/** 1 つのバフ状態でいたグループ（同じバフ状態の区間をまとめたもの）の結果 */
export type SlotSegmentResult = {
  /** 含まれる区間 [start, end) の列（フレーム）。グループは離れた複数区間を含みうる */
  ranges: { start: number; end: number }[];
  seconds: number;
  fullBurst: boolean;
  buffs: BuffTotals;
  passiveEffects: AppliedEffect[];
  timedEffects: AppliedTimedEffect[];
  trigger: TriggerDamage;
  /** 1 パス目の射撃の列のうち、このグループに入る発数（整数） */
  triggers: number;
  /**
   * トリガー数の出どころ。'shots' = 1 パス目の射撃の列の発数を数えた
   */
  triggerSource: 'shots';
  damage: number;
  /** triggers・damage のうち部分チャージの発（C-1001）。無ければキーごと無い */
  partialCharge?: PartialChargeTotals;
};

/** 部分チャージの発の数と与ダメージ */
export type PartialChargeTotals = { triggers: number; damage: number };

export type SlotBurstResult = {
  /** 発動ごとの内訳（時刻は秒）。定義がない・unsupported・倍率ダメージなしなら空 */
  activations: { seconds: number; hit: BurstHitResult }[];
  /** 1 回目の内訳（UI の代表値）。定義がない・unsupported・倍率ダメージなしなら null */
  hit: BurstHitResult | null;
  totalDamage: number;
};

export type SlotSkillHitsResult = {
  /** 発生順。時刻は秒 */
  /** stacks は、スタックする持続ダメージの tick のスタックの数（hit はその数倍の値） */
  activations: { seconds: number; effect: ResolvedDamageEffect; hit: SkillHitResult; stacks?: number }[];
  totalDamage: number;
};

export type TeamSlotResult = {
  /** slots 内の位置 */
  index: number;
  character: CharacterData;
  /** バフ前の攻撃力（素、またはスペック固定値）。区間に依らない */
  baseAttack: number;
  notes: ModelNote[];
  /** 常時パッシブだけのバフ合計（表示用） */
  passiveBuffs: BuffTotals;
  passiveEffects: AppliedEffect[];
  /** 育成入力の効果層（OL・キューブ・コレクション）。passiveBuffs に含まれている */
  buildEffects: readonly BuildEffect[];
  /**
   * この枠が受けた持続の効果のまとめ（効果ごと。命中率など状態だけの
   * stat も入る。条件を満たさずに発火しなかった回数つき。表示用。sim/effects/summaries.ts）
   */
  effects: SlotEffectSummary[];
  /** この枠の循環の間隔の変更（cycleEvery）のまとめ（効果ごと。区間には入らない。表示用） */
  cycleChanges: SlotCycleSummary[];
  /** この枠に付いた名前の付いた状態のまとめ（中身の無い状態も。表示用。plan/design-skill-stage1.md 1.4 節） */
  states: SlotStateSummary[];
  /** バフ状態ごとにまとめた通常攻撃の結果（groupTimeline の順） */
  segments: SlotSegmentResult[];
  /** Σ segments.damage */
  normalDamage: number;
  burst: SlotBurstResult;
  /** トリガー付きの倍率ダメージ（damage）。発動ごとの内訳と合計。sim と同じ発動列 */
  skillHits: SlotSkillHitsResult;
  /** この枠が受けた即時効果（CT 短縮・弾丸チャージ）。発生順 */
  instants: InstantApplication[];
  /** normalDamage + burst.totalDamage + skillHits.totalDamage */
  totalDamage: number;
  /** 条件が自動の枠で使った条件の平均（発数の重み）。手入力の枠・的の表の無い敵では null */
  autoCondition: AutoConditionSummary | null;
  /** totalDamage / durationSeconds（0 秒なら 0） */
  dps: number;
  /** 編成の総ダメージに対する寄与率 0..1（合計 0 のときは 0） */
  share: number;
  /** null = 定義ファイルなし（未定義） */
  skillSupport: Record<SkillSlot, SkillSupport> | null;
  /** 入力の宝物の段階（省略は 0） */
  treasurePhase: TreasurePhase;
  /** 宝物版で計算したスロット（unlockOrder の先頭 treasurePhase 個）。character はこれらを差し替え済み */
  treasureSlots: SkillSlot[];
};

export type TeamResult = {
  slots: (TeamSlotResult | null)[];
  filledCount: number;
  totalDps: number;
  totalDamage: number;
  /** burst なしなら null */
  schedule: BurstSchedule | null;
  /** 時刻表の集計（フルバースト回数・稼働率・平均サイクル）。burst なしなら null */
  burstSummary: BurstSummary | null;
  timeline: BuffTimeline;
  /** 1 パス目の件の一覧の履歴（順位の記録などを読む。plan/design-holder-effects.md 2.9 節） */
  history: HolderHistory;
  /** 敵の出来事（入力のまま）と、その注記（未実装の種類・近似）。出来事が無ければどちらも空 */
  enemyEvents: EnemyEvent[];
  enemyNotes: ModelNote[];
  /** 着地点の区間（フレーム）。条件が自動の枠が無い、または的の表の無い敵では空 */
  landings: LandingFrameSpan[];
  /** 1 秒ごとのダメージ（編成の合計と枠ごと） */
  damagePerSecond: DamagePerSecond;
};

/** 1 秒ごとのダメージ。添字 k は [k, k + 1) 秒（最後の 1 つは戦闘時間で切れた端数を含む） */
export type DamagePerSecond = { total: number[]; slots: (number[] | null)[] };
