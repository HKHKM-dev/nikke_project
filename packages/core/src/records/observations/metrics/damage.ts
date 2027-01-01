// 指標: 与ダメージと 1 ヒットの値・命中率（plan/design-stage19.md 2.3.1 節）
import { hitFrameOf } from '../../../sim/burst/schedule.ts';
import { PER_SHOT_DAMAGE_CORE, partialChargeTriggerDamage, SKILL_HIT_FULL_BURST_BONUS } from '../../../sim/damage.ts';
import { perShotDamageOf } from '../../../sim/triggerDamage.ts';
import type { SkillHitEvent } from '../../../sim/skillHits.ts';
import type { PartialShot } from '../../../sim/frame/shots.ts';
import {
  decimalHitValue,
  displayedHit,
  hitFactorsOf,
  hitPatternTerms,
  type HitFactors,
  type HitPattern,
} from '../../../sim/hitValue.ts';
import type { SimResult, SimSlotSegment } from '../../../sim/engine.ts';
import type { TeamSlotInput } from '../../../team.ts';
import { applyCritBuffs, effectiveCritRate, pelletsPerShot } from '../../../sim/effects/buffs.ts';
import { oneHitValue, type BurstHitResult } from '../../../sim/effects/burstDamage.ts';
import {
  atShotFrame,
  eachOrOne,
  type Metric,
  type MetricContext,
  nthActivationOf,
  slotIndexOf,
  slotOf,
  withArgs,
} from './context.ts';
import { hitMatches, slotSkillHits } from './skillHits.ts';

