// 持続バフのタイムライン（純関数）。1 パス目の件の一覧（sim/effects/holders.ts）の履歴から、区間とグループを作る。
// ここに置くもの: 区間の組み立て、常時の効果の分配、同じバフ状態の区間のまとめ。トリガーの発火の列と、件を作る関数は sim/effects/triggerFrames.ts。
// 履歴から区間を作る入口は sim/effects/holders/history.ts の buffTimelineOf。
//
// 流れ: トリガーの発火フレーム → 件 [start, end)（同じ効果の再発火は和集合 = 上書き延長）
//       → 境界を集めて区間に割る → 区間ごとに枠の BuffTotals を作る → 同じバフ状態の区間をグループにまとめる。
// sim の 2 パス目は区間ごとに 1 トリガーの値を出す。timed 効果が 1 つもなければ、グループは「通常区間 / フルバースト区間」の 2 つ。
// 状態だけの stat（命中率）は区間の timedEffects に入れない。着地点の計画があるときだけ、区間の buffs.hitRate に足し、
// 自動の枠の鍵に入れる（C-0170。コア命中率の N）。
import { type BurstSchedule, isInFullBurst } from '../burst/schedule.ts';
import type { BuildEffect } from '../../buildEffects.ts';
import type { CharacterData } from '../../types.ts';
import { framesToGameSeconds } from '../../time.ts';
import {
  type BuffTotals,
  ZERO_BUFFS,
  applyResolvedEffect,
  fixedAttackBaseOf,
  addRatioBuff,
  applyResolvedEffectTo,
  statLockOf,
  applyStatLocks,
} from './buffs.ts';
import { CHANCE_VALUE_DIGITS } from './chance.ts';
import {
  type SkillLevels,
  type ResolvedEffect,
  type AppliedEffect,
  type AppliedTimedEffect,
  isStateContent,
  resolvePassives,
  type ItemEffect,
} from '../../skills/resolve.ts';
import type { RankSlot } from './ranking.ts';
import { type SkillDefinition, SKILL_SLOTS, isMaxHpStat, isStateStat, isHitStateStat } from '../../skills/types.ts';
import { isEffectTarget } from '../../skills/targets.ts';
import type { NamedStateId } from '../../skills/states.ts';
import type { FrameRange } from '../../inputTypes.ts';
export type { FrameRange } from '../../inputTypes.ts';

/** 枠 1 つ分の入力。TeamSlotInput ではなく必要な情報だけを受けて循環 import を避ける（planFixedCycle と同じ流儀） */
export type TimelineSlot = {
  character: CharacterData;
  /** null = 定義ファイルなし。自分の効果は出ないが、味方の allies 効果は受ける */
  definition: SkillDefinition | null;
  levels: SkillLevels;
  /** 発動者基準の固定加算に使うバフ前攻撃力（damage.ts の baseAttackOf と同じ値） */
  casterBaseAttack: number;
  /**
   * 発動者のバフ前の最大HP（damage.ts の baseMaxHpOf。plan/design-skill-stage6.md 1.2・1.3・2.4 節）。casterFinalMaxHp の
   * 固定加算は、これに最大HP▲ の件を足した最終最大HP を、区間の頭・順位のフレームで読む。省略して casterFinalMaxHp の効果を配ると RangeError
   */
  casterMaxHp?: number;
  /**
   * 枠のバフ前の防御力（damage.ts の baseDefenceOf。plan/design-skill-stage7.md 1.2 節）。最終防御力（これに防御力▲ の
   * 件を足した値）は、対象の絞り込み「自分より最終防御力が低い味方」が発火のフレームで比べる。省略して比べると RangeError
   */
  baseDefence?: number;
  /**
   * 枠の HP の割合の想定（TeamSlotInput.hpRatio。省略 1。plan/design-mast.md 8 節）。HP の割合の窓のきっかけ（{ selfHpAtMost }）が、
   * 最大HP▲・最大HP のみ▲ の件で割合を下げて読む（sim/effects/holders/hpViews.ts の selfHpRatioAt）
   */
  hpRatio?: number;
  /** 育成入力の効果層（OL・キューブ・コレクション）。自分だけに効く常時バフ。省略は無し */
  buildEffects?: readonly BuildEffect[];
  /** 命中率（射撃場 = 1 の相対値。省略 1）。1 パス目のゲージと normalHit の回数に使う */
  hitRate?: number;
  /** 手入力のコア命中率（省略 0）。coreHit の回数に使う（plan/design-ludmilla-wo.md 2.2 節） */
  coreHitRate?: number;
} | null;

