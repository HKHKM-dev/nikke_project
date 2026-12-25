// 敵の出来事を共通のフレームループの入力（フレームの窓）にする（plan/design-stage16.md 9.2・9.3 節）。
// untargetable（狙えない）は 1 パス目の射撃とオートバーストを止め、ダメージの入らない時間（damageBlocksOf）は 2 パス目のダメージを 0 にする
// （plan/design-boss-downtime-input.md 6 節）。
import type { EnemyEvent, ModelNote } from '../damage.ts';
import type { Element } from '../types.ts';
import type { FrameRange } from '../skills/timeline.ts';
import { endSecondsToFrame, gameSecondsToFrame } from '../time.ts';

/** 秒 → フレーム（出来事の境目。四捨五入） */
function frameOf(seconds: number): number {
  return gameSecondsToFrame(seconds);
}

/**
 * 狙えない窓（フレーム。昇順・重なりは和集合・[0, frames) で切る）。出来事が無ければ空。
 * この窓の間は、AUTO の射撃とオートバーストが止まる（ユーザー確認: 敵が画面外へジャンプし、移動を終えるまで）
 */
export function untargetableRanges(events: readonly EnemyEvent[] | undefined, frames: number): FrameRange[] {
  return rangesOf(
    (events ?? []).filter((e) => e.kind === 'untargetable'),
    frames,
  );
}

function rangesOf(events: readonly EnemyEvent[], frames: number): FrameRange[] {
  const ranges = events
    .map((e) => ({ start: Math.max(0, frameOf(e.start)), end: endSecondsToFrame(e.end, frames) }))
    .filter((r) => r.start < r.end)
    .sort((a, b) => a.start - b.start);
  return unionRanges(ranges);
}

/**
 * コードバリアを通る攻撃か（C-1742。仮説）: バリアを通る属性か、その敵に有利コードとして扱われる攻撃（treatedAsAdvantage。
 * 効果 elementAdvantage が効いているか）。結論が変わったら、ここだけを直す
 */
function passesBarrier(passes: Element, element: Element, treatedAsAdvantage: boolean): boolean {
  return element === passes || treatedAsAdvantage;
}

/** 1 枠のダメージが入らない区間（フレーム。昇順・重なりなし）。shot は通常攻撃、skill はバースト・倍率ダメージ・持続ダメージ */
export type DamageBlocks = { shot: readonly FrameRange[]; skill: readonly FrameRange[] };

/**
 * 枠ごとの、ダメージが入らない区間（空枠は null）。ダメージを止める出来事が無ければ全体が null（2 パス目は何もしない）。
 * 狙えない間（blocksSkills）に通常攻撃を止めないのは、隠れるまでの発がふだんどおり当たるため（撃たない間は 1 パス目が決める）
 */
export function damageBlocksOf(
  events: readonly EnemyEvent[] | undefined,
  frames: number,
  slots: readonly ({ element: Element; treatedAsAdvantage: boolean } | null)[],
): (DamageBlocks | null)[] | null {
  const blocking = (events ?? []).filter((e) => e.kind !== 'untargetable' || e.blocksSkills === true);
  if (blocking.length === 0) return null;
  return slots.map((slot) => {
    if (slot === null) return null;
    const own = blocking.filter(
      (e) => e.kind !== 'barrier' || !passesBarrier(e.passes, slot.element, slot.treatedAsAdvantage),
    );
    return {
      shot: rangesOf(
        own.filter((e) => e.kind !== 'untargetable'),
        frames,
      ),
      skill: rangesOf(own, frames),
    };
  });
}

/** フレーム frame が区間の列に入るか */
export function inRanges(ranges: readonly FrameRange[], frame: number): boolean {
  return ranges.some((r) => r.start <= frame && frame < r.end);
}

/** 始まりの順に並べた区間の、重なる・接する区間を 1 つにする（ほかの欄は先に始まった区間のもの）。元の区間は書き換えない */
export function unionRanges<T extends FrameRange>(sorted: readonly T[]): T[] {
  const merged: T[] = [];
  for (const r of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/**
 * 敵の出来事の注記（近似）。出来事が無ければ空。
 * landingsModeled（条件が自動の枠の着地点を計算した）なら、「着地後の距離の変化は扱わない」を出さない
 */
export function enemyEventNotes(events: readonly EnemyEvent[] | undefined, landingsModeled = false): ModelNote[] {
  const list = events ?? [];
  const notes: ModelNote[] = [];
  if (list.some((e) => e.kind === 'untargetable')) {
    notes.push({
      level: 'approx',
      code: 'enemy-untargetable',
      message: {
        ja: `狙えない区間（敵のジャンプ）は代表値の時刻で置いた。実機では位相が録画ごとに変わり、1 回分（約 1〜2%）ずれうる。${
          landingsModeled
            ? '着地点は条件が自動の枠だけに効かせた（手入力の枠は条件を変えない）'
            : '着地後の距離の変化（距離ボーナス）は扱わない'
        }`,
        en: `Untargetable windows (enemy jumps) use representative times; the phase varies between runs (about one jump, 1-2%). ${
          landingsModeled
            ? 'Landing points apply to slots with automatic conditions only'
            : 'Distance changes after landing are not modeled'
        }`,
      },
    });
  }
  return notes;
}