export const damageMetrics: Readonly<Record<string, Metric>> = {
  teamTotalDamage: { description: '編成の総ダメージ', args: [], sim: (r) => r.totalDamage },
  slotTotalDamage: {
    description: '枠の総ダメージ',
    args: ['slot'],
    sim: (r, c) => slotOf(r.slots, c).totalDamage,
  },
  rangeDamage: {
    description: 'ゲーム内の fromSec〜toSec 秒のダメージ（slot で枠を絞る）',
    optional: ['slot'],
    args: ['fromSec', 'toSec'],
    sim: (r, c) => {
      const perSecond = c.args.slot === undefined ? r.damagePerSecond.total : slotOf(r.damagePerSecond.slots, c);
      return perSecond.slice(Number(c.args.fromSec), Number(c.args.toSec)).reduce((a, b) => a + b, 0);
    },
  },
  critRateAt: { description: 'そのフレームの区間の、通常攻撃の会心率', args: ['slot', 'frame'], sim: critRateAt },
  hitDamage: {
    description: 'そのフレームの区間の、通常攻撃の 1 ヒットの値（core・crit・distance は true か false）',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'core', 'crit', 'distance'],
    sim: hitDamage,
  },
  hitDamageAtShot: {
    description: '枠の shot 発目を撃ったフレームの hitDamage（shot は並びも書ける）',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'shot', 'core', 'crit', 'distance'],
    sim: hitDamageAtShot,
  },
  hitWithSkillHits: {
    description: 'frame 以後の最初の発の hitDamage と、同じフレームの倍率ダメージの和',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'core', 'crit', 'distance'],
    sim: hitWithSkillHits,
  },
  // 1 発の増分に乗った複数のヒットの和（SG のペレット・1 発に複数のヒットが乗る敵。V-0934）
  hitSumDamage: {
    description:
      '1 発の増分に乗った通常攻撃のヒットの和（bodyHits・bodyCritHits・coreHits・coreCritHits は、その部位と会心の組のヒットの数。各ヒットを四捨五入してから足す）',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'bodyHits', 'bodyCritHits', 'coreHits', 'coreCritHits', 'distance'],
    sim: hitSumDamage,
  },
  // 与えたダメージ量の X% の固定ダメージ（plan/design-emilia.md 2.2 節）: 同じ引数の hitDamage の X% と、その発の 1 ヒットとの和
  // （HUD の 1 つの増分に合わさるとき）
  fixedShareHitDamage: {
    description: '与えたダメージ量の X% の固定ダメージ（hitDamage の X%）',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'core', 'crit', 'distance'],
    sim: (r, c) => hitDamage(r, c) * fixedShareRatio(r, c),
  },
  hitWithFixedShare: {
    description: 'hitDamage と、その X% の固定ダメージの和',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'core', 'crit', 'distance'],
    sim: (r, c) => hitDamage(r, c) * (1 + fixedShareRatio(r, c)),
  },
  // 同じ区間・同じ部位の、会心した 1 ヒットと会心しない 1 ヒットの比（plan/design-target-vocab.md 4.1 節）。
  // 敵に掛かる別枠の乗数（受けるダメージ▲）と攻撃力は比で消え、倍率グループの会心の項（クリティカルダメージ）だけが残る
  critHitRatio: {
    description: '同じ区間・同じ部位の、会心した 1 ヒットと会心しない 1 ヒットの比',
    optional: ['fullBurst', 'source'],
    args: ['slot', 'frame', 'core', 'distance'],
    sim: (r, c) =>
      hitDamage(r, { ...c, args: { ...c.args, crit: true } }) /
      hitDamage(r, { ...c, args: { ...c.args, crit: false } }),
  },
  coreHitRate: {
    description:
      'そのフレームの区間の、通常攻撃のコア命中率（fullBurst を与えれば、その回のフルバーストの始まりからのフレーム）',
    optional: ['fullBurst'],
    args: ['slot', 'frame'],
    sim: coreHitRate,
  },
  bulletHitRate: {
    description: 'そのフレームの区間の、弾丸命中率（fullBurst を与えれば、その回のフルバーストの始まりからのフレーム）',
    optional: ['fullBurst'],
    args: ['slot', 'frame'],
    sim: bulletHitRate,
  },
  coreHitRateDiff: {
    description: 'frame と baseFrame の区間のコア命中率の差',
    args: ['slot', 'frame', 'baseFrame'],
    sim: (r, c) => coreHitRate(r, c) - coreHitRate(r, { ...c, args: { ...c.args, frame: c.args.baseFrame! } }),
  },
  perShotHitDamage: {
    description: 'そのフレームの区間の、射撃ごとの倍率ダメージの 1 回の値',
    optional: ['fullBurst'],
    args: ['slot', 'frame', 'crit'],
    sim: perShotHitDamage,
  },
  // 1 ヒットと、同じ発に畳み込まれた射撃ごとの倍率ダメージの和（HUD の 1 つの増分に合わさるとき。ギルティ：マイティバニーの
  // チェーンエンハンスの追加ダメージ。V-0896）。会心は 1 ヒット（crit）と倍率ダメージ（perShotCrit）で別に決まる
  hitWithPerShot: {
    description:
      'hitDamage と、同じ区間の射撃ごとの倍率ダメージの 1 回の値（会心は perShotCrit）の和（射撃ごとの倍率ダメージのある区間だけ）',
    optional: ['fullBurst'],
    args: ['slot', 'frame', 'core', 'crit', 'distance', 'perShotCrit'],
    sim: (r, c) =>
      hitDamage(r, c) + perShotHitDamage(r, { ...c, args: { ...c.args, crit: c.args.perShotCrit === true } }),
  },
  // 確率のきっかけの射撃ごとの倍率ダメージの回数の期待値（plan/design-chance-dot-damage.md 5.3 節）。区間ごとの発数 × 弾丸命中率 × 確率の和。
  // 録画では、射撃ごとの倍率ダメージの値の増分が出た回数と比べる
  perShotChanceCount: {
    description: '確率のきっかけの射撃ごとの倍率ダメージの回数の期待値',
    args: ['slot'],
    sim: perShotChanceCount,
  },
  burstHitDamage: {
    description: 'バーストの倍率ダメージの n 回目（0 始まり）の 1 発動の値',
    args: ['slot', 'n', 'crit'],
    sim: burstHitDamage,
  },
  burstHitWithSkillHits: {
    description: 'n 回目のバーストの倍率ダメージと、同じフレームの burst スロットの倍率ダメージの和',
    args: ['slot', 'n', 'crit'],
    sim: burstHitWithSkillHits,
  },
  dotHitDamage: {
    description: '持続ダメージの n 回目（0 始まり）の 1 tick の値',
    optional: ['frame', 'fullBurst', 'core', 'skill', 'percent', 'projectile', 'trigger', 'release'],
    args: ['slot', 'n', 'crit'],
    sim: dotHitDamage,
  },
  dotStackTickDamage: {
    description: 'frame 以降の最初の持続ダメージの tick を、stacks スタックに組み直した値',
    optional: ['skill', 'percent', 'projectile', 'trigger', 'release'],
    args: ['slot', 'frame', 'stacks', 'crit'],
    sim: dotStackTickDamage,
  },
  skillHitDamage: {
    description: '倍率ダメージ（持続ダメージを除く）の n 回目（0 始まり）の 1 発動の値',
    optional: ['frame', 'fullBurst', 'core', 'distance', 'skill', 'percent', 'projectile', 'trigger', 'release'],
    args: ['slot', 'n', 'crit'],
    sim: skillHitDamage,
  },
  skillHitsDamage: {
    description: '倍率ダメージの n 回目から count 回の和',
    optional: ['frame', 'fullBurst', 'core', 'distance', 'skill', 'percent', 'projectile', 'trigger', 'release'],
    args: ['slot', 'n', 'count', 'crit'],
    sim: skillHitsDamage,
  },
};

