// 「最終攻撃力が最も高い味方 N 機」（対象 topAttack）と「最終攻撃力が一番低い味方 N 機」（対象 lowestAttack）の順位
// （plan/design-stage11.md 18 節・plan/design-lowest-attack.md 2 節）。
// 発火のフレームの各枠の最終攻撃力（ダメージの式の攻撃力と同じ）を出し、topAttack は高い順、lowestAttack は低い順に並べる。
//   - 常時パッシブと、発火のフレーム f で効いている攻撃力の件（start ≤ f < end）を数える。同じフレームに始まった件も入れる
//     （モデルでは III の発動とフルバーストの開始が同じフレームなので、入れないとアリス自身のバーストが順位に入らない）。
//     回復（heal）は 1 パス目の手順 3 の最初に順位を出すので、同じフレームに始まった件は入らない（plan/design-heal-top-attack.md 2 節）。
//   - 順位で対象が決まる効果（topAttack・lowestAttack）の件は数えない（呼び出し側が渡さない）。攻撃力を配る topAttack で循環しないため。
//   - 同値は枠の若い順。効果の rankTie が lastSlot なら枠の遅い順（向きは効果ごとに違う。書いていない効果の向きは仮定。
//     plan/design-rank-tie-break.md 2.1 節）。
// 1 パス目のループの持ち主ごとの一覧（sim/effects/holders.ts）が使う。
import type { Element, WeaponType } from '../../types.ts';
import { applyAttackBuffs, applyResolvedEffect, fixedAttackBaseOf, type BuffTotals } from './buffs.ts';
import type { ResolvedEffect } from '../../skills/resolve.ts';
import { matchesTargetFilter, type TargetedEffect } from '../../skills/targets.ts';
import type { RankTie } from '../../skills/types.ts';

/** 同じフレームに始まった攻撃力の件を順位に入れるか（26 節 3。録画 0043・C-1703） */
export const RANK_INCLUDES_SAME_FRAME = true;

/** 順位の材料にする 1 つの件（攻撃力の timed 効果が 1 枠に効いている区間） */
export type AttackItem = {
  slotIndex: number;
  sourceSlotIndex: number;
  effect: Pick<ResolvedEffect, 'stat' | 'scaling' | 'value'>;
  start: number;
  end: number;
  /**
   * 発動者の最終最大HP 基準の攻撃力▲（casterFinalMaxHp）の窓の、そのフレームの発動者の最終最大HP。
   * 無ければ RankSlot の casterMaxHp（バフ前の最大HP）
   */
  casterMaxHp?: number;
};

/** 順位を出すのに要る枠の情報（空枠は null） */
export type RankSlot = {
  /** バフ前攻撃力（damage.ts の baseAttackOf。発動者基準の固定加算にも使う） */
  casterBaseAttack: number;
  /** 発動者の最終最大HP（casterFinalMaxHp の固定加算。sim/effects/timeline.ts の TimelineSlot と同じ） */
  casterMaxHp?: number;
  weaponType: WeaponType;
  /** アスカ: targetElement の絞り込み用 */
  element: Element;
  /** 常時パッシブの合計 */
  passive: BuffTotals;
} | null;

/** 件 w がフレーム frame の順位に入るか */
function countsAt(w: Pick<AttackItem, 'start' | 'end'>, frame: number): boolean {
  const started = RANK_INCLUDES_SAME_FRAME ? w.start <= frame : w.start < frame;
  return started && frame < w.end;
}

/**
 * 枠ごとの最終攻撃力（空枠は null）。base × (1 + Σ攻撃力%) + Σ発動者基準の固定加算。ダメージの式（C-0027）と違い
 * 整数に丸めない（順位の比べ方が丸めた値かの根拠は無い。順位は丸めで変わらず、同値のときだけ差が出うる）。windows の攻撃力以外の stat は無視する
 */
