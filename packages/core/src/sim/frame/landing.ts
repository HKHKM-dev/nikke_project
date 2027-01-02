// 条件が「自動」の枠の、着地点ごとの条件（コア命中率・距離ボーナス・弾丸命中率。plan/design-stage18.md 12.3 節）。
// 着地点は敵の出来事（的のジャンプ）だけで決まり、射撃やバフには依らないので、1 パス目の前に決まる。
//
// - 距離ボーナス: 着地点の距離の範囲が、キャラの bonusRange に丸ごと入るか（C-0026・C-0031・C-0044）。
// - コア命中率: 的の表の値 p（着地点の id → 帯 → all の順で引く）に、命中率▲ N で min(1, p ÷ (1 − N)²)。N ≥ 1 なら 1
//   （C-0036・C-0037）。銃口 1 つの SMG の近（近 A・近 B）だけは、外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする（指数・和。C-1109。
//   仮説。plan/design-smg-near-core.md 3 節）。計画（planLandings）は枠の常時の BuffTotals.hitRate（育成の効果層・常時パッシブ）で出し、
//   持続の▲（フルバーストの頭などで配られるもの。C-0170）が効いている区間は、使う時点で区間の N で出し直す（landingPartsWith）。
// - 弾丸命中率: 的の表の値。通常攻撃のダメージと 1 パス目のゲージに掛ける（手入力の condition.hitRate と同じ扱い）。
//   AR・SMG・MG は命中率▲ N で外れの割合を (1 − p) ^ (1 ÷ (1 − N)²) にする（C-0192・C-0519。確かめたのは SMG の遠と中遠 B・C だけ。plan/design-hit-rate-up-bullet-h2.md）。
//   SG は近（近 A・近 B）だけ同じ式にし（C-0631）、中近・中遠・遠は表の値のまま（C-0527）。
//   コア命中率と同じく、計画は常時の N で出し、持続の▲の区間は landingPartsWith で出し直す（1 パス目のゲージは計画の値のまま）。
// - 命中率▼（N < 0）: 的の▼の表（TargetProfile.hitRateDown。MG・N = −20%・−40%・−60%。plan/design-maids.md 8 節）にある
//   N だけ、コア命中率を「着地点の最初の段の値 × N の倍率」に、弾丸命中率を表の行の値にする。最初の段の値を持たない行（SMG・AR の
//   N = −100%。C-0036 の式 p ÷ (1 − N)²。V-0870）は、的の表の値 p × N の倍率にする。表に無い N・武器種は変えない。
//   MG（最初の段の値と弾丸命中率の行）は、▲と同時に効く区間も▼の側の和で表を引く（▲は効かない。C-1828。和が 0 以上は C-1829（仮説。
//   測ったのは和 +0.28% だけ）。10 節）。倍率だけの行（SMG・AR）は、▲と同時の区間では使わない（和の N で▲の式。未測定）。
// - 表が null（未測定）の項目・的の表の無い敵・並びより後の区間は、手入力の値（slot.condition）を使い、注記を出す。
// - 配分（中遠の 3 か所）の区間は、着地点ごとの 1 トリガーの値を重みで足す（Σ w_k × T_k）。
import { type EnemyInput, type TriggerDamageInput, type TriggerDamage, computeTriggerDamage } from '../damage.ts';
import {
  type HitRateN,
  type RangeUp,
  NO_RANGE_UP,
  hitRateNOf,
  ZERO_HIT_RATE,
  hasRangeUp,
  rangeUpOf,
} from '../effects/buffs.ts';
import { SKILL_SLOTS } from '../../skills/types.ts';
import type { SlotBuffState } from '../effects/timeline.ts';
import type { SlotCondition, TeamSlotInput, ObservedCoreHitRate } from '../../team.ts';
import type { LandingBand, TargetProfile, LandingPoint, CharacterData, SkillSlot, TargetRateRow } from '../../types.ts';
import { gameSecondsToFrame, framesToGameSeconds, endSecondsToFrame } from '../../time.ts';
import {
  type CoreHitRateUpForm,
  type HitRateDownAt,
  hitRateDownAt,
  targetRateOf,
  coreHitRateAt,
  coreHitRateUpFormOf,
  hitRateUpRaisesBulletHitRate,
  bulletHitRateAt,
  rateAtLanding,
  downValueAt,
  rateRowOf,
} from './landingRates.ts';
export type { ConditionMode } from '../../inputTypes.ts';

/**
 * 着地点の区間 1 つ（フレーム。[start, end)）。landing は着地点か配分の id、null は着地点が未測定。
 * band は距離帯（配分は構成する着地点の帯がそろっていればその帯。表示用）
 */
export type LandingFrameSpan = { start: number; end: number; landing: string | null; band: LandingBand | null };

/** 着地点か配分の id の距離帯。配分の着地点の帯がそろわない・無い id は null */
export function landingBandOf(
  profile: Pick<TargetProfile, 'landings' | 'mixes'>,
  id: string | null,
): LandingBand | null {
  if (id === null) return null;
  const ids = profile.mixes[id]?.map(([landing]) => landing) ?? [id];
  const bands = new Set(ids.map((x) => profile.landings.find((l) => l.id === x)?.band ?? null));
  return bands.size === 1 ? ([...bands][0] ?? null) : null;
}

/**
 * 着地点 1 か所ぶんの条件と重み。手入力の枠・未測定の区間は landing が null で重み 1。
 * measuredHitRate は弾丸命中率を的の表から取ったか（省略 false。SG のゲージの割合を決める。plan/design-sg-hit-rate.md 3 節）。
 * tableCoreHitRate は的の表のコア命中率（命中率▲を掛ける前。表が null・手入力は省略）。区間の N で出し直すのに使う。
 * tableBulletHitRate は的の表の弾丸命中率（命中率▲を掛ける前。▲を効かせる武器種で、表から取ったときだけ）。
 * hitRateDown はその着地点の命中率▼の値（的の▼の表にその武器種の行があるときだけ）
 */