/**
 * ウンファ：TU S2 の撮影計画: そのフレームの区間の、通常攻撃の会心率（素の会心率 + クリティカル確率▲ + 通常攻撃のクリティカル
 * 確率▲。固定があれば固定の値）。録画では、その枠の通常攻撃のヒットのうち会心だった割合と比べる
 */
function critRateAt(result: SimResult, ctx: MetricContext): number {
  const slot = slotOf(result.slots, ctx);
  const input = slotOf(ctx.input.slots, ctx);
  const frame = Number(ctx.args.frame);
  const segment = slot.segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  return effectiveCritRate(input.character.crit.rate, segment.trigger.buffs, true);
}

/**
 * 通常攻撃の 1 ヒットの値。その時点の区間の 1 トリガーの値（部分チャージの発はその発の値。shotTriggerAt）から因子を取り出し、
 * 表示の整数（hitValue.ts の displayedHit。C-1688 の形）を返す。形で計算できないヒットは、端数つきの値（decimalHitDamage）のまま返す
 * （plan/design-hit-value-form.md 3.4 節）: 部分チャージの発、因子が 1e-4 単位の整数に乗らないヒット（距離ボーナスが着地点の配分の
 * 平均の区間など）、取り出した因子を十進で掛けた値が端数つきの値と合わないヒット
 */
function hitDamage(result: SimResult, ctx: MetricContext): number {
  const value = decimalHitDamage(result, ctx);
  const factors = normalHitFactors(result, ctx);
  if (factors === undefined) return value;
  if (Math.abs(decimalHitValue(factors) - value) > FACTORS_TOLERANCE * Math.abs(value)) return value;
  return displayedHit(factors);
}

/**
 * 通常攻撃の 1 ヒットの因子（hitValue.ts の hitFactorsOf）。部分チャージの発と、因子が 1e-4 単位の整数に乗らないヒットは undefined。
 * records:hit-form も同じものを引く
 */
export function normalHitFactors(result: SimResult, ctx: MetricContext): HitFactors | undefined {
  const frame = frameArgOf(result, ctx);
  if (partialShotAt(result, slotIndexOf(ctx), frame) !== undefined) return undefined;
  return hitFactorsOf(
    shotTriggerAt(result, ctx, frame),
    slotOf(ctx.input.slots, ctx).character,
    ctx.input.enemy.hasCore,
    hitPatternOf(ctx.args),
  );
}

/** 取り出した因子を十進で掛けた値と、端数つきの値の差の許す大きさ（相対。掛ける順の違いの分） */
export const FACTORS_TOLERANCE = 1e-9;

/**
 * 通常攻撃の 1 ヒットの、十進の値を倍精度で掛けた端数つきの値。モデルは会心・コアを期待値で持っているので、その時点の区間の
 * 1 トリガーの値（部分チャージの発はその発の値。shotTriggerAt）から、倍率グループ（1 + コア + 会心 + 距離 + フルバースト）だけを
 * パターンに差し替えて組み直す。SG は 1 トリガー（武器倍率 = 全ペレットの合計）を、その区間の 1 発のペレットの数（shotCount。
 * ペレット数の固定（singlePellet）とペレット数▲を入れた数。sim/effects/buffs.ts の pelletsPerShot）で割った 1 ペレットの値。
 * records:hit-form は、因子の取り出しをこの値で確かめる
 */