export function finalAttacksAt(
  slots: readonly RankSlot[],
  windows: readonly AttackItem[],
  frame: number,
): (number | null)[] {
  return slots.map((slot, index) => {
    if (slot === null) return null;
    let buffs: BuffTotals = slot.passive;
    for (const w of windows) {
      if (w.slotIndex !== index || w.effect.stat !== 'attack' || !countsAt(w, frame)) continue;
      const caster = slots[w.sourceSlotIndex];
      buffs = applyResolvedEffect(
        buffs,
        w.effect,
        fixedAttackBaseOf(w.effect, caster?.casterBaseAttack ?? 0, slots),
        w.casterMaxHp ?? caster?.casterMaxHp,
      ).totals;
    }
    return applyAttackBuffs(slot.casterBaseAttack, buffs);
  });
}

/** 最終攻撃力の高い順（lowest なら低い順）の枠。同値は枠の若い順（tie が lastSlot なら遅い順）。空枠は含めない */
export function rankByFinalAttack(finalAttacks: readonly (number | null)[], lowest = false, tie?: RankTie): number[] {
  const indices: number[] = [];
  finalAttacks.forEach((v, i) => {
    if (v !== null) indices.push(i);
  });
  const sign = lowest ? -1 : 1;
  const slotSign = tie === 'lastSlot' ? -1 : 1;
  return indices.sort((a, b) => sign * (finalAttacks[b]! - finalAttacks[a]!) || slotSign * (a - b));
}

/**
 * 効果の対象になりうる枠（targetWeapon・targetElement と、編成で決まる枠 fixedTargets（基本バースト段階）で絞る）を順位の順
 * （lowestAttack は低い順）に。FireContext.attackRank に入れる。
 * excludeSelf なら発動者の枠（sourceSlotIndex）を外し、unlessShort なら
 * 末尾に足す（上位 N に足りないときだけ対象に入る。plan/design-target-vocab.md 2.1 節）
 */
export function attackRankFor(
  effect: Pick<TargetedEffect, 'targetWeapon' | 'targetElement' | 'excludeSelf' | 'rankTie' | 'fixedTargets'> &
    Partial<Pick<TargetedEffect, 'target'>>,
  slots: readonly RankSlot[],
  finalAttacks: readonly (number | null)[],
  sourceSlotIndex: number,
): number[] {
  const rank = rankByFinalAttack(finalAttacks, effect.target === 'lowestAttack', effect.rankTie).filter((i) => {
    const slot = slots[i];
    if (effect.excludeSelf !== undefined && i === sourceSlotIndex) return false;
    if (effect.fixedTargets !== undefined && !effect.fixedTargets.includes(i)) return false;
    return slot !== null && slot !== undefined && matchesTargetFilter(effect, slot);
  });
  return effect.excludeSelf === 'unlessShort' ? [...rank, sourceSlotIndex] : rank;
}

/** 順位の上位に同値があったか（N 位と N+1 位が同じ攻撃力なら、同値の向き（rankByFinalAttack）で対象が決まった） */
export function tiedAtCutoff(
  rank: readonly number[],
  finalAttacks: readonly (number | null)[],
  count: number,
): boolean {
  if (rank.length <= count) return false;
  return finalAttacks[rank[count - 1]!] === finalAttacks[rank[count]!];
}

/** 発火 1 回ぶんの順位の記録（UI・CLI・テスト用） */
export type RankingRecord = {
  /** 順位を出したフレーム（トリガーが起きたフレーム。射撃の回数起点なら件はこの次のフレームから） */
  frame: number;
  sourceSlotIndex: number;
  effect: { source: ResolvedEffect['source']; effectIndex: number };
  /** 枠ごとの最終攻撃力（空枠は null） */
  finalAttacks: (number | null)[];
  /** 対象になった枠（順位の順） */
  targets: number[];
  /** N 位と N+1 位が同値で、枠の順で決まったか */
  tied: boolean;
  /** 同値の向き（効果の rankTie）。無ければ枠の若い順（仮定。plan/design-rank-tie-break.md 2.2 節） */
  rankTie?: RankTie;
};