export type LandingPart = {
  landing: LandingPoint | null;
  weight: number;
  condition: SlotCondition;
  measuredHitRate?: boolean;
  tableCoreHitRate?: number;
  /** tableCoreHitRate に命中率▲が効く形（coreHitRateUpFormOf。tableCoreHitRate のある部分だけ） */
  coreHitRateUp?: CoreHitRateUpForm;
  tableBulletHitRate?: number;
  hitRateDown?: HitRateDownAt;
  /** 撃ち始めの外れ（TargetProfile.startMissRatios に武器種の行があり、弾丸命中率を的の表から取ったときだけ。startShotHitRates） */
  startMiss?: StartMiss;
};

/**
 * 的の表の弾丸命中率が何発の完全なクリップの率か（C-0543 の表は完全な 1 クリップ（300 発）の率。`0428-13`）。撃ち始めの外れの量
 * （startShotHitRates）に使う
 */
export const START_MISS_CLIP_SHOTS = 300;

/** 撃ち始めの外れ。base は的の表の弾丸命中率（命中率▲▼を掛ける前）、ratios は撃ち始めの i 発目の外れの割合の形（C-0780） */
export type StartMiss = { readonly base: number; readonly ratios: readonly number[] };

/** 着地点の計画（自動の枠が 1 つも無い、または的の表の無い敵では作らない） */
export type LandingPlan = {
  /** [0, frames) を隙間なく覆う */
  spans: LandingFrameSpan[];
  /** 枠ごと: 条件が自動で、的の表がある */
  autoSlots: boolean[];
  /** 枠ごと: 着地点の id（null = 未測定）→ 条件の配分。自動でない枠は null */
  parts: (ReadonlyMap<string | null, readonly LandingPart[]> | null)[];
  /** 枠ごと: 掛けた常時の命中率の和 N（自動でない枠は 0） */
  hitRate: HitRateN[];
  /** 操作の枠（C-1808: 使用武器の変更の発に、AI の枠の行のある表を引くのに使う）。null は全員 AI */
  controlledSlot: number | null;
};

/** 自動で使った条件の平均（発数で重みを付けた）。画面の条件欄と CLI の表示用 */
export type AutoConditionSummary = {
  /** 射撃の数（1 パス目の射撃の列） */
  shots: number;
  /** コア命中率 P(コア｜命中) の発数平均 */
  coreHitRate: number;
  /** 距離ボーナスが乗った発の割合 */
  distanceBonus: number;
  /** 弾丸命中率の発数平均 */
  hitRate: number;
  /** 掛けた命中率▲ N（常時 + 持続。発数で重みを付けた平均） */
  hitRateUp: number;
  /** 持続の命中率▲が効いている区間で撃った発があったか */
  timedHitRateUp: boolean;
};

/** 枠の条件が自動か（省略は手入力）。的の表が無い敵では、自動でも手入力の値を使う（注記を出す） */
export function isAutoCondition(slot: Pick<TeamSlotInput, 'conditionMode'>): boolean {
  return slot.conditionMode === 'auto';
}

function sameRangeUp(a: RangeUp, b: RangeUp): boolean {
  return a.min === b.min && a.max === b.max;
}

/**
 * 着地点の距離の範囲が bonusRange に丸ごと入るか（RL のように bonusRange が無ければ false）。
 * 着地点に代表の距離があり、適正射程距離の▲（range）があれば、▲のある端だけを代表の距離で比べ、▲の無い端はいまと同じく範囲で比べる。
 * 下端は 下端 × (1 − min) に縮め（C-1043。式は R1 の仮説 C-1033。plan/design-agent-bunny.md 2.1 節）、
 * 上端は 上端 × (1 + max) に広げる（plan/design-leona.md 2.1 節の M1）
 */
export function distanceBonusAt(
  character: Pick<CharacterData, 'bonusRange'>,
  landing: LandingPoint,
  range: RangeUp = NO_RANGE_UP,
): boolean {
  const bonus = character.bonusRange;
  if (bonus === null) return false;
  const distance = landing.distance;
  const lower =
    range.min > 0 && distance !== undefined
      ? bonus.min * (1 - Math.min(1, range.min)) <= distance
      : bonus.min <= landing.range[0];
  const upper =
    range.max > 0 && distance !== undefined ? distance <= bonus.max * (1 + range.max) : landing.range[1] <= bonus.max;
  return lower && upper;
}

/** 着地点 1 か所での自動の条件。表が null の項目は手入力の値。hitRate は掛ける命中率の和（coreHitRateAt） */
export function autoConditionAt(
  profile: TargetProfile,
  landing: LandingPoint,
  character: CharacterData,
  hitRate: HitRateN,
  manual: SlotCondition,
  down: HitRateDownAt | undefined = hitRateDownAt(profile, character, landing),
): SlotCondition {
  const core = targetRateOf(profile.coreHitRate, character, landing);
  const bullet = targetRateOf(profile.bulletHitRate, character, landing);
  // V-0119: 1 発のヒット数は表にある弾の種類だけ（無ければ 1 発 1 ヒット）。手入力の条件には無い
  const hits = profile.hitsPerShot === undefined ? null : targetRateOf(profile.hitsPerShot, character, landing);
  return {
    coreHitRate:
      core === null
        ? manual.coreHitRate
        : coreHitRateAt(core, hitRate, down, coreHitRateUpFormOf(profile, character, landing)),
    distanceBonus: distanceBonusAt(character, landing),
    hitRate:
      bullet === null
        ? (manual.hitRate ?? 1)
        : hitRateUpRaisesBulletHitRate(character, landing)
          ? bulletHitRateAt(bullet, hitRate, down)
          : bullet,
    ...(hits === null || hits === 1 ? {} : { hitsPerShot: hits }),
  };
}

/** 着地点か配分の id を、着地点と重みの列にする。無い id は RangeError */
export function landingMix(profile: TargetProfile, id: string): { landing: LandingPoint; weight: number }[] {
  const mix = profile.mixes[id];
  const find = (landingId: string): LandingPoint => {
    const landing = profile.landings.find((l) => l.id === landingId);
    if (landing === undefined) throw new RangeError(`unknown landing ${landingId} in ${profile.id}`);
    return landing;
  };
  if (mix === undefined) return [{ landing: find(id), weight: 1 }];
  return mix.map(([landingId, weight]) => ({ landing: find(landingId), weight }));
}

