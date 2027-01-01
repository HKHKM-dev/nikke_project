// 状態の付与（resolveStateGrants）・中身（resolveStateContents）・状態や数の増減の解決。付与と中身は別に解決する
// （plan/design-named-state-impl.md 1.2 節）。
import type { SkillRaw, CharacterData } from '../../types.ts';
import { burstWindowTrimOf } from '../../burstDelays.ts';
import { gameSecondsToFrames } from '../../time.ts';
import type { CounterId } from '../counters.ts';
import {
  type StacksFrom,
  type SkillDefinition,
  staticStatesOf,
  SKILL_SLOTS,
  isStateGrant,
  isSelfHpAtMostTrigger,
  isStateEndUntil,
  isMaxStacksUpContent,
  type SkillSlot,
  isSkillCooldownDownContent,
  isStatContent,
  type EffectCondition,
  type RemoveDebuffEffect,
  type StateExtendEffect,
  isAllStackableChange,
  type EndedTrigger,
  type CounterFullTrigger,
  isEndedTrigger,
  isCounterFullTrigger,
} from '../types.ts';
import type { NamedStateId } from '../states.ts';
import type { TargetFields } from '../targets.ts';
import {
  type ResolvedItemFields,
  type ResolvedTimedEffect,
  resolveItemFields,
  type ResolvedStateContent,
} from './item.ts';
import { BATTLE_END_FRAMES, skillValue, type SkillLevels, amountOf } from './common.ts';
import { selfHpRatioOfRef, isBurstUseTrigger, type ResolvedTrigger, resolveTrigger } from './trigger.ts';
import { contentValue, type ResolvedEffect } from './effect.ts';
import { copyTargetFields, TARGET_KEYS, resolveTargetCount } from './target.ts';
import { resolveCondition } from './condition.ts';

/**
 * 解決した付与（plan/design-named-state.md 5.2 節・実装の別紙 1.2 節）。件の欄は timed と同じに解いたもので、
 * 値を持たない。effectIndex は付与のスロットの何番目の効果か
 */
export type ResolvedStateGrant = ResolvedItemFields & {
  state: NamedStateId;
  /** 静的な状態の付与（staticStatesOf）。持ち主は編成の段で決まり、中身は常時パッシブ（resolvePassives） */
  isStatic: boolean;
  /** 解除不可の印（同じ定義の同じ状態の付与で揃う。plan/design-skill-stage1.md 1.3 節） */
  undispellable?: true;
  /** スタック量増減効果無効（ほかの枠のスタック量▲も受けない。plan/design-nayuta.md 2.5 節・plan/design-adjacent-allies.md 2.5 節） */
  stackImmutable?: true;
  /**
   * 1 回の発火で付けるスタックの数を、自分のカウンタの値か、自分の状態の
   * スタック数にする（plan/design-skill-stage10.md 2.1 節）。HP の割合が閾値以上の味方の数（allies）の閾値は、Lv の値を割合に解いたもの
   * （plan/design-bready-santa-stollen.md 2.1 節）
   */
  stacksFrom?: ResolvedStacksFrom;
  /**
   * 1 回の発火で付けるスタックの数（stacksPerFireRef を解いた整数。1 以上
   * maxStacks 以下。plan/design-skill-stage14.md 2.7 節）。無ければ 1（stacksFrom があればその数）
   */
  stacksPerFire?: number;
  /** 徹甲炸裂弾の▲の付く時刻（plan/design-explosive-round-lead.md 3 節）: 定義の leadFrames を写したもの（sim/effects/holders/fire.ts の fireGrant） */
  leadFrames?: number;
  /** 敵に付く状態の付与（件の列の持ち主は敵。target は "allies" に読み替えてある。plan/design-elegg.md 8.2 節） */
  enemy?: true;
  /** スタックの維持の数え方（skills/types/state.ts の StateGrantEffect.stackRefresh。plan/design-mast.md 2.1 節） */
  stackRefresh?: 'each';
  /**
   * 定義の durationUntil: { counterEmpty } のカウンタ（plan/design-skill-stage19.md 2.1 節）。持ち主（自分）のそのカウンタが 0 に
   * 届いたフレームで件の列を閉じる（sim/effects/holders/register.ts の registerCounters。durationFrames は BATTLE_END_FRAMES）
   */
  untilCounterEmpty?: CounterId;
  /**
   * 定義の durationUntil: { selfHpAtMostRef } の閾値（割合。plan/design-hp-down-interval.md 2.2 節）。持ち主（自分）の HP の割合が
   * これ以下と読めたフレームの次のフレームで件の列を閉じる（sim/effects/holders.ts。durationFrames は BATTLE_END_FRAMES）
   */
  untilSelfHpAtMost?: number;
  /**
   * 定義の durationUntil: { stateEnd } の状態（plan/design-grave.md 2.5 節）。持ち主（自分）のその状態の件が外れたフレームで件を閉じる
   * （sim/effects/holders.ts の件の列の untilEnds。durationFrames は BATTLE_END_FRAMES）
   */
  untilStateEnd?: NamedStateId;
};