/**
 * 条件「自分が 〈stat〉 増加状態なら」を満たさずに発火しなかった記録（不発）。即時効果の使った段階の違う
 * 発火と、戦闘中の発火の回数の上限の後の発火も
 */
export type ConditionSkip = {
  /** トリガーが起きたフレーム */
  frame: number;
  sourceSlotIndex: number;
  effect: { source: ResolvedEffect['source']; effectIndex: number };
  /** 条件つきの付与なら、付けなかった状態（中身の効果の表示で状態ごとに数える） */
  state?: NamedStateId;
};

/** 枠ごとのバフ合計と、そこに効いた効果（発生順） */
export type SlotBuffState = {
  buffs: BuffTotals;
  /** 常時パッシブの分 */
  passiveEffects: AppliedEffect[];
  /** 育成入力の効果層（OL・キューブ・コレクション）の分。常時 */
  buildEffects: readonly BuildEffect[];
  /** この区間で効いている持続バフの分 */
  timedEffects: AppliedTimedEffect[];
};

export type TimelineSegment = {
  start: number;
  end: number;
  /** framesToGameSeconds(end − start) */
  seconds: number;
  fullBurst: boolean;
  /** 枠ごとの状態。空枠は null */
  slots: (SlotBuffState | null)[];
  /**
   * 区間の着地点（着地点か配分の id、null = 未測定）。着地点の計画を渡したときだけ持つ
   * （条件が自動の枠が無ければキーごと無い）
   */
  landing?: string | null;
};

/**
 * バフの区間と常時の値（plan/design-holder-effects.md 2.9 節）。効果の件・値の小片・記録は、
 * 1 パス目の履歴（sim/effects/holders/types.ts の HolderHistory）を読む
 */
export type BuffTimeline = {
  frames: number;
  /** [0, frames) を隙間・重なりなく覆う */
  segments: TimelineSegment[];
  /** 常時パッシブだけの状態（resolvePassiveStates）。空枠は null */
  passive: readonly (SlotBuffState | null)[];
  /** 枠ごと: 条件が自動か（区間の鍵に着地点を入れる枠。slotKeyOf）。着地点の計画を渡さなければ無い */
  autoSlots?: readonly boolean[];
};

/**
 * 状態が枠に付いた記録（1 パス目の履歴の applications。plan/design-persona.md 3.3 節）。state は
 * 目録の id。どの段の付与からも作る（静的な付与はフレーム 0）。付き直し（件が続いている間の再発火）も 1 回ずつ記録する。トリガー
 * { applied: 状態 } の発火に使う（sim/skillHits.ts）
 */
export type AppliedRecord = { frame: number; state: NamedStateId; sourceSlotIndex: number; slotIndex: number };

/** 枠 slotIndex に状態 state が付いたフレーム（昇順。同じフレームに 2 つの出どころから付いても 1 回） */
export function appliedFrames(
  history: { readonly applications: readonly AppliedRecord[] },
  state: NamedStateId,
  slotIndex: number,
): number[] {
  const frames = history.applications.filter((a) => a.state === state && a.slotIndex === slotIndex).map((a) => a.frame);
  return [...new Set(frames)].sort((a, b) => a - b);
}

/** 1 枠ぶんの「同じバフ状態の区間」をまとめたもの（groupTimeline） */
export type TimelineGroup = {
  key: string;
  fullBurst: boolean;
  /** その枠の状態（グループ内のどの区間でも同じ） */
  state: SlotBuffState;
  /** この状態でいた合計秒数 */
  seconds: number;
  /** 含まれる区間（出現順） */
  segments: TimelineSegment[];
  /** 着地点（条件が自動の枠は鍵に入るのでグループ内で同じ。それ以外は最初の区間の値） */
  landing?: string | null;
};