/** 秒 → フレーム（sim/frame/events.ts の狙えない窓と同じ四捨五入） */
function frameOf(seconds: number): number {
  return gameSecondsToFrame(seconds);
}

/**
 * 敵の着地点の区間（秒）をフレームにし、[0, frames) を隙間なく覆う列にする。着地点の区間が無ければ、全体を初期位置にする。
 * 区間の外（着地点の列が戦闘時間より短いなど）は null（未測定）
 */
export function landingFrameSpans(enemy: EnemyInput, frames: number): LandingFrameSpan[] {
  const target = enemy.target;
  if (target === undefined || frames <= 0) return [];
  const source = enemy.landings ?? [{ start: 0, end: framesToGameSeconds(frames), landing: target.initialLanding }];
  const spans: LandingFrameSpan[] = [];
  let at = 0;
  const push = (end: number, landing: string | null): void => {
    const last = spans[spans.length - 1];
    if (last !== undefined && last.landing === landing) last.end = end;
    else spans.push({ start: at, end, landing, band: landingBandOf(target, landing) });
    at = end;
  };
  for (const s of [...source].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, Math.min(frames, frameOf(s.start)));
    const end = endSecondsToFrame(s.end, frames);
    if (start > at) push(start, null);
    if (end > start) push(end, s.landing);
  }
  if (at < frames) push(frames, null);
  return spans;
}

/**
 * 自動の枠の着地点の計画。自動の枠が無い、または的の表が無ければ null（手入力と同じ計算になる）。
 * passive は枠ごとの常時の状態（resolvePassiveStates の結果。命中率の和 N を取る）
 */
export function planLandings(
  slots: readonly (TeamSlotInput | null)[],
  enemy: EnemyInput,
  frames: number,
  passive: readonly (SlotBuffState | null)[],
  controlledSlot: number | null = null,
): LandingPlan | null {
  const profile = enemy.target;
  if (profile === undefined) return null;
  const autoSlots = slots.map((slot) => slot !== null && isAutoCondition(slot));
  if (!autoSlots.some(Boolean)) return null;
  const spans = landingFrameSpans(enemy, frames);
  const ids = [...new Set(spans.map((s) => s.landing))];
  const hitRate = slots.map((_, i) => {
    const buffs = passive[i]?.buffs;
    return autoSlots[i] && buffs !== undefined ? hitRateNOf(buffs) : ZERO_HIT_RATE;
  });
  const parts = slots.map((slot, i) => {
    if (slot === null || !autoSlots[i]) return null;
    const startMiss = profile.startMissRatios?.[slot.character.weaponType];
    const map = new Map<string | null, LandingPart[]>();
    for (const id of ids) {
      map.set(
        id,
        id === null
          ? [{ landing: null, weight: 1, condition: slot.condition }]
          : landingMix(profile, id).map(({ landing, weight }) => {
              const table = targetRateOf(profile.coreHitRate, slot.character, landing);
              const bullet = targetRateOf(profile.bulletHitRate, slot.character, landing);
              const down = hitRateDownAt(profile, slot.character, landing);
              return {
                landing,
                weight,
                condition: autoConditionAt(profile, landing, slot.character, hitRate[i]!, slot.condition, down),
                measuredHitRate: bullet !== null,
                ...(table === null
                  ? {}
                  : {
                      tableCoreHitRate: table,
                      coreHitRateUp: coreHitRateUpFormOf(profile, slot.character, landing),
                    }),
                ...(bullet === null || !hitRateUpRaisesBulletHitRate(slot.character, landing)
                  ? {}
                  : { tableBulletHitRate: bullet }),
                ...(down === undefined ? {} : { hitRateDown: down }),
                ...(startMiss === undefined || bullet === null
                  ? {}
                  : { startMiss: { base: bullet, ratios: startMiss } }),
              };
            }),
      );
    }
    return map;
  });
  return { spans, autoSlots, parts, hitRate, controlledSlot };
}

const MANUAL_PART_CACHE = new WeakMap<SlotCondition, readonly LandingPart[]>();

/** 枠 slotIndex の、着地点 landing での条件の配分。計画が無い・自動でない枠は手入力の値 1 つ */
export function landingPartsOf(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition'>,
  slotIndex: number,
  landing: string | null | undefined,
): readonly LandingPart[] {
  const found = plan?.parts[slotIndex]?.get(landing ?? null);
  if (found !== undefined) return found;
  let manual = MANUAL_PART_CACHE.get(slot.condition);
  if (manual === undefined) {
    manual = [{ landing: null, weight: 1, condition: slot.condition }];
    MANUAL_PART_CACHE.set(slot.condition, manual);
  }
  return manual;
}

const PARTS_WITH_CACHE = new WeakMap<LandingPlan, Map<string, readonly LandingPart[]>>();

/** 命中率の和が同じか（▲の側も見る。▼の表を使うかが変わる。ペレットの数の固定も見る） */
function sameHitRate(a: HitRateN, b: HitRateN): boolean {
  return a.n === b.n && a.up === b.up && a.singlePellet === b.singlePellet;
}

/**
 * C-0170: landingPartsOf の条件のコア命中率を、命中率の和 hitRate（常時 + その区間の持続の▲▼。区間の状態の hitRateNOf）で
 * 出し直す。C-0192: ▲を効かせる武器種は弾丸命中率も出し直す。▼の表に値があればその値（plan/design-maids.md 8・10 節。coreHitRateAt）。
 * C-1074: ペレットの数を 1 個に固定した発は、弾丸命中率が的の表の値の区間なら、どの帯でも外れない（弾丸命中率 1）。
 * 計画の常時の和と同じなら計画の配分をそのまま返す。
 * 適正射程距離の▲（range。区間の状態の minEffectiveRange・maxEffectiveRange）が
 * あれば、着地点のある配分の距離ボーナスを▲で動かした適正射程距離で出し直す（distanceBonusAt。plan/design-agent-bunny.md 2.1 節・
 * plan/design-leona.md 2.1 節）。無ければ距離ボーナスは変えない
 */