export function decimalHitDamage(result: SimResult, ctx: MetricContext): number {
  if ((ctx.args.source ?? 'normal') !== 'normal')
    throw new Error(`hitDamage の source ${String(ctx.args.source)} は未対応`);
  const t = shotTriggerAt(result, ctx, frameArgOf(result, ctx));
  if (t.hitRate === 0 || t.boost.total === 0) throw new Error('命中率か倍率グループが 0');
  const { core, crit, distance, pellets } = hitPatternTerms(
    t,
    slotOf(ctx.input.slots, ctx).character,
    ctx.input.enemy.hasCore,
    hitPatternOf(ctx.args),
  );
  const boost = 1 + core + crit + distance + t.boost.fullBurst;
  // V-0119: 1 発のヒット数（的の表の hitsPerShot）は 1 ヒットの値に含めない
  return ((t.normal / t.hitRate / t.hitsPerShot / t.boost.total) * boost) / pellets;
}

/** 指標の引数から hitDamage のパターンを引く */
function hitPatternOf(args: MetricContext['args']): HitPattern {
  return {
    core: args.core === true,
    crit: args.crit === true,
    distance: args.distance === 'model' ? 'model' : args.distance === true,
  };
}

/**
 * 1 発の増分（HUD の総ダメージの 1 つの増分）に乗った、通常攻撃の複数のヒットの和。ヒットの組（胴体・胴体会心・コア・コア会心の数）ごとに、
 * hitDamage の表示の整数（形で計算できないヒットは、端数つきの値を四捨五入した整数）に数を掛けて足す（roundedHitSum）。値は整数なので、実測とはちょうど同じ値で合う。
 * SG は、ヒットの数の和がその区間の 1 発のペレットの数を超えると誤り。ペレットが 1 つの武器は、1 発に乗るヒットの数の上限をモデルが
 * 持たないので見ない（パーツを持つ敵。V-0934）。コアの無い敵にコアのヒットは渡せない
 */
function hitSumDamage(result: SimResult, ctx: MetricContext): number {
  const counts = HIT_SUM_CELLS.map((cell) => {
    const count = ctx.args[cell.arg];
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0)
      throw new Error(`hitSumDamage の ${cell.arg} は 0 以上の整数`);
    if (cell.core && count > 0 && !ctx.input.enemy.hasCore)
      throw new Error(`コアの無い敵に hitSumDamage の ${cell.arg}`);
    return count;
  });
  const t = shotTriggerAt(result, ctx, frameArgOf(result, ctx));
  const shot = t.buffs.weapon?.shot ?? slotOf(ctx.input.slots, ctx).character.shot;
  const pellets = pelletsPerShot(shot.shotCount, t.buffs);
  const total = counts.reduce((x, y) => x + y, 0);
  if (pellets > 1 && total > pellets)
    throw new Error(`hitSumDamage のヒットの数の和 ${total} が、1 発のペレットの数 ${pellets} を超える`);
  return roundedHitSum(
    HIT_SUM_CELLS.map((cell, i) => ({
      count: counts[i]!,
      value: counts[i]! === 0 ? 0 : hitDamage(result, withArgs(ctx, { core: cell.core, crit: cell.crit })),
    })),
  );
}

/** hitSumDamage のヒットの数の引数と、その組の部位・会心 */
const HIT_SUM_CELLS = [
  { arg: 'bodyHits', core: false, crit: false },
  { arg: 'bodyCritHits', core: false, crit: true },
  { arg: 'coreHits', core: true, crit: false },
  { arg: 'coreCritHits', core: true, crit: true },
] as const;

/** 丸めの境とみる、1 ヒットの値の端数の .5 からの幅（V-0945 の「境のセル」と同じ） */
const ROUNDING_BORDER = 0.03;