/**
 * 件の列の付与（名前の無い持続バフと状態の付与に共通の形。値は中身（contents）が持つ）。state があれば名前のある状態。
 * plan/design-buff-state-alignment.md 4.1 節
 */
export type ResolvedGrant = ResolvedItemFields &
  Pick<ResolvedTimedEffect, 'amplifies'> &
  Partial<Omit<ResolvedStateGrant, keyof ResolvedItemFields | 'isStatic'>>;

/**
 * スタックしない秒の維持の付与か（発数・出来事・HP・ほかの状態の終わりまでの維持と、戦闘の終わりまでの維持を除く）。
 * 同じ状態のこの形の付与どうしは、維持の値が違ってよい（plan/design-rosanna.md 2 節）
 */
function secondsOnly(g: ResolvedStateGrant): boolean {
  return (
    g.maxStacks === undefined &&
    g.durationShots === undefined &&
    g.durationUntil === undefined &&
    g.untilSelfHpAtMost === undefined &&
    g.untilStateEnd === undefined &&
    g.untilCounterEmpty === undefined &&
    g.durationFrames !== BATTLE_END_FRAMES
  );
}

/** 付与のスタックの数の出どころ（解いたもの）。allies の hpAtLeast は割合（説明文の % ÷ 100） */
export type ResolvedStacksFrom = Exclude<StacksFrom, { allies: unknown }> | { allies: { hpAtLeast: number } };

function resolveStacksFrom(from: StacksFrom, skill: SkillRaw, level: number): ResolvedStacksFrom {
  if (!('allies' in from)) return from;
  return { allies: { hpAtLeast: skillValue(skill, from.allies.hpAtLeastRef, level) / 100 } };
}

/**
 * 定義の付与を Lv の数値に解く（静的な付与も入る）。維持は timed と同じに解き、バーストの効果の窓の終わり
 * （burstWindowTrimOf）も同じに縮める。同じ状態の付与どうしは、解いた維持とスタックの上限が同じでなければ RangeError
 * （窓を 1 つの状態としてまとめるため。plan/design-named-state.md 5.2 節）。スタックしない秒の維持の付与どうしは、維持の値が
 * 違ってよい（secondsOnly）
 */