export function landingPartsWith(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  landing: string | null | undefined,
  hitRate: HitRateN,
  range: RangeUp = NO_RANGE_UP,
): readonly LandingPart[] {
  const parts = landingPartsOf(plan, slot, slotIndex, landing);
  if (plan === null || !plan.autoSlots[slotIndex]) return parts;
  const rehit =
    !sameHitRate(hitRate, plan.hitRate[slotIndex] ?? ZERO_HIT_RATE) &&
    parts.some(
      (p) =>
        p.tableCoreHitRate !== undefined ||
        p.tableBulletHitRate !== undefined ||
        (hitRate.singlePellet === true && p.measuredHitRate === true),
    );
  const redistance = hasRangeUp(range) && slot.character.bonusRange !== null && parts.some((p) => p.landing !== null);
  if (!rehit && !redistance) return parts;
  let cache = PARTS_WITH_CACHE.get(plan);
  if (cache === undefined) {
    cache = new Map();
    PARTS_WITH_CACHE.set(plan, cache);
  }
  const key = `${slotIndex}|${landing === null || landing === undefined ? '' : `L:${landing}`}|${rehit ? `${hitRate.n}|${hitRate.up}|${hitRate.singlePellet === true ? 1 : 0}` : ''}|${redistance ? `${range.min}/${range.max}` : 0}`;
  let found = cache.get(key);
  if (found === undefined) {
    found = parts.map((p) => {
      const core = rehit && p.tableCoreHitRate !== undefined;
      const bullet = rehit && p.tableBulletHitRate !== undefined;
      const single = rehit && hitRate.singlePellet === true && p.measuredHitRate === true;
      const distance = redistance && p.landing !== null;
      if (!core && !bullet && !single && !distance) return p;
      return {
        ...p,
        condition: {
          ...p.condition,
          ...(core
            ? {
                coreHitRate: coreHitRateAt(p.tableCoreHitRate!, hitRate, p.hitRateDown, p.coreHitRateUp),
              }
            : {}),
          ...(bullet ? { hitRate: bulletHitRateAt(p.tableBulletHitRate!, hitRate, p.hitRateDown) } : {}),
          ...(single ? { hitRate: 1 } : {}),
          ...(distance ? { distanceBonus: distanceBonusAt(slot.character, p.landing!, range) } : {}),
        },
      };
    });
    cache.set(key, found);
  }
  return found;
}

/**
 * 条件「適正射程距離内なら」（inEffectiveRange。plan/design-agent-bunny.md 2.2 節）。枠 slotIndex のフレーム
 * frame の着地点が、適正射程距離の▲ range で動かした適正射程距離の中か（距離ボーナスと同じ判定。distanceBonusAt）。配分の着地点で
 * 割れたら重みの和が 0.5 以上の側。計画が無い・自動でない枠と、着地点の無い配分（未測定）は手入力の距離ボーナスの有無
 */
export function inEffectiveRangeAt(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  frame: number,
  range: RangeUp,
): boolean {
  if (plan === null || !plan.autoSlots[slotIndex]) return slot.condition.distanceBonus;
  const landing = spanAt(plan.spans, frame)?.landing ?? null;
  let weight = 0;
  for (const p of landingPartsWith(plan, slot, slotIndex, landing, plan.hitRate[slotIndex] ?? ZERO_HIT_RATE, range))
    if (p.condition.distanceBonus) weight += p.weight;
  return weight >= 0.5;
}

/** 使用武器の変更の行の鍵のうち、操作でない枠だけに使う行の印（C-1808） */
const AI_ROW_SUFFIX = ':ai';

/**
 * 即着弾に替えた使用武器の変更（ChangedWeapon.targetRowKey）が効いている区間の
 * 配分（plan/design-skill-stage11.md 2.1 節）。条件のコア命中率を、的の表の coreHitRate.weaponChanges の行（着地点の id
 * → 帯 → all）に替える。行が無い・null、着地点の無い
 * 配分（手入力）はそのまま。命中率▲は掛けない（使い手のいる変更の行は 1 で、▲の効き方を確かめていない）。
 * 弾丸命中率も、bulletHitRate.weaponChanges に行があればそれに替える（チャージ武器に替えた
 * SMG の発。基礎の武器種の帯の値を使わない。plan/design-nayuta.md 2.6 節）。操作でない枠（controlled が false）は、AI の枠の行
 * （鍵に AI_ROW_SUFFIX を付けたもの）があればそちらを引く（C-1808）
 */
export function weaponChangeParts(
  enemy: EnemyInput,
  parts: readonly LandingPart[],
  rowKey: string | undefined,
  controlled: boolean,
): readonly LandingPart[] {
  if (rowKey === undefined) return parts;
  const coreRows = enemy.target?.coreHitRate.weaponChanges;
  const row = (controlled ? null : coreRows?.[rowKey + AI_ROW_SUFFIX]) ?? coreRows?.[rowKey] ?? null;
  const bulletRow = enemy.target?.bulletHitRate.weaponChanges?.[rowKey] ?? null;
  if (row === null && bulletRow === null) return parts;
  return parts.map((p) => {
    if (p.landing === null) return p;
    const core = row === null ? undefined : rateAtLanding(row, p.landing);
    const bullet = bulletRow === null ? undefined : rateAtLanding(bulletRow, p.landing);
    if (core === undefined && bullet === undefined) return p;
    return {
      ...p,
      condition: {
        ...p.condition,
        ...(core === undefined ? {} : { coreHitRate: core }),
        ...(bullet === undefined ? {} : { hitRate: bullet }),
      },
    };
  });
}

