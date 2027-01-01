// バーストスロットの倍率ダメージ（burstDamage）を Lv の数値に解決し、1 発動あたりの期待ダメージを出す。
// 式（射撃場の実測で確認。plan/design-stage5.md 1 節、plan/verification.md Stage 5 節）:
//   burstHit = max(1, 攻撃力(バフ後) − 防御力) × X/100 × (1 + 会心期待値 [+ 0.5]) × (1 + Σ attackDamage) × 属性有利
// 武器倍率・チャージ倍率・コア・距離は掛けない。
// トリガー付きの倍率ダメージ（damage。「10 回攻撃した時 X% のダメージ」など）も同じ式で計算する（computeSkillHit）。
// 分配ダメージには (1 + Σ distributedDamage) を別の乗数で掛ける（録画 0021 のクイーン（真）の 1.9001 倍。plan/design-stage8.md 2.4 節）。
// ただし受けるダメージ▲とは 1 つの和 (1 + Σ distributedDamage + Σ damageTaken) で掛かる（エレグの S1。C-0767）。
// 持続ダメージ（dot）の tick には Σ sustainedDamage を SUSTAINED_DAMAGE_PLACEMENT の置き場所で掛ける。
import type { EnemyInput, TriggerDamage } from '../damage.ts';
import {
  defenceAfterDown,
  DISTANCE_BONUS,
  distributedHitMultiplier,
  finalMaxHpOf,
  explosionHitMultiplier,
  FULL_BURST_BOOST,
  skillElementMultiplier,
  stickHitMultiplier,
  trueDamageBucketMultiplier,
} from '../damage.ts';
import { gameSecondsToFrames } from '../../time.ts';
import type { CharacterData, LocalizedText } from '../../types.ts';
import { applyAttackDamageBuffs, applyCritBuffs, type BuffTotals } from './buffs.ts';
import type { CounterId } from '../../skills/counters.ts';
import type { NamedStateId } from '../../skills/states.ts';
import {
  isAppliedTrigger,
  isShotCountTrigger,
  isTimerTrigger,
  isLastShotCount,
  SKILL_SLOTS,
  splitsPerCount,
  type DamageEffect,
  type DotFirstTick,
  type EffectCondition,
  type SkillDamageType,
  type SkillDefinition,
  type SkillSlot,
  type TimerTrigger,
} from '../../skills/types.ts';
import {
  durationSecondsOf,
  isResolvedChance,
  isResolvedShotCount,
  isResolvedTimer,
  resolveCondition,
  resolveTrigger,
  skillValue,
  targetPhraseOf,
  type ResolvedShotCountTrigger,
  type ResolvedTrigger,
  type SkillLevels,
} from '../../skills/resolve.ts';

/**
 * バースト発動時の即時ダメージにフルバースト補正 +0.5 を乗せるか。
 * **射撃場の実測で「乗せない」と確定**（plan/verification.md Stage 5 節、録画 0018・0019）:
 * ラピのバースト 657.72% が 208,131 × 3 = 624,393 =（素の攻撃力 − 防御）× 6.5772、
 * ノワールのバースト 351.64% が 480,611 =（バフ後 136,777 − 100）× 3.5164 で、どちらも +0.5 が乗っていない。
 * コア・距離も乗らないことを同時に確認した。
 */
export const BURST_SKILL_FULL_BURST_BONUS = false;

// SKILL_HIT_FULL_BURST_BONUS（倍率ダメージにフルバースト補正を乗せるか）は、1 トリガーの式（damage.ts の射撃ごとの倍率ダメージ）も
// 使うので damage.ts に置く（循環 import を避けるため）。ここからも export する
export { SKILL_HIT_FULL_BURST_BONUS } from '../damage.ts';

/**
 * 持続ダメージ▲（sustainedDamage）の式の中の置き場所（plan/design-sustained-damage-up.md 3.3 節）。
 * separate = 別枠の乗数 (1 + Σ)（H1）、attackDamage = 攻撃ダメージ▲と同じ群 (1 + Σ攻撃ダメージ + Σ持続ダメージ)（H2）、
 * boost = 倍率グループに足す (1 + 会心 + フルバースト補正 + Σ)（H3）
 */
export type SustainedDamagePlacement = 'separate' | 'attackDamage' | 'boost';

/**
 * いまのモデルの置き場所。マナの録画（V-0185）の tick が H2 と合った（C-0299。H1 の C-0279 は棄却）。
 * 検証の予測は TeamInput.sustainedDamagePlacement で切り替える
 */
export const SUSTAINED_DAMAGE_PLACEMENT: SustainedDamagePlacement = 'attackDamage';

/** 解決済みの倍率ダメージ 1 件。burstDamage（burst スロット）と damageで共通 */
export type ResolvedSkillDamage = {
  source: { resourceId: number; skill: SkillSlot; name: LocalizedText };
  damageType: SkillDamageType;
  /** X/100。3.5164 など */
  multiplier: number;
  /**
   * 確率のきっかけの射撃ごとの倍率ダメージ（damage。plan/design-chance-dot-damage.md 3.2 節）の確率（0 より大きく 1 以下）。
   * 1 トリガーの値（damage.ts の perShot）に、弾丸命中率と一緒に掛ける（期待値）
   */
  chance?: number;
  /** 発射体の爆発のヒット（自動攻撃の projectileExplosion）。発射体爆発ダメージ▲を掛ける（V-0124） */
  projectileExplosion?: true;
  /** 持続ダメージ（dot。autoAttack は除く）の tick。持続ダメージ▲（sustainedDamage）を掛ける */
  sustained?: true;
  /**
   * コアに当たりうるヒット（自動攻撃の core と、damage の core（粘着榴弾の付着））。plan/design-anis-star-core-path.md 3.1 節
   */
  core?: true;
  /** コア命中ダメージ（core と組み、コアに当たる割合を 1 にする。plan/design-new-chars-1029.md 5.4 節） */
  coreHit?: true;
  /** 倍率ダメージの会心をきっかけにする 1 ヒット（期待値に倍率ダメージの会心率を掛ける。plan/design-julia.md 2.1 節） */
  onSkillCrit?: true;
  /**
   * 攻撃力に合算する、撃つ側の最終最大HP の比率（burstDamage の addCasterMaxHpRef。plan/design-maiden-ice-rose.md 2.2 節）。slotBurstHit が
   * ヒットの攻撃力に足す
   */
  addCasterMaxHpRatio?: number;
  /**
   * 攻撃力として換算する、撃つ側の最終最大HP の比率（burstDamage の convertCasterMaxHpRef。plan/design-kilo.md 2.2 節）。slotBurstHit が
   * ヒットの攻撃力をこれに置き換える
   */
  convertCasterMaxHpRatio?: number;
  /** 同 5.5 節: 「N 回順番に攻撃」のヒット。順番攻撃ダメージ▲（sequentialAttackDamage）を掛ける */
  sequential?: true;
  /**
   * 説明文の対象の句が「敵1機に」で終わる行の burstDamage（targetPhraseOf。plan/design-jackal.md 2.2 節）。
   * 「〜敵1機に」で終わるバーストスキルダメージ▲（oneEnemyBurstDamage）を掛ける
   */
  oneEnemy?: true;
  /**
   * 説明文の対象の句が「敵全体に」で終わる行の burstDamage（plan/design-trina.md 2.1 節）。
   * 「敵全体に」で終わるバーストスキルダメージ▲（allEnemiesBurstDamage）を掛ける
   */
  allEnemies?: true;
  /** 撃った枠の通常攻撃と同じ距離ボーナスを倍率グループに足すヒット（damage の distance。粘着榴弾の付着と爆発） */
  distance?: true;
  /** 発射体の付着のヒット（damage の projectileStick）。発射体付着ダメージ▲を掛ける */
  projectileStick?: true;
  /**
   * 1 トリガーの値に畳み込む射撃ごとの倍率ダメージのうち、きっかけが { count: 'fullChargeShot' } のもの（resolvePerShotDamage）。
   * フルチャージでない発（部分チャージの発・チャージしない武器の発）には乗らない（damage.ts の perShotFullCharge。
   * plan/design-full-charge-fold.md 3.1 節）
   */
  fullChargeOnly?: true;
  assumes?: LocalizedText;
};

export type ResolvedBurstDamage = ResolvedSkillDamage;

/** 周期の短縮の解決した形（skills/types/damage.ts の PeriodShorten） */
export type ResolvedPeriodShorten = { seconds: number } & (
  | { state: NamedStateId; window?: never }
  | { window: { trigger: 'burstUse'; durationFrames: number; elapsed?: true }; state?: never }
);

