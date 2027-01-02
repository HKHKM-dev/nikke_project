// トリガーの判定を 1 か所にする（plan/design-stage10.md 1.2 節）。
// フレームごとの出来事（射撃・バーストの発動・フルバーストの開始 / 終了・ゲージ満タン・回復を受けた（healed））を 1 つずつ受け取り、
// そのフレームにトリガーが発火したかを返す。回数トリガーの数え上げもここに持つ。
//   - 1 パス目のフレームループ（sim/frame/firstPass.ts）は、出来事が起きるたびに流す（持ち主ごとの一覧の件。sim/effects/holders.ts）。
//   - バッチの triggerFrames（sim/effects/triggerFrames.ts）は、確定した射撃の列と時刻表を同じ出来事の列に直して流し直す（倍率ダメージの発動）。
// どちらも同じコードを通るので、ループの中で見た発火と、倍率ダメージの発火が食い違わない。
// フルバーストの開始 / 終了の出来事は、そのフルバーストを開いたチェーンの枠（burstUsers。発火の文脈）も持つ（plan/design-stage11.md 3 節）。
import {
  effectFrameOf,
  hitFramesOf,
  stageEnterFrameOf,
  type BurstActivation,
  type BurstSchedule,
  type BurstScheduleModel,
  type BurstStepKey,
} from '../burst/schedule.ts';
import { fullChargeFrameSet, type ShotLog } from '../frame/shots.ts';
import {
  isResolvedApplied,
  isResolvedCounterUp,
  isResolvedStacks,
  isResolvedBuffApplied,
  isResolvedEventCount,
  isResolvedFullStack,
  isResolvedTimer,
  isResolvedWeaponChangeEnd,
  isResolvedReloadEnd,
  isResolvedCoverHealed,
  isResolvedSkillFired,
  isResolvedSelfHpAtMost,
  isResolvedAdjacentHp,
  isResolvedShotCount,
  type ResolvedShotCountTrigger,
  type ResolvedTrigger,
} from '../../skills/resolve.ts';
import type { FireContext } from '../../skills/targets.ts';
import {
  burstUsersEventOf,
  isChargeFullTrigger,
  isChargeHeldTrigger,
  isChargeTickTrigger,
  isCounterFullTrigger,
  isEndedTrigger,
  isStateCountWindow,
  isSummonAttackTrigger,
  type EndedTrigger,
  type ShotCountKind,
} from '../../skills/types.ts';
import type { NamedStateId } from '../../skills/states.ts';
import { GAME_SECONDS_PER_FRAME } from '../../time.ts';
import type { QuietWatch } from '../frame/quiet/watch.ts';

/** 1 枠の 1 回の射撃 */
export type ShotEvent = {
  /** この射撃で残弾が 0 になったか（マガジンの最後の発） */
  lastShot: boolean;
  /**
   * 「最後の弾丸」のきっかけ（回数の種類 lastShot）になる発か。二丁持ちはマガジンの最後の銃口の数の発
   * （weapons.ts の lastBulletShotsOf）。省略は lastShot と同じ
   */
  lastBullet?: boolean;
  /** チャージ武器のフルチャージの発か（fullChargeShot の回数に足す。部分チャージの発とチャージしない武器の発は false） */
  fullCharge: boolean;
  /**
   * チャージ武器の部分チャージの発か（射撃の列の partialShots。partialChargeShot の回数に足す。plan/design-crust.md 2.1 節）。
   * 省略は false
   */
  partialCharge?: true;
  /**
   * この射撃の命中の期待値（弾丸命中率。SG は 1。plan/design-ludmilla-wo.md 2.3 節）。
   * normalHit の回数に足す
   */
  hits: number;
  /** 同 2.2 節: この射撃のコアの命中の期待値（弾丸命中率 × コア命中率。敵にコアが無ければ 0）。coreHit の回数に足す */
  coreHits: number;
  /**
   * この射撃のクリティカルの命中の期待値（命中の期待値 × その発の
   * 通常攻撃の会心率。上限 1。plan/design-new-chars-1029.md 5.7 節）。critHit の回数に足す。省略は 0
   */
  critHits?: number;
  /**
   * この射撃の当たったペレットのクリティカルの期待値（当たったペレットの数 × その発の通常攻撃の会心率。plan/design-k.md 2.2 節）。
   * critPelletHit の回数に足す。省略は 0
   */
  critPellets?: number;
  /**
   * この射撃で的に当たったペレットの数（期待値か、録画で数えた入力。plan/design-pellet-hit.md 2 節）。
   * pelletHit の回数に足す。省略は hits（1 ペレットの武器）
   */
  pellets?: number;
  /**
   * 使用武器の変更で持ち替えた武器で撃った射撃か
   * （weaponChangeShot の回数に足す。plan/design-true-damage-element.md 9.6 節）。省略は false
   */
  weaponChange?: boolean;
  /**
   * この射撃で減らした残弾（teamAmmo の回数に足す。plan/design-cinderella-cw.md 2.3 節）。省略は 1、装弾数無限の発は 0。1 パス目の射手と、
   * 流し直し（replayEvents。射撃の列の infiniteAmmoShotFrames）が書く
   */
  ammo?: number;
  /**
   * 同じフレームに撃った発の数（MG の撃ち始めの 2 発。plan/design-mg-two-shots-frame.md 3 節の案 1A）。省略は 1。同じフレームの発は、
   * 命中・コア・会心・ペレット・使用武器の変更・装弾数無限が同じなので 1 つにまとめ、「最後の弾丸」（lastShot・lastBullet）は最後の発のもの。
   * 回数の量はこの数を掛けた値で、回数のきっかけはまたいだ N の倍数の数だけ発火し、確率のきっかけは発の数だけ機会を積む
   */
  shots?: number;
};

/** 射撃の出来事の、同じフレームの発の数（ShotEvent.shots。省略は 1） */
export function shotsOf(shot: ShotEvent): number {
  return shot.shots ?? 1;
}

/**
 * 同じフレームの前の発の出来事 prev に、続けて撃った発の出来事 next を足す（ShotEvent.shots）。命中・コア・会心・ペレットは発の平均
 * （撃ち始めの外れで発ごとに違いうる。回数の量は平均 × 発の数で和に合う。plan/design-mg-start-misses.md 3 節）、ほかは後の発のもの
 */
