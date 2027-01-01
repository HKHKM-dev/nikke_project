// 倍率ダメージ（バーストスキル・damage）の解決と、1 発の値に畳む分。
import { gameSecondsToFrames } from '../../time.ts';
import type { LocalizedText, CharacterData } from '../../types.ts';
import type { CounterId } from '../counters.ts';
import type { NamedStateId } from '../states.ts';
import {
  type SkillSlot,
  type SkillDamageType,
  type EffectCondition,
  type DamageEffect,
  type DotFirstTick,
  type SkillDefinition,
  SKILL_SLOTS,
  isLastShotCount,
  isShotCountTrigger,
} from '../types.ts';
import { type ResolvedTrigger, resolveTrigger, isResolvedTimer, isResolvedChance } from './trigger.ts';
import { type SkillLevels, skillValue, durationSecondsOf } from './common.ts';
import { targetPhraseOf } from './description.ts';
import { resolveCondition } from './condition.ts';

/** 解決済みの倍率ダメージ 1 件。burstDamage（burst スロット）と damageで共通 */
export type ResolvedSkillDamage = {
  source: { resourceId: number; skill: SkillSlot; name: LocalizedText };
  damageType: SkillDamageType;
  /** X/100。3.5164 など */
  multiplier: number;
  /**
   * 確率のきっかけの射撃ごとの倍率ダメージ（damage。plan/design-chance-dot-damage.md 3.2 節）の確率（0 より大きく 1 以下）。
   * 1 トリガーの値（sim/damage.ts の perShot）に、弾丸命中率と一緒に掛ける（期待値）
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
   * 攻撃力に合算する、撃つ側の最終最大HP の比率（burstDamage の addCasterMaxHpRef。plan/design-maiden-ice-rose.md 2.2 節）。sim/effects/burstDamage.ts の slotBurstHit が
   * ヒットの攻撃力に足す
   */
  addCasterMaxHpRatio?: number;
  /**
   * 攻撃力として換算する、撃つ側の最終最大HP の比率（burstDamage の convertCasterMaxHpRef。plan/design-kilo.md 2.2 節）。sim/effects/burstDamage.ts の slotBurstHit が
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
   * フルチャージでない発（部分チャージの発・チャージしない武器の発）には乗らない（sim/damage.ts の perShotFullCharge。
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
  /** damage の発火の条件（plan/design-kurumi-s2.md 2.2・2.3 節）。sim/skillHits.ts の planSkillHits が絞る */
  condition?: EffectCondition;
  /** きっかけからの遅れ（フレーム）。sim/skillHits.ts の planSkillHits がそのフレームのバフで出す */
  delayFrames?: number;
  /** バーストの倍率ダメージの分かれたヒットのそれぞれに出す（dot はそれぞれで付ける。sim/skillHits.ts の planSkillHits） */
  perBurstHit?: true;
  /** 1 回の発動のヒット数と、ヒットの間（フレーム。plan/design-new-chars-1029.md 5.2 節） */
  hits?: number;
  hitIntervalFrames?: number;
  /**
   * エレグの S1（C-0766）: 等分したヒットの、delayFrames 後からの遅れ（multiplier は 1 ヒットの値 = 定義の値 ÷ ヒットの数）と、値を決める
   * 発火からのフレーム数（sim/skillHits.ts の planSkillHits。N 回（hits）は 0 = 発火のフレーム。無ければヒットのフレームの値）
   */
  hitOffsets?: number[];
  valueDelayFrames?: number;
  /** イサベルの S2（V-0632）: 値を発火の直前のもので決める（sim/skillHits.ts の planSkillHits） */
  valueBeforeFire?: true;
  /**
   * 同 5.3 節: 前の発動のフレームに自分が state なら、次の発動までを seconds 秒縮める（sim/effects/triggerFrames.ts の shortenedTimerFrames）。
   * window なら、自分のバースト使用のフレームから durationFrames の間（縮めた次の発動のフレームだけで見る）
   */
  periodShorten?: ResolvedPeriodShorten;
  /**
   * 蓄積して爆発するダメージ（plan/design-accumulate-explosion.md 2.1 節）: 窓の長さ（フレーム）と爆発の遅れ。最大量の倍率は multiplier。
   * team（烙印）は sim/skillHits.ts の planSkillHits が爆発のヒットを置き、self（蓄積爆破）は sim/frame/firstPass.ts が付け方と爆発のフレームを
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
  /** 倍率に掛ける、発火のフレームの自分のその状態のスタック数・カウンタの値・敵のその状態のスタック数（sim/skillHits.ts の planSkillHits） */
  perCount?: DamageEffect['perCount'];
  /** perCount の数だけ、倍率を掛けずに 1 つずつこの間隔（秒）で出す（sim/skillHits.ts の planSkillHits） */
  perCountIntervalSeconds?: number;
  /**
   * perCount の数だけ、delayFrames 後からこのフレーム数ごとに出す（damage）か付ける（dot）（sim/skillHits.ts の
   * planSkillHits）
   */
  perCountIntervalFrames?: number;
  /**
   * 持続ダメージ（dot）の 1 tick なら、間隔と維持の秒。trigger は付く時で、tick のフレームは
   * sim/frame/dot.ts の dotTickFrames が決める。damage 効果ではキーごと無い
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
     * 終わりより後の tick を出さない（sim/skillHits.ts の planSkillHits）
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

/**
 * 射撃ごとの倍率ダメージ（every = 1）を 1 トリガーの値に畳み込むか（resolvePerShotDamage）。条件つきは畳み込まない
 * （射撃ごとの発動として 1 件ずつ出す）。遅れて出るヒット（delayFrames）・perCount の数だけのヒット（オートファイア）も、
 * 発のヒットと別のヒットなので畳み込まず、発ごとに 1 件ずつ出す（plan/design-skill-stage14.md 2.5 節）。N 回順番に攻撃（hitsRef）も同じ。
 * 防御力無視ダメージ（ベスティー：タクティカル・アップの S2）も、畳み込む値
 * （sim/damage.ts の perShot）が防御力を引いた式だけを持つので、発ごとに 1 件ずつ出す（plan/design-skill-stage16.md 2.2 節）。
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

/** 定義の各 damage 効果を Lv の数値に解決する。support が 'unsupported' のスキルは空 */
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
 * 射撃ごとの倍率ダメージ（damage の every = 1）を Lv の数値に解決する。sim/damage.ts の computeTriggerDamage が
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
 * 与えたダメージ量の X% の固定ダメージ（damageType fixedShare）の X/100 の和（plan/design-emilia.md 2.2 節）。sim/damage.ts の
 * computeTriggerDamage が、フルチャージの発の通常攻撃の値にこの和を掛けて 1 トリガーの値（fixedShare）に足す
 */
export function resolveFixedShare(def: SkillDefinition, character: CharacterData, levels: SkillLevels): number {
  let total = 0;
  for (const { slot, effect } of foldedDamageEffects(def, character, levels)) {
    if (effect.damageType === 'fixedShare') total += skillValue(character.skills[slot], effect.ref, levels[slot]) / 100;
  }
  return total;
}
