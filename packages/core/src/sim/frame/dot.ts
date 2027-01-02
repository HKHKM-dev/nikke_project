// 持続ダメージ（dot）のまとまりと tick の規則。sim/skillHits.ts の planSkillHits（ダメージ）と
// sim/frame/firstPass.ts（ゲージの予約）の両方が使うので、循環 import を避けて 1 つのモジュールに置く（plan/design-raven-s1.md 8 節の 2）。
import type { ResolvedDamageEffect } from '../../skills/resolve.ts';
import type { NamedStateId } from '../../skills/states.ts';
import type { DotFirstTick } from '../../skills/types.ts';
import { FRAMES_PER_GAME_SECOND, gameSecondsToFirstFrame, gameSecondsToFrame } from '../../time.ts';

/**
 * dot を状態（state。名前の付いた状態の目録の id）ごとにまとめる（state の無い効果はそれぞれ 1 つ）。同じ state の効果は、
 * 間隔・維持・firstTick・倍率が同じでなければならない（1 つの持続ダメージとして tick を出すため。C-0136）。V-0113: tick のゲージ
 * （gaugeOnTick）も持続ダメージ 1 つの性質なので同じであること（付けたときのゲージ gaugeOnApply は効果のトリガーごと）
 */
export function groupDotsByState(effects: readonly ResolvedDamageEffect[]): ResolvedDamageEffect[][] {
  const groups: ResolvedDamageEffect[][] = [];
  const byState = new Map<NamedStateId, ResolvedDamageEffect[]>();
  for (const effect of effects) {
    const state = effect.dot?.state;
    if (state === undefined) {
      groups.push([effect]);
      continue;
    }
    const group = byState.get(state);
    if (group === undefined) {
      const created = [effect];
      byState.set(state, created);
      groups.push(created);
      continue;
    }
    const a = group[0]!;
    if (
      a.dot!.intervalSeconds !== effect.dot!.intervalSeconds ||
      a.dot!.durationSeconds !== effect.dot!.durationSeconds ||
      a.dot!.firstTick !== effect.dot!.firstTick ||
      a.dot!.maxStacks !== effect.dot!.maxStacks ||
      a.dot!.gaugeOnTick !== effect.dot!.gaugeOnTick ||
      a.multiplier !== effect.multiplier
    ) {
      throw new RangeError(
        `dot state "${state}": effects differ in interval, duration, firstTick, max stacks, tick gauge or multiplier`,
      );
    }
    group.push(effect);
  }
  return groups;
}

/**
 * 持続ダメージの 2 回目以降の tick の遅れ（秒）。1 回目の tick は付いた瞬間に出て、k 回目（k ≥ 1）は
 * k × 間隔 + この値の後に出る（C-0101）。ニヒリスターの火傷（1 秒間隔・10 秒）で 0・1.5・2.5 … 9.5 秒の 10 回
 * （録画 0081 の 9 回のバーストで ±2f。1 秒間隔でない持続ダメージでも同じ 0.5 秒かは未確認）
 */
export const DOT_LATER_TICK_DELAY_SECONDS = 0.5;

/**
 * 持続ダメージの tick のフレーム（plan/design-nihilister.md 2.1 節・経過）。発火 f ごとに、f と
 * f + ceil((k × 間隔 + DOT_LATER_TICK_DELAY_SECONDS) ÷ 0.017) − 1（k = 1 … floor(維持 ÷ 間隔) − 1）の計 floor(維持 ÷ 間隔) 回。
 * 起点（1 回目の tick の 1f 前）からの時刻に達した最初のフレームで、端数を積み重ねない（C-1683。録画 0081 の 0・88・147・205・264・323・382・441・499・558）。戦闘の終わり（frames）以降も出さない。
 * V-0051: 維持の途中（前の発火から維持秒のうち）の再発火は、tick の刻みを変えずに終わりだけを延ばす（C-0129。クルミの
 * ハッキングの録画 0057〜0062）。刻みは最初の発火のまま続き、最後の発火が単独なら出したはずの最後の tick の時刻まで出る。
 * 再発火が無ければ（ニヒリスターの火傷）、発火ごとの 10 回のまま
 */