/** トリガー付きの倍率ダメージ。いつ出るかが付いた形 */
export type ResolvedDamageEffect = ResolvedSkillDamage & {
  /** { counterFull } は 1 パス目のカウンタの記録から発火する（sim/effects/holders/types.ts の counterFullFrames） */
  trigger: ResolvedTrigger;
  /** 同じスロットの何番目の効果か（表示・識別用） */
  effectIndex: number;
  /**
   * 段の循環（cycle）の 1 段なら、何段目（0 始まり）と段の数。trigger は循環の射撃の回数トリガー
   * （窓の外の間隔）で、実際の発動は sim/effects/cycles.ts の cycleFires が決める。damage 効果ではキーごと無い
   */
  cycle?: { step: number; steps: number };
  /** damage の発火の条件（plan/design-kurumi-s2.md 2.2・2.3 節）。sim/frame/plan.ts の planSkillHits が絞る */
  condition?: EffectCondition;
  /** きっかけからの遅れ（フレーム）。sim/frame/plan.ts の planSkillHits がそのフレームのバフで出す */
  delayFrames?: number;
  /** バーストの倍率ダメージの分かれたヒットのそれぞれに出す（dot はそれぞれで付ける。sim/frame/plan.ts の planSkillHits） */
  perBurstHit?: true;
  /** 1 回の発動のヒット数と、ヒットの間（フレーム。plan/design-new-chars-1029.md 5.2 節） */
  hits?: number;
  hitIntervalFrames?: number;
  /**
   * エレグの S1（C-0766）: 等分したヒットの、delayFrames 後からの遅れ（multiplier は 1 ヒットの値 = 定義の値 ÷ ヒットの数）と、値を決める
   * 発火からのフレーム数（sim/frame/plan.ts の planSkillHits。N 回（hits）は 0 = 発火のフレーム。無ければヒットのフレームの値）
   */
  hitOffsets?: number[];
  valueDelayFrames?: number;
  /** イサベルの S2（V-0632）: 値を発火の直前のもので決める（sim/frame/plan.ts の planSkillHits） */
  valueBeforeFire?: true;
  /**
   * 同 5.3 節: 前の発動のフレームに自分が state なら、次の発動までを seconds 秒縮める（sim/frame/plan.ts の shortenedTimerFrames）。
   * window なら、自分のバースト使用のフレームから durationFrames の間（縮めた次の発動のフレームだけで見る）
   */
  periodShorten?: ResolvedPeriodShorten;
  /**
   * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1 節）: 窓の長さ（フレーム）と爆発の遅れ。最大量の倍率は multiplier。
   * team（烙印）は sim/frame/plan.ts の planSkillHits が爆発のヒットを置き、self（蓄積爆破）は sim/frame/firstPass.ts が付け方と爆発のフレームを
   * 決める（ratio は溜める割合）。どちらも sim/engine.ts の 2 パス目が累計を値にする
   */
  accumulate?:
    | { source: 'team'; durationFrames: number; releaseDelayFrames: number }
    | { source: 'self'; durationFrames: number; applyDelayFrames: number; capDelayFrames: number; ratio: number };
  /**
   * V-0545: 周期の発火のどのヒットも、射手の 1 ヒットぶん × この数のゲージを溜める（sim/frame/firstPass.ts が予約する。定義の true は 1。
   * 召喚の攻撃は 2 以上の数も書ける）
   */
  gaugePerHit?: number;
  /** 倍率に掛ける、発火のフレームの自分のその状態のスタック数・カウンタの値・敵のその状態のスタック数（sim/frame/plan.ts の planSkillHits） */
  perCount?: DamageEffect['perCount'];
  /** perCount の数だけ、倍率を掛けずに 1 つずつこの間隔（秒）で出す（sim/frame/plan.ts の planSkillHits） */
  perCountIntervalSeconds?: number;
  /**
   * perCount の数だけ、delayFrames 後からこのフレーム数ごとに出す（damage）か付ける（dot）（sim/frame/plan.ts の
   * planSkillHits）
   */
  perCountIntervalFrames?: number;
  /**
   * 持続ダメージ（dot）の 1 tick なら、間隔と維持の秒。trigger は付く時で、tick のフレームは
   * sim/frame/plan.ts の dotTickFrames が決める。damage 効果ではキーごと無い
   */
  dot?: {
    intervalSeconds: number;
    durationSeconds: number;
    firstTick: DotFirstTick;
    /** 付いている間を敵の状態（目録の id）とする持続ダメージ（plan/design-named-state.md 5.4 節） */
    state?: NamedStateId;
    /** 最大スタック数。スタックしない持続ダメージは 1（plan/design-raven-s1.md 8 節の 1） */
    maxStacks: number;
    /** 付けたとき・tick ごとに射手の 1 ヒットぶんのゲージを溜める（C-0181。sim/frame/firstPass.ts） */
    gaugeOnApply?: true;
    /** 付けたときのゲージを発火の何フレーム後に足すか（レイヴンは 6。sim/frame/firstPass.ts） */
    gaugeOnApplyDelayFrames?: number;
    /** 付け直しのたびに刻みを数え直す（skills/types/dot.ts の DotEffect.restartOnReapply） */
    restartOnReapply?: true;
    /** tick の刻みを発火の何フレーム後から数えるか（skills/types/dot.ts の DotEffect.tickDelayFrames） */
    tickDelayFrames?: number;
    gaugeOnTick?: true;
    /** 周期の自動攻撃（autoAttack）を dot の形にしたもの。表示のラベルだけが変わる */
    autoAttack?: true;
    /** firstTick halfAfterLatest の tick の間隔（ゲーム内のティック。実測）と、付けた時の 1 スタックのヒット */
    tickIntervalFrames?: number;
    hitOnApply?: true;
    /** 同: { counterFull } の perCount の最初の付与の、発火からの遅れ（フレーム） */
    applyDelayFrames?: number;
    /**
     * tick のスタックの数を写す、敵に付いた別の dot の state（プリング・チェーン）か、
     * 敵にスタックで付く状態の付与の state（海風。plan/design-mast.md 2.3 節）か、自分のカウンタ（× 〈カウンタ〉数分。
     * plan/design-guillotine-ws.md 2.4 節）
     */
    stacksFrom?: { enemyState: NamedStateId } | { counter: CounterId };
    /** stacksFrom を tick ごとに写し直す（skills/types/dot.ts の DotEffect.copyEachTick） */
    copyEachTick?: true;
    /**
     * 「〈状態〉解除まで」の状態（定義の durationUntil: { stateEnd }。durationSeconds は無限）。付いたフレームを含む自分の件の
     * 終わりより後の tick を出さない（sim/frame/plan.ts の planSkillHits）
     */
    untilStateEnd?: NamedStateId;
  };
};

/** 対象の句がこれで終わる行の burstDamage に oneEnemy の印を付ける（plan/design-jackal.md 2.2 節） */
const ONE_ENEMY_TARGET = '敵1機に';
/** 対象の句がこれで終わる行の burstDamage に allEnemies の印を付ける（plan/design-trina.md 2.1 節） */
const ALL_ENEMIES_TARGET = '敵全体に';