/** 空枠・未計算のときに使う「バフなし」の状態 */
export const EMPTY_BUFF_STATE: Readonly<SlotBuffState> = Object.freeze({
  buffs: ZERO_BUFFS,
  passiveEffects: [],
  buildEffects: [],
  timedEffects: [],
});

/** key に使う BuffTotals のフィールド（並び順を固定する） */
const BUFF_FIELDS = [
  'attackRatio',
  'attackFlat',
  'critRate',
  'critDamage',
  'attackDamage',
  'chargeDamage',
  // チャージダメージ倍率
  'chargeDamageMultiplier',
  'distributedDamage',
  // 蓄積して爆発するダメージ: 蓄積爆破の蓄積割合▲（2 パス目が溜める発の値に掛ける）
  'accumulateRatio',
  // 敵の受けるダメージ▲
  'damageTaken',
  // 敵の防御力▼
  'enemyDefenseDown',
  // 発動者基準の敵の防御力▼
  'enemyDefenseDownFlat',
  // 発射体爆発ダメージ▲とチャージ時間の固定
  'projectileExplosionDamage',
  // 発射体付着ダメージ▲と有利コードのダメージ適用
  'projectileStickDamage',
  'elementAdvantage',
  // 持続ダメージ▲と、持続ダメージの効果▲
  'sustainedDamage',
  'dotEffect',
  'burstGaugeSpeed',
  'maxAmmoRatio',
  'maxAmmoFlat',
  'reloadSpeed',
  'reloadRatio',
  'chargeSpeed',
  // チャージ速度の超過分の変換（常時だけ。区間の値に入るので鍵に入れる）
  'chargeSpeedOverflow',
  // 最終最大装弾数 1 発ごとのチャージダメージ▲（1 トリガーの値に入るので鍵に入れる）
  'chargeDamagePerMaxAmmo',
  // 攻撃速度▲（射撃が変わるので鍵に入れる）
  'attackSpeed',
  // 立ち上げ速度▲（射撃が変わるので鍵に入れる）
  'spinUpSpeed',
  'chargeTimeFlat',
  'fixedChargeTime',
  'fireStanceScale',
  // 装弾数無限は射撃が変わるので鍵に入れる。命中率（hitRate）は条件が自動の枠だけ keyOf で足す
  'infiniteAmmo',
  // 効果層（常時）では区間を割らないが、スキルの timed にも書けるので鍵に入れる
  'elementDamage',
  'coreDamage',
  'normalAttackDamage',
  // 通常攻撃のクリティカル確率
  'normalCritRate',
  // クリティカル確率の固定
  'fixedCritRate',
  // 貫通特化と貫通ダメージ▲（適正最小射程距離▲ は条件が自動の枠だけ keyOf で足す）
  'pierce',
  'pierceDamage',
  // ペレットの数（与ダメージは変えないが、照合の 1 ペレットの値が区間ごとに読む）
  'pelletCount',
  'singlePellet',
] as const satisfies readonly (keyof BuffTotals)[];

/**
 * key の桁数。最下位ビットのずれで同一状態が別グループに割れないよう固定桁で文字列化する。確率の窓の小片の値を丸める桁
 * （sim/effects/chance.ts）と同じにする
 */
export const KEY_DIGITS = CHANCE_VALUE_DIGITS;

/** 0 の値の鍵の文字列（0 と -0 は toFixed で同じ文字列になる）。区間 × 枠ごとに数十の欄を書くうち大半は 0 なので、作り直さない */
const ZERO_KEY = (0).toFixed(KEY_DIGITS);