export function resolveStateGrants(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateGrant[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const trim = burstWindowTrimOf(character);
  const statics = new Set(staticStatesOf(def));
  const untrimmed: ResolvedStateGrant[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (!isStateGrant(effect)) return;
      const until = effect.durationUntil;
      const counterEmpty = typeof until === 'object' && 'counterEmpty' in until ? until.counterEmpty : undefined;
      // HP の割合で解除される付与も、閉じる（untilSelfHpAtMost）までは「持続」と同じ窓
      const hpUntil = isSelfHpAtMostTrigger(until) ? until : undefined;
      // ほかの状態の終わりまで続く付与も、閉じる（untilStateEnd）までは「持続」と同じ窓
      const stateEnd = isStateEndUntil(until) ? until.stateEnd : undefined;
      const window = resolveItemFields(
        { ...effect, durationUntil: typeof until === 'object' ? 'battleEnd' : until },
        character,
        slot,
        levels[slot],
        effectIndex,
      );
      const grant: ResolvedStateGrant = { ...window, state: effect.state, isStatic: statics.has(effect.state) };
      if (effect.undispellable) grant.undispellable = true;
      if (effect.stackImmutable) grant.stackImmutable = true;
      if (effect.stacksFrom !== undefined)
        grant.stacksFrom = resolveStacksFrom(effect.stacksFrom, character.skills[slot], levels[slot]);
      if (effect.stacksPerFireRef !== undefined) {
        const n = amountOf({ amountRef: effect.stacksPerFireRef }, character.skills[slot], levels[slot]);
        if (n < 1 || n > (window.maxStacks ?? 1))
          throw new RangeError(
            `character ${character.resourceId}: ${slot} effects[${effectIndex}] stacksPerFireRef resolves to ${n} (needs 1 to the max stacks ${window.maxStacks})`,
          );
        grant.stacksPerFire = n;
      }
      if (effect.enemy) grant.enemy = true;
      if (effect.stackRefresh !== undefined) grant.stackRefresh = effect.stackRefresh;
      if (effect.delayFrames !== undefined) grant.delayFrames = effect.delayFrames;
      if (effect.leadFrames !== undefined) grant.leadFrames = effect.leadFrames;
      if (counterEmpty !== undefined) grant.untilCounterEmpty = counterEmpty;
      if (stateEnd !== undefined) grant.untilStateEnd = stateEnd;
      if (hpUntil !== undefined)
        grant.untilSelfHpAtMost = selfHpRatioOfRef(character.skills[slot], hpUntil.selfHpAtMostRef, levels[slot]);
      untrimmed.push(grant);
    });
  }
  const resolved = untrimmed.map((g) =>
    trim > 0 && isBurstUseTrigger(g.trigger) && g.durationFrames > 0 && g.durationFrames !== BATTLE_END_FRAMES
      ? { ...g, durationFrames: Math.max(0, g.durationFrames - trim) }
      : g,
  );
  const where = (g: ResolvedStateGrant): string => `${g.source.skill} effects[${g.effectIndex}]`;
  untrimmed.forEach((g, i) => {
    const k = untrimmed.findIndex((x) => x.state === g.state);
    const first = untrimmed[k]!;
    // スタックしない状態の秒の維持は、付与ごとに値が違ってよい（件の列が始まりごとの維持で窓を開く。plan/design-rosanna.md 2 節）
    const same =
      (g.durationFrames === first.durationFrames || (secondsOnly(g) && secondsOnly(first))) &&
      g.durationShots === first.durationShots &&
      g.durationUntil === first.durationUntil &&
      g.untilSelfHpAtMost === first.untilSelfHpAtMost &&
      g.untilStateEnd === first.untilStateEnd &&
      g.maxStacks === first.maxStacks;
    if (!same) {
      throw new RangeError(
        `character ${character.resourceId}: grants of "${g.state}" need the same duration and max stacks (${where(first)} and ${where(g)})`,
      );
    }
    // 窓の終わりを発動から数えるキャラで、バーストの使用の付与とほかの付与が混ざると、状態の維持が付与で分かれる（未対応）
    const trimmed = (j: number): boolean => resolved[j]!.durationFrames !== untrimmed[j]!.durationFrames;
    if (trimmed(i) !== trimmed(k)) {
      throw new RangeError(
        `character ${character.resourceId}: grants of "${g.state}" mix burstUse and other triggers on a burst whose effect windows end from the activation (not supported: ${where(first)} and ${where(g)})`,
      );
    }
  });
  return resolved;
}

/**
 * 解決した中身の「〈状態〉の最大スタック数 N▲」（plan/design-skill-stage14.md 2.7 節。論点 5）。whileState の件が持ち主に
 * 付いている間、持ち主の state の上限に amount を足す（sim/effects/holders.ts）
 */
export type ResolvedMaxStacksUp = { whileState: NamedStateId; state: NamedStateId; amount: number };

