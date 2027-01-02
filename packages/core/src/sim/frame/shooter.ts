// 1 体の通常射撃をフレームごとに進める状態機械。
// cadence.ts と同じ規則（レート蓄積、チャージ + 解放遅延、リロード = 回数 × リロード時間（分割リロードは C-0154）、MG の初弾遅延）を逐次処理で回す。
// 発射フレーム列は k × cycleFrames + firstShotFrames + shotFrames[i] と 1 フレームもずれない（sim/frame/__tests__/shooter.test.ts で固定）。
//
// wait は「撃てないフレームがあと何個残っているか」。stepShooter は先に判定してから減らす:
//   戦闘開始        wait = firstShotFrames                        → AR・SMG・SG・MG は f=12、1 秒チャージの RL は f=71・SR は f=70 に 1 発目
//                   （ハイドから構え 12f（SR は 11f）+ チャージ + 満ちてから撃つまで 1f − 1。C-0232。押下チャージ型は
//                    発と発の間 82f − 構え解除 13f。C-0537。チャージの無い武器は構え 12f の後。C-0114）
//   チャージ武器    発射したフレーム S で wait = charge + release − 1 → 次弾は S + 82
//                   （チャージの途中でチャージ時間が変われば、S からの経過を持ち越して決め直す。C-0541・C-0542・C-0523）
//   リロード        最終弾のフレーム L から、1 回分ずつ込めて最後の 1 回分を込め終えたところで 1 発目の遅延につなぐ
//                   → 次のマガジンの 1 発目は L + reload × chunks + reloadFirst（AR・SMG・SG は 22f。C-0059。MG は 20f）
//                   分割リロードは、込め始めの前に弾を込めない 1 段を待ち、段は切り上げた整数（C-0154）
//                   → L + ceil(段) × (chunks + 1) + reloadFirst
//
// 射撃に効くバフは FiringParams（sim/frame/firing.ts）として毎フレーム受け取る。
// 分割リロードは 1 回分ずつ込め、1 回分の弾数は込めるたびにその時点の最大装弾数で決める（録画 0037: 3 → 10 → 17 → 20、
// 録画 0019: 0 → 5 → 8 → 9）。最大装弾数が増えても残弾は増えない（録画 0037）。
// つなぎ目の −1 は「最終弾の直後」の 1 回だけにする（plan/design-stage10.md 3.3 節）。1 回分の完了ごとに −1 すると
// 1 回分につき 1 フレームずつ早くなる。
//
// 装弾数無限（FiringParams.infiniteAmmo）の間は撃っても残弾を減らさない。使用武器の変更（殲滅モード）は
// sim/frame/firstPass.ts が別の射手の状態で撃ち、終わったら resumeShooter で基礎の武器の状態に戻す（plan/design-stage11-modernia.md 3.4 節）。
//
// 敵を狙えない窓（敵のジャンプ）の間は撃たない（stepShooter の blocked）。待ち・リロードは進む。
// 窓に入ったら hideShooter、明けたら unhideShooter（plan/design-stage16.md 9.3 節）:
//   攻撃できる敵がいないとハイドし、できればリロードする。窓の間に込め終われば満タンで、終わらなければ込め直しは無かったことになる。
import {
  ACC_EPSILON,
  carryAccAfterShot,
  ceilChunkFrames,
  firstShotFrames,
  fullReloadFrames,
  fullReloadLeadFrames,
  rateAfterShots,
  reloadFirstShotFrames,
  reloadStartOffset,
} from '../cadence.ts';
import { FRAMES_PER_GAME_SECOND, GAME_SECONDS_PER_FRAME } from '../../time.ts';
import type { ShotParams } from '../../types.ts';
import {
  DEFAULT_WEAPON_MODEL,
  MAX_RPM,
  hasSpinUp,
  isChargeWeapon,
  windowEndShorterFrames,
  type WeaponModel,
} from '../../weapons.ts';
import { chargeShotIntervalFrames, firingParams, reloadChunkAmmo, type FiringParams } from './firing.ts';

/**
 * 最大装弾数が残弾より小さくなった（最大装弾数▲が切れた）ときに残弾を削るか。
 * **録画 0039（録画 A）で「削る」と確定**: リターの 5 秒窓が切れた瞬間に、デルタの表示が 9/9 → 6/6 になった
 */
export const MAX_AMMO_CLAMP_ON_DECREASE = true;

/** 最大装弾数が残弾より小さくなっていたら残弾を削る（MAX_AMMO_CLAMP_ON_DECREASE） */
export function clampAmmoToMax(state: ShooterState, params: FiringParams): void {
  if (MAX_AMMO_CLAMP_ON_DECREASE && !state.keptAmmo && state.ammo > params.maxAmmo) state.ammo = params.maxAmmo;
}

export type ShooterPhase =
  /** 撃てる（wait が切れたら撃つ） */
  | 'ready'
  /** リロード中（wait が切れたら 1 回分を込める） */
  | 'reloading'
  /** 込め終えて 1 発目の遅延中（wait が切れたら撃つ。マガジンの状態はここで戻す） */
  | 'priming';