export function dotTickFrames(
  fires: readonly number[],
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  firstTick: DotFirstTick = 'atApplication',
): number[] {
  return dotTicks(fires, intervalSeconds, durationSeconds, frames, firstTick).map((t) => t.frame);
}

/** 持続ダメージの 1 tick（フレームと、その時点のスタックの数） */
export type DotTick = { frame: number; stacks: number };

/**
 * 持続ダメージの tick のフレームと、その時点のスタックの数（plan/design-raven-s1.md 4 節・8 節の 1）。
 * フレームの規則は dotTickTracker（dotTickFrames と同じ）。スタックの数は、いまのまとまり（維持の途中の再発火として
 * まとめた発火の列）のうち tick のフレームまでの発火の数（同じフレームの発火も数える）で、maxStacks で止める。
 * 既定の 1 なら、スタックしない持続ダメージ（どの tick も 1）。halfAfterLatest は latestDotTicks、スタックする atApplication は
 * stackingApplicationTicks（付けるたびに刻みを数え直す）。fires は昇順
 */
export function dotTicks(
  fires: readonly number[],
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  firstTick: DotFirstTick = 'atApplication',
  maxStacks = 1,
  /** halfAfterLatest の間隔の実測（ゲーム内のティック）。省略は intervalSeconds */
  tickIntervalFrames?: number,
  /** 消去のフレーム（halfAfterLatest のときだけ） */
  cancels: readonly number[] = [],
): DotTick[] {
  if (firstTick === 'halfAfterLatest')
    return latestDotTicks(
      fires,
      frames,
      maxStacks,
      latestTickIntervalFrames(intervalSeconds, tickIntervalFrames),
      cancels,
    );
  if (firstTick === 'atApplication' && maxStacks > 1)
    return stackingApplicationTicks(fires, intervalSeconds, durationSeconds, frames, maxStacks);
  const tracker = dotTickTracker(intervalSeconds, durationSeconds, frames, firstTick);
  const out: DotTick[] = [];
  let groupFires: number[] = [];
  let groupTicks: number[] = [];
  const flush = (): void => {
    let n = 0;
    for (const frame of groupTicks) {
      while (n < groupFires.length && groupFires[n]! <= frame) n += 1;
      out.push({ frame, stacks: Math.min(n, maxStacks) });
    }
  };
  for (const f of fires) {
    const r = tracker.fire(f);
    if (r.newGroup) {
      flush();
      groupFires = [];
      groupTicks = [];
    }
    groupFires.push(f);
    groupTicks.push(...r.ticks);
  }
  flush();
  return out;
}

/**
 * 持続ダメージが敵に「付いている」区間の列（plan/design-kurumi-s2.md 2.3 節）。まとまり（維持の途中の付け直しで
 * つながった発火の列。dotTickTracker と同じ規則）ごとに、最初の発火のフレームから最後の tick のフレームまで。
 * ほかの窓と同じ [start, end) の半開区間で持つ（plan/design-named-state.md 5.5 節。end は最後の tick の
 * 次のフレーム。含むフレームは両端を含む閉区間のときと同じ）。最後の tick は戦闘の終わりで切らない（終わりの後の判定は起きないので）。
 * fires は昇順
 */
export function dotActiveSpans(
  fires: readonly number[],
  intervalSeconds: number,
  durationSeconds: number,
  firstTick: DotFirstTick = 'atApplication',
): { start: number; end: number }[] {
  // 戦闘の終わりまでの持続（チェーンバインド）は、最初に付いた時から終わりまで（消去は sim/effects/holders/items.ts の
  // closedStateItems が切る）
  if (firstTick === 'halfAfterLatest')
    return fires.length === 0 ? [] : [{ start: fires[0]!, end: Number.POSITIVE_INFINITY }];
  const tracker = dotTickTracker(intervalSeconds, durationSeconds, Number.POSITIVE_INFINITY, firstTick);
  const spans: { start: number; end: number }[] = [];
  for (const f of fires) {
    const r = tracker.fire(f);
    if (r.newGroup) spans.push({ start: f, end: f + 1 });
    const span = spans[spans.length - 1]!;
    span.end = Math.max(span.end, f + 1, ...r.ticks.map((t) => t + 1));
  }
  return spans;
}