/**
 * 1 ヒットの値（端数つき）と数の組の和。表示は 1 ヒットごとに四捨五入した整数（C-0803）で、1 発の増分はその整数の和になる
 * （足してから丸めた値とは、ヒットの数だけずれうる。V-0934）ので、組ごとに丸めてから数を掛けて足す。
 * 端数つきの値（形で計算できないヒット）で、端数が丸めの境に近い組は、四捨五入と表示が食い違うことがあり（V-0945）、和が数のぶんだけ
 * ずれうるので誤りにする。表示の整数（hitDamage が形で出した値）は境に当たらない
 */
export function roundedHitSum(hits: readonly { count: number; value: number }[]): number {
  let sum = 0;
  for (const { count, value } of hits) {
    if (count === 0) continue;
    if (Math.abs(value - Math.floor(value) - 0.5) < ROUNDING_BORDER)
      throw new Error(`1 ヒットの値 ${value} が丸めの境に近い（和では比べない）`);
    sum += count * Math.round(value);
  }
  if (sum === 0) throw new Error('ヒットの数がどれも 0');
  return sum;
}

/** その時点の区間の、固定ダメージの通常攻撃の値に対する比（ΣX。無ければ 0） */
function fixedShareRatio(result: SimResult, ctx: MetricContext): number {
  const t = shotTriggerAt(result, ctx, frameArgOf(result, ctx));
  return t.normal === 0 ? 0 : t.fixedShare / t.normal;
}

/**
 * V-0772（ラプラスのバーストのビーム）: フレーム frame（と fullBurst。frameArgOf）以後の枠の最初の発の hitDamage と、その発と同じ
 * フレームに出る同じ枠の倍率ダメージ（持続ダメージを除く。会心なしの値）の和。録画では HUD の 1 つの増分に合わさる。会心（crit）は
 * 通常攻撃にだけ当てる（burstHitWithSkillHits と同じ）
 */
function hitWithSkillHits(result: SimResult, ctx: MetricContext): number {
  const from = frameArgOf(result, ctx);
  const shot = slotOf(result.shots, ctx).frames.find((f) => f >= from);
  if (shot === undefined) throw new Error(`フレーム ${from} の後に発が無い`);
  const skills = result.skillHits.filter(
    (h) => h.slotIndex === slotIndexOf(ctx) && h.effect.dot === undefined && h.frame === shot,
  );
  const { fullBurst: _, ...args } = ctx.args;
  const hit = hitDamage(result, { ...ctx, args: { ...args, frame: shot } });
  return hit + skills.reduce((sum, h) => sum + oneHitValue(h.hit, false), 0);
}

/**
 * 枠の shot 発目（1 始まり）の撃ったフレームの hitDamage（V-0627）。shot はカンマ区切りの並び（"1,7,13"）も書け、
 * そのときは発ごとの列。射撃の回数のきっかけで段が上がるスタックの攻撃力▲を、録画のその発の増分から読んだ 1 ヒットの値と比べる
 * （モデルの発のフレームは動くので、発の番号で引く）
 */
function hitDamageAtShot(result: SimResult, ctx: MetricContext): number | number[] {
  const at = (n: number): number => hitDamage(result, atShotFrame(result, ctx, n));
  return eachOrOne(ctx.args.shot, at);
}

/**
 * V-0165: その時点の区間で通常攻撃に使うコア命中率（条件が自動の枠は、着地点の表の値をその区間の命中率▲ N で出し直したもの。
 * C-0036・C-0170）。1 トリガーの倍率グループのコアの項を、コアのダメージ倍率で割って戻す。着地点の配分が複数の区間（中遠）では
 * 配分の重みの平均で、弾丸命中率の重みは付けない（録画の「コア / 当たった数」と比べるのは、配分が 1 つの区間（近・中近・遠）だけにする）
 */
function coreHitRate(result: SimResult, ctx: MetricContext): number {
  if (!ctx.input.enemy.hasCore) return 0;
  const slot = slotOf(result.slots, ctx);
  const input = slotOf(ctx.input.slots, ctx);
  const frame = frameArgOf(result, ctx);
  const segment = slot.segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  const t = segment.trigger;
  const shot = t.buffs.weapon?.shot ?? input.character.shot;
  return t.boost.core / (shot.coreDamageRate - 1 + t.buffs.coreDamage);
}