/** burst スロットの burstDamage 効果を Lv の数値に解決する。unsupported・効果なしなら空 */
export function resolveBurstDamage(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedBurstDamage[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const entry = def.skills.burst;
  if (entry.effects.length === 0) return [];
  const skill = character.skills.burst;
  const resolved: ResolvedBurstDamage[] = [];
  for (const effect of entry.effects) {
    if (effect.kind !== 'burstDamage') continue;
    // 「N 回順番に攻撃」は、1 回の発動の倍率を回数倍にする（遅れの表の分かれた
    // ヒットで等分すると、各ヒットが説明文の値になる。回数と分かれたヒットの数（burstDelaysOf の hitOffsets）がそろうかは、
    // 定義のテスト（skills/__tests__/definitions.test.ts）が確かめる。plan/design-skill-stage10.md 2.2 節）
    const hits = effect.hitsRef === undefined ? 1 : skillValue(skill, effect.hitsRef, levels.burst);
    const r: ResolvedBurstDamage = {
      source: { resourceId: character.resourceId, skill: 'burst', name: skill.name },
      damageType: effect.damageType,
      multiplier: (skillValue(skill, effect.ref, levels.burst) / 100) * hits,
    };
    if (effect.addCasterMaxHpRef !== undefined)
      r.addCasterMaxHpRatio = skillValue(skill, effect.addCasterMaxHpRef, levels.burst) / 100;
    if (effect.convertCasterMaxHpRef !== undefined)
      r.convertCasterMaxHpRatio = skillValue(skill, effect.convertCasterMaxHpRef, levels.burst) / 100;
    // 値の載った行が無ければ印を付けない（データの定義は全部見つかる。skills/__tests__/definitions.test.ts）
    const phrase = targetPhraseOf(skill, effect.ref, levels.burst);
    if (phrase?.endsWith(ONE_ENEMY_TARGET) === true) r.oneEnemy = true;
    if (phrase?.endsWith(ALL_ENEMIES_TARGET) === true) r.allEnemies = true;
    if (effect.assumes) r.assumes = effect.assumes;
    resolved.push(r);
  }
  return resolved;
}

/** 定義の各 damage 効果を Lv の数値に解決する。support が 'unsupported' のスキルは空 */
/**
 * 発火のフレーム fire の倍率ダメージのヒットのフレーム（plan/design-new-chars-1029.md 5.2 節）。delayFrames の後に
 * N ヒット（hits。無ければ 1）を hitIntervalFrames おきに出し、戦闘の終わりを越えるヒットは出さない。2 パス目（sim/frame/plan.ts）のヒットと、
 * 1 パス目（sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit。V-0545）が同じ列を使う
 */
export function damageHitFramesOf(
  effect: Pick<ResolvedDamageEffect, 'delayFrames' | 'hits' | 'hitIntervalFrames' | 'hitOffsets'>,
  fire: number,
  frames: number,
): number[] {
  // エレグの S1（C-0766）: 等分したヒットは、delayFrames の後の遅れの並び（N ヒットは間隔の倍数の並び）
  const offsets =
    effect.hitOffsets ?? Array.from({ length: effect.hits ?? 1 }, (_, k) => k * (effect.hitIntervalFrames ?? 0));
  const out: number[] = [];
  for (const offset of offsets) {
    const at = fire + (effect.delayFrames ?? 0) + offset;
    if (at >= frames) break;
    out.push(at);
  }
  return out;
}

/**
 * perCount の数だけのヒット（付与）の、発火 frame からのフレーム。k 個目（0 始まり）は、秒の間隔なら
 * delay + floor(k × 間隔 ÷ 0.017) 後（端数を持ち越す。粘着榴弾の起爆。C-0726。オートファイアの順番の攻撃は、フルチャージの発の 44f 後から
 * 0.2 秒ごと。V-0552。plan/design-skill-stage14.md 2.5 節）、フレーム数の間隔なら delay + k × 間隔の後（キャプチャーチェーン。C-0745）。
 * 戦闘の終わり（end）より前だけ。2 パス目（sim/frame/plan.ts）のヒットと、1 パス目
 * （sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit）が同じ列を使う
 */
export function perCountFrames(
  frame: number,
  count: number,
  step: { seconds?: number; frames?: number; delay?: number },
  end: number,
): number[] {
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const offset =
      (step.delay ?? 0) + (step.seconds !== undefined ? gameSecondsToFrames(k * step.seconds) : k * step.frames!);
    if (frame + offset < end) out.push(frame + offset);
  }
  return out;
}

/**
 * 発火のフレーム fire の倍率ダメージのヒットのフレーム（plan/design-skill-stage14.md 2.5 節）。perCount の数だけ
 * 1 つずつ出すなら（splitsPerCount。count は発火のフレームの数）perCountFrames、そうでなければ damageHitFramesOf。2 パス目
 * （sim/frame/plan.ts）のヒットと、1 パス目（sim/frame/firstPass.ts）のヒットごとのゲージ（gaugePerHit）が同じ列を使う
 */
export function effectHitFrames(
  effect: Pick<
    ResolvedDamageEffect,
    'delayFrames' | 'hits' | 'hitIntervalFrames' | 'hitOffsets' | 'perCountIntervalSeconds' | 'perCountIntervalFrames'
  >,
  fire: number,
  count: number | undefined,
  end: number,
): number[] {
  if (!splitsPerCount(effect) || count === undefined) return damageHitFramesOf(effect, fire, end);
  const step = {
    seconds: effect.perCountIntervalSeconds,
    frames: effect.perCountIntervalFrames,
    delay: effect.delayFrames,
  };
  return perCountFrames(fire, count, step, end);
}

/**
 * 射撃ごとの倍率ダメージ（every = 1）を 1 トリガーの値に畳み込むか（resolvePerShotDamage）。条件つきは畳み込まない
 * （射撃ごとの発動として 1 件ずつ出す）。遅れて出るヒット（delayFrames）・perCount の数だけのヒット（オートファイア）も、
 * 発のヒットと別のヒットなので畳み込まず、発ごとに 1 件ずつ出す（plan/design-skill-stage14.md 2.5 節）。N 回順番に攻撃（hitsRef）も同じ。
 * 防御力無視ダメージ（ベスティー：タクティカル・アップの S2）も、畳み込む値
 * （damage.ts の perShot）が防御力を引いた式だけを持つので、発ごとに 1 件ずつ出す（plan/design-skill-stage16.md 2.2 節）。
 * フルチャージの発ごとの倍率ダメージは、チャージしない発（即着弾に替えた使用武器の変更の発）を撃つ定義では畳み込まず、
 * フルチャージの発（ShotLog の fullChargeShot の列）にだけ 1 件ずつ出す（この形で C-1201 を確かめた。plan/design-laplace.md 1 節。
 * 畳み込んだフルチャージの発ごとの項も、チャージしない武器の発には乗らない。plan/design-full-charge-fold.md 3.4 節）
 */
function foldsIntoShot(effect: DamageEffect, trigger: ResolvedTrigger, def: SkillDefinition): boolean {
  return (
    isPerShotTrigger(trigger) &&
    !(
      typeof trigger === 'object' &&
      'count' in trigger &&
      trigger.count === 'fullChargeShot' &&
      firesUnchargedShots(def)
    ) &&
    // 変更後の武器の発ごとの倍率ダメージは基礎の武器の発に乗らないので、畳み込まず変更後の武器の発にだけ 1 件ずつ出す
    // （plan/design-neon-bo.md 2.4 節）
    !(typeof trigger === 'object' && 'count' in trigger && trigger.count === 'weaponChangeShot') &&
    effect.damageType !== 'true' &&
    effect.condition === undefined &&
    effect.delayFrames === undefined &&
    effect.perCount === undefined &&
    // N 回順番に攻撃は発のヒットと別の N ヒット（plan/design-eve.md 2.1 節）
    effect.hitsRef === undefined &&
    // 蓄積爆破（accumulate の self）は、1 パス目が付け方と爆発を決める
    effect.accumulate === undefined
  );
}

/** 定義がチャージしない発（即着弾に替える使用武器の変更）を撃つか */
function firesUnchargedShots(def: SkillDefinition): boolean {
  return SKILL_SLOTS.some((slot) =>
    def.skills[slot].effects.some((e) => e.kind === 'weaponChange' && e.instantFire === true),
  );
}