export function addSameFrameShot(prev: ShotEvent, next: ShotEvent): ShotEvent {
  const n = shotsOf(prev);
  return {
    ...next,
    hits: shotMean(prev.hits, next.hits, n),
    coreHits: shotMean(prev.coreHits, next.coreHits, n),
    critHits: optionalShotMean(prev.critHits, next.critHits, n),
    critPellets: optionalShotMean(prev.critPellets, next.critPellets, n),
    pellets: optionalShotMean(prev.pellets, next.pellets, n),
    shots: n + 1,
  };
}

/** n 発の平均 a に 1 発 b を足した平均（同じ値ならそのまま） */
function shotMean(a: number, b: number, n: number): number {
  return a === b ? b : (a * n + b) / (n + 1);
}

/** shotMean の、省略のある欄（どちらかが省略なら後の発の値） */
function optionalShotMean(a: number | undefined, b: number | undefined, n: number): number | undefined {
  return a === undefined || b === undefined ? b : shotMean(a, b, n);
}

/**
 * 発の出来事。ShotEvent はどれもここで作る（任意の欄も省かずに undefined で型の順に書き、1 パス目の発と流し直しの発の形を 1 つにする）
 */
export function shotEventOf(
  lastShot: boolean,
  lastBullet: boolean | undefined,
  fullCharge: boolean,
  partialCharge: boolean,
  hits: number,
  coreHits: number,
  critHits: number | undefined,
  critPellets: number | undefined,
  pellets: number | undefined,
  weaponChange: boolean,
  infiniteAmmo: boolean,
): ShotEvent {
  return {
    lastShot,
    lastBullet,
    fullCharge,
    partialCharge: partialCharge ? true : undefined,
    hits,
    coreHits,
    critHits,
    critPellets,
    pellets,
    weaponChange: weaponChange ? true : undefined,
    ammo: infiniteAmmo ? 0 : undefined,
  };
}

/**
 * 確率のきっかけの 1 発で付く確率 min(1, 確率 × その発の回数の量)。回数の量が 0 の発は 0（機会にしない）。同じフレームの発（ShotEvent.shots）は、
 * 1 発ずつの確率で発の数だけ機会を積む（呼ぶ側）。plan/design-soldier-eg.md 3.1 節
 */
export function chanceQ(trigger: { count: ShotCountKind; chance: number }, shot: ShotEvent): number {
  const weight = oneShotWeight(trigger.count, shot);
  return weight > 0 ? Math.min(1, trigger.chance * weight) : 0;
}

/**
 * 1 回の射撃の出来事が、その回数トリガーの回数に足す量（plan/design-ludmilla-wo.md 2.2・2.3 節）。同じフレームの発（ShotEvent.shots）は
 * 1 発の量 × 発の数。最後の弾丸は最後の発だけ
 */
export function shotCountWeight(kind: ShotCountKind, shot: ShotEvent): number {
  const one = oneShotWeight(kind, shot);
  return kind === 'lastShot' || kind === 'lastShotOnce' ? one : one * shotsOf(shot);
}

/** 同じフレームの発（ShotEvent.shots）の 1 発が、その回数トリガーの回数に足す量 */
function oneShotWeight(kind: ShotCountKind, shot: ShotEvent): number {
  switch (kind) {
    case 'normalShot':
      return 1;
    case 'normalHit':
      return shot.hits;
    case 'coreHit':
      return shot.coreHits;
    // コアでない命中（plan/design-guillotine-ws.md 2.1 節）
    case 'nonCoreHit':
      return Math.max(0, shot.hits - shot.coreHits);
    case 'critHit':
      return shot.critHits ?? 0;
    case 'critPelletHit':
      return shot.critPellets ?? 0;
    case 'fullChargeShot':
      return shot.fullCharge ? 1 : 0;
    case 'partialChargeShot':
      return shot.partialCharge === true ? 1 : 0;
    case 'lastShot':
      return (shot.lastBullet ?? shot.lastShot) ? 1 : 0;
    // 二丁持ちでもマガジンの最後の発だけ（plan/design-k.md 2.4 節）
    case 'lastShotOnce':
      return shot.lastShot ? 1 : 0;
    case 'weaponChangeShot':
      return shot.weaponChange === true ? 1 : 0;
    case 'pelletHit':
      return shot.pellets ?? shot.hits;
    case 'teamAmmo':
      return shot.ammo ?? 1;
    // 味方全体の命中は、1 発の量は命中（全員の発の和は createStateWindowTracker が足す）
    case 'teamHit':
      return shot.hits;
  }
}

/** 枠のその状態の件のうち、maxStart までに始まり frame にまだ続く件の始まりの最小（無ければ undefined） */
export type HeldStartOf = (state: NamedStateId, frame: number, maxStart: number) => number | undefined;

/** 件の列のうち、maxStart までに始まり frame にまだ続く件の始まりの最小（無ければ undefined。HeldStartOf の中身） */
export function earliestHeldStart(
  items: Iterable<{ start: number; end: number }>,
  frame: number,
  maxStart: number,
): number | undefined {
  let start: number | undefined;
  for (const it of items)
    if (it.start <= maxStart && frame < it.end && (start === undefined || it.start < start)) start = it.start;
  return start;
}

/** 1 フレームの、自分を含む編成の全員の発の回数の量の和（teamAmmo・teamHit） */
export function teamShotWeight(kind: ShotCountKind, shots: readonly (ShotEvent | null)[]): number {
  let sum = 0;
  for (const x of shots) if (x) sum += shotCountWeight(kind, x);
  return sum;
}

/**
 * 自分の状態の間だけ数える回数のきっかけ（during: { state }。plan/design-grave.md 2.4 節。V-0735）。その状態の件が効いていて、
 * 効果の条件（付与の condition。「完全計算かつ過熱I 状態の時に限り」の過熱I。その発で付いた分も入れる）を満たす発だけを数え、件が新しく
 * 始まったら 0 から数え直す（付き直しで件が続いている間は数え直さない）。N の倍数に届いた発で発火する（回数の量は shotCountWeight）。
 * 味方全体の命中（teamHit）は、そのフレームの全員の発の量を足す（自分が撃たないフレームも。plan/design-elegg-bs.md 2.1 節）。
 * 件の一覧（sim/effects/holders/sources.ts の stateWindowFires）と、倍率ダメージの発動（sim/skillHits.ts）が使う
 */