/** その時点の区間の弾丸命中率（1 トリガーの命中の期待値。条件が自動なら的の表と着地点の値） */
function bulletHitRate(result: SimResult, ctx: MetricContext): number {
  const slot = slotOf(result.slots, ctx);
  const frame = frameArgOf(result, ctx);
  const segment = slot.segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  return segment.trigger.hitRate;
}

/**
 * 枠の射撃ごとの倍率ダメージに掛けた確率（確率のきっかけ。plan/design-chance-dot-damage.md 3.2 節）。無ければ undefined。
 * 確率の違う効果が混ざると 1 回の値に割り戻せないので落とす
 */
function perShotChanceOf(input: TeamSlotInput): number | undefined {
  const chances = new Set(perShotDamageOf(input).map((e) => e.chance));
  if (chances.size > 1) throw new Error('確率の違う射撃ごとの倍率ダメージが混ざっている');
  return [...chances][0];
}

/** 確率のきっかけの射撃ごとの倍率ダメージの回数の期待値（区間ごとの発数（撃ち始めの外れの倍率の和）× 弾丸命中率 × 確率の和）。確率のきっかけが無ければ落とす */
function perShotChanceCount(result: SimResult, ctx: MetricContext): number {
  const chance = perShotChanceOf(slotOf(ctx.input.slots, ctx));
  if (chance === undefined) throw new Error('確率のきっかけの射撃ごとの倍率ダメージが無い');
  return (
    chance *
    slotOf(result.slots, ctx).segments.reduce((sum, s) => sum + (s.hitTriggers ?? s.triggers) * s.trigger.hitRate, 0)
  );
}

/**
 * 射撃ごとの倍率ダメージ（perShot。「フルチャージ攻撃が命中した時、最終攻撃力の X% の追加ダメージ」など）の 1 回の値。
 * hitDamage と同じく、その時点の区間の 1 トリガーの perShot から、倍率グループ（1 + 会心 + フルバースト）だけをパターンに差し替えて
 * 組み直す。枠に射撃ごとの倍率ダメージが複数あれば合計の値になる
 */
function perShotHitDamage(result: SimResult, ctx: MetricContext): number {
  if (PER_SHOT_DAMAGE_CORE) throw new Error('perShotHitDamage はコアの補正が乗る perShot に未対応');
  const input = slotOf(ctx.input.slots, ctx);
  const t = shotTriggerAt(result, ctx, frameArgOf(result, ctx));
  if (t.hitRate === 0 || t.perShot === 0) throw new Error('命中率か射撃ごとの倍率ダメージが 0');
  const crit = applyCritBuffs(input.character.crit, t.buffs);
  const fullBurst = SKILL_HIT_FULL_BURST_BONUS ? t.boost.fullBurst : 0;
  const expected = 1 + crit.rate * (crit.damage - 1) + fullBurst;
  const pattern = 1 + (ctx.args.crit === true ? crit.damage - 1 : 0) + fullBurst;
  return (t.perShot / t.hitRate / (perShotChanceOf(input) ?? 1) / expected) * pattern;
}

/**
 * バーストの倍率ダメージ（burstDamage）の n 回目（0 始まり）の 1 発動の値。hitDamage と同じく、
 * 会心の期待値を外して、会心したか（crit）で組み直す。効果が複数あるときは、その合計（HUD の 1 ヒットと同じとは限らない）
 */
function burstHitDamage(result: SimResult, ctx: MetricContext): number {
  return oneHitValue(burstHitOf(result, ctx), ctx.args.crit === true);
}

/** burstHitDamage の引く 1 発動の内訳（records:hit-form も同じものを引く） */
export function burstHitOf(result: SimResult, ctx: MetricContext): BurstHitResult {
  const hit = slotOf(result.slots, ctx).burst.hits[Number(ctx.args.n)];
  if (hit === undefined) throw new Error(`${String(ctx.args.n)} 回目のバーストの倍率ダメージが無い`);
  return hit;
}