export function resolveDamageEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDamageEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedDamageEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    const skill = character.skills[slot];
    entry.effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'damage') return;
      const trigger = resolveTrigger(effect.trigger, skill, levels[slot]);
      // 射撃ごとの倍率ダメージは発動を作らず、1 トリガーの値に畳み込む（resolvePerShotDamage）。
      // 条件つきは畳み込まず（1 パス目の後に絞るので）、射撃ごとの発動として 1 件ずつ出す（plan/design-skill-stage10.md 3.2 節。
      // ネオン：ビジョン・アイの S1 の超火力状態の追加効果。条件 selfState を射撃のフレームで見る）
      // 畳み込む効果は射撃と同じフレームに乗る。遅れて出るヒットは畳み込まない（foldsIntoShot）
      // 畳み込む効果はコアの補正を持てない（resolvePerShotDamage が読まない）
      if (foldsIntoShot(effect, trigger, def) && effect.coreHit === true) {
        throw new RangeError(`skill ${skill.id}: a per-shot damage (every 1) cannot be a core hit damage`);
      }
      if (foldsIntoShot(effect, trigger, def) && effect.onSkillCrit === true) {
        throw new RangeError(`skill ${skill.id}: a per-shot damage (every 1) cannot fire on a skill critical hit`);
      }
      if (foldsIntoShot(effect, trigger, def)) return;
      // 固定ダメージ（与えたダメージ量の X%）は畳み込む形だけを持つ（plan/design-emilia.md 2.2 節）
      if (effect.damageType === 'fixedShare') {
        throw new RangeError(`skill ${skill.id}: a fixed share damage must fold into the shot (fires uncharged shots)`);
      }
      // 条件つきの射撃ごとも、SG ではペレットごとか 1 回の射撃ごとかが決まっていない（resolvePerShotDamage と同じく拒否する）。
      // 1 回の射撃ごとと読んだもの（perTrigger）は、射撃ごとの発動として 1 件ずつ出す（ほかの武器と同じ）
      if (isPerShotTrigger(trigger) && character.weaponType === 'SG' && effect.perTrigger !== true) {
        throw new RangeError(
          `skill ${skill.id}: damage on every shot is not supported for SG (per pellet or per trigger)`,
        );
      }
      const r: ResolvedDamageEffect = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        damageType: effect.damageType,
        multiplier: skillValue(skill, effect.ref, levels[slot]) / 100,
        trigger,
        effectIndex,
      };
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      if (effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      if (effect.perBurstHit === true) r.perBurstHit = true;
      if (effect.perCount !== undefined) r.perCount = effect.perCount;
      // N ヒットの順番の攻撃（hitsRef。plan/design-new-chars-1029.md 5.2・5.4 節）
      if (effect.hitsRef !== undefined) {
        const hits = skillValue(skill, effect.hitsRef, levels[slot]);
        if (!Number.isInteger(hits) || hits < 1)
          throw new RangeError(`skill ${skill.id}: hits must be a positive integer`);
        r.hits = hits;
        r.hitIntervalFrames = effect.hitIntervalFrames ?? 0;
        r.sequential = true;
        // 同 10.2 節の d: N ヒットとも発火のフレームの値（C-0735）
        r.valueDelayFrames = 0;
      }
      // エレグの S1（C-0766）: 定義の値をヒットの数で等分する
      if (effect.hitOffsetFrames !== undefined) {
        r.hitOffsets = effect.hitOffsetFrames;
        r.multiplier /= effect.hitOffsetFrames.length;
        if (effect.valueDelayFrames !== undefined) r.valueDelayFrames = effect.valueDelayFrames;
      }
      if (effect.valueBeforeFire === true) r.valueBeforeFire = true;
      if (effect.periodShorten !== undefined && isResolvedTimer(trigger)) {
        const { slot: from, ref, state, window } = effect.periodShorten;
        const seconds = skillValue(character.skills[from], ref, levels[from]);
        if (!(seconds > 0 && seconds < trigger.everySeconds)) {
          throw new RangeError(
            `skill ${skill.id}: the shortened period must stay positive (${trigger.everySeconds} − ${seconds})`,
          );
        }
        r.periodShorten =
          window === undefined
            ? { state, seconds }
            : {
                window: {
                  trigger: window.trigger,
                  durationFrames: gameSecondsToFrames(durationSecondsOf(window, character.skills[from], levels[from])),
                  ...(window.elapsed === true ? { elapsed: true as const } : {}),
                },
                seconds,
              };
      }
      if (effect.gaugePerHit !== undefined) r.gaugePerHit = effect.gaugePerHit === true ? 1 : effect.gaugePerHit;
      const acc = effect.accumulate;
      if (acc !== undefined) {
        const durationFrames = gameSecondsToFrames(skillValue(skill, acc.durationRef, levels[slot]));
        r.accumulate =
          acc.source === 'team'
            ? { source: 'team', durationFrames, releaseDelayFrames: acc.releaseDelayFrames }
            : {
                source: 'self',
                durationFrames,
                applyDelayFrames: acc.applyDelayFrames,
                capDelayFrames: acc.capDelayFrames,
                ratio: skillValue(skill, acc.ratioRef, levels[slot]) / 100,
              };
      }
      if (effect.coreHit === true) {
        r.core = true;
        r.coreHit = true;
      }
      if (effect.onSkillCrit === true) r.onSkillCrit = true;
      if (effect.perCountIntervalSeconds !== undefined) r.perCountIntervalSeconds = effect.perCountIntervalSeconds;
      if (effect.perCountIntervalFrames !== undefined) r.perCountIntervalFrames = effect.perCountIntervalFrames;
      // 「順番に攻撃」の perCount の数だけのヒット（オートファイアの効果 2）も
      // 順番の攻撃で、順番攻撃ダメージ▲を掛ける（plan/design-skill-stage14.md 2.5 節）
      if (effect.sequentialAttack === true) r.sequential = true;
      // 1 ヒットの印（コア・距離ボーナス・発射体の爆発・付着）
      if (effect.core === true) r.core = true;
      if (effect.distance === true) r.distance = true;
      if (effect.projectileExplosion === true) r.projectileExplosion = true;
      if (effect.projectileStick === true) r.projectileStick = true;
      if (effect.assumes) r.assumes = effect.assumes;
      resolved.push(r);
    });
  }
  return resolved;
}

/** バーストゲージを溜める倍率ダメージ（damage の gaugeHits。V-0034）。射撃の回数トリガーだけ */
export type ResolvedDamageGauge = { trigger: ResolvedShotCountTrigger; gaugeHits: number[] };

/** damage の gaugeHits を Lv の数値に解決する（射撃ごとに畳み込む効果も含む）。unsupported なら空 */
export function resolveDamageGauges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDamageGauge[] {
  const out: ResolvedDamageGauge[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind !== 'damage' || effect.gaugeHits === undefined) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('gaugeHits needs a shot count trigger');
      out.push({ trigger, gaugeHits: effect.gaugeHits });
    }
  }
  return out;
}

/**
 * 周期でゲージだけを溜める効果（burstGaugeHit）の、周期の秒と発火からの遅れ（delayFrames。無ければ 0）の列（効果ごとに 1 つ）。
 * unsupported なら空。1 回の量は射手の targetBurstEnergyPerShot（sim/frame/firstPass.ts。plan/design-flower-s2-gauge.md 2 節）
 */
export function resolveTimerGauges(def: SkillDefinition): (TimerTrigger & { delayFrames: number })[] {
  const out: (TimerTrigger & { delayFrames: number })[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind === 'burstGaugeHit' && isTimerTrigger(effect.trigger)) {
        out.push({ ...effect.trigger, delayFrames: effect.delayFrames ?? 0 });
      }
    }
  }
  return out;
}

/**
 * 射撃の回数のトリガーでゲージだけを溜める効果（burstGaugeHit）の、Lv の数値に解決した
 * トリガーの列（効果ごとに 1 つ。plan/design-moran.md 3 節）。unsupported なら空。1 回の量は射手の targetBurstEnergyPerShot で、発火した射撃のフレームに足す
 * （sim/frame/firstPass.ts）。delayFrames があれば、発火した射撃の
 * フレームの delayFrames 後に足す（モラン S2 は 6。C-0480。plan/design-shot-count-trigger-frame.md 6 節）
 */
export function resolveShotGauges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): (ResolvedShotCountTrigger & { delayFrames?: number })[] {
  const out: (ResolvedShotCountTrigger & { delayFrames?: number })[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    for (const effect of entry.effects) {
      if (effect.kind !== 'burstGaugeHit' || !isShotCountTrigger(effect.trigger)) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('burstGaugeHit needs a timer or shot count trigger');
      out.push(effect.delayFrames === undefined ? trigger : { ...trigger, delayFrames: effect.delayFrames });
    }
  }
  return out;
}

/**
 * V-0534（ラピ：レッドフード S2 の粘着榴弾）: 射撃の止まり（shotPause）の、Lv の数値に解決したトリガーと止めるフレーム数（効果ごとに 1 つ）。
 * unsupported なら空。発火した射撃の次のフレームから止める（sim/frame/firstPass.ts）
 */
export function resolveShotPauses(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): (ResolvedShotCountTrigger & { frames: number; framesOnLastShot: number; skill: SkillSlot })[] {
  const out: (ResolvedShotCountTrigger & { frames: number; framesOnLastShot: number; skill: SkillSlot })[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind !== 'shotPause' || effect.trigger === 'burstUse' || isAppliedTrigger(effect.trigger)) continue;
      const trigger = resolveTrigger(effect.trigger, character.skills[slot], levels[slot]);
      if (!isResolvedShotCount(trigger)) throw new RangeError('shotPause needs a shot count trigger');
      out.push({
        ...trigger,
        frames: effect.frames,
        framesOnLastShot: effect.framesOnLastShot ?? effect.frames,
        skill: slot,
      });
    }
  }
  return out;
}

/**
 * 自分に状態が付いた時に射撃を止める（気絶）状態とフレーム数（{ applied } の shotPause。plan/design-maids.md 2.2 節）
 */
export function resolveAppliedPauses(def: SkillDefinition): { state: NamedStateId; frames: number }[] {
  const out: { state: NamedStateId; frames: number }[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind === 'shotPause' && isAppliedTrigger(effect.trigger))
        out.push({ state: effect.trigger.applied, frames: effect.frames });
    }
  }
  return out;
}