/**
 * AI の枠（操作していない枠）の、フルバーストの窓の中のコア命中率（TargetProfile.aiFullBurstCoreHitRate）。的の表のコア命中率に対する
 * 比を掛けるので、命中率▲▼は表の値と同じ割合で残る。行の無い武器種・着地点と、手入力・未測定の部分はそのまま（C-1781。仮説）。
 * shortcut: 通常攻撃のダメージにだけ効き、1 パス目のコアの命中の回数（コアヒットのきっかけ）と autoConditionSummary の平均は表の値のまま。
 * 使い手のいる録画で差が見えたら 1 パス目にも渡す
 */
export function aiFullBurstCoreParts(
  enemy: EnemyInput,
  parts: readonly LandingPart[],
  character: CharacterData,
): readonly LandingPart[] {
  const table = enemy.target?.aiFullBurstCoreHitRate;
  if (table === undefined) return parts;
  return parts.map((p) => {
    const rate = p.landing === null ? null : targetRateOf(table, character, p.landing);
    if (rate === null || !p.tableCoreHitRate) return p;
    return { ...p, condition: { ...p.condition, coreHitRate: (p.condition.coreHitRate * rate) / p.tableCoreHitRate } };
  });
}

/**
 * 録画で読んだコア命中率（TeamSlotInput.observedCoreHitRates。plan/design-observed-core-rates.md 3 節）で、配分の部分のうち着地点の距離帯と
 * フルバーストの有無が合う部分のコア命中率を置き換える。着地点の無い部分（手入力・未測定）と、合う組の無い部分はそのまま。
 * 命中率▲▼は掛けない（録画の割合はそれを含んだ結果）
 */
export function observedCoreParts(
  parts: readonly LandingPart[],
  rates: readonly ObservedCoreHitRate[] | undefined,
  fullBurst: boolean,
): readonly LandingPart[] {
  if (rates === undefined || rates.length === 0) return parts;
  return parts.map((p) => {
    const found =
      p.landing === null ? undefined : rates.find((r) => r.band === p.landing!.band && r.fullBurst === fullBurst);
    return found === undefined ? p : { ...p, condition: { ...p.condition, coreHitRate: found.rate } };
  });
}

/**
 * 配分の 1 発のコアの命中の期待値
 * （Σ w × 弾丸命中率 × コア命中率。plan/design-ludmilla-wo.md 2.2 節）。敵のコアの有無は見ない（1 パス目が掛ける）
 */
export function mixedCoreHits(parts: readonly LandingPart[]): number {
  return parts.reduce((sum, p) => sum + p.weight * (p.condition.hitRate ?? 1) * p.condition.coreHitRate, 0);
}

/**
 * 着地点 1 か所の、撃ち始めの i 発目（0 始まり。マガジンの中の発の数）の弾丸命中率の列（plan/design-mg-start-misses.md 3 節）。最後の要素は
 * 形より後の発の値（外れない。1）。外れの量は、表の値の外れの数 (1 − base) × START_MISS_CLIP_SHOTS を撃ち始め 1 回に形 ratios で配る
 * （同 2 節の案 5B）。的の▼の表の値を使うときは undefined（▼の表は撃ち始めの外れを含む。案 4A）。命中率▲は、発ごとの率に
 * 弾丸命中率と同じ式（bulletHitRateAt。C-0192）を当てる。撃ち始めの外れの無い部分は undefined
 */
function partShotHitRates(part: LandingPart, hitRate: HitRateN): number[] | undefined {
  const miss = part.startMiss;
  if (miss === undefined) return undefined;
  if (downValueAt(part.hitRateDown?.bullet, hitRate) !== undefined) return undefined;
  const sum = miss.ratios.reduce((a, r) => a + r, 0);
  const misses = (1 - miss.base) * START_MISS_CLIP_SHOTS;
  const raises = part.tableBulletHitRate !== undefined;
  return [...miss.ratios.map((r) => Math.max(0, 1 - (misses * r) / sum)), 1].map((h) =>
    raises ? bulletHitRateAt(h, hitRate, part.hitRateDown) : h,
  );
}

/** 撃ち始めの k 発目（0 始まり）の弾丸命中率（startShotHitRates の列。列より後の発は最後の要素） */
export function shotHitRateAt(rates: readonly number[], k: number): number {
  return rates[Math.min(k, rates.length - 1)]!;
}

/**
 * 配分の、撃ち始めの i 発目の弾丸命中率の列（Σ w × 部分の率。撃ち始めの外れの無い部分は条件の弾丸命中率）。どの部分にも撃ち始めの外れが
 * 無ければ undefined。命中率の和 hitRate は、配分の条件を出した和（計画の常時の和か、持続の▲▼を足した和）
 */
export function startShotHitRates(parts: readonly LandingPart[], hitRate: HitRateN): readonly number[] | undefined {
  const rows = parts.map((p) => partShotHitRates(p, hitRate));
  if (rows.every((r) => r === undefined)) return undefined;
  const length = Math.max(...rows.map((r) => r?.length ?? 0));
  return Array.from({ length }, (_, k) =>
    parts.reduce((sum, p, j) => {
      const row = rows[j];
      return sum + p.weight * (row === undefined ? (p.condition.hitRate ?? 1) : shotHitRateAt(row, k));
    }, 0),
  );
}

/** 配分の弾丸命中率（Σ w × 弾丸命中率）。1 パス目のゲージに使う */
export function mixedHitRate(parts: readonly LandingPart[]): number {
  if (parts.length === 1) return parts[0]!.condition.hitRate ?? 1;
  return parts.reduce((sum, p) => sum + p.weight * (p.condition.hitRate ?? 1), 0);
}

/**
 * 枠ごとの弾丸命中率の区間（1 パス目のゲージ・命中の期待値用）。自動でない枠は null（TimelineSlot.hitRate の定数のまま）。
 * 値は計画の値（常時の命中率▲だけ）。持続の▲の効いているフレームは、1 パス目が hitRateSpanWith で出し直す
 * （plan/design-sustained-hit-rate-gauge.md）
 */