/** 射手の状態。欄は初めから全部持たせ、消すときは undefined を入れる（欄を足し引きすると実行エンジンが遅い形で扱う） */
export type ShooterState = {
  phase: ShooterPhase;
  /** 残弾 */
  ammo: number;
  /** このマガジンで撃った数（1 発目の判定と、押下チャージ型の発射レートに使う） */
  shotsInMagazine: number;
  /**
   * 立ち上がりの進み（MG のレート上昇に使う）。マガジンの 1 発目で 0 に戻し、リロード明けは最終弾の後から下げた分から始める（restartSpin）。
   * 発ごとに、その発の立ち上げ速度 (1 + Σ)（FiringParams.spinUpScale）を
   * 足す。立ち上げ速度 100%▼ の間の発は進めない（緊急修復。plan/design-asuka-wille.md 決めたこと）。スピンアップの無い武器は発の数と同じ
   */
  spunShots: number;
  /** 前の発からのフレーム数（stepShooter が進めたフレーム。バーストの発動の止まりの間は進まない）。リロード明けの MG のレート（restartSpin） */
  idleFrames: number;
  /**
   * 最終弾を撃って始めたリロードの最中か、その込め終わりの 1 発目を待っている（fire が付け、マガジンを戻すとき・弾丸チャージで満タンに
   * したとき・構え直し（reaimShooter）で消す）。残弾数減少・ハイド中のリロードには付かない。無ければ undefined
   */
  lastShotReload: true | undefined;
  /**
   * 最終弾から始めた全弾リロード（分割でない・ハイド中でない・押下チャージ型でない）で込め終えて 1 発目を待つ間（priming）の、ゲームの込め終わり
   * （RELOADING のバーが消える）の時の wait。射手は込め終わりの k 前に残弾を満たす（cadence.ts の fullReloadFrames）ので、wait がこれより
   * 大きい間はゲームではまだリロード中（weaponFreeFrameAtSwap）。lastShotReload があるときだけ意味を持つ。無ければ undefined
   */
  reloadEndWait: number | undefined;
  /** 次に何かが起きるまでの残りフレーム（初弾遅延・チャージ・リロードの 1 回分） */
  wait: number;
  /** レート蓄積（非チャージ武器の 2 発目以降） */
  acc: number;
  /** 直前に撃った射撃で残弾が 0 になったか（「最後の弾丸」の印。stepShooter が撃ったフレームだけ意味を持つ） */
  lastShot: boolean;
  /** 分割リロードの、込め始めの前の弾を込めない 1 段の最中（C-0154）。無ければ undefined */
  reloadLead: true | undefined;
  /** ハイド中に始めたリロード（明けるまでに込め終わらなければ取り消す）。無ければ undefined */
  hideReload: true | undefined;
  /**
   * 狙えない窓の始まりから D（WeaponModel.hideDetectFrames）までの待ちと、チャージの途中だった枠の部分チャージの発までの待ち
   * （beginHide・stepHide。plan/design-hide-reload-detect.md 案 A）。無ければ undefined
   */
  hidePending: HidePending | undefined;
  /**
   * ハイド中のリロードを始めたフレームから見た、リロードの始まり（RELOADING のバーの 0 の点）までのフレーム（負は前。射撃姿勢維持型の
   * 姿勢の終わりを待つ分と、D から数える分。hideShooter が書き、1 パス目が ShotLog.hideReloadStarts に移して消す）。無ければ undefined
   */
  hideReloadStartIn: number | undefined;
  /**
   * チャージ武器の、前の発（押下チャージ型のリロードの後は、込め終えてから解放の分の後）からのフレーム数。入力が UP の、リロードの後と
   * 狙えない窓の明けの 1 発目は、決めた待ちから逆に数えた値（elapsedForWait）から始める。
   * 発と発の間と、この 1 発目の前で持ち、毎フレームその時の発と発の間（chargeShotIntervalFrames）で待ちを決め直す。
   * チャージの途中でチャージ時間が変わると、経過を持ち越して新しいチャージ時間に届いたら撃つ（撃った時点の待ちのまま・やり直しとは
   * 合わない）。押下チャージ型はバーストの発動（1 秒 → 0.7 秒）と窓の終わり（0.7 秒 → 1 秒）で確かめた（窓の終わりは C-0541、発動は C-0542（仮説）。V-0134・V-0151・V-0252）。
   * 入力が UP のチャージ武器は、SR（アリス）と RL（ユニ・I-DOLL・フラワー）のチャージ速度▲の付き始めで確かめた（C-0523・C-0526。
   * V-0403・V-0407・V-0410）。速度が下がるとき（▲の切れ目）も、SR（ココア）と RL（ユニ・I-DOLL・フラワー）で同じ規則と合った（C-0528・C-0529。V-0412・V-0413）。
   * 入力が UP の、明けとリロードの後の 1 発目も同じ規則（SR と RL の、速くなる回・遅くなる回。V-1058）。
   * 戦闘開始・持ち替えた武器・弾丸チャージや装弾数無限で込め終えたマガジンの 1 発目、押下チャージ型の明けは、確かめていないので持たない
   * （その時に待ちを決める）。リロード中も持たない。無ければ undefined
   */
  chargeElapsed: number | undefined;
  /** 持ち替えの時の残弾で戻ったフレーム（resumeKeptShooter）。同じフレームの残弾数減少まで、残弾を最大に削らない。無ければ undefined */
  keptAmmo: true | undefined;
};

/** 窓の始まりの後の待ち（ShooterState.hidePending） */
export type HidePending = {
  /**
   * 残りフレーム（0 になったフレームに動く）。チャージの途中だった枠は D + H（部分チャージの発）、ほかの枠は D（ハイド）。
   * 満ちていた枠（full）では使わない
   */
  framesLeft: number;
  /**
   * チャージの進み（満ちていた枠（full）は 1、ほかは 0 以上 1 未満）。窓の始まりの進みで、0 より大きければチャージの途中だった枠。チャージの途中だった枠は、D（残りが H に
   * なったフレーム）にその時点の進みに置き換え、部分チャージの発の値にする（C-0855。plan/design-hide-reload-detect.md 9 節）
   */
  progress: number;
  /**
   * 窓の始まりにチャージが満ちていた枠。framesLeft は使わず、ふだんの刻みの時刻（満ちてから H の後）に撃つ。progress は 1
   * （plan/design-hide-reload-detect.md 11 節の案 1）。無ければキーごと無い
   */
  full?: true;
};

export function initialShooter(
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): ShooterState {
  if (shot.maxAmmo < 1) throw new RangeError(`maxAmmo must be >= 1, got ${shot.maxAmmo}`);
  if (shot.rateOfFire <= 0) throw new RangeError(`rateOfFire must be positive, got ${shot.rateOfFire}`);
  return {
    phase: 'ready',
    ammo: params.maxAmmo,
    shotsInMagazine: 0,
    spunShots: 0,
    idleFrames: 0,
    wait: firstShotFrames(shot, model, params),
    acc: 0,
    lastShot: false,
    lastShotReload: undefined,
    reloadEndWait: undefined,
    reloadLead: undefined,
    hideReload: undefined,
    hidePending: undefined,
    hideReloadStartIn: undefined,
    chargeElapsed: undefined,
    keptAmmo: undefined,
  };
}

/**
 * 使用武器の変更（殲滅モード）で持ち替えた武器の射手の初期状態。
 * 構え（aimInFrames）は入れず、持ち替えの次のフレームから撃つ（スピンアップ武器は初弾遅延、チャージ武器は
 * 戦闘開始と同じ待ち）。持ち替えはハイドではなく、構えが要るかの根拠が無いので入れない（録画 0044: 1 フレーム 1 発）
 */
export function weaponChangeShooter(
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): ShooterState {
  const state = initialShooter(shot, model, params);
  if (!isChargeWeapon(shot)) state.wait = hasSpinUp(shot) ? model.spinUpFirstShotFrames : 0;
  return state;
}

/**
 * リロードを始める（最終弾の直後・残弾数減少・ハイド中のリロード）。チャージを取りやめ、分割リロードは込め始めの前に弾を込めない
 * 1 段（reloadLead）を待つ（最終弾 → 込め終わりが段の数 + 1 段ぶん。C-0154）
 */
function beginReload(state: ShooterState, params: FiringParams): void {
  state.chargeElapsed = undefined;
  state.phase = 'reloading';
  if (params.splitReload) state.reloadLead = true;
}

/**
 * 最終弾の直後・残弾数減少で始めたリロードの最初の 1 回分（分割リロードでは込めない 1 段）のフレーム数。全弾リロードは 1 回ごとに
 * 丸める（fullReloadFrames。startOffset はリロードの始まりの、このフレームからのずれ。plan/design-reload-rounding.md 案 E）
 */