/**
 * 自分のバーストの発動で射撃を止めるフレーム数（burstUse の shotPause。
 * 無ければ 0。いくつもあれば長い方。plan/design-privaty-burst-pause.md 2 節）
 */
export function resolveBurstUsePause(def: SkillDefinition): number {
  let frames = 0;
  for (const effect of def.skills.burst.effects) {
    if (effect.kind === 'shotPause' && effect.trigger === 'burstUse') frames = Math.max(frames, effect.frames);
  }
  return frames;
}

/**
 * 定義の allyGaugeAdd の割合（説明文の % を 100 で割った値。plan/design-anis-star-ally-gauge.md 2 節）と、足す窓の状態
 * （while の selfState。無ければ null で常に足す。plan/design-grave-heat-gauge.md 2.1 節）。
 * 無ければ null（parseSkillDefinition が 1 つまでに限っている）
 */
export function resolveAllyGaugeAdd(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): { ratio: number; whileState: NamedStateId | null } | null {
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (effect.kind !== 'allyGaugeAdd') continue;
      const raw = skillValue(character.skills[slot], effect.ref, levels[slot]);
      if (raw < 0) throw new RangeError(`skill ${character.skills[slot].id}: allyGaugeAdd must be >= 0, got ${raw}`);
      return { ratio: raw / 100, whileState: effect.while?.selfState.state ?? null };
    }
  }
  return null;
}

/**
 * 定義の各 dot 効果を Lv の数値に解決する（1 tick の倍率・間隔・維持秒）。support が 'unsupported' のスキルは空。
 * 間隔が維持時間より長いと 1 tick も出ないので拒否する（durationRef は Lv で決まるのでここで見る）
 */
export function resolveDotEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedDamageEffect[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const resolved: ResolvedDamageEffect[] = [];
  for (const slot of SKILL_SLOTS) {
    const entry = def.skills[slot];
    const skill = character.skills[slot];
    entry.effects.forEach((effect, effectIndex) => {
      // 周期の自動攻撃も、刻みと 1 ヒットの式は dot と同じ（plan/design-anis-star-s2-burst.md 2.2 節）
      if (effect.kind !== 'dot' && effect.kind !== 'autoAttack') return;
      const auto = effect.kind === 'autoAttack';
      const gaugeOnTick = auto ? effect.gaugePerHit === true : effect.gaugeOnTick === true;
      // 「持続」（durationUntil: battleEnd）は終わりが無い。「〈状態〉解除まで」は、状態の件の終わりまで
      const until = auto ? undefined : effect.durationUntil;
      const durationSeconds =
        until !== undefined
          ? Number.POSITIVE_INFINITY
          : (effect.durationSeconds ?? skillValue(skill, effect.durationRef!, levels[slot]));
      if (durationSeconds < effect.intervalSeconds) {
        throw new RangeError(
          `skill ${skill.id}: dot interval ${effect.intervalSeconds} s exceeds the duration ${durationSeconds} s`,
        );
      }
      const maxStacksRef = auto ? undefined : effect.maxStacksRef;
      const maxStacks = maxStacksRef === undefined ? 1 : skillValue(skill, maxStacksRef, levels[slot]);
      if (!Number.isInteger(maxStacks) || maxStacks < 1) {
        throw new RangeError(`skill ${skill.id}: dot max stacks must be a positive integer, got ${maxStacks}`);
      }
      // tick のゲージは 1 パス目で発火のたびに後の tick を予約するので、
      // 付け直しで延びた tick が付け直しより後に出る形（afterInterval で、維持が間隔の整数倍）だけを許す（plan/design-raven-s1.md 8 節の 2）。
      // 周期のきっかけは発火のフレームで刻みを決めるので見ない（plan/design-rosanna-co.md 7 節）
      if (gaugeOnTick && !isTimerTrigger(effect.trigger)) {
        const ratio = durationSeconds / effect.intervalSeconds;
        if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
          throw new RangeError(
            `skill ${skill.id}: gaugeOnTick needs a duration (${durationSeconds} s) that is a multiple of the interval`,
          );
        }
      }
      const r: ResolvedDamageEffect = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        damageType: 'skill',
        multiplier: skillValue(skill, effect.ref, levels[slot]) / 100,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        effectIndex,
        dot: {
          intervalSeconds: effect.intervalSeconds,
          durationSeconds,
          firstTick: effect.firstTick ?? (auto ? 'afterInterval' : 'atApplication'),
          ...(!auto && effect.state !== undefined ? { state: effect.state } : {}),
          maxStacks,
          ...(!auto && effect.gaugeOnApply === true ? { gaugeOnApply: true as const } : {}),
          ...(!auto && effect.gaugeOnApplyDelayFrames !== undefined
            ? { gaugeOnApplyDelayFrames: effect.gaugeOnApplyDelayFrames }
            : {}),
          ...(!auto && effect.tickDelayFrames !== undefined ? { tickDelayFrames: effect.tickDelayFrames } : {}),
          ...(gaugeOnTick ? { gaugeOnTick: true as const } : {}),
          ...(auto ? { autoAttack: true as const } : {}),
          ...(!auto && effect.tickIntervalFrames !== undefined
            ? { tickIntervalFrames: effect.tickIntervalFrames }
            : {}),
          ...(!auto && effect.hitOnApply === true ? { hitOnApply: true as const } : {}),
          ...(!auto && effect.restartOnReapply === true ? { restartOnReapply: true as const } : {}),
          ...(!auto && effect.delayFrames !== undefined ? { applyDelayFrames: effect.delayFrames } : {}),
          ...(!auto && effect.stacksFrom !== undefined ? { stacksFrom: effect.stacksFrom } : {}),
          ...(!auto && effect.copyEachTick === true ? { copyEachTick: true as const } : {}),
          ...(typeof until === 'object' ? { untilStateEnd: until.stateEnd } : {}),
        },
      };
      if (!auto && effect.perCount !== undefined) {
        r.perCount = effect.perCount;
        r.perCountIntervalFrames = effect.perCountIntervalFrames!;
      }
      if (auto && effect.projectileExplosion === true) r.projectileExplosion = true;
      // バーストのヒットごとに付ける（sim/frame/plan.ts の dot の付くフレーム。plan/design-sakura-bis.md 2.2 節）
      if (!auto && effect.perBurstHit === true) r.perBurstHit = true;
      // 付くフレームの条件（sim/frame/plan.ts の dotApplicationFrames が絞る）
      if (!auto && effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      // 持続ダメージ▲は「持続ダメージ」にだけ掛ける。自動攻撃は持続ダメージではない（plan/design-sustained-damage-up.md 3.2 節）。
      // sustained: false の dot（暴風）も持続ダメージではない（plan/design-mast.md 2.3 節）
      if (!auto && effect.sustained !== false) r.sustained = true;
      if (auto && effect.core === true) r.core = true;
      if (effect.assumes) r.assumes = effect.assumes;
      resolved.push(r);
    });
  }
  return resolved;
}

/**
 * 射撃ごとに発火するトリガーか（射撃の回数トリガーの every = 1。最後の弾丸は除く）。
 * 「通常攻撃が命中した時」の倍率ダメージは射撃と 1 対 1 で、同じ区間では毎回同じ値なので、1 トリガーの値に畳み込む
 */
export function isPerShotTrigger(trigger: ResolvedTrigger): boolean {
  return (
    typeof trigger === 'object' &&
    'every' in trigger &&
    trigger.every === 1 &&
    !isLastShotCount(trigger.count) &&
    // 1 発で何回も発火しうる（plan/design-k.md 2.2 節）
    trigger.count !== 'critPelletHit' &&
    trigger.during === undefined &&
    trigger.firesDuring === undefined
  );
}

/** 1 トリガーの値に畳み込む damage（射撃ごとの倍率ダメージと固定ダメージ）を、スロットと効果の組で並べる */
function foldedDamageEffects(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): { slot: SkillSlot; effect: DamageEffect }[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const folded: { slot: SkillSlot; effect: DamageEffect }[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    for (const effect of def.skills[slot].effects) {
      if (effect.kind !== 'damage') continue;
      // 条件つきは畳み込まない（resolveDamageEffects が射撃ごとの発動として出す）。遅れて出るヒット・
      // perCount の数だけのヒットも畳み込まない
      if (!foldsIntoShot(effect, resolveTrigger(effect.trigger, skill, levels[slot]), def)) continue;
      if (character.weaponType === 'SG') {
        throw new RangeError(
          `skill ${skill.id}: damage on every shot is not supported for SG (per pellet or per trigger)`,
        );
      }
      folded.push({ slot, effect });
    }
  }
  return folded;
}