export function hitRateSpansOf(plan: LandingPlan | null, slotCount: number): (LandingHitRateSpan[] | null)[] {
  return Array.from({ length: slotCount }, (_, i) => {
    const parts = plan?.parts[i];
    if (plan === null || parts === null || parts === undefined) return null;
    const hitRate = plan.hitRate[i] ?? ZERO_HIT_RATE;
    return plan.spans.map((s) => {
      const landingParts = parts.get(s.landing)!;
      const shotHits = startShotHitRates(landingParts, hitRate);
      return {
        start: s.start,
        end: s.end,
        landing: s.landing,
        hitRate: mixedHitRate(landingParts),
        coreHits: mixedCoreHits(landingParts),
        measured: landingParts.every((p) => p.measuredHitRate === true),
        ...(shotHits === undefined ? {} : { shotHits }),
      };
    });
  });
}

/**
 * measured: 区間の弾丸命中率を的の表から取ったか（配分は全部の着地点で）。SG のゲージの割合を決める。
 * coreHits: 1 発のコアの命中の期待値（mixedCoreHits。coreHit の回数トリガーに使う）。
 * landing: 区間の着地点（hitRateSpanWith で出し直すときの鍵。省略は着地点なし）。
 * shotHits: 撃ち始めの i 発目の弾丸命中率の列（startShotHitRates。撃ち始めの外れの無い区間は省略）
 */
export type LandingHitRateSpan = SpanHitRates & {
  start: number;
  end: number;
  landing?: string | null;
  measured: boolean;
};

/** 区間の弾丸命中率と 1 発のコアの命中の期待値と、撃ち始めの i 発目の弾丸命中率の列（1 パス目が読む） */
export type SpanHitRates = { hitRate: number; coreHits: number; shotHits?: readonly number[] };

/**
 * plan/design-sustained-hit-rate-gauge.md: 区間 span の弾丸命中率とコアの命中の期待値を、計画の常時の和に持続の命中率▲▼の和
 * timed を足した和で出し直す（2 パス目の landingPartsWith と同じ式。C-0170・C-0192）。timed が▲も▼も 0 で
 * ペレットの数の固定も無ければ span の値のまま
 */
export function hitRateSpanWith(
  plan: LandingPlan,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  span: LandingHitRateSpan,
  timed: HitRateN,
): SpanHitRates {
  if (timed.n === 0 && timed.up === 0 && timed.singlePellet !== true) return span;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  const hitRate = { ...timed, n: constant.n + timed.n, up: constant.up + timed.up };
  const parts = landingPartsWith(plan, slot, slotIndex, span.landing ?? null, hitRate);
  const shotHits = startShotHitRates(parts, hitRate);
  return {
    hitRate: mixedHitRate(parts),
    coreHits: mixedCoreHits(parts),
    ...(shotHits === undefined ? {} : { shotHits }),
  };
}

/**
 * 区間 span の使用武器の変更の発（的の表の変更後の武器の行の鍵 rowKey）の弾丸命中率とコアの命中の期待値。hitRateSpanWith の配分を
 * weaponChangeParts で変更後の武器の行に替える（2 パス目の slotTriggerDamage と同じ式。plan/design-k.md 2.5 節）。行の無い変更は undefined
 */
export function weaponChangeHitRateWith(
  plan: LandingPlan,
  enemy: EnemyInput,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  span: LandingHitRateSpan,
  rowKey: string,
  timed: HitRateN,
): { hitRate: number; coreHits: number } | undefined {
  if (
    (enemy.target?.coreHitRate.weaponChanges?.[rowKey] ?? null) === null &&
    (enemy.target?.bulletHitRate.weaponChanges?.[rowKey] ?? null) === null
  )
    return undefined;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  const parts = weaponChangeParts(
    enemy,
    landingPartsWith(plan, slot, slotIndex, span.landing ?? null, {
      ...timed,
      n: constant.n + timed.n,
      up: constant.up + timed.up,
    }),
    rowKey,
    slotIndex === plan.controlledSlot,
  );
  return { hitRate: mixedHitRate(parts), coreHits: mixedCoreHits(parts) };
}

/**
 * 条件の配分で 1 トリガーの値を出す。配分が 1 つならそのまま computeTriggerDamage（手入力と 1 の位まで同じ）、
 * 複数なら Σ w_k × T_k（攻撃力・バフなど条件に依らない項目は同じ値）
 */
export function landingTriggerDamage(
  input: Omit<TriggerDamageInput, 'condition'>,
  parts: readonly LandingPart[],
  fullBurst: boolean,
): TriggerDamage {
  if (parts.length === 1) return computeTriggerDamage({ ...input, condition: { ...parts[0]!.condition, fullBurst } });
  const triggers = parts.map((p) => ({
    weight: p.weight,
    t: computeTriggerDamage({ ...input, condition: { ...p.condition, fullBurst } }),
  }));
  const sum = (f: (t: TriggerDamage) => number): number => triggers.reduce((a, { weight, t }) => a + weight * f(t), 0);
  const first = triggers[0]!.t;
  return {
    ...first,
    boost: {
      core: sum((t) => t.boost.core),
      crit: first.boost.crit,
      distance: sum((t) => t.boost.distance),
      fullBurst: first.boost.fullBurst,
      total: sum((t) => t.boost.total),
    },
    normal: sum((t) => t.normal),
    perShot: sum((t) => t.perShot),
    perShotFullCharge: sum((t) => t.perShotFullCharge),
    fixedShare: sum((t) => t.fixedShare),
    perTrigger: sum((t) => t.perTrigger),
    hitRate: sum((t) => t.hitRate),
  };
}

/**
 * 区間ごとの命中率の和（区間の状態の hitRateNOf）と、適正射程距離の▲（区間の状態の minEffectiveRange・maxEffectiveRange。plan/design-agent-bunny.md 2.1 節）。
 * autoConditionSummary に渡す
 */
export type HitRateNSpan = { start: number; end: number; hitRate: HitRateN; range: RangeUp };