function keyOf(fullBurst: boolean, state: SlotBuffState, landing?: string | null): string {
  const parts: string[] = [fullBurst ? 'FB' : '--'];
  for (const field of BUFF_FIELDS) {
    const value = state.buffs[field];
    parts.push(value === 0 ? ZERO_KEY : value.toFixed(KEY_DIGITS));
  }
  // 使用武器の変更は武器ごとに別の状態
  if (state.buffs.weapon !== null) parts.push(`W:${state.buffs.weapon.id}`);
  // 効いている効果の出どころも鍵に入れる。合計が同じでも別の効果なら別の状態として扱い、UI のラベルが混ざらないようにする
  // （例: クイーン（真）の battleStart と fullBurstEnd はどちらも攻撃力 +50.28%）。状態の中身は中身の番号まで。
  // 区間の中の効果は時刻の順に並ぶので、鍵では定義の順
  // （出どころの枠 → スロット → 効果 → 中身）に並べ直す（同じ効果の組なら、付いた順によらず同じ状態。plan/design-holder-effects.md 2.6 節）
  const effects = state.timedEffects
    .map((e) => ({ e, sub: isStateContent(e) ? e.subIndex : -1 }))
    .sort(
      (a, b) =>
        a.e.sourceSlotIndex - b.e.sourceSlotIndex ||
        SKILL_SLOTS.indexOf(a.e.source.skill) - SKILL_SLOTS.indexOf(b.e.source.skill) ||
        a.e.effectIndex - b.e.effectIndex ||
        a.sub - b.sub,
    );
  for (const { e } of effects) {
    parts.push(`${e.sourceSlotIndex}.${e.source.skill}.${e.effectIndex}${isStateContent(e) ? `.${e.subIndex}` : ''}`);
  }
  // 条件が自動の枠だけ、着地点も鍵に入れる（手入力の枠のグループは今と同じ）。
  // 持続の命中率▲（C-0170）もコア命中率を変えるので、自動の枠だけ命中率の合計を鍵に入れる。▲があれば▲の側の和も入れる（和が
  // 同じでも▼の表を引く▼の側の和が変わる。sim/frame/landingRates.ts の downValueAt）
  if (landing !== undefined) {
    parts.push(`L:${landing ?? '?'}`, `N:${state.buffs.hitRate.toFixed(KEY_DIGITS)}`);
    if (state.buffs.hitRateUp !== 0) parts.push(`U:${state.buffs.hitRateUp.toFixed(KEY_DIGITS)}`);
    // 適正射程距離の▲も距離ボーナスを変える（sim/frame/landing.ts の landingPartsWith）
    if (state.buffs.minEffectiveRange !== 0) parts.push(`R:${state.buffs.minEffectiveRange.toFixed(KEY_DIGITS)}`);
    if (state.buffs.maxEffectiveRange !== 0) parts.push(`X:${state.buffs.maxEffectiveRange.toFixed(KEY_DIGITS)}`);
  }
  return parts.join('|');
}

type PassiveSource = { slotIndex: number; casterBaseAttack: number; casterMaxHp?: number; effect: ResolvedEffect };

const NO_BUILD_EFFECTS: readonly BuildEffect[] = Object.freeze([]);

/**
 * 常時パッシブだけの状態。空枠は null。
 * 育成入力の効果層（TimelineSlot.buildEffects）はスキルの passive の後に、その枠自身へ比率で足す
 */