/**
 * 射撃ごとの倍率ダメージ（damage の every = 1）を Lv の数値に解決する。damage.ts の computeTriggerDamage が
 * 1 トリガーの値（perShot）に足す。SG は「命中した時」がペレットごとかトリガーごとか分からないので拒否する。
 * 固定ダメージ（fixedShare）は入れない（resolveFixedShare）。きっかけが fullChargeShot の効果に fullChargeOnly を付ける
 */
export function resolvePerShotDamage(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedSkillDamage[] {
  const resolved: ResolvedSkillDamage[] = [];
  for (const { slot, effect } of foldedDamageEffects(def, character, levels)) {
    if (effect.damageType === 'fixedShare') continue;
    const skill = character.skills[slot];
    const r: ResolvedSkillDamage = {
      source: { resourceId: character.resourceId, skill: slot, name: skill.name },
      damageType: effect.damageType,
      multiplier: skillValue(skill, effect.ref, levels[slot]) / 100,
    };
    const trigger = resolveTrigger(effect.trigger, skill, levels[slot]);
    if (isResolvedChance(trigger)) r.chance = trigger.chance;
    if (isShotCountTrigger(effect.trigger) && effect.trigger.count === 'fullChargeShot') r.fullChargeOnly = true;
    if (effect.assumes) r.assumes = effect.assumes;
    resolved.push(r);
  }
  return resolved;
}

/**
 * 与えたダメージ量の X% の固定ダメージ（damageType fixedShare）の X/100 の和（plan/design-emilia.md 2.2 節）。damage.ts の
 * computeTriggerDamage が、フルチャージの発の通常攻撃の値にこの和を掛けて 1 トリガーの値（fixedShare）に足す
 */
export function resolveFixedShare(def: SkillDefinition, character: CharacterData, levels: SkillLevels): number {
  let total = 0;
  for (const { slot, effect } of foldedDamageEffects(def, character, levels)) {
    if (effect.damageType === 'fixedShare') total += skillValue(character.skills[slot], effect.ref, levels[slot]) / 100;
  }
  return total;
}

export type BurstHitInput = {
  /** バフ後の攻撃力 */
  attack: number;
  enemy: EnemyInput;
  /** バフ後の会心 */
  crit: CharacterData['crit'];
  attackDamageMultiplier: number;
  elementMultiplier: number;
  effects: readonly ResolvedSkillDamage[];
  /** 省略時は BURST_SKILL_FULL_BURST_BONUS */
  fullBurstBonus?: boolean;
  /** 1 + Σ distributedDamage。distributed の効果にだけ、受けるダメージ▲と 1 つの和で掛ける（C-0767）。省略 1 */
  distributedDamageMultiplier?: number;
  /** Σ sequentialAttackDamage。sequential の効果にだけ、攻撃ダメージ▲と同じ和に足す（V-0545）。省略 0 */
  sequentialAttackDamage?: number;
  /** Σ oneEnemyBurstDamage。oneEnemy の効果にだけ、攻撃ダメージ▲と同じ和に足す（plan/design-jackal.md 2.3 節）。省略 0 */
  oneEnemyBurstDamage?: number;
  /** Σ allEnemiesBurstDamage。allEnemies の効果にだけ、攻撃ダメージ▲と同じ和に足す（plan/design-trina.md 2.1 節）。省略 0 */
  allEnemiesBurstDamage?: number;
  /**
   * Σ trueDamage（防御力無視ダメージ▲。plan/design-skill-stage15.md 2.3 節）。damageType true の効果にだけ、攻撃ダメージ▲と
   * 同じ和に足す（damage.ts の TRUE_DAMAGE_BUCKET。C-0525）。省略 0
   */
  trueDamage?: number;
  /** 1 + Σ damageTaken（敵の受けるダメージ▲。別枠。C-0138）。省略 1 */
  damageTakenMultiplier?: number;
  /** 発射体爆発ダメージ▲の乗数（damage.ts の explosionHitMultiplier）。projectileExplosion の効果にだけ掛ける。省略 1 */
  projectileExplosionMultiplier?: number;
  /** 発射体付着ダメージ▲の乗数（damage.ts の stickHitMultiplier）。projectileStick の効果にだけ掛ける。省略 1 */
  projectileStickMultiplier?: number;
  /**
   * distance の効果の距離ボーナス。rate は距離ボーナスの付く割合（撃った枠の通常攻撃と同じ着地点の条件）、bonus は
   * 付いたときに倍率グループに足す値（DISTANCE_BONUS。距離ボーナスの範囲の無い武器は 0）。省略はなし
   */
  distance?: { rate: number; bonus: number };
  /** Σ sustainedDamage。sustained の効果にだけ、sustainedDamagePlacement の置き場所で掛ける。省略 0 */
  sustainedDamage?: number;
  /** Σ dotEffect（持続ダメージの効果▲。plan/design-bready.md 2.4 節）。sustained の効果にだけ、別の乗数 (1 + Σ) で掛ける。省略 0 */
  dotEffect?: number;
  /** 省略は SUSTAINED_DAMAGE_PLACEMENT */
  sustainedDamagePlacement?: SustainedDamagePlacement;
  /**
   * core の効果のコア（plan/design-anis-star-core-path.md 3.1 節）。rate はコアに当たる割合（敵にコアが無ければ 0）、
   * damage は当たったときに boost に足す値（コア倍率 − 1）。省略はコアなし
   */
  core?: { rate: number; damage: number };
};

export type BurstHitResult = {
  /** max(1, 攻撃力 − 防御力) */
  baseHit: number;
  /** 効果の倍率の合計（X/100 の和） */
  multiplier: number;
  /**
   * 1 + 会心期待値 + フルバースト補正（乗せる設定のときだけ 0.5）+ コアの期待値。距離は入らない。
   * critDamage はバフ後の会心ダメージ倍率（会心した 1 ヒットを組み直すのに使う）。
   * core はコアの期待値（割合 × coreDamage）、coreDamage はコアに当たったときに足す値（コア倍率 − 1）。どちらも core の
   * 効果があるときだけで、無ければ 0（core の効果と無い効果を 1 回の結果に混ぜる定義は無い）。
   * sustained は、置き場所が boost のとき sustained の効果の倍率グループに足した Σ sustainedDamage（ほかは 0。
   * total には入れない。持続ダメージの tick は効果 1 つずつ計算するので、1 回の結果に sustained の効果とほかの効果は混ざらない）。
   * distance は距離ボーナスの期待値（割合 × distanceBonus）、distanceBonus は付いたときに足す値。どちらも
   * distance の効果があるときだけで、無ければ 0（core と同じく、distance の効果と無い効果を 1 回の結果に混ぜる定義は無い）
   */
  boost: {
    crit: number;
    critDamage: number;
    fullBurst: number;
    core: number;
    coreDamage: number;
    distance: number;
    distanceBonus: number;
    total: number;
    sustained: number;
  };
  attackDamageMultiplier: number;
  elementMultiplier: number;
  /** 1 + Σ distributedDamage（distributed の効果にだけ掛かる） */
  distributedDamageMultiplier: number;
  /** 順番攻撃ダメージ▲の乗数（sequential の効果にだけ掛かる。攻撃ダメージ▲の和に足した比。V-0545） */
  sequentialAttackDamageMultiplier: number;
  /** 「〜敵1機に」で終わるバーストスキルダメージ▲の乗数（oneEnemy の効果にだけ掛かる。攻撃ダメージ▲の和に足した比） */
  oneEnemyBurstDamageMultiplier: number;
  /** 「敵全体に」で終わるバーストスキルダメージ▲の乗数（allEnemies の効果にだけ掛かる。攻撃ダメージ▲の和に足した比） */
  allEnemiesBurstDamageMultiplier: number;
  /** 1 + Σ damageTaken（すべての効果に掛かる） */
  damageTakenMultiplier: number;
  /** sustained の効果に掛けた乗数（置き場所によらず、▲なしに対する比）。sustained の効果が無ければ 1 */
  sustainedDamageMultiplier: number;
  /** 効果ごとの 1 発動あたり期待ダメージ */
  perEffect: { effect: ResolvedSkillDamage; expected: number }[];
  /** 1 発動あたりの合計 */
  perActivation: number;
  /**
   * 倍率ダメージの会心をきっかけにするヒット（onSkillCrit）の会心率（期待値に掛けた確率）。ヒットが出た時の 1 ヒットの値（oneHitValue）は
   * これを外して組み直す。onSkillCrit の効果だけのヒットにある
   */
  onSkillCritRate?: number;
  /**
   * 確率のきっかけの持続ダメージの tick が出る確率（期待値の perActivation・perEffect に掛けた重み。plan/design-chance-dot-damage.md 3.1 節）。
   * 1 ヒットの値（oneHitValue）はこれを外して組み直す
   */
  chance?: number;
};

/** 1 回の結果のヒットの回数の期待値（確率のきっかけの持続ダメージの tick は出る確率。ほかは 1） */
export function expectedHitCount(hit: BurstHitResult): number {
  return hit.chance ?? 1;
}

/** 1 回の結果に、出る確率 weight（0 より大きく 1 以下）を掛けた期待値の結果（確率のきっかけの持続ダメージの tick） */
export function withChanceWeight(hit: BurstHitResult, weight: number): BurstHitResult {
  return {
    ...hit,
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: p.expected * weight })),
    perActivation: hit.perActivation * weight,
    chance: weight,
  };
}