/** 持続バフの区間から、枠 slotIndex の区間ごとの命中率の和を取る */
export function hitRateNSpansOf(
  timeline: { segments: readonly { start: number; end: number; slots: readonly (SlotBuffState | null)[] }[] },
  slotIndex: number,
): HitRateNSpan[] {
  return timeline.segments.map((s) => {
    const buffs = s.slots[slotIndex]?.buffs;
    return {
      start: s.start,
      end: s.end,
      hitRate: buffs === undefined ? ZERO_HIT_RATE : hitRateNOf(buffs),
      range: buffs === undefined ? NO_RANGE_UP : rangeUpOf(buffs),
    };
  });
}

/**
 * 自動で使った条件の平均（1 パス目の射撃の列で発数の重みを付ける）。自動でない枠は null。
 * hitRateSpans（区間ごとの N。省略は計画の常時の N）を渡すと、持続の命中率▲が効いている発のコア命中率をその N で出す。
 * 適正射程距離の▲の効いている発の距離ボーナスは、区間の range で出し直す
 */
export function autoConditionSummary(
  plan: LandingPlan | null,
  slot: Pick<TeamSlotInput, 'condition' | 'character'>,
  slotIndex: number,
  shotFrames: readonly number[],
  hitRateSpans?: readonly HitRateNSpan[],
): AutoConditionSummary | null {
  const parts = plan?.parts[slotIndex];
  if (plan === null || parts === null || parts === undefined) return null;
  const constant = plan.hitRate[slotIndex] ?? ZERO_HIT_RATE;
  let shots = 0;
  let core = 0;
  let distance = 0;
  let hit = 0;
  let upSum = 0;
  let timed = false;
  let k = 0;
  let h = 0;
  /** フレームの区間（命中率の和と適正射程距離の▲）。区間の外は計画の常時の N */
  const timedAt = (frame: number): HitRateNSpan | undefined => {
    if (hitRateSpans === undefined) return undefined;
    while (h < hitRateSpans.length && hitRateSpans[h]!.end <= frame) h += 1;
    const span = hitRateSpans[h];
    return span !== undefined && span.start <= frame ? span : undefined;
  };

  for (const span of plan.spans) {
    while (k < shotFrames.length && shotFrames[k]! < span.start) k += 1;
    // 同じ N（と適正射程距離の▲）が続く発をまとめて足す（持続の▲が無ければ着地点の区間ごとに 1 回で、今までと同じ足し方）
    while (k < shotFrames.length && shotFrames[k]! < span.end) {
      const first = timedAt(shotFrames[k]!);
      const at = first?.hitRate ?? constant;
      const range = first?.range ?? NO_RANGE_UP;
      let n = 0;
      while (k < shotFrames.length && shotFrames[k]! < span.end) {
        const t = timedAt(shotFrames[k]!);
        if (!sameHitRate(t?.hitRate ?? constant, at) || !sameRangeUp(t?.range ?? NO_RANGE_UP, range)) break;
        n += 1;
        k += 1;
      }
      for (const p of landingPartsWith(plan, slot, slotIndex, span.landing, at, range)) {
        core += n * p.weight * p.condition.coreHitRate;
        distance += n * p.weight * (p.condition.distanceBonus && slot.character.bonusRange !== null ? 1 : 0);
        hit += n * p.weight * (p.condition.hitRate ?? 1);
      }
      if (at.n !== constant.n) timed = true;
      upSum += n * at.n;
      shots += n;
    }
  }
  const mean = (v: number) => (shots > 0 ? v / shots : 0);
  return {
    shots,
    coreHitRate: mean(core),
    distanceBonus: mean(distance),
    hitRate: mean(hit),
    hitRateUp: timed ? mean(upSum) : constant.n,
    timedHitRateUp: timed,
  };
}

// ---- 飛ぶ時間（plan/design-anis-star-gauge-timing.md 3・4 節） ----

/** 飛ぶ時間の区間（フレーム）。[start, end) に撃った発・刻みのヒットは、frames 後に着く */
export type FlightFrameSpan = { start: number; end: number; frames: number };

/**
 * 枠の飛ぶ時間。shot は通常攻撃の発、autoAttacks はスキルのスロットごとの周期の自動攻撃、weaponChanges は使用武器の変更の発
 * （鍵は的の表の行の鍵 `<resourceId>:<スロット>`。ChangedWeapon.targetRowKey と同じ。行のある変更の発は shot の代わりにこれを引く）。
 * 無いもの・どこも 0 のものは省く（どこも 0 の変更の行は、無い行と同じく shot を引く）
 */
export type SlotFlight = {
  shot: FlightFrameSpan[] | null;
  autoAttacks: Partial<Record<SkillSlot, FlightFrameSpan[]>>;
  weaponChanges: Readonly<Record<string, FlightFrameSpan[]>>;
};

/** 着地点の区間ごとに、行の値（着地点・配分の id → 帯 → all の順。無ければ 0）を引く。どこも 0 なら null */
function flightSpansOf(
  spans: readonly LandingFrameSpan[],
  row: TargetRateRow | null | undefined,
): FlightFrameSpan[] | null {
  if (row === null || row === undefined) return null;
  const out = spans.map((s) => ({
    start: s.start,
    end: s.end,
    frames:
      (s.landing === null ? undefined : row[s.landing]) ?? (s.band === null ? undefined : row[s.band]) ?? row.all ?? 0,
  }));
  return out.some((s) => s.frames > 0) ? out : null;
}

/**
 * 枠ごとの飛ぶ時間。的の表の flightFrames と着地点の時間割り（landingFrameSpans）で決まり、条件の決め方（自動・手入力）には
 * 依らない（3.3 節）。的の表の無い敵・表の無い枠は null（飛ぶ時間 0。発射・刻みのフレームに着く）
 */