/** halfAfterLatest の刻みの間隔（フレーム）。実測の tickIntervalFrames があればそれ、無ければ intervalSeconds */
export function latestTickIntervalFrames(intervalSeconds: number, tickIntervalFrames: number | undefined): number {
  return tickIntervalFrames ?? intervalSeconds * FRAMES_PER_GAME_SECOND;
}

/** halfAfterLatest の、最後に付けたフレーム anchor からの k 回目（0 始まり）の刻みのフレーム（latestDotTicks と 1 パス目のゲージが使う） */
export function latestTickFrame(anchor: number, k: number, intervalFrames: number): number {
  return anchor + Math.round((k + 0.5) * intervalFrames);
}

/**
 * firstTick halfAfterLatest の tick（チェーンバインド。維持は戦闘の終わりまで。plan/design-skill-stage13.md 2.3 節）。
 * 付けるたびに刻みを付け直し、最後に付けたフレーム a から、k 回目（0 始まり）を a + round((k + 0.5) × 間隔) に出す（間隔はゲーム内の
 * ティック。V-0546 で 59.25）。次の付与より前の tick だけが出る。スタックの数は、その tick までの付与の数（maxStacks で止める）。fires は昇順
 */
export function latestDotTicks(
  fires: readonly number[],
  frames: number,
  maxStacks: number,
  intervalFrames: number,
  cancels: readonly number[] = [],
): DotTick[] {
  const out: DotTick[] = [];
  // 消去のフレームより後の tick は出ず、消去の後に付けた時は 1 スタックから（c は anchor 以後の最初の消去）。
  // 消去はそのフレームの判定の後に閉じるので、消去のフレームちょうどの tick は出る（plan/design-skill-stage13.md の論点 13）
  let c = 0;
  let stacks = 0;
  fires.forEach((anchor, i) => {
    for (; c < cancels.length && cancels[c]! < anchor; c++) stacks = 0;
    stacks = Math.min(stacks + 1, maxStacks);
    const next = Math.min(fires[i + 1] ?? frames, c < cancels.length ? cancels[c]! + 1 : frames);
    for (let k = 0; ; k++) {
      const frame = latestTickFrame(anchor, k, intervalFrames);
      if (frame >= next || frame >= frames) break;
      out.push({ frame, stacks });
    }
  });
  return out;
}

/**
 * フレーム frame の判定で敵に付いているスタックの数（frame より前の最後の消去 c の後（c より後）で、frame より前に
 * 付けた数。maxStacks で止める）。消去は、そのフレームの判定（stacksFrom の dot が写す数）の後に閉じるので、frame と同じフレームの消去は見ない
 */
export function dotStacksAt(
  fires: readonly number[],
  cancels: readonly number[],
  maxStacks: number,
  frame: number,
): number {
  const since = Math.max(...cancels.filter((c) => c < frame));
  return Math.min(fires.filter((f) => f > since && f < frame).length, maxStacks);
}

/**
 * まとまりの刻みの形（halfAfterLatest を除く）。offset(k) は起点から k 回目（0 始まり）の tick までのフレーム、lastOffset は 1 つの付与の
 * 最後の tick までのフレーム、durationFrames は付け直しの判定の維持のフレーム（前の付与からこれ未満なら同じまとまり。C-0129）
 */