export function createStateWindowTracker(
  trigger: ResolvedShotCountTrigger,
  slotIndex: number,
  state: NamedStateId,
  startOfHeld: HeldStartOf,
  conditionState?: NamedStateId,
): TriggerTracker {
  const team = trigger.count === 'teamHit';
  // 周期の中の位置（phase）は、数え直す時に回数を every − phase から始め、every の倍数の判定のまま phase 回目に発火させる
  // （plan/design-fortune-mate.md 2.1 節）
  const origin = trigger.phase === undefined ? 0 : trigger.every - trigger.phase;
  let count = origin;
  let from: number | undefined;
  return (ev) => {
    const shot = ev.shots[slotIndex];
    const weight = team ? teamShotWeight('teamHit', ev.shots) : shot ? shotCountWeight(trigger.count, shot) : 0;
    if (weight <= 0) return 0;
    // 窓は前のフレームまでに付いた件で見る（同じフレームに付いた件が見えるかを、件の登録の中で読む付与と、登録の後に読む弾丸チャージ
    // でそろえる。plan/design-fortune-mate.md 2.2 節）
    const start = startOfHeld(state, ev.frame, ev.frame - 1);
    if (start === undefined) return 0;
    if (start !== from) {
      from = start;
      count = origin;
    }
    // その発で付いた状態（同じ発の回数のきっかけで前に書いた付与。件は次のフレームから）も条件に入れる（V-0735: 過熱I を付けた発も
    // 過熱II の回数に、過熱II を付けた発も過熱III の回数に数える）。条件は自分の状態があるかだけ（skills/parse/state.ts）で、段 1.5 の件も
    // そのフレームに付いた件を見る
    if (conditionState !== undefined && startOfHeld(conditionState, ev.frame, ev.frame + 1) === undefined) return 0;
    // 全員の発の和は 1 フレームで N を超えうるので、teamAmmo と同じく、N の倍数を越えたら 1 回だけ発火する
    if (team) {
      const fired = crossedMultiples(count, weight, trigger.every) > 0;
      count += weight;
      return fired ? 1 : 0;
    }
    const next = advanceShotCount(count, weight, trigger.every, shot?.shots);
    count = next.count;
    return next.fires;
  };
}

/** 期待値の累計の端数の誤差の許し（N の倍数をまたいだかの判定にだけ使う） */
const COUNT_EPSILON = 1e-9;

/**
 * 回数の累計 count に、射撃の出来事の量 weight を足した値と、この出来事で越えた N（every）の倍数の数（発火の数）。整数の量（射撃の回数・
 * ペレットの数）なら「累計が every の倍数に届いた射撃」と同じ（ちょうど倍数になった射撃も発火する。C-0408）。期待値の量は、累計が
 * every の倍数を越えた射撃で発火する。1 発では 2 回は発火しないので、1 発の量（weight ÷ 同じフレームの発の数 shots。ShotEvent.shots）が
 * every を超えたら RangeError（pelletHit の N がペレット数より小さい定義。plan/design-pellet-hit.md 2 節）。同じフレームの発は、
 * 1 発ずつ続けて数えたのと同じ数だけ発火する（plan/design-mg-two-shots-frame.md 3 節の案 1A）
 */
export function advanceShotCount(
  count: number,
  weight: number,
  every: number,
  shots = 1,
): { count: number; fires: number } {
  if (weight <= 0) return { count, fires: 0 };
  if (weight / shots > every + COUNT_EPSILON) {
    throw new RangeError(`a count trigger got ${weight / shots} in one shot, more than every (${every})`);
  }
  return { count: count + weight, fires: crossedMultiples(count, weight, every) };
}

/**
 * 射撃の出来事 shot を、回数の種類 kind で数える advanceShotCount（量は shotCountWeight、同じフレームの発の数は shotsOf）。
 * 当たったペレットのクリティカルは、1 発で N の倍数をまたいだ数だけ発火する（plan/design-k.md 2.2 節）
 */
export function countShotEvent(
  count: number,
  kind: ShotCountKind,
  shot: ShotEvent,
  every: number,
): { count: number; fires: number } {
  const weight = shotCountWeight(kind, shot);
  if (kind === 'critPelletHit') return { count: count + weight, fires: crossedMultiples(count, weight, every) };
  return advanceShotCount(count, weight, every, shotsOf(shot));
}

/** 累計 count に weight を足すと、N（every）の倍数をいくつまたぐか（端数の誤差は COUNT_EPSILON で許す） */
export function crossedMultiples(count: number, weight: number, every: number): number {
  return Math.floor((count + weight) / every + COUNT_EPSILON) - Math.floor(count / every + COUNT_EPSILON);
}