export function resolvePassiveStates(slots: readonly TimelineSlot[]): (SlotBuffState | null)[] {
  const sources: PassiveSource[] = [];
  slots.forEach((slot, slotIndex) => {
    if (slot === null || slot.definition === null) return;
    for (const effect of resolvePassives(slot.definition, slot.character, slot.levels)) {
      sources.push({ slotIndex, casterBaseAttack: slot.casterBaseAttack, casterMaxHp: slot.casterMaxHp, effect });
    }
  });
  // 発動者の最終最大HP は、発動者の常時の最大HP▲ を入れた値（plan/design-skill-stage6.md 2.4 節）
  const passiveMaxHp = slots.map((slot, holder) =>
    slot === null
      ? 0
      : sources
          .filter((s) => isMaxHpStat(s.effect.stat) && isEffectTarget(s.effect, s.slotIndex, holder, slot.character))
          .reduce((sum, s) => sum + s.effect.value, 0),
  );
  return slots.map((slot, index) => {
    if (slot === null) return null;
    let buffs: BuffTotals = { ...ZERO_BUFFS };
    const passiveEffects: AppliedEffect[] = [];
    for (const { slotIndex, casterBaseAttack, casterMaxHp, effect } of sources) {
      if (!isEffectTarget(effect, slotIndex, index, slot.character)) continue;
      const finalMaxHp = casterMaxHp === undefined ? undefined : casterMaxHp * (1 + passiveMaxHp[slotIndex]!);
      const applied = applyResolvedEffect(
        buffs,
        effect,
        fixedAttackBaseOf(effect, casterBaseAttack, slots),
        finalMaxHp,
      );
      buffs = applied.totals;
      passiveEffects.push({ ...effect, sourceSlotIndex: slotIndex, appliedAmount: applied.appliedAmount });
    }
    const buildEffects = slot.buildEffects ?? NO_BUILD_EFFECTS;
    for (const e of buildEffects) {
      const { kind, part, line, skillId } = e.source;
      buffs = addRatioBuff(buffs, e.stat, e.value, `build:${kind}:${part ?? ''}:${line ?? skillId ?? ''}`);
    }
    return { buffs, passiveEffects, buildEffects, timedEffects: [] };
  });
}

/** 区間の組み立ての入力（持ち主ごとの一覧の履歴から sim/effects/holders/history.ts の buffTimelineOf が渡す） */
export type SegmentInput = {
  slots: readonly TimelineSlot[];
  schedule: BurstSchedule | null;
  frames: number;
  /**
   * 値の小片（sim/effects/holders/history.ts の valuePiecesOf。plan/design-holder-effects.md 2.9 節）。区間の値は、この並びの
   * 順に足す（浮動小数の加算順）。状態だけの stat（命中率）の小片は、着地点の計画があり持続の命中率▲を使う時だけ区間に足す
   */
  pieces: readonly SegmentPiece[];
  passive: readonly (SlotBuffState | null)[];
  landings: TimelineLandings | null;
  sustainedHitRateUp: boolean;
};

/** 区間に足す値の小片の形（sim/effects/holders/history.ts の ValuePiece）。値を足す枠に、出どころの枠の効果が [start, end) で効く */
export type SegmentPiece = {
  slotIndex: number;
  sourceSlotIndex: number;
  effect: ItemEffect;
  start: number;
  end: number;
};

/**
 * 値の小片から区間を組む。境界は {0, frames} ∪ 小片の端 ∪ フルバースト区間の端 ∪ バースト発動フレーム ∪ 着地点の
 * 境目（と、持続の命中率▲を区間に足すときは状態だけの stat の小片の端）。区間ごとに、常時パッシブに、区間の頭で効いている小片を
 * 並びの順に足す（状態だけの stat の小片は、ほかの小片の後に足す）
 */