function dotTickShape(
  intervalSeconds: number,
  durationSeconds: number,
  firstTick: DotFirstTick,
): { offset: (k: number) => number; lastOffset: number; durationFrames: number } {
  const count = Math.floor(durationSeconds / intervalSeconds + 1e-9);
  // afterInterval は付いた 1 間隔後から間隔ごと（k + 1 間隔後。C-0130）。どちらも時刻に達した最初のフレーム（C-1683）
  const offset = (k: number): number =>
    firstTick === 'afterInterval'
      ? gameSecondsToFirstFrame((k + 1) * intervalSeconds)
      : k === 0
        ? 0
        : gameSecondsToFirstFrame(k * intervalSeconds + DOT_LATER_TICK_DELAY_SECONDS) - 1;
  return { offset, lastOffset: offset(count - 1), durationFrames: gameSecondsToFrame(durationSeconds) };
}

/**
 * スタックする atApplication の tick（サクラ：ブルーム・イン・サマーのバーストの持続ダメージ。plan/design-sakura-bis.md 8.3 節）。
 * フレームは付けるたびに刻みを数え直す形（restartDotTicks）で、付けたフレームの tick は付けた 1 スタックぶん、ほかの tick はその時点の
 * スタックの数（前の付与から維持のフレーム以上空いた付与は 1 スタックから数える。maxStacks で止める）。fires は昇順
 */
function stackingApplicationTicks(
  fires: readonly number[],
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  maxStacks: number,
): DotTick[] {
  const { durationFrames } = dotTickShape(intervalSeconds, durationSeconds, 'atApplication');
  const stacksAfter: number[] = [];
  fires.forEach((f, i) =>
    stacksAfter.push(i > 0 && f - fires[i - 1]! < durationFrames ? Math.min(stacksAfter[i - 1]! + 1, maxStacks) : 1),
  );
  let i = -1;
  return restartDotTicks(fires, intervalSeconds, durationSeconds, frames, 'atApplication').map((frame) => {
    while (i + 1 < fires.length && fires[i + 1]! <= frame) i += 1;
    return { frame, stacks: fires[i] === frame ? 1 : stacksAfter[i]! };
  });
}

/**
 * 付け直しのたびに刻みを数え直す持続ダメージ（restartOnReapply。plan/design-chance-dot-damage.md 9 節）の tick のフレーム。発火 f ごとに
 * f + offset(k)（k = 0 … floor(維持 ÷ 間隔) − 1。dotTickTracker と同じ刻み）を、次の発火のフレームより前と戦闘の終わりより前だけ出す
 * （次の発火と同じフレームの tick は、次の発火の tick の 1 つ）。fires は昇順
 */
export function restartDotTicks(
  fires: readonly number[],
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  firstTick: DotFirstTick = 'atApplication',
): number[] {
  // 確率 1 の期待値の tick と同じ（後の発火が tick 以前にあると重みが 0 になって打ち切る）
  const sure = fires.map((frame) => ({ frame, q: 1 }));
  return chanceDotTicks(sure, intervalSeconds, durationSeconds, frames, firstTick, true).map((t) => t.frame);
}

/** 確率のきっかけの dot の 1 回の機会（発火のフレームと、その発で付く確率） */
export type ChanceDotFire = { frame: number; q: number };

/** 確率のきっかけの dot の重みつきの tick（フレームと、その tick が出る確率） */
export type ChanceDotTick = { frame: number; weight: number };

/** 起点のまとまりを追うのをやめる、生きている確率の和（切り捨てた tick の確率の誤差はこれ以下） */
const CHANCE_DOT_EPSILON = 1e-12;

/**
 * 確率のきっかけの dot の期待値の tick（plan/design-chance-dot-damage.md 3.1 節）。機会 i（fᵢ・qᵢ。昇順）で独立に付くとき、
 * dotTicks と同じ規則（維持の途中の付け直しは刻みを変えず終わりを延ばす。C-0129）で出る tick の期待値を、起点ごとの tick に
 * 「その tick が出る確率」の重みを付けて返す（フレームの昇順。同じフレームに起点の違う tick が並ぶ）。
 * 発 a が起点になる確率は q_a × Π (1 − qⱼ)（a の前の維持のフレームの中の機会）。起点 a のまとまりは、最後に付いた発 j の後の維持の
 * フレームの中の発 i で確率 qᵢ × Π_{j < m < i} (1 − q_m) で延び、どれも付かなければ j で終わる。起点 a の k 回目の tick（τ）は、最後の付与 j が
 * τ ≤ fⱼ + lastOffset のとき出る。起点になる確率 × 生きている確率の和が CHANCE_DOT_EPSILON を切ったら、その起点を追うのをやめる。halfAfterLatest は書けない
 */