export function slotFlightsOf(
  slots: readonly (Pick<TeamSlotInput, 'character'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (SlotFlight | null)[] {
  const table = enemy.target?.flightFrames;
  if (table === undefined) return slots.map(() => null);
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const shot = table.shots === undefined ? null : flightSpansOf(spans, rateRowOf(table.shots, slot.character));
    const autoAttacks: SlotFlight['autoAttacks'] = {};
    const weaponChanges: Record<string, FlightFrameSpan[]> = {};
    for (const skill of SKILL_SLOTS) {
      const key = `${slot.character.resourceId}:${skill}`;
      const s = flightSpansOf(spans, table.autoAttacks?.[key]);
      if (s !== null) autoAttacks[skill] = s;
      const w = flightSpansOf(spans, table.weaponChanges?.[key]);
      if (w !== null) weaponChanges[key] = w;
    }
    return shot === null && Object.keys(autoAttacks).length === 0 && Object.keys(weaponChanges).length === 0
      ? null
      : { shot, autoAttacks, weaponChanges };
  });
}

/**
 * スロットのコアに当たりうるヒットが発射体の付着だけで、敵に的の表が無いか。付着は通常攻撃と同じ照準の先に付くので、
 * コアに当たる割合に枠のコア命中率を使う（コアに当たることは C-1884、割合は仮説の C-1883）
 */
export function stickCoreFromCondition(
  slot: Pick<TeamSlotInput, 'skills'>,
  skill: SkillSlot,
  enemy: EnemyInput,
): boolean {
  if (enemy.target !== undefined) return false;
  const effects = slot.skills?.definition?.skills[skill].effects ?? [];
  const core = effects.filter((e) => 'core' in e && e.core === true);
  return core.length > 0 && core.every((e) => 'projectileStick' in e && e.projectileStick === true);
}

/**
 * 枠ごと・スキルのスロットごとの、周期の自動攻撃と発射体の付着のヒットのコアに当たる割合の区間
 * （plan/design-anis-star-core-path.md 3.2 節）。的の表の coreHitRate.autoAttacks と着地点の時間割りで決まる（飛ぶ
 * 時間と同じ引き方。値は frames に入れる）。的の表の無い敵の付着は枠のコア命中率。ほかの行の無いスロットは省き、
 * どこにも無ければ null（コアに当たらない）
 */
export function slotAutoAttackCoreRatesOf(
  slots: readonly (Pick<TeamSlotInput, 'character' | 'condition' | 'skills'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (Partial<Record<SkillSlot, FlightFrameSpan[]>> | null)[] {
  const rows = enemy.target?.coreHitRate.autoAttacks;
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const out: Partial<Record<SkillSlot, FlightFrameSpan[]>> = {};
    for (const skill of SKILL_SLOTS) {
      const s = stickCoreFromCondition(slot, skill, enemy)
        ? [{ start: 0, end: frames, frames: slot.condition.coreHitRate }]
        : flightSpansOf(spans, rows?.[`${slot.character.resourceId}:${skill}`]);
      if (s !== null) out[skill] = s;
    }
    return Object.keys(out).length === 0 ? null : out;
  });
}

/**
 * 枠ごとの、通常攻撃に距離ボーナスの付く割合の区間（倍率ダメージの distance の
 * ヒットが読む。値は frames に入れる。plan/design-skill-stage12.md 2.2 節）。
 * 条件が自動の枠は着地点の計画の配分（autoConditionSummary と同じ足し方）、手入力の枠は条件の
 * distanceBonus で、[0, frames) を覆う 1 つの区間。距離ボーナスの範囲の無い武器は 0
 */
export function slotDistanceRatesOf(
  plan: LandingPlan | null,
  slots: readonly (Pick<TeamSlotInput, 'condition' | 'character'> | null)[],
  frames: number,
): (FlightFrameSpan[] | null)[] {
  return slots.map((slot, slotIndex) => {
    if (slot === null || slot.character.bonusRange === null) return null;
    if (plan === null || !plan.autoSlots[slotIndex]) {
      return slot.condition.distanceBonus ? [{ start: 0, end: frames, frames: 1 }] : null;
    }
    return plan.spans.map((span) => ({
      start: span.start,
      end: span.end,
      frames: landingPartsOf(plan, slot, slotIndex, span.landing).reduce(
        (sum, p) => sum + p.weight * (p.condition.distanceBonus ? 1 : 0),
        0,
      ),
    }));
  });
}

/**
 * 枠ごと・スキルのスロットごとの、使用武器変更の最初の発の、発動の印
 * （hexagonFrameOf）から着弾までのフレームの区間（plan/design-eunhwa-tu-burst-shot-timing.md 4 節）。
 * 的の表の weaponChangeFirstHitFrames と着地点の時間割りで決まる（飛ぶ時間と同じ引き方）。
 * 行の無いスロットは省き、どこにも無ければ null（チャージ武器の最初の発の待ち）
 */
export function slotWeaponChangeFirstHitsOf(
  slots: readonly (Pick<TeamSlotInput, 'character'> | null)[],
  enemy: EnemyInput,
  frames: number,
): (Partial<Record<SkillSlot, FlightFrameSpan[]>> | null)[] {
  const rows = enemy.target?.weaponChangeFirstHitFrames;
  if (rows === undefined) return slots.map(() => null);
  const spans = landingFrameSpans(enemy, frames);
  return slots.map((slot) => {
    if (slot === null) return null;
    const out: Partial<Record<SkillSlot, FlightFrameSpan[]>> = {};
    for (const skill of SKILL_SLOTS) {
      const s = flightSpansOf(spans, rows[`${slot.character.resourceId}:${skill}`]);
      if (s !== null) out[skill] = s;
    }
    return Object.keys(out).length === 0 ? null : out;
  });
}

/** フレーム frame に撃った発・刻みのヒットの飛ぶ時間（区間の外・spans なしは 0） */
export function flightFramesAt(spans: readonly FlightFrameSpan[] | null | undefined, frame: number): number {
  return (spans && spanAt(spans, frame)?.frames) ?? 0;
}

/** 始まりの順に並んだ重ならない区間 [start, end) のうち、frame を含むもの（二分探索。無ければ undefined） */
export function spanAt<T extends { start: number; end: number }>(spans: readonly T[], frame: number): T | undefined {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid]!;
    if (frame < s.start) hi = mid - 1;
    else if (frame >= s.end) lo = mid + 1;
    else return s;
  }
  return undefined;
}