/** 定義の中身の最大スタック数▲を Lv の数値に解く（静的な状態のものは無い。値は付与のスロットの Lv の説明文の値の整数） */
export function resolveMaxStacksUps(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedMaxStacksUp[] {
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedMaxStacksUp[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (!isStateGrant(effect) || statics.has(effect.state)) continue;
      for (const item of effect.contents ?? []) {
        if (!isMaxStacksUpContent(item)) continue;
        const amount = amountOf(item.maxStacksUp, character.skills[slot], levels[slot]);
        out.push({ whileState: effect.state, state: item.maxStacksUp.state, amount });
      }
    }
  }
  return out;
}

/**
 * 解決した中身の「スキル N クールタイム X%▼」（plan/design-arcana-magician.md 2.1 節）。state の件が持ち主に付いている間、
 * 持ち主の slot のクールタイムの印のある周期を 元の周期 × (1 − percent / 100) にする（sim/frame/firstPass.ts）
 */
export type ResolvedSkillCooldownDown = { state: NamedStateId; slot: SkillSlot; percent: number };

/**
 * 定義の中身のスキルのクールタイム▼を Lv の数値に解く（値は付与のスロットの Lv の説明文の値）。静的な状態の中身には
 * 書けない（付いたフレームが無い）。100% 以上は周期が 0 秒以下になるので止める
 */
export function resolveSkillCooldownDowns(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedSkillCooldownDown[] {
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedSkillCooldownDown[] = [];
  for (const slot of SKILL_SLOTS) {
    for (const effect of def.skills[slot].effects) {
      if (!isStateGrant(effect)) continue;
      for (const item of effect.contents ?? []) {
        if (!isSkillCooldownDownContent(item)) continue;
        if (statics.has(effect.state))
          throw new RangeError(`skillCooldownDown cannot be in a static state (${effect.state})`);
        const percent = skillValue(character.skills[slot], item.skillCooldownDown.percentRef, levels[slot]);
        if (!(percent > 0 && percent < 100))
          throw new RangeError(`skillCooldownDown needs a percent in (0, 100), got ${percent}`);
        out.push({ state: effect.state, slot: item.skillCooldownDown.slot, percent });
      }
    }
  }
  return out;
}

/**
 * 時間で変わる状態の中身を Lv の数値に解く（静的な付与の中身は resolvePassives。plan/design-named-state.md 5.3 節）。
 * 値は付与のあるスロットの説明文の値で、そのスロットの Lv で解く。対象の欄・スタックの上限・仮定は付与のもの
 */
export function resolveStateContents(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateContent[] {
  const grants = resolveStateGrants(def, character, levels);
  const statics = new Set(staticStatesOf(def));
  const out: ResolvedStateContent[] = [];
  for (const slot of SKILL_SLOTS) {
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (!isStateGrant(effect) || effect.contents === undefined || statics.has(effect.state)) return;
      const grant = grants.find((g) => g.source.skill === slot && g.effectIndex === effectIndex)!;
      effect.contents.forEach((item, subIndex) => {
        // 最大スタック数▲の項目は resolveMaxStacksUps（subIndex は JSON の並びのまま）
        if (!isStatContent(item)) return;
        const r: ResolvedStateContent = {
          source: grant.source,
          target: grant.target,
          stat: item.stat,
          scaling: item.scaling ?? 'ratio',
          value: contentValue(item, character, slot, levels[slot]),
          effectIndex,
          subIndex,
          whileState: effect.state,
          ...(item.noOverlap ? { noOverlap: true as const } : {}),
        };
        copyTargetFields(r, grant, TARGET_KEYS.content);
        if (grant.maxStacks !== undefined) r.maxStacks = grant.maxStacks;
        if (grant.assumes) r.assumes = grant.assumes;
        out.push(r);
      });
    });
  }
  return out;
}

/**
 * 解決した解除（removeState。plan/design-skill-stage1.md 1.2 節）。対象は自分（印で味方全体・敵）。effectIndex は解除のスロットの
 * 何番目の効果か
 */