/** 1 フレームの出来事 */
export type FrameEvents = {
  frame: number;
  /** 枠ごとの射撃。撃たなかった枠・空枠は null */
  shots: readonly (ShotEvent | null)[];
  /** このフレームのバーストの発動（時刻表の順） */
  activations: readonly BurstActivation[];
  /**
   * このフレームに効果が発火したバーストの発動（effectFrameOf がこのフレーム。plan/design-burst-landing.md 2 節）。
   * 自分の burstUse・{ count: burstUse } はこちらで判定する。遅れの無いキャラは activations と同じ
   */
  burstEffects: readonly BurstActivation[];
  /**
   * このフレームにバーストの倍率ダメージがヒットした発動（hitFramesOf のどれかがこのフレーム。分かれたヒットはそれぞれ。
   * plan/design-elegg.md 8.9 節・plan/design-burst-hit-reapply.md 5 節）。トリガー burstHit が見る。省略は無し
   */
  burstHits?: readonly BurstActivation[];
  fullBurstStart: boolean;
  /** フルバーストが終わった（戦闘時間で切られた最後の窓の end = frames は来ない） */
  fullBurstEnd: boolean;
  gaugeFull: boolean;
  /** 始まった / 終わったフルバーストを開いたチェーンの枠（FullBurstWindow.burstUsers）。無ければ空 */
  fullBurstStartUsers: readonly number[];
  fullBurstEndUsers: readonly number[];
  /** 枠ごとに、このフレームに回復を受けたか（heal 効果の対象になった） */
  healed: readonly boolean[];
  /**
   * 枠ごとに、このフレームにほかの枠が発動した回復を受けたか（healed のうち、出どころが自分でないもの。トリガー healedByOthers。
   * plan/design-heal-trigger-vocab.md 2.2 節）。省略は無し
   */
  healedByOthers?: readonly boolean[];
  /**
   * このフレームにフルスタックになって外れた状態（持ち主の枠と状態。plan/design-skill-stage3.md 1.3 節）。1 パス目が
   * 回復の前に件の一覧から出す（sim/effects/holders/read.ts の consumeFullStacks）。流し直し（replayEvents）では作らない。1 パス目で当てる
   * 効果（回復・使用武器の変更・弾丸チャージ・timed・状態の付与・解除）はこれを見て、2 パス目の倍率ダメージは 1 パス目の履歴の
   * fullStacks のフレームで発火する（sim/skillHits.ts。plan/design-phantom.md 2.2 節）。省略は無し
   */
  fullStacks?: readonly FullStackEvent[];
  /**
   * このフレームに使用武器の変更（撃ち切り）が終わって基礎の武器に戻った枠
   * （ShotLog.weaponChangeEnds。plan/design-skill-stage11.md 2.2.1 節）。トリガー { weaponChangeEnd } が見る。省略は無し
   */
  weaponChangeEnds?: readonly number[];
  /**
   * このフレームに基礎の武器のリロードを込め終えた枠（ShotLog.reloadEnds。
   * 込め終えたフレームの次のフレーム。plan/design-skill-stage16.md 2.2 節）。トリガー { reloadEnd } が見る。省略は無し
   */
  reloadEnds?: readonly number[];
  /**
   * 枠ごとに、このフレームに遮蔽物 HP 回復（coverHeal）を受けたか（plan/design-skill-stage17.md 2.1 節）。届くフレームは
   * 回復と同じ（sim/effects/heals.ts の healFrameOf）。トリガー { coverHealed } が見る。流し直し（replayEvents）では作らないので、このきっかけは
   * 1 パス目が件を登録する timed にだけ書ける。省略は無し
   */
  coverHealed?: readonly boolean[];
  /**
   * このフレームに、前のフレームの自分のスロットの発動（クールタイムの印のある周期。1 パス目の記録）を知らせる枠とスロット
   * （plan/design-centi.md 2.2 節）。トリガー { skillFired } が見る。流し直し（replayEvents）では作らないので、このきっかけは
   * 1 パス目が件を登録する timed にだけ書ける。省略は無し
   */
  skillFired?: readonly { slotIndex: number; skill: 'skill1' | 'skill2' }[];
  /**
   * このフレームに発動の結果進んだ段階（sim/burst/schedule.ts の
   * stageEnterFrameOf がこのフレーム。段階 3 は六角形の替わり目。plan/design-skill-stage14.md 2.8 節）。トリガー burstStage{N}Enter が見る。省略は無し
   */
  stageEntries?: readonly BurstStepKey[];
  /**
   * このフレームに溜めの周期が来た枠と間隔（ShotLog.chargeTicks。plan/design-skill-stage14.md 2.1 節）。
   * トリガー { chargeTick } が見る。省略は無し
   */
  chargeTicks?: readonly ChargeTickEvent[];
  /** 同 2.6 節: このフレームに溜めが満ちた枠（ShotLog.chargeFullFrames）。トリガー { chargeFull } が見る。省略は無し */
  chargeFulls?: readonly number[];
  /** このフレームに、フルチャージを保ってきっかけ { chargeHeld } が起きた枠（1 パス目の ShotLog.chargeHeldFrames） */
  chargeHelds?: readonly number[];
};

/** 開いた・閉じたチェーンの枠が無いときの、共有の空の列 */
const NO_USERS: readonly number[] = Object.freeze([]);

/**
 * 出来事の無いフレームの FrameEvents。FrameEvents はどれもここで作り、欄は後から代入する（任意の欄も省かずに undefined で
 * 書くので、作る所によらず形が 1 つになり、毎フレーム読む側の最適化を崩さない）。activations・burstEffects は省くと作るたびに新しい列
 */
export function emptyFrameEvents(
  frame: number,
  shots: readonly (ShotEvent | null)[],
  healed: readonly boolean[],
  activations: readonly BurstActivation[] = [],
  burstEffects: readonly BurstActivation[] = [],
): FrameEvents {
  return {
    frame,
    shots,
    activations,
    burstEffects,
    burstHits: undefined,
    fullBurstStart: false,
    fullBurstEnd: false,
    gaugeFull: false,
    fullBurstStartUsers: NO_USERS,
    fullBurstEndUsers: NO_USERS,
    healed,
    healedByOthers: undefined,
    fullStacks: undefined,
    weaponChangeEnds: undefined,
    reloadEnds: undefined,
    coverHealed: undefined,
    skillFired: undefined,
    stageEntries: undefined,
    chargeTicks: undefined,
    chargeFulls: undefined,
    chargeHelds: undefined,
  };
}

/**
 * 射撃のほかの出来事が無いフレームか（plan/design-register-quiet-frames.md 3.1 節）。フレーム 0（戦闘開始）は出来事のあるフレームに数える。
 * healedByOthers は見ない: 出来事を作る側（1 パス目の markHealed と replayEvents）が、healed の立った枠にだけ立てる。
 * FrameEvents に欄を足したら、ここで見るか、見ない欄（shotsOnlyPoll.test.ts）に入れる
 */
export function isShotsOnlyFrame(ev: FrameEvents): boolean {
  return (
    ev.frame !== 0 &&
    ev.activations.length === 0 &&
    ev.burstEffects.length === 0 &&
    ev.burstHits === undefined &&
    !ev.fullBurstStart &&
    !ev.fullBurstEnd &&
    !ev.gaugeFull &&
    ev.fullStacks === undefined &&
    ev.weaponChangeEnds === undefined &&
    ev.reloadEnds === undefined &&
    ev.skillFired === undefined &&
    ev.stageEntries === undefined &&
    ev.chargeTicks === undefined &&
    ev.chargeFulls === undefined &&
    ev.chargeHelds === undefined &&
    !ev.healed.includes(true) &&
    (ev.coverHealed === undefined || !ev.coverHealed.includes(true))
  );
}

/**
 * 射撃のほかの出来事が無いフレーム（isShotsOnlyFrame）で、きっかけの追い手を呼ぶ要があるか（同 3.1・3.2 節）。
 *   - never: 呼ばなくてよい。追い手は射撃のほかの出来事の欄だけを読み、出来事が無ければ状態を変えずに false を返す
 *   - ownShot: 自分の枠が撃ったフレームだけ呼べばよい。自分の発が無ければ、数を変えずに false を返す
 *   - always: 毎フレーム呼ぶ
 * 追い手を作る枝（trackerBody）が、追い手と一緒に返す
 */
export type ShotsOnlyPoll = 'never' | 'ownShot' | 'always';

/** 溜めの周期の発火（枠と間隔の秒） */
export type ChargeTickEvent = { slotIndex: number; everySeconds: number };

/** フルスタックになって外れた状態 */
export type FullStackEvent = { slotIndex: number; state: NamedStateId };

/** フルスタックの消費の記録（1 パス目の履歴。2 パス目の倍率ダメージのきっかけ { fullStack } が読む。plan/design-phantom.md 2.2 節） */
export type FullStackRecord = FullStackEvent & { frame: number };

