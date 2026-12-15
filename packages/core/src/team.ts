// 編成の入力（枠・条件・スキル）と結果の型、入力の検証。結果（TeamResult）は sim/teamResult.ts の simTeamResult が作る。
// 1 パス目は frame/plan.ts、計算の入口は sim/engine.ts の runSimulation。
import type { BurstSchedule, BurstScheduleModel, BurstSummary } from './burst/schedule.ts';
import {
  baseAttackOf,
  baseDefenceOf,
  baseMaxHpOf,
  hitRateOf,
  type EnemyEvent,
  type EnemyInput,
  type ModelNote,
  type TriggerCondition,
  type TriggerDamage,
} from './damage.ts';
import type { BuildEffect } from './buildEffects.ts';
import type { InstantApplication } from './frame/firstPass.ts';
import type { AutoConditionSummary, ConditionMode, LandingFrameSpan } from './frame/landing.ts';
import type { AttackRounding, BuffTotals } from './skills/buffs.ts';
import type {
  BurstHitResult,
  ResolvedDamageEffect,
  SkillHitResult,
  SustainedDamagePlacement,
} from './skills/burstDamage.ts';
import type { HolderHistory } from './skills/holders.ts';
import type { SlotCycleSummary, SlotEffectSummary, SlotStateSummary } from './skills/summaries.ts';
import { MAX_SKILL_LEVELS, type AppliedEffect, type AppliedTimedEffect, type SkillLevels } from './skills/resolve.ts';
import type { BuffTimeline, FrameRange, TimelineSlot } from './skills/timeline.ts';
import { treasureSlots, type TreasurePhase } from './skills/treasure.ts';
import { SKILL_SLOTS, type SkillDefinition, type SkillSlot, type SkillSupport } from './skills/types.ts';
import type { GrowthInput } from './stats.ts';
import type { CharacterData, LandingBand } from './types.ts';
import type { WeaponModel } from './weapons.ts';

export const TEAM_SIZE = 5;

/** 枠ごとの条件。戦闘時間とフルバースト区間の別は編成側で決めるので含まない */
export type SlotCondition = Omit<TriggerCondition, 'fullBurst'>;

export type TeamSlotSkills = {
  /** null = 定義ファイルなし（未定義）。自分のスキルは発動しないが、味方からの allies 効果は受ける */
  definition: SkillDefinition | null;
  levels: SkillLevels;
  /**
   * 宝物の段階（0..3）。省略 0 = 宝物なし。character.treasure が null なら 0 だけ許す。
   * スペック固定でも上書きしない（所持状況がそのまま反映される）
   */
  treasurePhase?: TreasurePhase;
};

export type TeamSlotInput = {
  character: CharacterData;
  growth: GrowthInput;
  condition: SlotCondition;
  /** 戦闘中の攻撃力（バフ前）を直接指定する（射撃場スペック固定など）。指定時は growth からの算出をしない */
  attackOverride?: number;
  /**
   * 戦闘中の最大HP（バフ前）を直接指定する（スペック固定・育成入力。plan/design-skill-stage6.md 1.1 節）。
   * 指定時は growth からの算出をしない（attackOverride と同じ）
   */
  hpOverride?: number;
  /**
   * 戦闘中の防御力（バフ前）を直接指定する（スペック固定・育成入力。plan/design-skill-stage7.md 1.1 節）。
   * 指定時は growth からの算出をしない（hpOverride と同じ）
   */
  defenceOverride?: number;
  /**
   * その枠の HP の割合の想定（現在の HP ÷ 最終最大HP。0 より大きく 1 以下）。省略は 1（満タン。plan/design-skill-stage6.md 1.4 節）。
   * 被弾の時刻はモデルに持たないので戦闘中は一定とみなし、passive の HP の割合の条件（condition.selfHp の「以上」）は編成の段で決まる
   * （damage の「以上」は発火のフレームで見る）。
   * 最大HP のみ▲・現在の HP▼で下がる分は skills/holders/hpViews.ts の selfHpRatioAt が時間で求める
   */
  hpRatio?: number;
  /** 省略は { definition: null, levels: 全部 10 } と同じ（自分のスキルなし、味方の効果は受ける） */
  skills?: TeamSlotSkills;
  /**
   * 育成入力の効果層（OL・キューブ・コレクション。resolveBuildEffects の effects）。自分だけの常時バフ。
   * 省略は無し。マスタは呼び出し側が引く（attackOverride と同じ）
   */
  buildEffects?: readonly BuildEffect[];
  /**
   * 条件の決め方。'auto' は敵の的の条件の表（射撃場の BigArms）と着地点の時間割りから、コア命中率・距離ボーナス・
   * 弾丸命中率を決める（frame/landing.ts）。**省略は 'manual'**（condition をそのまま使う）。
   * 的の表の無い敵では、自動でも condition を使い、注記を出す
   */
  conditionMode?: ConditionMode;
  /**
   * 録画で読んだコア命中率（比べの入力 CompareSetup.coreHitRates からだけ入る。plan/design-observed-core-rates.md 3 節）。条件が自動の枠で、
   * 1 発の値（frame/plan.ts の slotTriggerDamage）の配分のうち、着地点の距離帯と区間のフルバーストの有無が合う部分のコア命中率を
   * rate にする（命中率▲▼は掛けない）。1 パス目（ゲージ・ヒットの回数）は的の表のまま。省略は無し
   */
  observedCoreHitRates?: readonly ObservedCoreHitRate[];
};