function firstChunkFrames(shot: ShotParams, model: WeaponModel, params: FiringParams, startOffset: number): number {
  return params.splitReload ? ceilChunkFrames(params) : fullReloadFrames(shot, model, params, startOffset);
}

/**
 * リロード中に 1 回分を込め終えた（または込め始めの時点で 0 フレームの 1 回分が続く）ときの処理。
 * 分割リロードの込めない 1 段（reloadLead）が明けたときは、弾を足さずに最初の 1 回分を始める。
 * 最大に届いたら 1 発目の遅延（priming）へ。届かなければ次の 1 回分。
 * 1 回分が 0 フレーム（リロード速度 100% 以上）なら同じフレームで続けて込める。
 * @returns 1 発目の遅延が 0 で、このフレームにそのまま撃ってよいなら true
 */
function loadChunks(state: ShooterState, shot: ShotParams, model: WeaponModel, params: FiringParams): boolean {
  for (;;) {
    if (state.reloadLead) state.reloadLead = undefined;
    else state.ammo = Math.min(params.maxAmmo, state.ammo + reloadChunkAmmo(params.maxAmmo, params.reloadBullet));
    if (state.ammo < params.maxAmmo) {
      const chunk = ceilChunkFrames(params);
      if (chunk > 0) {
        state.wait = chunk - 1;
        return false;
      }
      continue;
    }
    state.phase = 'priming';
    // ハイド中のリロードは込め終わりを遅らせた分だけ 1 発目の待ちを縮める（ふだんのリロードと同じ和。hideReloadExtraFrames）
    const first = Math.max(
      0,
      reloadFirstShotFrames(shot, model, params) -
        (state.hideReload ? hideReloadPrimingShorterFrames(model, params) : 0),
    );
    if (first === 0) return true;
    state.wait = first - 1;
    if (state.lastShotReload && !params.splitReload && !state.hideReload && !params.downCharge)
      state.reloadEndWait = state.wait - fullReloadLeadFrames(shot, model, params);
    // 押下チャージ型: 1 発目の待ち（チャージ + 解放）は、込め終えた時に決めず、解放の分を負の経過から数えて毎フレームその時の
    // チャージ時間で決め直す。窓の終わり（0.7 秒 → 1 秒）がこのチャージの途中に来ると、経過を持ち越して 1 秒に届いたら撃つ（C-0541）
    if (params.downCharge) state.chargeElapsed = -model.chargeReleaseFrames;
    // 入力が UP: 1 発目の待ちも、溜めの途中でチャージ時間が変われば決め直す（V-1058）
    else if (isChargeWeapon(shot)) state.chargeElapsed = elapsedForWait(params, model, state.wait);
    return false;
  }
}

/**
 * stepShooter が同じフレームに撃った発のうち、後ろに later 発が続く発の印。射手の状態（残弾・最後の弾丸）は最後の発の後のものなので、
 * 最後の弾丸は later が 0 の発だけ、撃った後の残弾は later だけ足して読む
 */
export function sameFrameShotOf(state: ShooterState, later: number): { lastShot: boolean; ammoAfter: number } {
  return { lastShot: state.lastShot && later === 0, ammoAfter: state.ammo + later };
}

/** 最後に撃った発の前までの、マガジンの立ち上がりの進み（全弾リロードの始まりのずれ。cadence.ts の reloadStartOffset） */
export function spunBeforeLastShot(state: ShooterState, params: FiringParams): number {
  return state.spunShots - params.spinUpScale;
}

/** 撃つ（残弾・マガジンの状態を進め、次の待ちを決める） */
function fire(state: ShooterState, shot: ShotParams, model: WeaponModel, params: FiringParams): void {
  state.idleFrames = 0;
  state.shotsInMagazine += 1;
  state.spunShots += params.spinUpScale;
  const charge = isChargeWeapon(shot);
  if (params.infiniteAmmo) {
    // 装弾数無限。残弾は減らず、リロードも最後の弾丸も起きない
    state.lastShot = false;
    if (charge) {
      startNextCharge(state, params, model);
    }
    return;
  }
  state.ammo -= 1;
  state.lastShot = state.ammo <= 0;
  if (state.ammo <= 0) {
    state.ammo = 0;
    // 最終弾の本当の発の時刻（発射レートの蓄積の余り）から、リロードの始まりのずれを決める（V-0681）
    beginReload(state, params);
    state.lastShotReload = true;
    const chunk = firstChunkFrames(
      shot,
      model,
      params,
      reloadStartOffset(shot, model, params, state.acc, spunBeforeLastShot(state, params)),
    );
    if (chunk > 0) {
      // 最終弾の直後の 1 回だけ −1 する（先に判定してから減らすため）。1 回分の完了は L + R、L + 2R…
      state.wait = chunk - 1;
      return;
    }
    // 1 回分が 0 フレーム: 最終弾のフレームで込め終える。1 発目は早くて次のフレーム
    const fireNow = loadChunks(state, shot, model, params);
    if (fireNow) state.wait = 0;
    return;
  }
  if (charge) {
    if (reloadsBetweenShots(shot, params)) state.ammo = Math.max(state.ammo, params.maxAmmo);
    startNextCharge(state, params, model);
  }
}

/**
 * 発と発の間に満タンへ込め直すか。入力が UP の SR は 1 発ごとに構えを解くので、リロードの長さが 0（リロード速度▲の合計が 100% 以上）
 * ならその間に込め終わり、最後の弾が起きない（V-1087）。射撃姿勢維持型は構えを解かないので込めない
 * shortcut: 入力が UP の RL は込めない扱い（リロード速度▲ 100% 以上の録画が無い）, 録画で残弾を読めたら
 */
function reloadsBetweenShots(shot: ShotParams, params: FiringParams): boolean {
  return (
    params.reloadChunkFrames <= 0 && shot.inputType === 'UP' && shot.fireType === 'Instant' && params.stance === null
  );
}

/** マガジンを戻す（込め終えて 1 発目を撃つフレーム。MG のレートもここで最初に戻す） */
function startMagazine(state: ShooterState): void {
  state.lastShotReload = undefined;
  state.reloadEndWait = undefined;
  state.phase = 'ready';
  state.shotsInMagazine = 0;
  state.spunShots = 0;
  state.acc = 0;
}

/**
 * 込め終えて 1 発目を撃つフレームにマガジンを戻す。最終弾から始めたリロードで込め終えた回（lastShotReload）の MG のレートは最初に戻さず、最終弾から構え（込め終わりから 1 発目まで。
 * WeaponModel.reloadCompleteToShotFrames）の前までの間、(endRateOfFire − rateOfFire) ÷ rateOfFireResetTime 毎秒で
 * 最終弾の後のレートから下げ、rateOfFire で止める（C-1546。V-0864）。残弾数減少・ハイド中のリロード・弾丸チャージで満タンに
 * なった回と、間にバーストの発動の止まり・狙えない窓（構え直し）を挟んだ回は、確かめていないので最初から
 */