export function buildSegments(input: SegmentInput): TimelineSegment[] {
  const { slots, schedule, frames, pieces, passive, landings, sustainedHitRateUp } = input;
  const buffPieces = pieces.filter((p) => !isStateStat(p.effect.stat));
  const statePieces = pieces.filter((p) => isStateStat(p.effect.stat));
  // 3. 境界
  const bounds = new Set<number>([0, frames]);
  for (const p of buffPieces) {
    bounds.add(p.start);
    bounds.add(p.end);
  }
  if (schedule !== null) {
    for (const w of schedule.fullBurstWindows) {
      bounds.add(w.start);
      bounds.add(w.end);
    }
    for (const a of schedule.activations) bounds.add(a.frame);
  }
  for (const s of landings?.spans ?? []) {
    bounds.add(s.start);
    bounds.add(s.end);
  }
  // 持続の命中率▲（C-0170）: 条件が自動の枠では、コア命中率の N に区間ごとの命中率を使う。着地点の計画があるときだけ、
  // 状態だけの stat（命中率）の小片の端も境界に足し、区間の状態の buffs.hitRate に持続の▲を足す（plan/design-sustained-hit-rate-core.md）。
  // 適正最小射程距離▲ も、着地点の計画があれば同じに足す（命中率の切り替え sustainedHitRateUp には依らない）
  const landingStatePieces =
    landings === null ? [] : statePieces.filter((p) => sustainedHitRateUp || !isHitStateStat(p.effect.stat));
  for (const p of landingStatePieces) {
    bounds.add(p.start);
    bounds.add(p.end);
  }
  let landingIndex = 0;
  const sorted = [...bounds].filter((b) => b >= 0 && b <= frames).sort((a, b) => a - b);

  // 4〜5. 区間ごとに状態を組む。値は枠ごとに独立で、枠をまたいで読むのは発動者の最終最大HP だけなので、枠ごとに、区間の頭で効いて
  // いる小片と読む最終最大HP が前の区間と同じなら、前の区間の状態をそのまま使う（区間の状態は、作った後は書き換えない）。
  // 値の固定（lock）と重複不可の▼も、その枠の効いている小片だけで決まる
  const sweepsOf = (list: readonly SegmentPiece[]) =>
    slots.map((_, i) => activePieceSweep(list.filter((p) => p.slotIndex === i)));
  const buffSweeps = sweepsOf(buffPieces);
  const stateSweeps = sweepsOf(landingStatePieces);
  // 枠ごとの、その枠に付く casterFinalMaxHp の小片の発動者の枠
  const maxHpCasters = slots.map((_, i) => [
    ...new Set(
      pieces.filter((p) => p.slotIndex === i && p.effect.scaling === 'casterFinalMaxHp').map((p) => p.sourceSlotIndex),
    ),
  ]);
  let active: (readonly SegmentPiece[])[] = [];
  let activeStates: (readonly SegmentPiece[])[] = [];
  let maxHp: (number | undefined)[] = [];
  let slotStates: (SlotBuffState | null)[] = [];
  const segments: TimelineSegment[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const start = sorted[i]!;
    const end = sorted[i + 1]!;
    if (start >= end) continue;
    // 境界にフルバースト区間の端が入っているので、区間の先頭で判定すれば区間全体で同じ値になる
    const fullBurst = schedule !== null && isInFullBurst(schedule, start);
    // 着地点の境目も境界に入っているので、区間の先頭の着地点が区間全体の着地点
    const spans = landings?.spans ?? [];
    while (landingIndex + 1 < spans.length && spans[landingIndex]!.end <= start) landingIndex += 1;
    const landing = landings === null ? undefined : (spans[landingIndex]?.landing ?? null);
    const last = { active, activeStates, maxHp, slotStates };
    active = buffSweeps.map((sweep) => sweep(start));
    activeStates = stateSweeps.map((sweep) => sweep(start));
    maxHp = active.map((a, k) =>
      a === last.active[k] ? last.maxHp[k] : finalMaxHpAt(slots[k]?.casterMaxHp, passive[k], a),
    );
    slotStates = passive.map((base, k) => {
      if (base === null) return null;
      const same =
        active[k] === last.active[k] &&
        activeStates[k] === last.activeStates[k] &&
        maxHpCasters[k]!.every((c) => maxHp[c] === last.maxHp[c]);
      return same ? last.slotStates[k]! : slotStateOf(base, active[k]!, activeStates[k]!, slots, maxHp);
    });
    const segment: TimelineSegment = {
      start,
      end,
      seconds: framesToGameSeconds(end - start),
      fullBurst,
      slots: slotStates,
    };
    if (landing !== undefined) segment.landing = landing;
    segments.push(segment);
  }
  return segments;
}

/**
 * 発動者の最終最大HP の読み直し（plan/design-skill-stage6.md 2.4 節）。区間の頭の、枠の最大HP▲ の和
 * （常時 + 区間の頭で効いている小片 active）から出す。最大HP▲ の小片の端は区間の境目なので、区間の中では同じ値
 */
function finalMaxHpAt(
  casterMaxHp: number | undefined,
  passive: SlotBuffState | null | undefined,
  active: readonly SegmentPiece[],
): number | undefined {
  if (casterMaxHp === undefined) return undefined;
  let up = passive?.buffs.maxHpRatio ?? 0;
  for (const p of active) if (isMaxHpStat(p.effect.stat)) up += p.effect.value;
  return casterMaxHp * (1 + up);
}