/** 回復の記録。frame に slotIndex の枠が sourceSlotIndex の heal 効果で回復を受けた */
export type HealRecord = {
  frame: number;
  sourceSlotIndex: number;
  slotIndex: number;
};

const STAGE_OF: Record<'burstStage1Enter' | 'burstStage2Enter' | 'burstStage3Enter', BurstStepKey> = {
  burstStage1Enter: 'Step1',
  burstStage2Enter: 'Step2',
  burstStage3Enter: 'Step3',
};

/**
 * 1 つのトリガーの発火判定。フレームの昇順に呼ぶ（出来事の無いフレームは飛ばしてよい）。このフレームの発火の数（真偽は 1・0。数は fireCount）を
 * 返す。2 以上になるのは、同じフレームの発（ShotEvent.shots）の回数・確率のきっかけと、当たったペレットのクリティカル（critPelletHit）
 */
export type TriggerTracker = (ev: FrameEvents) => number | boolean;

/** TriggerTracker の返す値の、発火の数 */
export function fireCount(fired: number | boolean): number {
  return typeof fired === 'number' ? fired : fired ? 1 : 0;
}

/**
 * 射撃の回数のきっかけの、フレームごとの間隔（N。plan/design-skill-stage12.md 2.4 節）。回数の間隔の変更
 * （cycleEvery の shotCounts）の窓の中ならその間隔、外なら undefined（きっかけの N のまま）。通算の回数は変えない
 */
export type ShotCountEveryAt = (frame: number) => number | undefined;

/** 間隔の変更の窓（[start, end)・窓の中の間隔）の列から ShotCountEveryAt を作る。重なった窓は小さいほうの間隔 */
export function everyAtOf(
  windows: readonly { start: number; end: number; every: number }[],
): ShotCountEveryAt | undefined {
  if (windows.length === 0) return undefined;
  return (frame) => {
    let every: number | undefined;
    for (const w of windows) {
      if (w.start <= frame && frame < w.end) every = every === undefined ? w.every : Math.min(every, w.every);
    }
    return every;
  };
}

/**
 * 1 つのトリガー（ある枠の 1 つの効果）の発火を追う。回数トリガーの数は閉包の中に持つ。
 * scheduleModel は「バースト 1 段階突入時」の意味だけに使う（固定サイクルはフルバースト開始、動的サイクルはゲージ満タン）。
 * everyAt は射撃の回数のきっかけの間隔の変更（窓の中は通算の回数がその間隔の倍数に届いた発で発火する。
 * 段の循環の cycleEvery と同じ数え方。C-0727）
 */
export function createTriggerTracker(
  trigger: ResolvedTrigger,
  slotIndex: number,
  scheduleModel: BurstScheduleModel | null,
  everyAt?: ShotCountEveryAt,
  quiet?: QuietWatch | null,
): TriggerTracker {
  return createPolledTracker(trigger, slotIndex, scheduleModel, everyAt, quiet).fires;
}

/** createTriggerTracker の追い手と、射撃のほかの出来事が無いフレームでの見方（件の一覧の firesOf が、件の登録の見回りに使う） */
export function createPolledTracker(
  trigger: ResolvedTrigger,
  slotIndex: number,
  scheduleModel: BurstScheduleModel | null,
  everyAt?: ShotCountEveryAt,
  quiet?: QuietWatch | null,
): { poll: ShotsOnlyPoll; fires: TriggerTracker } {
  return trackerBody(trigger, slotIndex, scheduleModel, everyAt, quiet);
}

/** 追い手の中身（発火の数か、0・1 の代わりの真偽を返す）と、射撃のほかの出来事が無いフレームでの見方 */
type PolledFires = { poll: ShotsOnlyPoll; fires: TriggerTracker };

/** 射撃のほかの出来事の欄だけを読む追い手（状態を持たないか、その出来事があったフレームにだけ状態を変える） */
const eventOnly = (fires: PolledFires['fires']): PolledFires => ({ poll: 'never', fires });