function restartSpin(state: ShooterState, shot: ShotParams, model: WeaponModel): void {
  const spun = state.spunShots;
  const fromLastShot = state.lastShotReload === true;
  startMagazine(state);
  if (!fromLastShot || !hasSpinUp(shot) || shot.rateOfFireResetTime <= 0) return;
  const lastRpm = Math.min(shot.endRateOfFire, shot.rateOfFire + spun * shot.rateOfFireChangePerShot);
  const dropPerFrame = ((shot.endRateOfFire - shot.rateOfFire) / shot.rateOfFireResetTime) * GAME_SECONDS_PER_FRAME;
  const decayFrames = Math.max(0, state.idleFrames - model.reloadCompleteToShotFrames);
  const rpm = Math.max(shot.rateOfFire, lastRpm - dropPerFrame * decayFrames);
  state.spunShots = (rpm - shot.rateOfFire) / shot.rateOfFireChangePerShot;
}

/**
 * 1 フレーム進める（state を書き換える）。このフレームに撃った発の数を返す（撃たなければ 0。チャージの無い武器は 2 発以上もある）。
 * params はこのフレームの射撃の実効値（省略は基礎値）。最大装弾数が残弾より小さくなっていたら先に削る（MAX_AMMO_CLAMP_ON_DECREASE）。
 * blocked（敵を狙えない）なら撃たない。待ち・リロードは進み、撃てる状態のまま明けるのを待つ。ただしチャージの無い武器は、
 * 窓の始まりから D までの待ちの間は撃つ（firesUntilDetect）
 */
export function stepShooter(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
  blocked = false,
): number {
  state.idleFrames += 1;
  clampAmmoToMax(state, params);
  // 基礎の武器で込めている間に装弾数無限が付いたら、このフレームで込め終える（最大装弾数のリロード完了（V-0735。C-1124）。1 発目の
  // 遅延に入る。弾丸チャージで満タンに届いたときと同じ）。グレイブのバーストで、込めの途中で ∞ に替わった後の撃ち始めと、
  // 「最大装弾リロード完了時に解除」の過熱I の外れ方から決めた
  if (params.infiniteAmmo && params.weapon === null && state.phase === 'reloading') {
    refillAmmo(state, params.maxAmmo, shot, model, params);
    return 0;
  }
  if (state.chargeElapsed !== undefined) {
    // チャージ武器: 前の発（押下チャージ型のリロードの後は、込め終えてから解放の分の後）からの経過と、このフレームのチャージ時間で
    // 待ちを決め直す（C-0541・C-0542・C-0523）
    state.chargeElapsed += 1;
    const wait = chargeWaitFrames(params, model, state.chargeElapsed);
    // ゲームの込め終わりの時刻は、1 発目の待ちが変わっても動かない
    if (state.reloadEndWait !== undefined) state.reloadEndWait += wait - state.wait;
    state.wait = wait;
  }
  // 押下チャージ型のマガジンの 2 発目以降は、AR・SMG・SG と同じく前の発の
  // 翌フレームから発射レートを蓄積し、1 発分たまるまで撃たない（チャージ 0 秒のシンデレラは 180rpm の 20・20・19f）。チャージを待つ間は
  // 1 発分で止める（貯め込まない）。チャージが発射レートの 1 発分より長いうちは、
  // 満ちた時には 1 発分たまっているので変わらない（plan/design-cinderella-s1-charge.md 1.2 節）。
  // 入力が UP のチャージ武器は発射レート（どれも 60rpm）より速く撃つので掛けない（紅蓮BS 43f・アリス 31f。C-0149・C-0523）
  const rateGated = params.downCharge && state.phase === 'ready' && state.shotsInMagazine > 0;
  if (rateGated) state.acc += rateAfterShots(shot, state.shotsInMagazine) / MAX_RPM;
  if (state.wait > 0) {
    if (rateGated) state.acc = Math.min(state.acc, 1);
    state.wait -= 1;
    return 0;
  }
  if (state.phase === 'reloading') {
    // 1 回分を込め終えた。最大に届いて 1 発目の遅延が 0 ならこのフレームに撃つ（チャージの無い武器は reloadFirstShotFrames を待つ）
    if (!loadChunks(state, shot, model, params)) return 0;
  }
  if (blocked && !firesUntilDetect(state, shot)) return 0;
  if (state.phase === 'priming') restartSpin(state, shot, model);
  if (state.shotsInMagazine > 0 && !isChargeWeapon(shot)) {
    // simulateShotFrames と同じ: 前の発射の翌フレームから毎フレーム蓄積し、たまった分をこのフレームにすべて撃つ（1 フレームに足すのは
    // 1 発分まで）。攻撃速度▲はこのフレームのレートに掛ける（params.rateScale。C-0600）。立ち上げ速度は発ごとに積んだ進み（spunShots）で効かせる
    state.acc += rateAfterShots(shot, state.spunShots, params.rateScale) / MAX_RPM;
    if (state.acc < 1 - ACC_EPSILON) return 0;
    const spunBefore = state.spunShots;
    let shots = 0;
    do {
      state.acc -= 1;
      fire(state, shot, model, params);
      shots += 1;
    } while (state.acc >= 1 - ACC_EPSILON && state.phase === 'ready');
    // 余りは時間で持ち越す（cadence.ts の carryAccAfterShot。フレームの始めと終わりの進みで 1 回）。最終弾の余りは撃つ前のレートの割合のまま（reloadStartOffset）
    if (state.phase === 'ready')
      state.acc = carryAccAfterShot(shot, state.acc, spunBefore, state.spunShots, params.rateScale);
    return shots;
  }
  if (rateGated) {
    if (state.acc < 1 - ACC_EPSILON) return 0;
    state.acc -= 1;
  }
  fire(state, shot, model, params);
  return 1;
}

/**
 * 弾丸チャージ。残弾に amount を足し、最大で止める。リロード中に最大に届いたらリロードを終え、1 発目の遅延に入る
 * （遅延は次のフレームから数える。遅延 0 の武器は次のフレームに撃つ）。値の端数処理は呼ぶ側で行う
 */
export function refillAmmo(
  state: ShooterState,
  amount: number,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): void {
  // 最大を超えて残した残弾（keptAmmo）を、残弾数減少の前に最大へ削らない
  if (amount <= 0 || state.keptAmmo) return;
  state.ammo = Math.min(params.maxAmmo, state.ammo + amount);
  if (state.phase === 'reloading' && state.ammo >= params.maxAmmo) {
    state.reloadLead = undefined;
    state.lastShotReload = undefined;
    state.reloadEndWait = undefined;
    state.phase = 'priming';
    state.wait = Math.max(0, reloadFirstShotFrames(shot, model, params) - 1);
  }
}