/**
 * V-0715（ヘルム：アクアマリンのバーストの電撃の敵への追加ダメージ）: 枠の n 回目（0 始まり）のバーストの倍率ダメージ（burstHitDamage）と、
 * そのヒットと同じフレームに出る同じ枠の burst スロットの倍率ダメージ（持続ダメージを除く）の和。録画では HUD の 1 つの増分に合わさる。
 * 会心（crit）はバーストの倍率ダメージにだけ当て、倍率ダメージは会心なしの値で足す。2 つが同じ値なら、録画の会心の増分はどちらが会心したかを
 * 見分けない
 */
function burstHitWithSkillHits(result: SimResult, ctx: MetricContext): number {
  const frame = hitFrameOf(nthActivationOf(result, ctx).activation);
  const skills = slotSkillHits(result, withArgs(ctx, { skill: 'burst' })).filter((h) => h.frame === frame);
  return burstHitDamage(result, ctx) + skills.reduce((sum, h) => sum + oneHitValue(h.hit, false), 0);
}

/**
 * 持続ダメージ（dot）の n 回目（0 始まり。枠の全 tick を通した順）の 1 tick の値。burstHitDamage と同じく、
 * 会心の期待値を外して、会心したか（crit）で組み直す（plan/design-nihilister.md 4 節）。
 * 省略できる引数 core が true なら、コアに当たったヒットの値
 * （boost に コア倍率 − 1 を足す。plan/design-anis-star-core-path.md 3.1 節）。core の効果でないヒットに core: true は拒否する
 */
function dotHitDamage(result: SimResult, ctx: MetricContext): number {
  return oneHitValue(dotTickOf(result, ctx).hit, ctx.args.crit === true, ctx.args.core === true);
}

/** dotHitDamage の引く tick（records:hit-form も同じものを引く） */
export function dotTickOf(result: SimResult, ctx: MetricContext): SkillHitEvent {
  // hitMatches の省略できる引数 skill で、そのスロットの持続ダメージだけを数える（プリング・チェーン）（V-0547）。
  // 簡素化・第 7 回の案 1: 省略できる引数 frame（と fullBurst。frameArgOf）で、そのフレーム以降の tick だけを数える（skillHitDamage と同じ）
  const from = ctx.args.frame === undefined ? null : frameArgOf(result, ctx);
  const ticks = result.skillHits.filter(
    (h) =>
      h.slotIndex === slotIndexOf(ctx) &&
      h.effect.dot !== undefined &&
      hitMatches(h, ctx) &&
      (from === null || h.frame >= from),
  );
  const tick = ticks[Number(ctx.args.n)];
  if (tick === undefined) throw new Error(`${String(ctx.args.n)} 回目の持続ダメージの tick が無い`);
  if (ctx.args.core === true && tick.effect.core !== true) throw new Error('コアに当たらない効果の tick に core: true');
  return tick;
}

/**
 * スタックする持続ダメージの、フレーム frame 以降の最初の tick を、スタックの数 stacks の tick に
 * 組み直した値（1 スタックの値 × stacks（レイヴン。V-0227）。会心は dotHitDamage と同じく組み直す）。録画の tick のスタックの数がモデルと違っても、
 * その時点のバフの乗り方だけを比べられる（tick は全スタックの和が 1 つのダメージ。C-0182）
 */
function dotStackTickDamage(result: SimResult, ctx: MetricContext): number {
  const frame = Number(ctx.args.frame);
  // 簡素化・第 7 回の案 1: 省略できる引数 skill（hitMatches）で、そのスロットの持続ダメージだけを見る
  const tick = result.skillHits.find(
    (h) => h.slotIndex === slotIndexOf(ctx) && h.effect.dot !== undefined && hitMatches(h, ctx) && h.frame >= frame,
  );
  if (tick === undefined) throw new Error(`フレーム ${frame} 以降に持続ダメージの tick が無い`);
  if (tick.stacks === undefined) throw new Error('スタックしない持続ダメージの tick');
  return (oneHitValue(tick.hit, ctx.args.crit === true) / tick.stacks) * Number(ctx.args.stacks);
}