export type ResolvedRemoveState = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  condition?: EffectCondition;
  /** 自分の状態の消去（cancelState の self。plan/design-mint-prika.md 2.1 節）。解除不可の件も閉じる */
  cancel?: true;
  /** 自分の状態の消去を、発火のフレームの delayFrames 後に閉じる（同じ発動の遅れたヒットの後。plan/design-bready-santa-stollen.md 2.2 節） */
  delayFrames?: number;
  /** 敵の状態の解除（removeState の enemy。plan/design-phantom.md 2.3 節） */
  enemy?: true;
  /** 味方全体の状態の解除（removeState の allies。plan/design-k.md 2.1 節） */
  allies?: true;
};

/** 定義の解除を Lv の数値に解く（解くのはトリガーの回数の参照だけ） */
export function resolveRemoveStates(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedRemoveState[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedRemoveState[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      // 自分の状態の消去（cancelState の self）も同じ形で解く
      if (effect.kind !== 'removeState' && !(effect.kind === 'cancelState' && effect.target === 'self')) return;
      const r: ResolvedRemoveState = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
      };
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      if (effect.kind === 'cancelState') r.cancel = true;
      if (effect.kind === 'cancelState' && effect.delayFrames !== undefined) r.delayFrames = effect.delayFrames;
      if (effect.target === 'enemy') r.enemy = true;
      if (effect.target === 'allies') r.allies = true;
      out.push(r);
    });
  }
  return out;
}

/** 解決したデバフ解除（removeDebuff。plan/design-debuff-removal.md 2.2 節）。対象と個数は定義のまま */
export type ResolvedRemoveDebuff = Pick<RemoveDebuffEffect, 'target' | 'count' | 'immunity'> & {
  source: ResolvedEffect['source'];
  effectIndex: number;
  trigger: ResolvedTrigger;
  delayFrames?: number;
  /** 免疫が切れるまでのフレーム（無ければ持続） */
  durationFrames?: number;
  /** debuffedRandom の機数（resolveTargetCount） */
  pick?: number;
};

/** 定義のデバフ解除を Lv の数値に解く（解くのはトリガーの回数・機数・免疫の維持の参照だけ） */
export function resolveRemoveDebuffs(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedRemoveDebuff[] {
  const out: ResolvedRemoveDebuff[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'removeDebuff') return;
      const pick = resolveTargetCount(effect, skill, levels[slot]);
      out.push({
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        count: effect.count,
        ...(pick === undefined ? {} : { pick }),
        ...(effect.delayFrames === undefined ? {} : { delayFrames: effect.delayFrames }),
        ...(effect.immunity === true ? { immunity: true } : {}),
        ...(effect.durationRef === undefined
          ? {}
          : { durationFrames: gameSecondsToFrames(skillValue(skill, effect.durationRef, levels[slot])) }),
      });
    });
  }
  return out;
}

/**
 * 解決した状態の維持の延長（plan/design-mint-prika.md 2.5 節）。frames は延ばすフレーム（gameSecondsToFrames）
 */
export type ResolvedStateExtend = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  target: StateExtendEffect['target'];
  frames: number;
  condition?: EffectCondition;
};

/** 定義の状態の維持の延長を Lv の数値に解く */
export function resolveStateExtends(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStateExtend[] {
  return SKILL_SLOTS.flatMap((slot) => {
    const skill = character.skills[slot];
    return def.skills[slot].effects.flatMap((effect, effectIndex) => {
      if (effect.kind !== 'stateExtend') return [];
      const r: ResolvedStateExtend = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        frames: gameSecondsToFrames(skillValue(skill, effect.secondsRef, levels[slot])),
      };
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      return [r];
    });
  });
}

/**
 * 解決したスタック量の増減（stackChange。plan/design-skill-stage3.md 1.1・1.5 節）。対象は自分。amount は足す
 * （decrease なら減らす）スタックの数（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）
 */
export type ResolvedStackChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  state: NamedStateId;
  trigger: ResolvedTrigger;
  amount: number;
  /** スタック量の減少（▼） */
  decrease?: true;
  /** 減少で最後の 1 段も切る（0 になったら件を閉じる。plan/design-skill-stage14.md 2.7 節） */
  closesAtZero?: true;
  /** 付いている時だけ足す（plan/design-diesel.md 8.1 節） */
  existingOnly?: true;
  condition?: EffectCondition;
};