/**
 * 残弾数減少（plan/design-skill-stage11.md 2.2 節）。残弾から amount を減らす（0 で止める）。0 になったら、
 * リロード中でなければリロードを始める（最後の弾丸を撃ったときと同じ。チャージの途中なら取りやめる）。値の端数処理は呼ぶ側で行う。
 * startOffset はリロードの始まりの、このフレームからのずれ（cadence.ts の fullReloadFrames）
 */
export function drainAmmo(
  state: ShooterState,
  amount: number,
  shot: ShotParams,
  model: WeaponModel,
  params: FiringParams,
  startOffset = 0,
): void {
  state.keptAmmo = undefined;
  if (amount <= 0 || params.infiniteAmmo) return;
  state.ammo = Math.max(0, state.ammo - amount);
  if (state.ammo > 0 || state.phase === 'reloading') return;
  if (state.phase === 'priming') startMagazine(state);
  // このフレームの射手は進め終えているので、最終弾の直後と同じく −1 する（1 回分の完了は L フレーム後）。リロードの始まりは
  // このフレームから startOffset（呼ぶ側が決める）
  beginReload(state, params);
  state.wait = Math.max(0, firstChunkFrames(shot, model, params, startOffset) - 1);
}

/**
 * V-0163: 最後の弾丸を撃ったのと同じフレームの弾丸チャージで残弾が戻ったら、始めたリロードを
 * 取り消して、そのマガジンのまま撃ち続ける（マガジンの状態・MG のレートの蓄積はそのまま。残弾が 0 にならなかったのと同じ）。
 * 呼ぶのは、このフレームに撃った発が最後の弾丸だったときだけ（後のフレームの弾丸チャージはリロード中に弾を足すだけ。refillAmmo）
 * @returns リロードを取り消したら true
 */
export function resumeAfterLastShotRefill(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): boolean {
  if (state.phase !== 'reloading' || state.ammo <= 0) return false;
  state.phase = 'ready';
  state.reloadLead = undefined;
  state.lastShot = false;
  state.wait = isChargeWeapon(shot) ? Math.max(0, chargeShotIntervalFrames(params, model) - 1) : 0;
  if (isChargeWeapon(shot)) state.chargeElapsed = 0;
  return true;
}

/**
 * 使用武器の変更が終わって基礎の武器に戻るときの扱い。
 * **録画 0044 で 'refill' と確定**（'resume' はバースト前の残弾のまま）:
 * バースト前の残弾に関係なく最大装弾数まで込め直した状態で戻る（4 回とも 224。連射中の 149 からでも 224）。
 * MG のレートの蓄積はバースト前の状態を引き継ぎ（連射中なら最高レートのまま、リロード中ならスピンアップから）、
 * どちらも殲滅モードの終わりから 1 発目まで約 22〜23f 空く（ふだんのリロード明けの 1 発目の遅延と同じとみなす）
 */
export const WEAPON_CHANGE_RESTORE = 'refill' as const;

/**
 * 使用武器の変更が終わった枠の基礎の武器の状態を戻す（state を書き換える）。wait を渡すと、新しいマガジンの 1 発目を、このフレームから
 * wait フレーム後に撃つ（撃ち切りで戻った後の待ち。WeaponChangeEffect.returnFirstShotFrames。plan/design-snow-white.md 8.1 節の論点 4）
 */
export function resumeShooter(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
  wait?: number,
): void {
  // リロード中・込め終えて 1 発目を待っていた枠と、待ちを渡した枠は、込め終えたマガジンの 1 発目から（スピンアップも最初から）
  if (state.phase !== 'ready' || wait !== undefined) startMagazine(state);
  state.reloadLead = undefined;
  state.chargeElapsed = undefined;
  state.ammo = params.maxAmmo;
  state.lastShot = false;
  state.wait = wait ?? reloadFirstShotFrames(shot, model, params);
}

/**
 * 使用武器の変更が終わった枠を、持ち替えの時の残弾で戻す（WeaponChangeEffect.returnKeepsAmmo。C-1807・C-1830）。撃っている途中だった
 * 枠の次の発は、持ち替えの時の残りと wait の長いほう（発射レートの蓄積を待ちの分だけ進める）。チャージ武器は持ち替えの前の溜めを引き継がず、
 * wait の後に撃つ（C-1831。shortcut: wait は録画で読んだ即値で、チャージ速度▲では縮まない（元から付いているものも）。V-1065）。残弾の最大への削りは、同じフレームの残弾数減少（drainAmmo）の後にする
 */
export function resumeKeptShooter(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel,
  params: FiringParams,
  wait: number,
): void {
  const { ammo, acc, phase } = state;
  // 撃っている途中でなかった枠（チャージ武器を除く）の待ちは、録画で確かめていない
  if (phase !== 'ready' || isChargeWeapon(shot)) resumeShooter(state, shot, model, params, wait);
  else {
    const rate = rateAfterShots(shot, state.spunShots, params.rateScale) / MAX_RPM;
    state.acc = Math.min(acc + wait * rate, 1 - rate);
    state.wait = wait;
    state.lastShot = false;
  }
  state.ammo = ammo;
  state.keptAmmo = true;
}

/**
 * チャージ武器の溜めの進み（フレーム）。このフレームの stepShooter の前に呼ぶ。次の発までの残りの待ちが k のとき C + H − k（C はチャージの
 * フレーム数、H は満ちてから撃つまで。射撃姿勢維持型は stance.holdFrames、ほかは 1）で、溜め始めのフレームで 0、満ちたフレームで C、
 * 撃つフレームで C + H。0 以下は構え解除・構えの間（溜めていない）。部分チャージの進み（partialChargeProgress）は これ ÷ C。
 * きっかけ { chargeTick }・{ chargeFull } の溜め始めと満ちた時もこの値で決める（sim/frame/firstPass.ts。
 * plan/design-skill-stage14.md 2.1・2.6 節）。マガジンの中の発は、チャージ時間が溜めの途中で変わっても前の発からの経過
 * （chargeElapsed）で
 * 待ちを決め直すので、この値は 1 フレームに 1 ずつ進む（入力が UP の 1 秒チャージの SR なら、前の発の 22f 後が溜め始め）。
 * リロード中・狙えない窓の間は呼ぶ側が溜めていないとみなす。
 * 前の発からの経過（chargeElapsed）があれば、待ちは前のフレームに決めた値でなく、
 * このフレームの stepShooter が決め直す値（このフレームのチャージ時間 − 経過）で見る
 * （plan/design-skill-stage14.md 2.7 節）。チャージ時間がこのフレームに変わっても（溜めの途中で
 * セブンスドワーフ・フルアクティブの 3.2 秒の固定が付く）、進みが跳ばない（変わらなければ前のフレームに決めた値と同じ）
 */