/** 1 つの枠の区間の状態: 常時の値 base に、効いている値の小片 active と状態だけの stat の小片 activeStates を並びの順に足す */
function slotStateOf(
  base: SlotBuffState,
  active: readonly SegmentPiece[],
  activeStates: readonly SegmentPiece[],
  slots: readonly TimelineSlot[],
  maxHp: readonly (number | undefined)[],
): SlotBuffState {
  let buffs: BuffTotals = { ...base.buffs };
  let { passiveEffects } = base;
  let timedEffects: AppliedTimedEffect[] = [];
  const apply = (p: SegmentPiece): number => {
    const caster = slots[p.sourceSlotIndex];
    return applyResolvedEffectTo(
      buffs,
      p.effect,
      fixedAttackBaseOf(p.effect, caster?.casterBaseAttack ?? 0, slots),
      maxHp[p.sourceSlotIndex],
      caster?.baseDefence,
    );
  };
  // 値の小片の並びの順に足して浮動小数の加算順を決定的にする（並びは時刻の順。plan/design-holder-effects.md 論点 5）
  for (const p of active) {
    const appliedAmount = apply(p);
    timedEffects.push({ ...p.effect, sourceSlotIndex: p.sourceSlotIndex, appliedAmount });
  }
  // 働いていない重複不可の▼は、値の固定で止めた効果と同じく、一覧に残して足した量を 0 にする
  if (buffs.maxAmmoNoOverlap !== 0) {
    const working =
      buffs.maxAmmoDown === 0
        ? timedEffects.findIndex((e) => e.noOverlap && e.appliedAmount === buffs.maxAmmoNoOverlap)
        : -1;
    timedEffects = timedEffects.map((e, i) => (e.noOverlap && i !== working ? { ...e, appliedAmount: 0 } : e));
  }
  // 値の固定（plan/design-stat-lock.md 3.4 節）: ほかの小片を全部足した後に、枠の和を固定の値で上書きする。止めた効果は一覧に
  // 残し、足した量を 0 にする（付いたが効いていないことが表示で分かるように）。常時の効果（スキルの passive）も同じ
  const locks = active.flatMap((p) => statLockOf(p.effect) ?? []);
  if (locks.length > 0) {
    buffs = applyStatLocks(buffs, locks);
    const locked = new Set<string>(locks.map((l) => l.stat));
    timedEffects = timedEffects.map((e) => (e.lock !== true && locked.has(e.stat) ? { ...e, appliedAmount: 0 } : e));
    passiveEffects = passiveEffects.map((e) => (locked.has(e.stat) ? { ...e, appliedAmount: 0 } : e));
  }
  // 状態だけの stat の小片は timedEffects には入れない（表示は履歴の値の小片から作る）。buffs.hitRate・minEffectiveRange・
  // maxEffectiveRange だけを足す
  for (const p of activeStates) apply(p);
  return { buffs, passiveEffects, buildEffects: base.buildEffects, timedEffects };
}

/**
 * 小片の列から、昇順に増えていくフレームを渡すと、そのフレームに効いている小片（start ≤ frame < end）を並びの順で返す関数を作る。
 * 始まりの順に入れて終わったものを外す（小片が多い確率の状態で、区間 × 小片の二重の走査にしない。plan/design-tove-base.md 6 節）。
 * 前の呼び出しから変わらなければ同じ配列を返す。フレームは前の呼び出し以上であること（buildSegments の区間の頭）
 */
function activePieceSweep(pieces: readonly SegmentPiece[]): (frame: number) => readonly SegmentPiece[] {
  const byStart = pieces.map((_, i) => i).sort((a, b) => pieces[a]!.start - pieces[b]!.start || a - b);
  let next = 0;
  let active: number[] = [];
  let current: readonly SegmentPiece[] = [];
  return (frame) => {
    const first = next;
    while (next < byStart.length && pieces[byStart[next]!]!.start <= frame) next += 1;
    const added = next > first;
    if (!added && active.every((i) => pieces[i]!.end > frame)) return current;
    for (let k = first; k < next; k++) active.push(byStart[k]!);
    active = active.filter((i) => pieces[i]!.end > frame);
    if (added) active.sort((a, b) => a - b);
    current = active.map((i) => pieces[i]!);
    return current;
  };
}