function trackerBody(
  trigger: ResolvedTrigger,
  slotIndex: number,
  scheduleModel: BurstScheduleModel | null,
  everyAt?: ShotCountEveryAt,
  quiet?: QuietWatch | null,
): PolledFires {
  const counter = { n: 0 };
  let lastEventFrame: number | undefined;
  const t = trigger;
  if (isResolvedShotCount(t)) {
    // 自分の状態の間だけ数える窓は、1 パス目の件の一覧が追う（sim/effects/holders/fires.ts の firesOf。plan/design-grave.md 2.4 節）
    if (isStateCountWindow(t.during)) {
      throw new RangeError(
        `a count during a state (${t.during.state}) is not tracked per event; the holder lists track it`,
      );
    }
    // フルバーストの窓（[start, end)）の中の射撃だけを数える（plan/design-kurumi-s2.md 2.1 節。firesDuring は
    // 窓の外の発も数え、発火だけを窓の中に限る。V-0443）。
    // 同じフレームの射撃は、開始なら窓の中、終了なら外（isInFullBurst と同じ境界）
    let inFullBurst = false;
    // 自分の発が無いフレームは、フルバーストの出入りのほかは何も変えない。全員の発を読む枝（味方が消費した弾の合計）だけは、
    // 自分が撃たないフレームも数える
    const readsTeamShots = t.count === 'teamAmmo';
    const poll = readsTeamShots ? 'always' : 'ownShot';
    const fires: PolledFires['fires'] = (ev) => {
      if (t.during === 'fullBurst' || t.firesDuring === 'fullBurst') {
        if (ev.fullBurstEnd) inFullBurst = false;
        if (ev.fullBurstStart) {
          inFullBurst = true;
          if (t.reset === 'fullBurstStart') counter.n = 0;
        }
        if (t.during === 'fullBurst' && !inFullBurst) return false;
      }
      // 味方が消費した弾の合計は、自分を含む全員の発の残弾の減りを足す（自分が撃たないフレームも数える。plan/design-cinderella-cw.md 2.3 節）
      // 1 フレームの量（同じフレームに撃った枠の数）が N を超えても、N の倍数を越えたら 1 回だけ発火する。自分の発の回数の間隔の変更
      // （everyAt）は読まない（味方の発も数えるので、N は説明文の値のまま）
      if (readsTeamShots) {
        const weight = teamShotWeight('teamAmmo', ev.shots);
        const every = t.every;
        const fired = crossedMultiples(counter.n, weight, every) > 0;
        counter.n += weight;
        return fired ? 1 : 0;
      }
      const shot = ev.shots[slotIndex];
      if (!shot) return false;
      // 1 発の当たったペレットの数がしきい値に届かない発は数えない（期待値もそのまま比べる。plan/design-privaty-um-s2.md 2.1 節）
      if (t.minPellets !== undefined && oneShotWeight('pelletHit', shot) < t.minPellets - COUNT_EPSILON) return false;
      // 確率のきっかけは、回数の量が正の射撃のたびに引く（同じフレームの発は発の数だけ。付く確率は sim/effects/chance.ts。
      // plan/design-soldier-eg.md 3.1 節）
      if (t.chance !== undefined) return oneShotWeight(t.count, shot) > 0 ? shotsOf(shot) : 0;
      const next = countShotEvent(counter.n, t.count, shot, everyAt?.(ev.frame) ?? t.every);
      counter.n = next.count;
      // ソーダ：トゥインクルバニー S1 の数え方（V-0443）: 窓の外の発も数え、窓の外で届いた回は発火せずに過ぎる
      if (t.firesDuring === 'fullBurst' && !inFullBurst) return false;
      // 使用武器の変更で持ち替えた武器の発のときだけ発火する（数えるのは基礎の武器の発も）（V-0530）
      if (t.firesDuring === 'weaponChange' && shot.weaponChange !== true) return false;
      // 変更の発で届いた回は発火せずに過ぎる（plan/design-new-chars-1029.md 5.7 節）
      if (t.firesOutside === 'weaponChange' && shot.weaponChange === true) return false;
      return next.fires;
    };
    quiet?.count(slotIndex, t.count, counter, () => {
      if (t.during === 'fullBurst' && !inFullBurst) return 'off';
      if (t.chance !== undefined || t.minPellets !== undefined || everyAt !== undefined) return 'stop';
      if (t.firesDuring === 'fullBurst' && !inFullBurst) return Infinity;
      if (t.firesDuring === 'weaponChange' && !quiet.holdsChangedWeapon(slotIndex)) return Infinity;
      return t.every;
    });
    return { poll, fires };
  }
  // 時間の周期のトリガーは出来事の列に無いフレームで起きるので、ここでは追わない（sim/effects/triggerFrames.ts の triggerFires が並べる）
  if (isResolvedTimer(t)) {
    throw new RangeError(`a timer trigger (every ${t.everySeconds} s) is not tracked per event; use triggerFires`);
  }
  // フルスタックの消費のきっかけは、このフレームに外れた状態（1 パス目が回復の前に出す）
  if (isResolvedFullStack(t)) {
    return eventOnly((ev) => (ev.fullStacks ?? []).some((x) => x.slotIndex === slotIndex && x.state === t.fullStack));
  }
  // 使用武器の変更の終わり（1 パス目の撃ち切りの終わりの列）
  if (isResolvedWeaponChangeEnd(t)) return eventOnly((ev) => (ev.weaponChangeEnds ?? []).includes(slotIndex));
  // リロードの込め終わり（1 パス目の込め終わりの列）
  if (isResolvedReloadEnd(t)) return eventOnly((ev) => (ev.reloadEnds ?? []).includes(slotIndex));
  // 遮蔽物 HP 回復を受けた時（1 パス目が当てた遮蔽物 HP 回復の受け手）
  if (isResolvedCoverHealed(t)) return eventOnly((ev) => ev.coverHealed?.[slotIndex] === true);
  // 自分の〈スロット〉を発動した時（1 パス目の、前のフレームの発動の記録）
  if (isResolvedSkillFired(t))
    return eventOnly(
      (ev) => ev.skillFired?.some((x) => x.slotIndex === slotIndex && x.skill === t.skillFired) === true,
    );
  // 自分の HP の割合の窓は 1 パス目の件の一覧が追う（sim/effects/holders/fires.ts の firesOf。plan/design-mast.md 8 節）。出来事の列では追わない
  if (isResolvedSelfHpAtMost(t) || isResolvedAdjacentHp(t)) {
    throw new RangeError('an HP ratio trigger is not tracked per event; the holder lists track it');
  }
  // 溜めの周期と溜めが満ちた時（1 パス目の射撃の記録の列）
  if (isChargeTickTrigger(t)) {
    const every = t.chargeTick.everySeconds;
    return eventOnly(
      (ev) => ev.chargeTicks?.some((x) => x.slotIndex === slotIndex && x.everySeconds === every) === true,
    );
  }
  if (isChargeHeldTrigger(t)) return eventOnly((ev) => ev.chargeHelds?.includes(slotIndex) === true);
  if (isChargeFullTrigger(t)) return eventOnly((ev) => ev.chargeFulls?.includes(slotIndex) === true);
  // 効果名のトリガーは 1 パス目の履歴の記録（HolderHistory.applications）で決まる。出来事の列では追わない
  if (isResolvedApplied(t)) {
    throw new RangeError(`an applied trigger (${t.applied}) is not tracked per event; use appliedFrames`);
  }
  // 「〈stat〉増加効果が適用された時」も件の一覧の付いた記録で決まる（sim/effects/holders/fire.ts の dispatchApplied）
  if (isResolvedBuffApplied(t)) {
    throw new RangeError(
      `a buff-applied trigger (${t.buffApplied}) is not tracked per event; the holder lists track it`,
    );
  }
  // カウンタが上限に届いた時は 1 パス目のカウンタの記録で決まる（sim/effects/holders/fires.ts の firesOf と、sim/effects/holders/types.ts の counterFullFrames）
  if (isCounterFullTrigger(t)) {
    throw new RangeError(`a counterFull trigger (${t.counterFull}) is not tracked per event; use counterFullFrames`);
  }
  // カウンタが増えた時と、状態のスタック数の N ごとも 1 パス目の件の一覧が追う（sim/effects/holders/fires.ts の firesOf）
  if (isResolvedCounterUp(t)) {
    throw new RangeError(`a counterUp trigger (${t.counterUp}) is not tracked per event; the holder lists track it`);
  }
  if (isResolvedStacks(t)) {
    throw new RangeError(
      `a stateStacks trigger (${t.stateStacks}) is not tracked per event; the holder lists track it`,
    );
  }
  // 状態の終わりは 1 パス目の件の一覧が追う（sim/effects/holders/conditions.ts の endedAt。plan/design-grave.md 2.1 節）。出来事の列では追わない
  if (isEndedTrigger(t)) {
    throw new RangeError(`an ended trigger (${t.ended}) is not tracked per event; the holder lists track it`);
  }
  // 召喚の攻撃は 1 パス目が機数と進みを追って決める（sim/frame/firstPass/summons.ts の summonHits）。出来事の列では追わない
  if (isSummonAttackTrigger(t)) {
    throw new RangeError(`a summon trigger (${t.summon}) is not tracked per event; use the first pass summonHits`);
  }
  if (isResolvedEventCount(t)) {
    return eventOnly((ev) => {
      const happened =
        t.count === 'burstUse'
          ? ev.burstEffects.some((a) => a.slotIndex === slotIndex)
          : t.count === 'fullBurstStart'
            ? ev.fullBurstStart
            : t.count === 'burstStage3Enter'
              ? ev.stageEntries?.includes('Step3') === true
              : ev.fullBurstEnd;
      if (!happened) return false;
      // 回数は戦闘中ずっと数える。atLeast 回目以降の発動のたびに発火する（下位効果のスタック適用）。
      // V-0631: resetAfterSeconds を書いたものは、前の発動から N 秒より後の発動で数え直す
      if (
        t.resetAfterSeconds !== undefined &&
        lastEventFrame !== undefined &&
        (ev.frame - lastEventFrame) * GAME_SECONDS_PER_FRAME > t.resetAfterSeconds
      )
        counter.n = 0;
      lastEventFrame = ev.frame;
      counter.n += 1;
      // atMost 回目まで（plan/design-diesel-ws.md 2.1 節）
      return counter.n >= t.atLeast && (t.atMost === undefined || counter.n <= t.atMost);
    });
  }
  switch (t) {
    // フレーム 0 は出来事のあるフレームに数える（isShotsOnlyFrame）
    case 'battleStart':
      return eventOnly((ev) => ev.frame === 0);
    case 'burstUse':
      return eventOnly((ev) => ev.burstEffects.some((a) => a.slotIndex === slotIndex));
    case 'allyBurstUse':
      return eventOnly((ev) => ev.burstEffects.length > 0);
    case 'burstHit':
      return eventOnly((ev) => (ev.burstHits ?? []).some((a) => a.slotIndex === slotIndex));
    case 'fullBurstStart':
      return eventOnly((ev) => ev.fullBurstStart);
    case 'fullBurstEnd':
      return eventOnly((ev) => ev.fullBurstEnd);
    case 'healed':
      return eventOnly((ev) => ev.healed[slotIndex] === true);
    case 'healedByOthers':
      return eventOnly((ev) => ev.healedByOthers?.[slotIndex] === true);
    case 'burstStage1Enter':
    case 'burstStage2Enter':
    case 'burstStage3Enter': {
      const step = STAGE_OF[t];
      return eventOnly((ev) => {
        if (ev.stageEntries?.includes(step) === true) return true;
        if (step !== 'Step1') return false;
        return scheduleModel === 'fixed' ? ev.activations.length > 0 : ev.gaugeFull;
      });
    }
  }
}