export function chargeProgressFrames(
  state: ShooterState,
  params: FiringParams,
  model: Pick<WeaponModel, 'chargeReleaseFrames' | 'aimInFrames'>,
): number {
  return params.chargeFrames + holdFramesOf(params) - framesToNextShot(state, params, model);
}

/** チャージ武器の、このフレームの stepShooter が決める次の発までの待ち（0 ならこのフレームに撃つ）。chargeProgressFrames と同じ見方 */
function framesToNextShot(
  state: ShooterState,
  params: FiringParams,
  model: Pick<WeaponModel, 'chargeReleaseFrames' | 'aimInFrames'>,
): number {
  return state.chargeElapsed === undefined ? state.wait : chargeWaitFrames(params, model, state.chargeElapsed + 1);
}

/** 満ちてから撃つまで（H）。射撃姿勢維持型は stance.holdFrames、ほかのチャージ武器は 1f（plan/design-fire-stance-cadence.md 3.2 節） */
function holdFramesOf(params: FiringParams): number {
  return params.stance?.holdFrames ?? 1;
}

/** チャージ武器の、前の発からの経過 elapsed のときの次の発までの待ち（そのフレームのチャージ時間で決める。C-0541・C-0542・C-0523） */
function chargeWaitFrames(
  params: FiringParams,
  model: Pick<WeaponModel, 'chargeReleaseFrames' | 'aimInFrames'>,
  elapsed: number,
): number {
  // 解放に端数のある変更後の武器は、端数の残る待ちを切り上げる（整数の間隔はいままでどおり）
  return Math.max(0, Math.ceil(chargeShotIntervalFrames(params, model) - elapsed - 1e-9));
}

/** 次の stepShooter が待ちを wait と決める経過（chargeWaitFrames の逆。1 発目は前の発が無いので、いまの待ちから逆に数える） */
function elapsedForWait(
  params: FiringParams,
  model: Pick<WeaponModel, 'chargeReleaseFrames' | 'aimInFrames'>,
  wait: number,
): number {
  return chargeShotIntervalFrames(params, model) - wait - 1;
}

/**
 * チャージ武器が撃った後の、次の発の待ちと経過を決める（plan/design-red-hood.md 7.1 節の論点 10）。前の発からの経過が
 * 間隔を超えた端数（0 より大きく 1 未満。間隔が整数なら出ない）を次の発の経過の始まりに持ち越す（解放に端数のある変更後の武器）
 */
function startNextCharge(
  state: ShooterState,
  params: FiringParams,
  model: Pick<WeaponModel, 'chargeReleaseFrames' | 'aimInFrames'>,
): void {
  const over = state.chargeElapsed === undefined ? 0 : state.chargeElapsed - chargeShotIntervalFrames(params, model);
  const carry = over > 0 && over < 1 ? over : 0;
  state.wait = Math.max(0, chargeWaitFrames(params, model, carry) - 1);
  state.chargeElapsed = carry;
}

/**
 * 基礎の武器から持ち替えるフレーム swap に、武器が空くフレーム（plan/design-red-hood.md 7.1 節の論点 13。C-0897・C-1566）。
 * 構え解除（最後の発 lastShot から aimOutFrames）は、チャージ武器なら毎発の後、チャージの無い武器ならマガジンの最後の発の後
 * （リロードに入る）にだけある。構え解除の途中なら構え解除の終わり、そうでなくリロード中なら swap、構えたまま（チャージの途中・
 * チャージの無い武器の撃っている途中・まだ撃っていない射手）なら構え解除 1 回分の後。リロード中はゲームの表示（RELOADING のバー）で
 * 数え、最終弾から始めた全弾リロードの込め終わりの前の priming（reloadEndWait）を含む。マガジンの最後の発の後の構え解除は、
 * リロードが構え解除より先に終わっても最後の発から aimOutFrames 続く（lastShotReload）。aimedNoAimOut なら、構えたままでも swap
 * （WeaponChangeEffect.aimedSwapNoAimOut。C-1598）
 */
export function weaponFreeFrameAtSwap(
  state: ShooterState,
  lastShot: number | undefined,
  swap: number,
  model: Pick<WeaponModel, 'aimOutFrames'>,
  chargeWeapon: boolean,
  aimedNoAimOut = false,
): number {
  const lastMagazineShot = state.lastShotReload === true;
  const reloading =
    state.phase === 'reloading' ||
    (lastMagazineShot &&
      state.phase === 'priming' &&
      state.reloadEndWait !== undefined &&
      state.wait > state.reloadEndWait);
  const aimOutEnd =
    lastShot === undefined || !(chargeWeapon || reloading || lastMagazineShot)
      ? -Infinity
      : lastShot + model.aimOutFrames;
  if (aimOutEnd > swap) return aimOutEnd;
  return reloading || aimedNoAimOut ? swap : swap + model.aimOutFrames;
}

/**
 * 部分チャージで撃つときのチャージの進み p（C-1001。値は C-0855）。撃てない枠は null。
 * - 次の発までの残りの待ちが k のとき、p = min(1, (C + H − k) / C)（C はチャージのフレーム数、H は満ちてから撃つまで。
 *   ほかのチャージ武器は H = 1 で、満ちた次のフレームで撃つ。射撃姿勢維持型は満ちてから H フレーム待つので、その間は p = 1。
 *   plan/design-fire-stance-cadence.md 3.2 節）。0 以下は構え解除・構えの間（撃たない）。k = 0（このフレームに撃つはずだった）は p = 1。
 * - 押下チャージ型（DOWN_Charge）・チャージの無い武器は null（design-stage22.md 0.4 節。アニス：スター単騎の録画 0161 でも、
 *   的のジャンプの前にフルチャージでない発は無い。V-0134）。ただし、チャージしない基礎の武器から替えた変更後の武器のうち、
 *   チャージ時間が固定でないもの（ShotParams.jumpPartialCharge）は、入力が UP のチャージ武器と同じに撃つ（C-1813）。
 * - リロード中は null。込め終えて 1 発目を待っている（priming）枠は、そのマガジンの 1 発目の溜めの進み
 */
export function partialChargeProgress(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): number | null {
  if (!isChargeWeapon(shot) || (shot.inputType === 'DOWN_Charge' && shot.jumpPartialCharge !== true)) return null;
  if (state.phase === 'reloading') return null;
  const charge = params.chargeFrames;
  return charge <= 0 ? 1 : Math.min(1, chargeProgressFrames(state, params, model) / charge);
}

/**
 * 窓の中で撃ってハイドする（込め終えて 1 発目を待っている枠は、そのマガジンの 1 発目として撃つ）。startedFramesAgo は hideShooter と同じ
 */
function fireAndHide(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel,
  params: FiringParams,
  startedFramesAgo = 0,
): void {
  if (state.phase === 'priming') startMagazine(state);
  fire(state, shot, model, params);
  hideShooter(state, shot, model, params, startedFramesAgo);
}