/** 1 回の結果に倍率を掛ける（敵のダメージの入らない・減る時間に出たヒット。sim/frame/events.ts の damageBlocksOf） */
export function withDamageFactor(hit: BurstHitResult, factor: number): BurstHitResult {
  return {
    ...hit,
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: p.expected * factor })),
    perActivation: hit.perActivation * factor,
  };
}

export type SkillHitResult = BurstHitResult;

export function computeBurstHit(input: BurstHitInput): BurstHitResult {
  const fullBurstBonus = input.fullBurstBonus ?? BURST_SKILL_FULL_BURST_BONUS;
  const distributed = input.distributedDamageMultiplier ?? 1;
  const damageTaken = input.damageTakenMultiplier ?? 1;
  const explosion = input.projectileExplosionMultiplier ?? 1;
  const stick = input.projectileStickMultiplier ?? 1;
  const baseHit = Math.max(1, input.attack - input.enemy.defence);
  const boostCrit = input.crit.rate * (input.crit.damage - 1);
  const boostFullBurst = fullBurstBonus ? FULL_BURST_BOOST : 0;
  const boostBase = 1 + boostCrit + boostFullBurst;
  const anyCore = input.core !== undefined && input.effects.some((e) => e.core === true);
  const coreDamage = anyCore ? input.core!.damage : 0;
  const boostCore = anyCore ? input.core!.rate * input.core!.damage : 0;
  // 距離ボーナスはコアと同じ倍率グループの加算（distance の効果だけ）
  const anyDistance = input.distance !== undefined && input.effects.some((e) => e.distance === true);
  const distanceBonus = anyDistance ? input.distance!.bonus : 0;
  const boostDistance = anyDistance ? input.distance!.rate * input.distance!.bonus : 0;
  const boostTotal = boostBase + boostCore + boostDistance;
  const groupOf = (effect: ResolvedSkillDamage): number =>
    boostBase + (effect.core === true ? boostCore : 0) + (effect.distance === true ? boostDistance : 0);
  const common = baseHit * input.attackDamageMultiplier * damageTaken * input.elementMultiplier;
  // 防御力無視ダメージ（damageType true）は防御力を引かず（max(1, 攻撃力)）、防御力無視ダメージ▲を攻撃ダメージ▲と
  // 同じ和に足す（使用武器の変更の防御力無視の発と同じ。damage.ts の trueDamageMultiplier）
  const trueFactor =
    (Math.max(1, input.attack) / baseHit) *
    trueDamageBucketMultiplier(input.attackDamageMultiplier, input.trueDamage ?? 0);
  // 持続ダメージ▲は持続ダメージ（自動攻撃を除く）にだけ掛かり、コアは自動攻撃にだけ掛かるので、持続ダメージ▲の倍率グループはコアなし
  const placement = input.sustainedDamagePlacement ?? SUSTAINED_DAMAGE_PLACEMENT;
  const sustained = sustainedMultiplier(input.sustainedDamage ?? 0, placement, boostBase, input.attackDamageMultiplier);
  const hasSustained = input.effects.some((e) => e.sustained === true);
  // V-0545: 順番攻撃ダメージ▲は攻撃ダメージ▲と同じ和に足す（▲なしに対する比。持続ダメージ▲の attackDamage の置き場所と同じ形）
  const sequential =
    (input.attackDamageMultiplier + (input.sequentialAttackDamage ?? 0)) / input.attackDamageMultiplier;
  // 「〜敵1機に」で終わるバーストスキルダメージ▲も攻撃ダメージ▲と同じ和に足す（plan/design-jackal.md 2.3 節。論点 3）
  const oneEnemy = (input.attackDamageMultiplier + (input.oneEnemyBurstDamage ?? 0)) / input.attackDamageMultiplier;
  // 「敵全体に」で終わるバーストスキルダメージ▲も同じ和に足す（plan/design-trina.md 2.1 節）
  const allEnemies = (input.attackDamageMultiplier + (input.allEnemiesBurstDamage ?? 0)) / input.attackDamageMultiplier;
  // 分配ダメージ▲は受けるダメージ▲と 1 つの和（common に掛けた受けるダメージ▲に対する比。damage.ts の distributedHitMultiplier。C-0767）
  const distributedFactor = distributedHitMultiplier(distributed, damageTaken);
  const perEffect = input.effects.map((effect) => ({
    effect,
    expected:
      common *
      groupOf(effect) *
      effect.multiplier *
      (effect.damageType === 'distributed' ? distributedFactor : 1) *
      (effect.damageType === 'true' ? trueFactor : 1) *
      (effect.sequential === true ? sequential : 1) *
      (effect.oneEnemy === true ? oneEnemy : 1) *
      (effect.allEnemies === true ? allEnemies : 1) *
      (effect.projectileExplosion === true ? explosion : 1) *
      (effect.projectileStick === true ? stick : 1) *
      (effect.sustained === true ? sustained * (1 + (input.dotEffect ?? 0)) : 1) *
      (effect.onSkillCrit === true ? input.crit.rate : 1),
  }));
  const onSkillCrit = input.effects.length > 0 && input.effects.every((e) => e.onSkillCrit === true);
  let multiplier = 0;
  let perActivation = 0;
  for (const p of perEffect) {
    multiplier += p.effect.multiplier;
    perActivation += p.expected;
  }
  return {
    baseHit,
    multiplier,
    boost: {
      crit: boostCrit,
      critDamage: input.crit.damage,
      fullBurst: boostFullBurst,
      core: boostCore,
      coreDamage,
      distance: boostDistance,
      distanceBonus,
      total: boostTotal,
      sustained: hasSustained && placement === 'boost' ? (input.sustainedDamage ?? 0) : 0,
    },
    attackDamageMultiplier: input.attackDamageMultiplier,
    elementMultiplier: input.elementMultiplier,
    distributedDamageMultiplier: distributed,
    sequentialAttackDamageMultiplier: sequential,
    oneEnemyBurstDamageMultiplier: oneEnemy,
    allEnemiesBurstDamageMultiplier: allEnemies,
    damageTakenMultiplier: damageTaken,
    sustainedDamageMultiplier: hasSustained ? sustained : 1,
    perEffect,
    perActivation,
    ...(onSkillCrit ? { onSkillCritRate: input.crit.rate } : {}),
  };
}

/**
 * 持続ダメージの tick に掛ける、▲なしに対する比。置き場所ごとに
 * separate = 1 + up、attackDamage = (攻撃ダメージの乗数 + up) / 攻撃ダメージの乗数、boost = (倍率グループ + up) / 倍率グループ
 */
export function sustainedMultiplier(
  up: number,
  placement: SustainedDamagePlacement,
  boostTotal: number,
  attackDamageMultiplier: number,
): number {
  if (up === 0) return 1;
  if (placement === 'separate') return 1 + up;
  if (placement === 'attackDamage') return (attackDamageMultiplier + up) / attackDamageMultiplier;
  return (boostTotal + up) / boostTotal;
}

/**
 * oneHitValue のパターンの項（倍率グループに足す会心・コア・距離。1 を含まない）。records:hit-form の因子の取り出しも同じものを呼ぶ
 */
export function oneHitPatternTerms(
  hit: BurstHitResult,
  pattern: { crit: boolean; core: boolean; distance: boolean },
): { crit: number; core: number; distance: number } {
  return {
    crit: pattern.crit ? hit.boost.critDamage - 1 : 0,
    core: pattern.core ? hit.boost.coreDamage : 0,
    distance: pattern.distance ? hit.boost.distanceBonus : 0,
  };
}

/**
 * 1 回の結果を、会心の期待値を外して会心したか（crit）で組み直した 1 ヒットの値（観測値と比べる指標が使う）。
 * 持続ダメージ▲が倍率グループにある（boost.sustained > 0）ときは、それも倍率グループに入れて組み直す。
 * core はコアに当たったヒットの値（plan/design-anis-star-core-path.md 3.1 節）。
 * distance は距離ボーナスの付いたヒットの値（distance の効果。コアと同じく期待値を外して組み直す）
 */