/** 射撃のほかの出来事が無いフレームに、分け方 poll のきっかけの追い手を呼ぶか（ownShot は、そのフレームに自分の枠が撃ったか） */
export function isPolledOnShotsOnly(poll: ShotsOnlyPoll, ownShot: boolean): boolean {
  return poll === 'always' || (poll === 'ownShot' && ownShot);
}

/** フレーム ev に、枠 slotIndex の、分け方 poll のきっかけの追い手を呼ばなくてよいか */
export function isUnpolledAt(poll: ShotsOnlyPoll, slotIndex: number, ev: FrameEvents): boolean {
  return isShotsOnlyFrame(ev) && !isPolledOnShotsOnly(poll, !!ev.shots[slotIndex]);
}

/**
 * テスト用（verifyItems）: 追い手の見方（ShotsOnlyPoll）を確かめる追い手。毎フレーム呼ばれ、同じきっかけの追い手 2 つのうち、every は
 * 毎フレーム、polled は呼ばなくてよいフレーム（isUnpolledAt）を除いて呼ぶ。呼ばなくてよいフレームに every が発火するか、ほかのフレームで
 * 2 つの発火が食い違えば（呼ばなくてよいフレームに every の状態が変わっていた）投げる。返すのは every の発火
 */
export function pollCheckedTracker(
  poll: ShotsOnlyPoll,
  slotIndex: number,
  every: TriggerTracker,
  polled: TriggerTracker,
): TriggerTracker {
  if (poll === 'always') return every;
  return (ev) => {
    const fired = every(ev);
    if (isUnpolledAt(poll, slotIndex, ev) ? fired : polled(ev) !== fired)
      throw new Error(`a trigger polled as ${poll} (slot ${slotIndex}) fires differently at frame ${ev.frame}`);
    return fired;
  };
}

/**
 * 条件の burstStep（この発動を撃った段階が N なら。plan/design-red-hood.md 2.1 節）。このフレームに効果が発火した自分の
 * 発動（burstEffects）の段階を見る。鍵が無ければ true
 */
export function burstStepHolds(
  condition: { burstStep?: BurstStepKey } | undefined,
  ev: Pick<FrameEvents, 'burstEffects'>,
  slotIndex: number,
): boolean {
  const step = condition?.burstStep;
  return step === undefined || ev.burstEffects.some((a) => a.slotIndex === slotIndex && a.step === step);
}

/** 発火したトリガーの文脈（対象 burstUsers の判定に使う）。フルバーストの開始・終了だけが枠の列を持つ */
export function fireContextOf(trigger: ResolvedTrigger | EndedTrigger, ev: FrameEvents): FireContext {
  // その出来事の回数のきっかけも同じ文脈（plan/design-diesel-ws.md 2.2 節）
  const kind = burstUsersEventOf(trigger);
  if (kind === 'fullBurstStart') return { burstUsers: ev.fullBurstStartUsers };
  if (kind === 'fullBurstEnd') return { burstUsers: ev.fullBurstEndUsers };
  return null;
}

/**
 * 確定した射撃の列と時刻表を、出来事のあるフレームだけの FrameEvents の列（昇順）に直す。
 * 戦闘時間 frames の外（f ≥ frames）の出来事は含めない。フレーム 0 は常に含める（戦闘開始）。
 * heals（1 パス目の履歴の回復の記録）の回復を healed として書き込む。省略時は回復なし
 */