/** ハイド中のリロードの込め終わりを、ふだんのリロードより遅らせるフレーム（WeaponModel.hideReloadExtraFrames。分割リロードは 0） */
function hideReloadExtraFrames(model: WeaponModel, params: FiringParams): number {
  if (params.splitReload) return 0;
  return model.hideReloadExtraFrames;
}

/**
 * ハイド中のリロードを込め終えた後の 1 発目の待ち（reloadFirstShotFrames）から引くフレーム。ふだんは込め終わりを遅らせた分
 * （hideReloadExtraFrames）。射撃姿勢維持型は、そこから入力が UP のチャージ武器の k（解放 − reloadCompleteToShotFrames = 11f）を
 * 引いた分で、込め終えた後の待ちは発と発の間 − 1。窓の中で込め終える回は録画で読んでいない（plan/design-stance-reload-end.md 7 節）
 */
function hideReloadPrimingShorterFrames(model: WeaponModel, params: FiringParams): number {
  const extra = hideReloadExtraFrames(model, params);
  if (params.stance === null) return extra;
  return Math.max(0, extra - (model.chargeReleaseFrames - model.reloadCompleteToShotFrames));
}

/**
 * 敵を狙えなくなった（窓の最初のフレーム、stepShooter の前に呼ぶ）。
 * 撃てる状態で残弾が減っていれば、ハイド中のリロードを始める（チャージ中の分は捨てる）。
 * リロード中（弾切れ）・込め終えて 1 発目を待っている・装弾数無限・満タン・撃ち切りで終わる変更後の武器（C-1427）ならそのまま。
 * C-0841（plan/design-hide-reload.md）: 込め終わりは hideReloadExtraFrames だけ遅い。
 * plan/design-hide-reload-detect.md 案 A: 射撃姿勢維持型は、前の発の姿勢の終わり（撃ってから ⌈S⌉ − H）より前には始めない。
 * startedFramesAgo は、このフレームより前に始まっていたとみなすフレーム数（射撃姿勢維持型でない武器が D の H 後に部分チャージで
 * 撃ったときの H。リロードは D から数える）
 */
export function hideShooter(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
  startedFramesAgo = 0,
): void {
  if (state.phase !== 'ready' || params.infiniteAmmo || state.ammo >= params.maxAmmo || params.weapon?.untilEmpty)
    return;
  state.hideReload = true;
  // 射撃姿勢維持型: 前の発からの経過（idleFrames。chargeElapsed は明けの 1 発目の前では前の発から数えない）が姿勢の終わりに届くまで待つ
  const stance = params.stance;
  const lead = stance === null ? 0 : Math.max(0, stance.frames - stance.holdFrames - state.idleFrames);
  state.hideReloadStartIn = lead - startedFramesAgo;
  // C-0959（plan/design-hide-reload.md 10 節の案 D）: 分割リロードでない武器の 1 回分は、端数つきの長さを切り上げる（切り捨てると、
  // リロード 1.67 秒が 118f の窓の明けの前に満ちてしまう）
  beginReload(state, params);
  const reload = ceilChunkFrames(params);
  const chunk = reload + lead + hideReloadExtraFrames(model, params) - startedFramesAgo;
  if (chunk > 0) {
    // 最終弾の直後のリロードと同じく、窓の最初のフレームを 1 フレーム目に数える
    state.wait = chunk - 1;
    return;
  }
  loadChunks(state, shot, model, params);
}

/**
 * 狙えない窓（敵のジャンプ）の始まりのフレーム（stepShooter の前に呼ぶ）。plan/design-hide-reload-detect.md 案 A:
 * - チャージが満ちている（満ちてから撃つまでの間か、このフレームに撃つはずだった）枠は、ふだんの刻みの時刻（満ちてから H の後。
 *   このフレームか、D の後にもなる）まで待って撃ち（進み 1）、ハイドする（設計書 11 節の案 1。V-0701）。
 * - ほかの枠は D（WeaponModel.hideDetectFrames）まで待つ（stepHide）。チャージの途中だったかは、ここで決める。
 * - チャージの無い武器は、弾切れのリロードの途中でも D まで待つ（その間は撃てる。firesUntilDetect）
 * @returns このフレームに撃った発のチャージの進み（撃たなければ null）
 */
export function beginHide(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): number | null {
  const progress = partialChargeProgress(state, shot, model, params) ?? 0;
  if (progress >= 1) {
    // 待つのは満ちてから撃つまで（H）の間の枠だけ。チャージ 0 の武器（進みがいつも 1）の H より先の発は、根拠が無いので窓の始まりに撃つ
    if (framesToNextShot(state, params, model) > holdFramesOf(params)) {
      fireAndHide(state, shot, model, params);
      return 1;
    }
    state.hidePending = { framesLeft: 0, progress: 1, full: true };
    return settleHide(state, shot, model, params);
  }
  if (state.phase === 'reloading' && isChargeWeapon(shot)) return null;
  const hold = progress > 0 ? holdFramesOf(params) : 0;
  state.hidePending = { framesLeft: model.hideDetectFrames + hold, progress };
  return settleHide(state, shot, model, params);
}

/**
 * 狙えない窓の始まりから D までの間も撃ち続ける枠か（チャージの無い武器の、D までの待ちの間。stepShooter が blocked を外す）。
 * 録画では、チャージの無い武器のジャンプの前の最後の発がハイド中のリロードの始まり（D）の 0〜3f 前にある（V-0648。設計書 10 節）
 */
function firesUntilDetect(state: ShooterState, shot: ShotParams): boolean {
  return state.hidePending !== undefined && !isChargeWeapon(shot);
}

/**
 * 狙えない窓の始まりの次のフレームから、待ち（hidePending）がある間、毎フレーム stepShooter の前に呼ぶ。
 * 待ちが尽きたら、窓の始まりに満ちていた枠は（ふだんの刻みの時刻に）フルチャージで撃ち、チャージの途中だった枠は（D の H 後に）
 * 部分チャージで撃ち、ほかの枠は（D に）ハイドする。待ちが無ければ何もしない。
 * 部分チャージの発の値は、H によらず D の時点の進み（満ちてから撃つまでの間に溜まった分は乗らない。設計書 9 節）。
 * 撃った後のリロードは、射撃姿勢維持型でない武器は D から（H 前から数える）、射撃姿勢維持型は姿勢の終わりから。
 * @returns このフレームに撃った発のチャージの進み（撃たなければ null）
 */
export function stepHide(
  state: ShooterState,
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): number | null {
  if (state.hidePending === undefined) return null;
  state.hidePending.framesLeft -= 1;
  return settleHide(state, shot, model, params);
}

/**
 * 待ちが尽きたら、窓の始まりに満ちていた枠はフルチャージで撃ってハイドし、チャージの途中だった枠は部分チャージで撃ってハイドし、
 * ほかの枠はハイドする
 */