/** 順位の材料（sim/effects/ranking.ts）。常時パッシブは resolvePassiveStates の結果 */
export function rankSlotsOf(slots: readonly TimelineSlot[], passive: readonly (SlotBuffState | null)[]): RankSlot[] {
  return slots.map((slot, i) =>
    slot === null
      ? null
      : {
          casterBaseAttack: slot.casterBaseAttack,
          casterMaxHp: slot.casterMaxHp,
          weaponType: slot.character.weaponType,
          element: slot.character.element,
          passive: passive[i]?.buffs ?? ZERO_BUFFS,
        },
  );
}

/**
 * 区間の枠 slotIndex の「同じバフ状態」をまとめるための鍵（fullBurst + その枠の BuffTotals・効いている効果。条件が自動の枠は着地点も）。
 * 空枠は null。枠ごとに作るので、ある枠のバフが変わっても他の枠の区間はまとまったままになる。グループ化にしか使わない
 * （計算には丸める前の buffs を使う）。総ダメージだけの計算は読まないので、区間を作るときには作らない
 */
export function slotKeyOf(timeline: BuffTimeline, segment: TimelineSegment, slotIndex: number): string | null {
  const state = segment.slots[slotIndex];
  if (state === undefined || state === null) return null;
  return keyOf(segment.fullBurst, state, timeline.autoSlots?.[slotIndex] === true ? segment.landing : undefined);
}

/**
 * 枠 slotIndex について、バフ状態が同じ区間をまとめる（出現順）。画面の形（sim/teamResult.ts）の通常攻撃の内訳はこの単位。
 * 空枠なら空配列。持続バフがなければ「通常区間 / フルバースト区間」の 2 つに退化する。
 */
export function groupTimeline(timeline: BuffTimeline, slotIndex: number): TimelineGroup[] {
  const groups: TimelineGroup[] = [];
  const byKey = new Map<string, TimelineGroup>();
  for (const segment of timeline.segments) {
    const state = segment.slots[slotIndex];
    const key = slotKeyOf(timeline, segment, slotIndex);
    if (key === null || state === undefined || state === null) continue;
    const found = byKey.get(key);
    if (found !== undefined) {
      found.seconds += segment.seconds;
      found.segments.push(segment);
      continue;
    }
    const group: TimelineGroup = {
      key,
      fullBurst: segment.fullBurst,
      state,
      seconds: segment.seconds,
      segments: [segment],
    };
    if (segment.landing !== undefined) group.landing = segment.landing;
    byKey.set(key, group);
    groups.push(group);
  }
  return groups;
}

/** 区間の組み立てに渡す着地点（sim/frame/landing.ts の LandingPlan の一部） */
export type TimelineLandings = {
  spans: readonly { start: number; end: number; landing: string | null }[];
  /** 枠ごと: 条件が自動か（鍵に着地点を入れる枠） */
  autoSlots: readonly boolean[];
};

/** 連続する区間をひとつなぎにする（表示用）。他の枠のバフ切り替えで割れた境界を畳む */
export function mergeAdjacentRanges(ranges: readonly FrameRange[]): FrameRange[] {
  const merged: FrameRange[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.end === r.start) {
      last.end = r.end;
      continue;
    }
    merged.push({ start: r.start, end: r.end });
  }
  return merged;
}

/** フレーム frame を含む区間の添字。範囲外なら -1 */
export function segmentIndexAt(timeline: BuffTimeline, frame: number): number {
  // 区間は始まりの順で重ならないので、始まりが frame 以下の最後の区間を二分探索で引き、frame を含むかを見る
  const { segments } = timeline;
  let lo = 0;
  let hi = segments.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (segments[mid]!.start <= frame) lo = mid + 1;
    else hi = mid;
  }
  const index = lo - 1;
  return index >= 0 && frame < segments[index]!.end ? index : -1;
}