export function replayEvents(
  schedule: BurstSchedule | null,
  shots: readonly (ShotLog | null)[],
  frames: number,
  heals: readonly HealRecord[] = [],
): FrameEvents[] {
  if (frames <= 0) return [];
  if (!Number.isInteger(frames)) throw new RangeError(`replayEvents: frames ${frames} is not an integer`);
  const slotCount = shots.length;
  // 出来事のあるフレームは射撃ごとにできるので、空の列は共有し、回復が起きたフレームだけ配列を作る
  const noHeal: readonly boolean[] = Array.from({ length: slotCount }, () => false);
  // フレーム → 出来事（0 以上 frames 未満のフレームだけ。添字の順に拾うと昇順になる）
  const byFrame: (FrameEvents | undefined)[] = new Array<FrameEvents | undefined>(frames);
  const at = (frame: number): FrameEvents => {
    if (!Number.isInteger(frame) || frame < 0)
      throw new RangeError(`replayEvents: frame ${frame} is not a non-negative integer`);
    return (byFrame[frame] ??= emptyFrameEvents(frame, new Array<ShotEvent | null>(slotCount).fill(null), noHeal));
  };
  /** フレーム f（frames 未満のときだけ）の出来事の、列の欄 key に value を足す（欄が無ければ列を作る） */
  type ListKey =
    'weaponChangeEnds' | 'reloadEnds' | 'chargeTicks' | 'chargeFulls' | 'chargeHelds' | 'stageEntries' | 'burstHits';
  const pushAt = <K extends ListKey>(f: number, key: K, value: NonNullable<FrameEvents[K]>[number]): void => {
    if (f >= frames) return;
    const ev = at(f);
    ((ev[key] ??= []) as unknown[]).push(value);
  };
  at(0);
  shots.forEach((log, slotIndex) => {
    if (!log) return;
    const last = new Set(log.lastShotFrames ?? []);
    const lastBullets = log.lastBulletFrames === undefined ? null : new Set(log.lastBulletFrames);
    const changed = new Set(log.weaponChangeShotFrames ?? []);
    const infinite = new Set(log.infiniteAmmoShotFrames ?? []);
    const full = fullChargeFrameSet(log);
    const partial = new Set((log.partialShots ?? []).map((p) => p.frame));
    log.frames.forEach((f, k) => {
      if (f >= frames) return;
      const row = at(f).shots as (ShotEvent | null)[];
      const ev = shotEventOf(
        last.has(f),
        lastBullets === null ? undefined : lastBullets.has(f),
        full(f),
        partial.has(f),
        log.hits?.[k] ?? 1,
        log.coreHits?.[k] ?? 0,
        log.critHits?.[k],
        log.critPellets?.[k],
        log.pelletHits?.[k],
        changed.has(f),
        infinite.has(f),
      );
      // 同じフレームの発は 1 つの出来事にまとめる（ShotEvent.shots）
      const prev = row[slotIndex];
      row[slotIndex] = prev ? addSameFrameShot(prev, ev) : ev;
    });
    // 使用武器の変更の終わり（トリガー { weaponChangeEnd }）
    for (const f of log.weaponChangeEnds ?? []) pushAt(f, 'weaponChangeEnds', slotIndex);
    // リロードの込め終わり（トリガー { reloadEnd }）
    for (const f of log.reloadEnds ?? []) pushAt(f, 'reloadEnds', slotIndex);
    // 溜めの周期（{ chargeTick }）と溜めが満ちた時（{ chargeFull }）
    for (const { everySeconds, frames: ticks } of log.chargeTicks ?? [])
      for (const f of ticks) pushAt(f, 'chargeTicks', { slotIndex, everySeconds });
    for (const f of log.chargeFullFrames ?? []) pushAt(f, 'chargeFulls', slotIndex);
    for (const f of log.chargeHeldFrames ?? []) pushAt(f, 'chargeHelds', slotIndex);
  });
  if (schedule !== null) {
    for (const a of schedule.activations) if (a.frame < frames) (at(a.frame).activations as BurstActivation[]).push(a);
    // 段階のきっかけは stageEnterFrameOf のフレーム（段階 3 は替わり目）
    for (const a of schedule.activations)
      if (a.enteredStep !== null) pushAt(stageEnterFrameOf(a, schedule.model), 'stageEntries', a.enteredStep);
    // 効果の発火は発動 + 遅れのフレーム（同じフレームなら時刻表の順）
    for (const a of schedule.activations) {
      const f = effectFrameOf(a);
      if (f < frames) (at(f).burstEffects as BurstActivation[]).push(a);
    }
    // ヒットのフレーム（トリガー burstHit。分かれたヒットはそれぞれ。plan/design-burst-hit-reapply.md 5 節）
    for (const a of schedule.activations) for (const f of hitFramesOf(a)) pushAt(f, 'burstHits', a);
    for (const w of schedule.fullBurstWindows) {
      if (w.start < frames) {
        const ev = at(w.start);
        ev.fullBurstStart = true;
        ev.fullBurstStartUsers = w.burstUsers;
      }
      if (w.end < frames) {
        const ev = at(w.end);
        ev.fullBurstEnd = true;
        ev.fullBurstEndUsers = w.burstUsers;
      }
    }
    for (const f of schedule.gaugeFullFrames) if (f < frames) at(f).gaugeFull = true;
  }
  for (const h of heals) {
    if (h.frame < 0 || h.frame >= frames || h.slotIndex >= slotCount) continue;
    const ev = at(h.frame);
    if (ev.healed === noHeal) ev.healed = [...noHeal];
    (ev.healed as boolean[])[h.slotIndex] = true;
    if (h.sourceSlotIndex === h.slotIndex) continue;
    ev.healedByOthers ??= [...noHeal];
    (ev.healedByOthers as boolean[])[h.slotIndex] = true;
  }
  return byFrame.filter((ev) => ev !== undefined);
}

/** トリガーの発火（フレームと文脈） */
export type TriggerFire = { frame: number; context: FireContext };

/** トリガーが起きたフレームと文脈の列（昇順）。出来事の列を TriggerTracker に流し直す */
export function trackTriggerFires(
  trigger: ResolvedTrigger,
  slotIndex: number,
  schedule: BurstSchedule | null,
  events: readonly FrameEvents[],
  everyAt?: ShotCountEveryAt,
): TriggerFire[] {
  const fires = createTriggerTracker(trigger, slotIndex, schedule?.model ?? null, everyAt);
  const fired: TriggerFire[] = [];
  for (const ev of events) {
    // 1 フレームに何回も発火したら、同じフレームに数だけ並べる（critPelletHit・同じフレームの発。plan/design-k.md 2.2 節）
    const n = fireCount(fires(ev));
    if (n === 0) continue;
    const fire = { frame: ev.frame, context: fireContextOf(trigger, ev) };
    for (let k = 0; k < n; k++) fired.push(fire);
  }
  return fired;
}