function settleHide(state: ShooterState, shot: ShotParams, model: WeaponModel, params: FiringParams): number | null {
  const pending = state.hidePending!;
  if (pending.full) {
    // 満ちていた枠: 待ちを数えず、このフレームの stepShooter が決める待ち（前の発からの経過とこのフレームのチャージ時間）が 0 の
    // フレームに撃つ（ふだんの刻みと同じ時刻）。リロードは、射撃姿勢維持型はこの発の姿勢の終わりから、ほかの武器はこの発から
    if (state.phase === 'reloading') {
      state.hidePending = undefined;
      return null;
    }
    if (framesToNextShot(state, params, model) > 0) return null;
    state.hidePending = undefined;
    fireAndHide(state, shot, model, params);
    return 1;
  }
  const charging = pending.progress > 0;
  // D: チャージの途中だった枠の値を、この時点の進みに決める
  if (charging && pending.framesLeft === holdFramesOf(params)) {
    pending.progress = partialChargeProgress(state, shot, model, params) ?? pending.progress;
  }
  if (pending.framesLeft > 0) return null;
  state.hidePending = undefined;
  if (!charging) {
    hideShooter(state, shot, model, params);
    return null;
  }
  if (state.phase === 'reloading') return null;
  const { progress } = pending;
  // 射撃姿勢維持型でない武器のリロードは D から（撃った 1f 前から）数える
  fireAndHide(state, shot, model, params, params.stance === null ? 1 : 0);
  return progress;
}

/**
 * 敵を狙えるようになった（窓の明けのフレーム、stepShooter の前に呼ぶ）。stoppedFrames は窓の長さ。
 * - ハイド中のリロードが終わっていなければ取り消す（込め終えた分割リロードの分は残る。残弾は減らない）。
 * - 撃てる状態なら撃ち直す。窓が rateOfFireResetTime 以上ならレートは最初から（録画 0041 のクラウン: 間隔 23・13・10・8…）。
 *   チャージの無い武器は、明けから構え（aimInFrames）の後に撃つ（C-0114。MG は明けから 11f）。
 *   チャージ武器は構えてチャージし直す（戦闘開始と同じ待ち。C-0232）。入力が UP の RL は、明けの構えが
 *   戦闘開始より 1f 短いので、そのぶん早く撃つ（windowEndShorterFrames。C-0229）。
 * - 込め終えて 1 発目を待っている枠（窓の中でリロードが終わった）は、残りの待ちと、明けからの待ち（チャージの無い武器は構え、
 *   チャージ武器は戦闘開始と同じ待ち）の長いほう。入力が UP のチャージ武器は、ゲームのリロードの完了がモデルの完了より構え解除のぶん遅く、
 *   完了からも戦闘開始と同じ待ちで撃つ（C-0537）。完了が窓の終わりの構え解除の長さより前なら明けから、近ければ残りの待ちで撃つ
 *   （V-0135。071 の 1 回目の明け）。
 * - オート射撃を手で ON に戻した明け（holdFire の区間の終わり）は、明けからの待ちを shorterFrames だけ短くする（C-1550）。
 * - 弾切れのリロード中はそのまま続ける
 */
/**
 * 窓の明けに、止まっていた（ready の）枠が 1 発目を撃つまで（フレーム）。チャージ武器は構え + チャージ（入力が UP の RL は 1f 短い。
 * C-0229）、そうでない武器は構え（C-0114）。unhideShooter（reaimShooter）で使う
 */
export function windowEndFirstShotFrames(
  shot: ShotParams,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
): number {
  // チャージの無い武器は windowEndShorterFrames が 0 で、firstShotFrames は構え（C-0114。InstantBox は長い。V-0675）
  return Math.max(0, firstShotFrames(shot, model, params) - windowEndShorterFrames(shot, model));
}

export function unhideShooter(
  state: ShooterState,
  shot: ShotParams,
  stoppedFrames: number,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
  shorterFrames = 0,
): void {
  state.hidePending = undefined;
  if (state.hideReload) {
    state.hideReload = undefined;
    if (state.phase === 'reloading') {
      state.reloadLead = undefined;
      state.phase = 'ready';
      state.wait = 0;
    }
  }
  reaimShooter(state, shot, stoppedFrames, model, params, shorterFrames);
}

/**
 * 止まっていた射手の構え直し（狙えない窓の明けの後半と、バーストの発動の止まりの明け。plan/design-privaty-burst-pause.md
 * 論点 4）。リロード中なら何もしない。止まりが長ければレートの蓄積を戻し、チャージ武器はチャージし直し、ほかは構えから撃つ。
 * shorterFrames は 1 発目を窓の明けより早く撃つフレーム（オート射撃を手で ON に戻した明け。WeaponModel.manualOnAimShorterFrames。C-1550・C-1564）
 */
export function reaimShooter(
  state: ShooterState,
  shot: ShotParams,
  stoppedFrames: number,
  model: WeaponModel = DEFAULT_WEAPON_MODEL,
  params: FiringParams = firingParams(shot),
  shorterFrames = 0,
): void {
  state.lastShotReload = undefined;
  state.reloadEndWait = undefined;
  if (state.phase === 'reloading') return;
  if (state.phase === 'ready' && stoppedFrames >= shot.rateOfFireResetTime * FRAMES_PER_GAME_SECOND) {
    state.shotsInMagazine = 0;
    state.spunShots = 0;
    state.acc = 0;
  }
  // チャージは狙えない間には進まないので、込め終えて 1 発目を待っていた枠も明けからチャージする（入力が UP のチャージ武器は、
  // リロードの完了が窓の終わりに近く、残りの待ちのほうが長ければそちら。C-0537。押下チャージ型は確かめていない）
  const left = framesToNextShot(state, params, model);
  state.chargeElapsed = undefined;
  // 入力が UP の RL は、明けの構えが戦闘開始より 1f 短い（C-0229。V-0143）。チャージの無い武器は構え（C-0114）
  const first = Math.max(0, windowEndFirstShotFrames(shot, model, params) - shorterFrames);
  const keep = isChargeWeapon(shot)
    ? state.phase === 'priming' && shot.inputType !== 'DOWN_Charge'
    : state.phase !== 'ready';
  state.wait = keep ? Math.max(left, first) : first;
  // 入力が UP のチャージ武器は、明けの 1 発目の待ちも、溜めの途中でチャージ時間が変われば決め直す（V-1058。押下チャージ型は確かめていない）
  if (isChargeWeapon(shot) && !params.downCharge) state.chargeElapsed = elapsedForWait(params, model, state.wait);
}

/** 最初の frames フレームで発射したフレームの列（同じフレームの発は発の数だけ並べる。テスト・CLI 用） */
export function shotFramesUpTo(shot: ShotParams, frames: number, model: WeaponModel = DEFAULT_WEAPON_MODEL): number[] {
  const state = initialShooter(shot, model);
  const fired: number[] = [];
  for (let f = 0; f < frames; f++) for (let n = stepShooter(state, shot, model); n > 0; n--) fired.push(f);
  return fired;
}