/**
 * 倍率ダメージ（damage。持続ダメージを除く）の n 回目（0 始まり。枠の発動を通した順）の 1 発動の値。
 * dotHitDamage と同じく、会心の期待値を外して、会心したか（crit）で組み直す。
 * 省略できる引数で数える発動を絞る（hitMatches）（V-0537）。frame（と fullBurst。frameArgOf）= そのフレーム以降の
 * 発動だけを数える。core・distance が true なら、コアに当たった・距離ボーナスの付いたヒットの値（core・distance の効果のヒットだけ。core はコア命中ダメージ（coreHit）にも。V-0538）
 */
function skillHitDamage(result: SimResult, ctx: MetricContext): number {
  const { hit } = skillHitOf(result, ctx);
  return oneHitValue(hit, ctx.args.crit === true, ctx.args.core === true, ctx.args.distance === true);
}

/** skillHitDamage の引くヒット（records:hit-form も同じものを引く） */
export function skillHitOf(result: SimResult, ctx: MetricContext): SkillHitEvent {
  const from = ctx.args.frame === undefined ? null : frameArgOf(result, ctx);
  const hits = result.skillHits.filter(
    (h) =>
      h.slotIndex === slotIndexOf(ctx) &&
      h.effect.dot === undefined &&
      hitMatches(h, ctx) &&
      (from === null || h.frame >= from),
  );
  const hit = hits[Number(ctx.args.n)];
  if (hit === undefined) throw new Error(`${String(ctx.args.n)} 回目の倍率ダメージが無い`);
  if (ctx.args.core === true && hit.effect.core !== true && hit.effect.coreHit !== true)
    throw new Error('コアに当たらない効果のヒットに core: true');
  if (ctx.args.distance === true && hit.effect.distance !== true)
    throw new Error('距離ボーナスの付かない効果のヒットに distance: true');
  return hit;
}

/**
 * V-0265: 倍率ダメージの n 回目から count 回（skillHitDamage と同じ通し番号）の和。同じ発で出る 2 つの倍率ダメージ
 * （ドレイクの S2 の毎回のヒットと「5 回攻撃」）は HUD の総ダメージの 1 つの増分に乗るので、和で比べる
 */
function skillHitsDamage(result: SimResult, ctx: MetricContext): number {
  const n = Number(ctx.args.n);
  let sum = 0;
  for (let i = n; i < n + Number(ctx.args.count); i++)
    sum += skillHitDamage(result, { ...ctx, args: { ...ctx.args, n: i } });
  return sum;
}

/**
 * フレーム frame の区間の 1 トリガーの値。frame が枠の部分チャージの発なら、2 パス目（sim/shotParts.ts の shotParts）と同じく、その発の
 * チャージの進みで出し直し、フルチャージの発にだけ乗る項を外した値（partialChargeTriggerDamage。plan/design-full-charge-fold.md 3.2 節）
 */
export function shotTriggerAt(result: SimResult, ctx: MetricContext, frame: number): SimSlotSegment['trigger'] {
  const segment = slotOf(result.slots, ctx).segments.find((s) => s.start <= frame && frame < s.end);
  if (!segment) throw new Error(`フレーム ${frame} の区間が無い`);
  const partial = partialShotAt(result, slotIndexOf(ctx), frame);
  return partial === undefined ? segment.trigger : partialChargeTriggerDamage(segment.trigger, partial.progress);
}

/** 枠 slotIndex のフレーム frame の発が部分チャージの発なら、その発（進みが 0 の発も含む） */
export function partialShotAt(result: SimResult, slotIndex: number, frame: number): PartialShot | undefined {
  return result.shots[slotIndex]?.partialShots?.find((p) => p.frame === frame);
}

/**
 * 引数 frame のフレーム（plan/design-cinderella-s1-charge.md 3 節）。省略できる引数 fullBurst（n。0 始まり）があれば、
 * frame は n 回目のフルバーストの開始からの相対。モデルの時刻表が変わっても、録画と同じ場面（何回目のフルバーストの中か）を指す
 */
export function frameArgOf(result: SimResult, ctx: MetricContext): number {
  const frame = Number(ctx.args.frame);
  if (ctx.args.fullBurst === undefined) return frame;
  const start = result.schedule?.fullBurstWindows[Number(ctx.args.fullBurst)]?.start;
  if (start === undefined) throw new Error(`${String(ctx.args.fullBurst)} 回目のフルバーストが無い`);
  return start + frame;
}