export function chanceDotTicks(
  fires: readonly ChanceDotFire[],
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  firstTick: DotFirstTick = 'atApplication',
  /** 付け直しのたびに刻みを数え直す（restartOnReapply）。省略は C-0129 の形 */
  restart = false,
): ChanceDotTick[] {
  if (firstTick === 'halfAfterLatest') throw new RangeError('a chance dot cannot use halfAfterLatest');
  const { offset, lastOffset, durationFrames } = dotTickShape(intervalSeconds, durationSeconds, firstTick);
  const live = fires.filter((x) => x.frame < frames && x.q > 0);
  if (restart) return restartChanceDotTicks(live, offset, lastOffset, frames);
  const out: ChanceDotTick[] = [];
  for (let a = 0; a < live.length; a++) {
    const fa = live[a]!.frame;
    // 起点になる確率: a で付き、a の前の維持のフレームの中の機会でどれも付かない（付け直しの判定は前の付与からの経過だけで決まる）
    let start = live[a]!.q;
    for (let j = a - 1; j >= 0 && fa < live[j]!.frame + durationFrames; j--) start *= 1 - live[j]!.q;
    if (start <= CHANCE_DOT_EPSILON) continue;
    // まとまりの最後の付与の分布（添字 → 確率）。alive は延びうるもの、ended は終わったもの（最後の付与の昇順）
    let alive: { j: number; p: number }[] = [{ j: a, p: 1 }];
    const ended: { j: number; p: number }[] = [];
    for (let i = a + 1; i < live.length && alive.length > 0; i++) {
      const fi = live[i]!.frame;
      // i より前に維持が切れた最後の付与は、そこで終わる（alive は付与の昇順なので前から）
      let gone = 0;
      while (gone < alive.length && fi >= live[alive[gone]!.j]!.frame + durationFrames) ended.push(alive[gone++]!);
      if (gone > 0) alive.splice(0, gone);
      if (alive.length === 0) break;
      const q = live[i]!.q;
      let joined = 0;
      let total = 0;
      for (const s of alive) {
        joined += s.p * q;
        s.p *= 1 - q;
        total += s.p;
      }
      if (joined > 0) alive.push({ j: i, p: joined });
      // 起点になる確率を掛けた、この起点の残りの tick の重みが誤差の幅を切ったら追うのをやめる
      if (start * (total + joined) < CHANCE_DOT_EPSILON) alive = [];
    }
    ended.push(...alive);
    // tick τ が出る確率 = 最後の付与 j が τ − lastOffset ≤ fⱼ の確率の和（後ろからの累積）
    const lastFrames = ended.map((s) => live[s.j]!.frame);
    const suffix = new Array<number>(ended.length + 1).fill(0);
    for (let m = ended.length - 1; m >= 0; m--) suffix[m] = suffix[m + 1]! + ended[m]!.p;
    let m = 0;
    for (let k = 0; ; k++) {
      const tick = fa + offset(k);
      if (tick >= frames) break;
      while (m < ended.length && lastFrames[m]! + lastOffset < tick) m++;
      if (m >= ended.length) break;
      const weight = start * suffix[m]!;
      if (weight > CHANCE_DOT_EPSILON) out.push({ frame: tick, weight });
    }
  }
  return out.sort((x, y) => x.frame - y.frame);
}