/** 定義のスタック量の増減を Lv の数値に解く */
export function resolveStackChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedStackChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedStackChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      // 敵のスタック量▲は resolveDotStackUps・resolveEnemyStackUps、味方の全部のスタック可能バフへの▲は resolveAllStackableChanges
      if (effect.kind !== 'stackChange' || isAllStackableChange(effect) || effect.target === 'enemy') return;
      const amount = amountOf(effect, skill, levels[slot]);
      const r: ResolvedStackChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        state: effect.state,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        amount,
      };
      if (effect.decrease) r.decrease = true;
      if (effect.closesAtZero) r.closesAtZero = true;
      if (effect.existingOnly) r.existingOnly = true;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}

/**
 * 解決した、味方の全部のスタック可能バフへのスタック量▲か、スタック可能デバフのスタック量▼（decrease）（stackChange の allStackable。plan/design-adjacent-allies.md 2.5 節）。
 * amount は足すスタックの数（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）
 */
export type ResolvedAllStackableChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  trigger: ResolvedTrigger;
  target: 'allies' | 'self';
  amount: number;
  decrease?: true;
  condition?: EffectCondition;
} & Pick<TargetFields, (typeof TARGET_KEYS.filter)[number]>;

/** 定義の、味方の全部のスタック可能バフへのスタック量▲・スタック可能デバフのスタック量▼を Lv の数値に解く */
export function resolveAllStackableChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedAllStackableChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedAllStackableChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'stackChange' || !isAllStackableChange(effect)) return;
      const r: ResolvedAllStackableChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        trigger: resolveTrigger(effect.trigger, skill, levels[slot]),
        target: effect.target,
        amount: amountOf(effect, skill, levels[slot]),
      };
      copyTargetFields(r, effect, TARGET_KEYS.filter);
      if (effect.decrease) r.decrease = true;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}

/**
 * 解決したカウンタの増減（counterChange。plan/design-skill-stage10.md 2.3 節）。対象は自分。amount は足す（decrease なら
 * 減らす）値（amountRef はスロットの Lv の説明文の値を整数に丸めたもの）。trigger の { ended }・{ counterFull } はそのまま
 */
export type ResolvedCounterChange = {
  source: ResolvedEffect['source'];
  effectIndex: number;
  counter: CounterId;
  trigger: ResolvedTrigger | EndedTrigger | CounterFullTrigger;
  amount: number;
  decrease?: true;
  /** 減らした結果の下限（CounterChangeEffect.floor） */
  floor?: number;
  condition?: EffectCondition;
};

/** 定義のカウンタの増減を Lv の数値に解く */
export function resolveCounterChanges(
  def: SkillDefinition,
  character: CharacterData,
  levels: SkillLevels,
): ResolvedCounterChange[] {
  if (def.resourceId !== character.resourceId) {
    throw new RangeError(`skill definition is for ${def.resourceId}, character is ${character.resourceId}`);
  }
  const out: ResolvedCounterChange[] = [];
  for (const slot of SKILL_SLOTS) {
    const skill = character.skills[slot];
    def.skills[slot].effects.forEach((effect, effectIndex) => {
      if (effect.kind !== 'counterChange') return;
      const amount = amountOf(effect, skill, levels[slot]);
      const r: ResolvedCounterChange = {
        source: { resourceId: character.resourceId, skill: slot, name: skill.name },
        effectIndex,
        counter: effect.counter,
        trigger:
          isEndedTrigger(effect.trigger) || isCounterFullTrigger(effect.trigger)
            ? effect.trigger
            : resolveTrigger(effect.trigger, skill, levels[slot]),
        amount,
      };
      if (effect.decrease) r.decrease = true;
      if (effect.floor !== undefined) r.floor = effect.floor;
      if (effect.condition) r.condition = resolveCondition(effect.condition, skill, levels[slot]);
      out.push(r);
    });
  }
  return out;
}