/** 録画で読んだ、1 つの距離帯の、フルバーストの窓の中（fullBurst true）か外のコア命中率 */
export type ObservedCoreHitRate = { band: LandingBand; fullBurst: boolean; rate: number };

export type TeamInput = {
  /** 長さ 1..TEAM_SIZE。null は空枠 */
  slots: (TeamSlotInput | null)[];
  enemy: EnemyInput;
  durationSeconds: number;
  model?: WeaponModel;
  /** バーストを回すか。省略 false（バーストなし・フルバーストなし） */
  burst?: boolean;
  /**
   * burst が true のときの時刻表の作り方。省略 'dynamic'（ゲージ蓄積・CT・チェーン）。
   * 'fixed' は固定 20 秒サイクル（比較・退化テスト用。UI には出さない）
   */
  burstModel?: BurstScheduleModel;
  /**
   * 操作キャラの枠。チャージ武器のフルチャージ倍率がゲージに乗るのは操作キャラだけ（AI の SR は倍率なし）。
   * 省略・null は全員 AI 扱い。ダメージには影響しない（ゲージと時刻表だけ）
   */
  controlledSlot?: number | null;
  /**
   * 発が壊した障害物（射撃場のコンテナの柱など）。録画の画で数えた個数を入れる（plan/design-anis-star-gauge-timing.md 2 節）。
   * その発のゲージに、物 1 個につき burstEnergyPerShot ×（操作のチャージ武器ならフルチャージ倍率）×（1 + ゲージ速度）を足す（C-0177・C-0243）。
   * 省略は無し（どの発も物を壊さない）。利用者の計算には出さない
   */
  obstacleBreaks?: readonly ObstacleBreak[];
  /**
   * 発ごとに的に当たったペレットの数（録画で数えた入力。plan/design-pellet-hit.md 3 節）。有る発は、回数トリガー
   * pelletHit の回数に期待値の代わりにこの数を足す。ダメージとゲージには効かない。省略は無し。利用者の計算には出さない
   */
  pelletHits?: readonly PelletHits[];
  /**
   * C-0170（仮説）: 持続の命中率▲（フルバーストの頭などで配られるもの）を、条件が自動の枠のコア命中率（と C-0192 の弾丸命中率）に
   * 効かせるか。省略 true（いまのモデル）。false は PR #198 の前の形で、検証の予測の仮説（records/predictions の setup）だけが使う。
   * 常時の命中率▲には関わらない
   */
  sustainedHitRateUp?: boolean;
  /**
   * 持続ダメージ▲の式の中の置き場所（plan/design-sustained-damage-up.md 3.3 節）。省略は
   * SUSTAINED_DAMAGE_PLACEMENT（いまのモデル）。検証の予測の仮説（records/predictions の setup）だけが使う。利用者の計算には出さない
   */
  sustainedDamagePlacement?: SustainedDamagePlacement;
  /**
   * 攻撃力▲の丸め（V-0265）。省略は ATTACK_ROUNDING（いまのモデル。C-0027）。
   * 検証の予測の仮説（records/predictions の setup）だけが使う。利用者の計算には出さない
   */
  attackRounding?: AttackRounding;
  /**
   * 比べる設定の拡張（plan/design-compare-setup-extension.md 3 節）: 手で撃ったチェーンの始まり（I の本当の発動）のゲーム内の
   * フレームの並び（昇順）。満タンの後の I をこのフレーム（満タンの 23f 後より前なら 23f 後）で撃ち、並びが尽きたら撃たない。
   * II・III はオートと同じ（III の枠は manualStep3Slots があればそれ）。burst が true の動的サイクルだけ。録画の照合（records/observations/teamInput.ts）だけが使う。利用者の計算には出さない
   */
  manualBursts?: readonly number[];
  /**
   * 同 9 節: manualBursts の各チェーンで III を撃った枠（0 始まり）の並び。null の要素と並びの外はオートと同じ（CT の明けた左の枠）。
   * manualBursts があるときだけ。録画の照合（records/observations/teamInput.ts）だけが使う。利用者の計算には出さない
   */
  manualStep3Slots?: readonly (number | null)[];
  /**
   * 語彙はあるのに撮っていない効果の撮影（plan/design-skill-unrecorded.md 5 節）: バーストを使わない枠（0 始まり）。オートバースト OFF で
   * 手で撃たなかった枠（録画 0507 のナガ）を、チェーンの候補から外す。burst が true の動的サイクルだけ。録画の照合
   * （records/observations/teamInput.ts）と、画面のスロットの詳細設定「バーストしない」（apps/web の calcView.ts の buildCalcView）が使う
   */
  noBurstSlots?: readonly number[];
  /**
   * V-0605: 枠ごとの、オート射撃を手で OFF にしていた時間（ゲーム内のフレームの [start, end)。昇順・重なりなし）。その枠だけ、敵を
   * 狙えない窓（frame/firstPass.ts の untargetable）と同じくハイドする（撃たず、ハイド中のリロードをし、明けから構えてチャージし直す）。
   * 狙えない窓と違い、入るフレームに部分チャージの発を撃たない（録画 0860・0861 の OFF の 4 回）。ゲージとバーストの使用は止めない。
   * 録画の照合（records/observations/teamInput.ts）だけが使う。利用者の計算には出さない
   */
  holdFire?: readonly HoldFire[];
  /**
   * 「ランダムな味方 N 機」（timed の targetRandom）の対象を、この枠（0 始まり）に決める（plan/design-lily.md 2.2 節）。決めると、その枠が
   * 候補なら値のまま付き、ほかの枠には付かない（期待値で配らない）。省略は期待値。録画の照合（records/observations/teamInput.ts）だけが
   * 使う。利用者の計算には出さない
   */
  randomTargetSlot?: number;
};