export function oneHitValue(hit: BurstHitResult, crit: boolean, core = false, distance = false): number {
  // total はコアの期待値を含むので、割ってから、コアに当たったとき（core）だけ coreDamage を足して組み直す
  const { crit: critTerm, core: coreTerm, distance: distanceTerm } = oneHitPatternTerms(hit, { crit, core, distance });
  const expectedGroup = hit.boost.total + hit.boost.sustained;
  // 倍率ダメージの会心をきっかけにするヒットは、出た時の値（会心率を掛けない。会心率 0 なら出ないので 0）
  // 確率のきっかけの持続ダメージの tick も、出た時の値（出る確率を掛けない）
  const weighted = hit.chance === undefined ? hit.perActivation : hit.perActivation / hit.chance;
  const fired =
    hit.onSkillCritRate === undefined ? weighted : hit.onSkillCritRate > 0 ? weighted / hit.onSkillCritRate : 0;
  return (fired / expectedGroup) * (1 + critTerm + hit.boost.fullBurst + hit.boost.sustained + coreTerm + distanceTerm);
}

/**
 * 1 回の発動の、当たったヒットを足し合わせる（plan/design-burst-split-hits.md 4.2 節）。各ヒットは倍率の
 * share ぶん。撃つ側のバフも敵の側のデバフも発動の直前の値で見る（sim/frame/plan.ts の burstHitBuffs。plan/design-burst-landing.md 11 節）
 * ので、ヒットごとに違いうるのは、同じ発動で自分に付いた効果がヒットまで続いているか（同じ発動の▲がヒットに乗るキャラ。同 10 節）
 * だけ。perActivation・perEffect は share で重みをつけて足し、受けるダメージ（damageTakenMultiplier）は share で重みをつけた平均に
 * する（ほかの欄は最初のヒットのまま）。1 ヒット（share 1）ならそのまま返す
 */
export function combineBurstHitParts(parts: readonly { hit: BurstHitResult; share: number }[]): BurstHitResult {
  const first = parts[0];
  if (first === undefined) throw new RangeError('no burst hit parts');
  if (parts.length === 1 && first.share === 1) return first.hit;
  const sum = (value: (hit: BurstHitResult) => number): number =>
    parts.reduce((total, p) => total + value(p.hit) * p.share, 0);
  const weight = parts.reduce((total, p) => total + p.share, 0);
  return {
    ...first.hit,
    damageTakenMultiplier: sum((hit) => hit.damageTakenMultiplier) / weight,
    perEffect: first.hit.perEffect.map((e, i) => ({
      effect: e.effect,
      expected: sum((hit) => hit.perEffect[i]!.expected),
    })),
    perActivation: sum((hit) => hit.perActivation),
  };
}

/**
 * 倍率ダメージ 1 回ぶん（effects をまとめて）。攻撃力・会心・攻撃ダメージ・分配ダメージは通常攻撃と同じバフ後の値を使う。
 * 攻撃ダメージ▲の和には、貫通特化の枠でも貫通ダメージ▲を足さない（通常攻撃の和 normalAttackDamageGroup と違い、射撃ごとの
 * 倍率ダメージと同じ。倍率ダメージは C-1243。バーストのダメージは確かめていない）。burstDamage（slotBurstHit）と damageで共通。
 */
export function computeSkillHit(
  effects: readonly ResolvedSkillDamage[],
  character: CharacterData,
  enemy: EnemyInput,
  trigger: Pick<TriggerDamage, 'attack'>,
  buffs: BuffTotals,
  fullBurstBonus: boolean,
  sustainedDamagePlacement: SustainedDamagePlacement = SUSTAINED_DAMAGE_PLACEMENT,
  coreHitRate = 0,
  /** distance の効果の距離ボーナスの付く割合（撃った枠の通常攻撃と同じ。省略 0） */
  distanceRate = 0,
): SkillHitResult {
  return computeBurstHit({
    attack: trigger.attack,
    // 敵の防御力▼は、ヒットが見る敵の側のバフ（buffs。バーストのヒットは発動の時点の値。C-0795）で防御力を下げる
    enemy: { ...enemy, defence: defenceAfterDown(enemy, buffs) },
    crit: applyCritBuffs(character.crit, buffs),
    attackDamageMultiplier: applyAttackDamageBuffs(buffs),
    elementMultiplier: skillElementMultiplier(character, enemy, buffs),
    effects,
    fullBurstBonus,
    distributedDamageMultiplier: 1 + buffs.distributedDamage,
    sequentialAttackDamage: buffs.sequentialAttackDamage,
    oneEnemyBurstDamage: buffs.oneEnemyBurstDamage,
    allEnemiesBurstDamage: buffs.allEnemiesBurstDamage,
    trueDamage: buffs.trueDamage,
    damageTakenMultiplier: 1 + buffs.damageTaken,
    projectileExplosionMultiplier: explosionHitMultiplier(buffs),
    projectileStickMultiplier: stickHitMultiplier(buffs),
    sustainedDamage: buffs.sustainedDamage,
    sustainedDamagePlacement,
    dotEffect: buffs.dotEffect,
    distance: { rate: distanceRate, bonus: character.bonusRange === null ? 0 : DISTANCE_BONUS },
    // コアダメージ▲（buffs.coreDamage）は、通常攻撃と同じく
    // コアの項に足す（論点 4。アニス：スターのシューティングスター。C-0594。plan/design-anis-star-core-path.md 3.1 節・11.3 節）
    core: { rate: enemy.hasCore ? coreHitRate : 0, damage: character.shot.coreDamageRate - 1 + buffs.coreDamage },
  });
}

/**
 * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1 節）: 値を式の外で決めたヒット（爆発の値には式の補正を掛けない。
 * C-0901・C-0903）。内訳の乗数は computeSkillHit のまま、1 発動の値を value にし、補正（会心・フルバースト・コア・距離）を
 * 掛けない形にする（会心やコアを指定した 1 ヒットの値も value）
 */
export function withSkillHitValue(hit: SkillHitResult, value: number): SkillHitResult {
  return {
    ...hit,
    boost: {
      crit: 0,
      critDamage: 1,
      fullBurst: 0,
      core: 0,
      coreDamage: 0,
      distance: 0,
      distanceBonus: 0,
      total: 1,
      sustained: 0,
    },
    perEffect: hit.perEffect.map((p) => ({ ...p, expected: value })),
    perActivation: value,
  };
}

/**
 * 枠のバーストヒット。定義がない・unsupported・倍率ダメージなしなら null。
 * 攻撃力・会心・攻撃ダメージは通常攻撃と同じバフ後の値（trigger / buffs）を使う。
 */
export function slotBurstHit(
  definition: SkillDefinition | null | undefined,
  levels: SkillLevels,
  character: CharacterData,
  enemy: EnemyInput,
  trigger: Pick<TriggerDamage, 'attack' | 'attackDamageMultiplier'>,
  buffs: BuffTotals,
  /**
   * 撃つ枠（最終最大HP を buffs で求める）。最大HP を攻撃力に合算・換算する burstDamage（addCasterMaxHpRef・convertCasterMaxHpRef）の
   * ときだけ要る
   */
  caster?: Parameters<typeof finalMaxHpOf>[0],
): BurstHitResult | null {
  if (!definition) return null;
  const effects = resolveBurstDamage(definition, character, levels);
  if (effects.length === 0) return null;
  // 最大HP の合算・換算はスロットの burstDamage が 1 つのときだけ（parse/crossChecks.ts）なので、攻撃力を差し替えてよい
  const { addCasterMaxHpRatio: add, convertCasterMaxHpRatio: convert } = effects[0]!;
  if ((add !== undefined || convert !== undefined) && caster === undefined)
    throw new RangeError(
      `character ${character.resourceId}: addCasterMaxHpRef and convertCasterMaxHpRef need the caster`,
    );
  // 最大HP から作る攻撃力は、最終攻撃力と同じく整数に丸めてから防御力を引く（C-0027。キロの換算で 1 の位まで合う。V-0811）
  const hpAttack = (ratio: number) => Math.round(ratio * finalMaxHpOf(caster!, buffs));
  const attacked =
    add !== undefined
      ? { ...trigger, attack: trigger.attack + hpAttack(add) }
      : convert !== undefined
        ? { ...trigger, attack: hpAttack(convert) }
        : trigger;
  return computeSkillHit(effects, character, enemy, attacked, buffs, BURST_SKILL_FULL_BURST_BONUS);
}