/**
 * 付け直しのたびに刻みを数え直す形の期待値の tick: 機会 a の k 回目の tick（τ = f_a + offset(k)）は、a で付き、a の後で τ 以前の
 * 機会でどれも付かないとき出る。重みは q_a × Π_{i > a, fᵢ ≤ τ} (1 − qᵢ)
 */
function restartChanceDotTicks(
  live: readonly ChanceDotFire[],
  offset: (k: number) => number,
  lastOffset: number,
  frames: number,
): ChanceDotTick[] {
  const out: ChanceDotTick[] = [];
  live.forEach((x, a) => {
    let weight = x.q;
    let i = a + 1;
    for (let k = 0; ; k++) {
      const o = offset(k);
      const tick = x.frame + o;
      if (o > lastOffset || tick >= frames) break;
      for (; i < live.length && live[i]!.frame <= tick; i++) weight *= 1 - live[i]!.q;
      if (weight <= CHANCE_DOT_EPSILON) break;
      out.push({ frame: tick, weight });
    }
  });
  return out.sort((p, q) => p.frame - q.frame);
}

/** 発火を 1 つずつ受けて、新しく決まった tick のフレームを返す（newGroup は新しいまとまりの最初の発火か） */
export type DotTickTracker = {
  /** restart なら、維持の途中の再発火でも刻みを数え直し、frame からの tick を全部返す（持続回復だけが使う） */
  fire(frame: number, restart?: boolean): { ticks: number[]; newGroup: boolean };
  /** まとまりがフレーム frame に続いていれば、終わりを by フレーム延ばし、増えた tick を返す（持続回復だけが使う） */
  extend(frame: number, by: number): number[];
};

/**
 * 持続ダメージのまとまりの規則を 1 か所に置いた追跡（plan/design-raven-s1.md 8 節の 2）。dotTicks（ループの後）と
 * 1 パス目のゲージの予約（sim/frame/firstPass.ts。ループの中）の両方が使う。発火は昇順に渡す。
 * 新しいまとまりなら起点から終わりまで、維持の途中の再発火（付け直し）なら延びた分だけの tick を返す。返した tick は変わらない
 * （終わりは延びるだけ）。返す tick が発火より前になることがある（atApplication で、最後の tick の位置が維持より短いとき）ので、
 * ループの中で後から予約する使い方は afterInterval で維持が間隔の整数倍のときだけ（skills/resolve/dot.ts の resolveDotEffects が見る）。
 * 持続回復（sim/effects/holders/hpViews.ts）は、延長より前の tick を延長のフレームに当てる。吸収回復の予約（firstPass/lifesteal.ts）は
 * atApplication でも使い、付き直しより前の tick は数えない
 */
export function dotTickTracker(
  intervalSeconds: number,
  durationSeconds: number,
  frames: number,
  firstTick: DotFirstTick = 'atApplication',
): DotTickTracker {
  const { offset, lastOffset, durationFrames } = dotTickShape(intervalSeconds, durationSeconds, firstTick);
  let active = false;
  let anchor = 0;
  let last = 0;
  let k = 0;
  const ticksToEnd = (): number[] => {
    const end = last + lastOffset;
    const ticks: number[] = [];
    for (;;) {
      // 1 回目の後は、k 回目の時刻を起点から数える（間隔の切り上げを積み重ねない）
      const tick = anchor + offset(k);
      if (tick > end || tick >= frames) break;
      ticks.push(tick);
      k += 1;
    }
    return ticks;
  };
  return {
    extend(frame, by) {
      if (!active || frame >= last + durationFrames) return [];
      last += by;
      return ticksToEnd();
    },
    fire(frame, restart = false) {
      // 維持の途中の再発火は、まとまりの最初の発火を刻みの起点のまま、終わりだけを延ばす（C-0129）
      const newGroup = !active || frame >= last + durationFrames;
      if (newGroup || restart) {
        active = true;
        anchor = frame;
        k = 0;
      }
      // 延ばした終わりは、付き直しで縮めない
      last = newGroup ? frame : Math.max(last, frame);
      return { ticks: ticksToEnd(), newGroup };
    },
  };
}