/** V-0605: 枠 slotIndex（0 始まり）が撃たずにハイドしていた時間 */
export type HoldFire = { slotIndex: number; ranges: readonly FrameRange[] };

/** 枠 slotIndex の shot 発目（1 始まり）が、障害物を count 個壊した */
export type ObstacleBreak = { slotIndex: number; shot: number; count: number };

/** 枠 slotIndex の 1 発目から順に、発ごとに的に当たったペレットの数（counts[k] が k + 1 発目） */
export type PelletHits = { slotIndex: number; counts: readonly number[] };

/** pelletHits の枠・数を検証する。数は 0 以上でその枠のペレット数以下の整数、同じ枠は 1 つだけ */
export function validatePelletHits(
  slots: readonly (TeamSlotInput | null)[],
  inputs: readonly PelletHits[] | undefined,
): void {
  const seen = new Set<number>();
  for (const p of inputs ?? []) {
    const slot = Number.isInteger(p.slotIndex) ? slots[p.slotIndex] : undefined;
    if (slot === undefined || slot === null) {
      throw new RangeError(`pelletHits: slotIndex must be a filled slot, got ${p.slotIndex}`);
    }
    if (seen.has(p.slotIndex)) throw new RangeError(`pelletHits: duplicate slot ${p.slotIndex}`);
    seen.add(p.slotIndex);
    const max = slot.character.shot.shotCount;
    for (const n of p.counts) {
      if (!Number.isInteger(n) || n < 0 || n > max) {
        throw new RangeError(`pelletHits: a count must be an integer in [0, ${max}], got ${n}`);
      }
    }
  }
}

/** コアの命中の回数をきっかけにする trigger の count（1 パス目のコアの命中の期待値を読むので、observedCoreHitRates と併せない） */
const CORE_HIT_COUNTS: ReadonlySet<string> = new Set(['coreHit', 'nonCoreHit']);

/** 定義のどこかの trigger が、コアの命中の回数をきっかけにするか */
function readsCoreHits(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(readsCoreHits);
  if (value === null || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  if (typeof o.count === 'string' && CORE_HIT_COUNTS.has(o.count)) return true;
  return Object.values(o).some(readsCoreHits);
}

/**
 * observedCoreHitRates を検証する（plan/design-observed-core-rates.md 3 節）。条件が自動の枠だけ、割合は 0〜1、同じ距離帯・窓の組は
 * 1 つだけ。コアの命中の回数をきっかけにする効果を持つ枠には書けない。宝物版と編成の差し替えの後の定義で見る
 */
export function validateObservedCoreHitRates(slots: readonly (TeamSlotInput | null)[]): void {
  slots.forEach((slot, i) => {
    const rates = slot?.observedCoreHitRates;
    if (slot === null || rates === undefined || rates.length === 0) return;
    if (slot.conditionMode !== 'auto') throw new RangeError(`observedCoreHitRates: slot ${i} must use auto conditions`);
    const seen = new Set<string>();
    for (const r of rates) {
      if (!(r.rate >= 0 && r.rate <= 1))
        throw new RangeError(`observedCoreHitRates: rate must be in [0, 1], got ${r.rate}`);
      const key = `${r.band}|${r.fullBurst}`;
      if (seen.has(key)) throw new RangeError(`observedCoreHitRates: duplicate ${key} in slot ${i}`);
      seen.add(key);
    }
    if (readsCoreHits(slot.skills?.definition?.skills ?? null))
      throw new RangeError(`observedCoreHitRates: slot ${i} has an effect triggered by core hits`);
  });
}

/** obstacleBreaks の枠・発の番号・個数を検証する。同じ枠の同じ発は 1 つだけ */
export function validateObstacleBreaks(
  slots: readonly (TeamSlotInput | null)[],
  breaks: readonly ObstacleBreak[] | undefined,
): void {
  const seen = new Set<string>();
  for (const b of breaks ?? []) {
    if (
      !Number.isInteger(b.slotIndex) ||
      b.slotIndex < 0 ||
      b.slotIndex >= slots.length ||
      slots[b.slotIndex] === null
    ) {
      throw new RangeError(`obstacleBreaks: slotIndex must be a filled slot, got ${b.slotIndex}`);
    }
    if (!Number.isInteger(b.shot) || b.shot < 1)
      throw new RangeError(`obstacleBreaks: shot must be >= 1, got ${b.shot}`);
    if (!Number.isInteger(b.count) || b.count < 1) {
      throw new RangeError(`obstacleBreaks: count must be a positive integer, got ${b.count}`);
    }
    const key = `${b.slotIndex}:${b.shot}`;
    if (seen.has(key)) throw new RangeError(`obstacleBreaks: duplicate shot ${b.shot} of slot ${b.slotIndex}`);
    seen.add(key);
  }
}

export type { AppliedEffect, AppliedTimedEffect };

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
   * stat も入る。条件を満たさずに発火しなかった回数つき。表示用。skills/summaries.ts）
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

/** 操作キャラの枠が編成の範囲内の埋まった枠か検証する */
export function validateControlledSlot(
  slots: readonly (TeamSlotInput | null)[],
  controlledSlot: number | null | undefined,
): void {
  if (controlledSlot === null || controlledSlot === undefined) return;
  if (!Number.isInteger(controlledSlot) || controlledSlot < 0 || controlledSlot >= slots.length) {
    throw new RangeError(`controlledSlot must be a slot index, got ${controlledSlot}`);
  }
}

/** 枠数と重複を検証する */
export function validateTeamSlots(slots: readonly (TeamSlotInput | null)[]): void {
  if (slots.length < 1 || slots.length > TEAM_SIZE) {
    throw new RangeError(`slots must have 1..${TEAM_SIZE} entries, got ${slots.length}`);
  }
  const seen = new Set<number>();
  for (const slot of slots) {
    if (slot === null) continue;
    const id = slot.character.resourceId;
    if (seen.has(id)) throw new RangeError(`character ${id} appears in more than one slot`);
    seen.add(id);
    // HP の割合の想定は 0 より大きく 1 以下、最大HP は正の数
    if (slot.hpRatio !== undefined && !(slot.hpRatio > 0 && slot.hpRatio <= 1)) {
      throw new RangeError(`hpRatio must be in (0, 1], got ${slot.hpRatio}`);
    }
    if (slot.hpOverride !== undefined && !(Number.isFinite(slot.hpOverride) && slot.hpOverride > 0)) {
      throw new RangeError(`hpOverride must be a positive number, got ${slot.hpOverride}`);
    }
    if (slot.defenceOverride !== undefined && !(Number.isFinite(slot.defenceOverride) && slot.defenceOverride >= 0)) {
      throw new RangeError(`defenceOverride must be a non-negative number, got ${slot.defenceOverride}`);
    }
  }
}

/** TeamSlotInput を timeline.ts の入力に落とす */
export function toTimelineSlots(slots: readonly (TeamSlotInput | null)[]): TimelineSlot[] {
  return slots.map((slot) =>
    slot === null
      ? null
      : {
          character: slot.character,
          definition: slot.skills?.definition ?? null,
          levels: slot.skills?.levels ?? MAX_SKILL_LEVELS,
          // 循環参照を避けるため、発動者自身のバフは乗せない値（バフ前攻撃力）を使う
          casterBaseAttack: baseAttackOf(slot),
          // 発動者のバフ前の最大HP。最終最大HP は、これに最大HP▲ の件を足して、区間の頭・順位のフレームで出す
          // （plan/design-skill-stage6.md 2.4 節）
          casterMaxHp: baseMaxHpOf(slot),
          // 枠のバフ前の防御力。最終防御力は、これに防御力▲ の件を足して、発火のフレームで出す（plan/design-skill-stage7.md 1.2 節）
          baseDefence: baseDefenceOf(slot),
          // 枠の HP の割合の想定（HP の割合の窓のきっかけが、最大HP のみ▲ の件で下げて読む。plan/design-mast.md 8 節）
          hpRatio: slot.hpRatio,
          buildEffects: slot.buildEffects,
          hitRate: hitRateOf(slot.condition),
          coreHitRate: slot.condition.coreHitRate,
        },
  );
}

/** 結果に添える宝物の段階。適用前の入力（元のキャラデータ）から取る */
export function treasureOf(slot: TeamSlotInput | null): { treasurePhase: TreasurePhase; treasureSlots: SkillSlot[] } {
  const treasurePhase = slot?.skills?.treasurePhase ?? 0;
  return { treasurePhase, treasureSlots: slot === null ? [] : treasureSlots(slot.character, treasurePhase) };
}

/** 結果に添えるスキルの対応状況。定義が無ければ null */
export function skillSupportOf(slot: TeamSlotInput): Record<SkillSlot, SkillSupport> | null {
  const definition = slot.skills?.definition;
  if (!definition) return null;
  const support = {} as Record<SkillSlot, SkillSupport>;
  for (const s of SKILL_SLOTS) support[s] = definition.skills[s].support;
  return support;
}
