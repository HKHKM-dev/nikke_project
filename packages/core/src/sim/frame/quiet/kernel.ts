// 静かなフレームの早送りの核（plan/design-wasm-sim.md 3.5・10 節）。何も起きないフレームの射手・発の記録・発のゲージ・回数の数えだけを
// まとめて進め、何か起きるフレームで止まる。数とやりとりの配列だけで書き、AssemblyScript でもコンパイルできる形を保つ（オブジェクトの受け渡し・
// null・クロージャを使わない）。
// 射手の部分は sim/frame/shooter.ts・cadence.ts・firing.ts の、窓・弾丸チャージの無い部分と同じ式。片方を直したら両方を直す
// （__tests__/quietFrames.isolated.test.ts が、早送りのある・なしの結果を比べる）
import { f64, i32 } from './numbers.ts';

// shortcut: 約 278 秒より長い戦闘は早送りしない（値は同じ）, 長い戦闘の速さが要るとき
/** 早送りできる戦闘のフレーム数の上限 */
export const MAX_FRAMES: i32 = 16384;
export const SLOTS: i32 = 5;
/** 発ごとの命中の倍率（撃ち始めの外れ）の列の長さの上限 */
export const MAX_WEIGHTS: i32 = 512;
/** 回数の行の数の上限 */
export const MAX_COUNTS: i32 = 512;
/** 1 回に書ける記録の数の上限 */
const MAX_RECORDS: i32 = 65536;

// 枠の入力の欄（INPUTS。枠ごとに INPUT_SIZE 欄）
export const INPUT_SIZE: i32 = 48;
/** 枠を進めるか */
export const IN_ON: i32 = 0;
/** 射撃の止まりの間か（進めない） */
export const IN_PAUSED: i32 = 1;
/** 武器（8 欄）: チャージ武器か・入力の種類・弾の種類・発射レート・上がりきったレート・1 発の上がり・戻る時間・立ち上がりがあるか */
export const IN_SHOT: i32 = 2;
/**
 * 実効値（14 欄）: 最大装弾数・リロード 1 回分のフレーム・分割か・1 回で込める割合・チャージのフレーム・射撃姿勢維持型か・姿勢のフレーム・
 * 姿勢の保持・押下チャージ型か・発射レートの倍率・立ち上げ速度・装弾数無限か・使用武器の変更中か・チャージの放しのフレーム
 */
export const IN_PARAMS: i32 = 10;
export const IN_HITS: i32 = 24;
export const IN_CORE_HITS: i32 = 25;
export const IN_CRIT_RATE: i32 = 26;
/** 当たったペレットの数（負なら命中の期待値と同じ） */
export const IN_PELLETS: i32 = 27;
/** クリティカルのペレットの数（負なら会心率 × 当たったペレットの数） */
export const IN_CRIT_PELLETS: i32 = 28;
/** 発のゲージ（倍率を掛ける前） */
export const IN_ENERGY: i32 = 29;
/** 発のゲージを割る数（0 なら割らない） */
export const IN_ENERGY_DIVISOR: i32 = 30;
export const IN_FLIGHT: i32 = 31;
/** fullChargeShot に数えるか */
export const IN_FULL_CHARGE: i32 = 32;
/** 1 発で減る残弾の数（二丁持ち。「最後の弾丸」の判定） */
export const IN_BULLETS: i32 = 33;
export const IN_WEIGHTS: i32 = 34;
/** 発のあるフレームで必ず止まるか */
export const IN_STOP_ON_SHOT: i32 = 35;
/** リロードの込め終わりを記録するか */
export const IN_RELOAD_ENDS: i32 = 36;
/** 味方のゲージの回数: 回数を出す発のゲージ・1 回のゲージ・足す先があるか */
export const IN_ALLY_ENERGY: i32 = 37;
export const IN_ALLY_UNIT: i32 = 38;
export const IN_ALLY_RECEIVES: i32 = 39;

/** 射手の状態（STATES。枠ごとに STATE_SIZE 欄）。並びは loadState・saveState */
export const STATE_SIZE: i32 = 14;

// 回数の行（COUNTS。COUNT_SIZE 欄）
export const COUNT_SIZE: i32 = 6;
/** 枠（COUNT_TEAM_AMMO は味方が消費した弾の合計、COUNT_TEAM_SHOTS は全員の発） */
export const COUNT_SLOT: i32 = 0;
export const COUNT_KIND: i32 = 1;
export const COUNT_EVERY: i32 = 2;
export const COUNT_N: i32 = 3;
export const COUNT_MODE: i32 = 4;
const COUNT_NEXT: i32 = 5;
export const COUNT_TEAM_AMMO: f64 = -1;
export const COUNT_TEAM_SHOTS: f64 = -2;
/** 数えて、every の倍数をまたぐフレームで止まる */
export const MODE_COUNT: f64 = 0;
/** 数えない */
export const MODE_OFF: f64 = 1;
/** 数える量があるフレームで止まる */
export const MODE_STOP: f64 = 2;

// 記録（RECORDS。RECORD_SIZE 欄）。先頭の欄は 枠 + 種類 × SLOTS
export const RECORD_SIZE: i32 = 11;
/** 発: 枠・フレーム・命中・コアの命中・クリティカル・クリティカルのペレット・ペレット・倍率・最後の弾丸（1: マガジンの最後、2: 二丁持ち）・ゲージ・着弾 */
export const RECORD_SHOT: i32 = 0;
/** リロードの込め終わり: 枠・フレーム */
export const RECORD_RELOAD: i32 = 1;
/** 味方のゲージ: 回を出した枠・フレーム・足した枠・ゲージ */
export const RECORD_ALLY: i32 = 2;

// 味方のゲージを足す枠の行（ALLIES。ALLY_SIZE 欄）: 枠・足すか・最初の着弾より前の量・後の量・最初の着弾（まだなら負）
export const ALLY_SIZE: i32 = 5;

/** フレームで止まらない・射手まで進めて止まる・射手を進める前に止まる */
export const MARK_AFTER: f64 = 1;
export const MARK_BEFORE: f64 = 2;

// 結果（RESULT）: 射手まで進めて止まったか・そのフレームのゲージ・記録の数・溜まっているゲージ（入力も兼ねる）
export const OUT_STOPPED: i32 = 0;
export const OUT_GAUGE: i32 = 1;
export const OUT_RECORDS: i32 = 2;
export const OUT_STORED: i32 = 3;

export const INPUTS = new Float64Array(SLOTS * INPUT_SIZE);
export const STATES = new Float64Array(SLOTS * STATE_SIZE);
export const WEIGHTS = new Float64Array(SLOTS * MAX_WEIGHTS);
export const COUNTS = new Float64Array(MAX_COUNTS * COUNT_SIZE);
export const RECORDS = new Float64Array(MAX_RECORDS * RECORD_SIZE);
/** フレームに予約したゲージ */
export const GAUGES = new Float64Array(MAX_FRAMES);
export const MARKS = new Float64Array(MAX_FRAMES);
/** フレームに着く、枠ごとのゲージの回数（味方のゲージ） */
export const ALLY_HITS = new Float64Array(MAX_FRAMES * SLOTS);
export const ALLIES = new Float64Array(SLOTS * ALLY_SIZE);
export const RESULT = new Float64Array(4);
/** 武器のモデル（weapons.ts の WeaponModel。並びは run の始め） */
export const MODEL = new Float64Array(10);

const MAX_RPM: f64 = 60.0 * (1.0 / 0.017);
const EPSILON: f64 = 1e-9;
const SECONDS_PER_FRAME: f64 = 0.017;
const READY: i32 = 0;
const RELOADING: i32 = 1;
const PRIMING: i32 = 2;

let chargeRelease: f64 = 0;
let reloadFirst: f64 = 0;
let reloadExtra: f64 = 0;
let reloadToShot: f64 = 0;
let upChargeStart: f64 = 0;
let aimOut: f64 = 0;
let aimIn: f64 = 0;
let fullToShot: f64 = 0;
let srShorter: f64 = 0;
let boxLonger: f64 = 0;

class Slot {
  on: boolean = false;
  paused: boolean = false;
  // 武器
  charge: boolean = false;
  input: i32 = 0;
  fireType: i32 = 0;
  rate: f64 = 0;
  endRate: f64 = 0;
  rateUp: f64 = 0;
  resetTime: f64 = 0;
  spinUp: boolean = false;
  // 実効値
  maxAmmo: f64 = 0;
  chunkFrames: f64 = 0;
  split: boolean = false;
  reloadBullet: f64 = 0;
  chargeFrames: f64 = 0;
  stance: boolean = false;
  stanceFrames: f64 = 0;
  holdFrames: f64 = 0;
  downCharge: boolean = false;
  rateScale: f64 = 0;
  spinScale: f64 = 0;
  infinite: boolean = false;
  changed: boolean = false;
  releaseFrames: f64 = 0;
  // 1 発の量
  hits: f64 = 0;
  coreHits: f64 = 0;
  critRate: f64 = 0;
  pellets: f64 = 0;
  critPellets: f64 = 0;
  energy: f64 = 0;
  energyDivisor: f64 = 0;
  flight: i32 = 0;
  fullCharge: boolean = false;
  bullets: f64 = 0;
  weights: i32 = 0;
  stopOnShot: boolean = false;
  reloadEnds: boolean = false;
  allyEnergy: f64 = 0;
  allyUnit: f64 = 0;
  allyReceives: boolean = false;
  // 射手の状態（sim/frame/shooter.ts の ShooterState）
  phase: i32 = 0;
  ammo: f64 = 0;
  shotsInMagazine: f64 = 0;
  spunShots: f64 = 0;
  idleFrames: f64 = 0;
  wait: f64 = 0;
  acc: f64 = 0;
  lastShot: boolean = false;
  lastShotReload: boolean = false;
  hasReloadEnd: boolean = false;
  reloadEndWait: f64 = 0;
  reloadLead: boolean = false;
  hasCharge: boolean = false;
  chargeElapsed: f64 = 0;
  // このフレームの発（同じフレームの発の平均。sim/effects/triggers.ts の addSameFrameShot）
  shots: f64 = 0;
  eventHits: f64 = 0;
  eventCoreHits: f64 = 0;
  eventCritHits: f64 = 0;
  eventCritPellets: f64 = 0;
  eventPellets: f64 = 0;
  eventLastShot: boolean = false;
  eventLastBullet: boolean = false;
}
const SLOT_LIST: Slot[] = [new Slot(), new Slot(), new Slot(), new Slot(), new Slot()];

/** 枠 i の入力を読む（INPUTS を書き替えたら呼ぶ。IN_PAUSED と IN_STOP_ON_SHOT は run のたびに読む） */
export function loadInput(i: i32): void {
  const x = SLOT_LIST[i]!;
  const a = i * INPUT_SIZE;
  x.on = INPUTS[a + IN_ON]! !== 0;
  if (!x.on) return;
  x.charge = INPUTS[a + IN_SHOT]! !== 0;
  x.input = i32(INPUTS[a + IN_SHOT + 1]!);
  x.fireType = i32(INPUTS[a + IN_SHOT + 2]!);
  x.rate = INPUTS[a + IN_SHOT + 3]!;
  x.endRate = INPUTS[a + IN_SHOT + 4]!;
  x.rateUp = INPUTS[a + IN_SHOT + 5]!;
  x.resetTime = INPUTS[a + IN_SHOT + 6]!;
  x.spinUp = INPUTS[a + IN_SHOT + 7]! !== 0;
  x.maxAmmo = INPUTS[a + IN_PARAMS]!;
  x.chunkFrames = INPUTS[a + IN_PARAMS + 1]!;
  x.split = INPUTS[a + IN_PARAMS + 2]! !== 0;
  x.reloadBullet = INPUTS[a + IN_PARAMS + 3]!;
  x.chargeFrames = INPUTS[a + IN_PARAMS + 4]!;
  x.stance = INPUTS[a + IN_PARAMS + 5]! !== 0;
  x.stanceFrames = INPUTS[a + IN_PARAMS + 6]!;
  x.holdFrames = INPUTS[a + IN_PARAMS + 7]!;
  x.downCharge = INPUTS[a + IN_PARAMS + 8]! !== 0;
  x.rateScale = INPUTS[a + IN_PARAMS + 9]!;
  x.spinScale = INPUTS[a + IN_PARAMS + 10]!;
  x.infinite = INPUTS[a + IN_PARAMS + 11]! !== 0;
  x.changed = INPUTS[a + IN_PARAMS + 12]! !== 0;
  x.releaseFrames = INPUTS[a + IN_PARAMS + 13]!;
  x.hits = INPUTS[a + IN_HITS]!;
  x.coreHits = INPUTS[a + IN_CORE_HITS]!;
  x.critRate = INPUTS[a + IN_CRIT_RATE]!;
  x.pellets = INPUTS[a + IN_PELLETS]!;
  x.critPellets = INPUTS[a + IN_CRIT_PELLETS]!;
  x.energy = INPUTS[a + IN_ENERGY]!;
  x.energyDivisor = INPUTS[a + IN_ENERGY_DIVISOR]!;
  x.flight = i32(INPUTS[a + IN_FLIGHT]!);
  x.fullCharge = INPUTS[a + IN_FULL_CHARGE]! !== 0;
  x.bullets = INPUTS[a + IN_BULLETS]!;
  x.weights = i32(INPUTS[a + IN_WEIGHTS]!);
  x.reloadEnds = INPUTS[a + IN_RELOAD_ENDS]! !== 0;
  x.allyEnergy = INPUTS[a + IN_ALLY_ENERGY]!;
  x.allyUnit = INPUTS[a + IN_ALLY_UNIT]!;
  x.allyReceives = INPUTS[a + IN_ALLY_RECEIVES]! !== 0;
}

function loadState(i: i32): void {
  const x = SLOT_LIST[i]!;
  if (!x.on) return;
  x.paused = INPUTS[i * INPUT_SIZE + IN_PAUSED]! !== 0;
  x.stopOnShot = INPUTS[i * INPUT_SIZE + IN_STOP_ON_SHOT]! !== 0;
  const b = i * STATE_SIZE;
  x.phase = i32(STATES[b]!);
  x.ammo = STATES[b + 1]!;
  x.shotsInMagazine = STATES[b + 2]!;
  x.spunShots = STATES[b + 3]!;
  x.idleFrames = STATES[b + 4]!;
  x.wait = STATES[b + 5]!;
  x.acc = STATES[b + 6]!;
  x.lastShot = STATES[b + 7]! !== 0;
  x.lastShotReload = STATES[b + 8]! !== 0;
  x.hasReloadEnd = STATES[b + 9]! !== 0;
  x.reloadEndWait = STATES[b + 10]!;
  x.reloadLead = STATES[b + 11]! !== 0;
  x.hasCharge = STATES[b + 12]! !== 0;
  x.chargeElapsed = STATES[b + 13]!;
}

function saveState(i: i32): void {
  const x = SLOT_LIST[i]!;
  if (!x.on) return;
  const b = i * STATE_SIZE;
  STATES[b] = f64(x.phase);
  STATES[b + 1] = x.ammo;
  STATES[b + 2] = x.shotsInMagazine;
  STATES[b + 3] = x.spunShots;
  STATES[b + 4] = x.idleFrames;
  STATES[b + 5] = x.wait;
  STATES[b + 6] = x.acc;
  STATES[b + 7] = f64(x.lastShot);
  STATES[b + 8] = f64(x.lastShotReload);
  STATES[b + 9] = f64(x.hasReloadEnd);
  STATES[b + 10] = x.reloadEndWait;
  STATES[b + 11] = f64(x.reloadLead);
  STATES[b + 12] = f64(x.hasCharge);
  STATES[b + 13] = x.chargeElapsed;
}

/** JavaScript の Math.round（.5 は上） */
function roundHalfUp(x: f64): f64 {
  const r = Math.floor(x);
  return x - r >= 0.5 ? r + 1.0 : r;
}
function chargeInterval(x: Slot): f64 {
  return x.stance
    ? x.stanceFrames + aimIn + x.chargeFrames - 1.0
    : x.chargeFrames + (x.downCharge ? 0.0 : x.releaseFrames);
}
function aimLonger(x: Slot): f64 {
  return x.fireType === 1 ? boxLonger : 0.0;
}
function uncappedRate(x: Slot, spun: f64, scale: f64): f64 {
  return (x.spinUp ? Math.min(x.endRate, x.rate + spun * x.rateUp) : x.rate) * scale;
}
function rateAfter(x: Slot, spun: f64, scale: f64): f64 {
  return Math.min(MAX_RPM, uncappedRate(x, spun, scale));
}
function firstShotWait(x: Slot): f64 {
  if (x.stance) return aimIn + x.chargeFrames + x.holdFrames - 1.0;
  if (x.charge && x.input === 1)
    return aimIn - (x.fireType === 0 ? srShorter : 0.0) + x.chargeFrames + fullToShot - 1.0;
  if (x.charge) return Math.max(0.0, x.chargeFrames + chargeRelease - aimOut);
  return aimIn + aimLonger(x);
}
function reloadFirstShotWait(x: Slot): f64 {
  if (x.stance) return chargeInterval(x);
  if (x.charge) return x.chargeFrames + chargeRelease;
  return reloadFirst + aimLonger(x);
}
function reloadLeadFrames(x: Slot): f64 {
  if (x.stance) return reloadFirstShotWait(x) - firstShotWait(x);
  return (!x.charge ? reloadFirst : x.downCharge ? chargeRelease : x.releaseFrames) - reloadToShot;
}
function reloadStartOffset(x: Slot, spunBefore: f64): f64 {
  if (x.stance) return x.stanceFrames - x.holdFrames + upChargeStart;
  if (x.charge) return x.downCharge ? 0.0 : upChargeStart;
  const perFrame = rateAfter(x, spunBefore, x.rateScale) / MAX_RPM;
  return perFrame >= 1.0 - EPSILON || perFrame <= 0.0 ? 0.0 : -x.acc / perFrame;
}
function chargeWait(x: Slot): f64 {
  return Math.max(0.0, Math.ceil(chargeInterval(x) - x.chargeElapsed - EPSILON));
}
function startNextCharge(x: Slot): void {
  const over = x.hasCharge ? x.chargeElapsed - chargeInterval(x) : 0.0;
  x.hasCharge = true;
  x.chargeElapsed = over > 0.0 && over < 1.0 ? over : 0.0;
  x.wait = Math.max(0.0, chargeWait(x) - 1.0);
}
/** リロードの 1 回分を込める。満タンになり、そのフレームに撃てるなら true */
function loadChunks(x: Slot): boolean {
  for (;;) {
    if (x.reloadLead) x.reloadLead = false;
    else
      x.ammo = Math.min(
        x.maxAmmo,
        x.ammo + (x.reloadBullet >= 1.0 ? x.maxAmmo : Math.max(1.0, roundHalfUp(x.maxAmmo * x.reloadBullet))),
      );
    if (x.ammo < x.maxAmmo) {
      const chunk = Math.ceil(x.chunkFrames - EPSILON);
      if (chunk <= 0.0) continue;
      x.wait = chunk - 1.0;
      return false;
    }
    x.phase = PRIMING;
    const first = Math.max(0.0, reloadFirstShotWait(x));
    if (first === 0.0) return true;
    x.wait = first - 1.0;
    if (x.lastShotReload && !x.split && !x.downCharge) {
      x.hasReloadEnd = true;
      x.reloadEndWait = x.wait - reloadLeadFrames(x);
    }
    if (x.downCharge) {
      x.hasCharge = true;
      x.chargeElapsed = -chargeRelease;
    } else if (x.charge) {
      x.hasCharge = true;
      x.chargeElapsed = chargeInterval(x) - x.wait - 1.0;
    }
    return false;
  }
}
function fireShot(x: Slot): void {
  x.idleFrames = 0.0;
  x.shotsInMagazine += 1.0;
  x.spunShots += x.spinScale;
  if (!x.infinite) x.ammo -= 1.0;
  x.lastShot = !x.infinite && x.ammo <= 0.0;
  if (!x.lastShot) {
    // 発と発の間の込め直し（shooter.ts の reloadsBetweenShots）
    if (x.charge && !x.infinite && x.chunkFrames <= 0.0 && x.input === 1 && x.fireType === 0 && !x.stance)
      x.ammo = Math.max(x.ammo, x.maxAmmo);
    if (x.charge) startNextCharge(x);
    return;
  }
  x.ammo = 0.0;
  x.hasCharge = false;
  x.phase = RELOADING;
  if (x.split) x.reloadLead = true;
  x.lastShotReload = true;
  const chunk = x.split
    ? Math.ceil(x.chunkFrames - EPSILON)
    : Math.max(
        0.0,
        Math.ceil(
          reloadStartOffset(x, x.spunShots - x.spinScale) + x.chunkFrames + reloadExtra - reloadLeadFrames(x) - EPSILON,
        ),
      );
  if (chunk > 0.0) x.wait = chunk - 1.0;
  else if (loadChunks(x)) x.wait = 0.0;
}
function restartSpin(x: Slot): void {
  const spun = x.spunShots;
  const fromLastShot = x.lastShotReload;
  x.lastShotReload = false;
  x.hasReloadEnd = false;
  x.phase = READY;
  x.shotsInMagazine = 0.0;
  x.spunShots = 0.0;
  x.acc = 0.0;
  if (!fromLastShot || !x.spinUp || x.resetTime <= 0.0) return;
  const lastRate = Math.min(x.endRate, x.rate + spun * x.rateUp);
  const drop = ((x.endRate - x.rate) / x.resetTime) * SECONDS_PER_FRAME;
  const rate = Math.max(x.rate, lastRate - drop * Math.max(0.0, x.idleFrames - reloadToShot));
  x.spunShots = (rate - x.rate) / x.rateUp;
}
/** 射手を 1 フレーム進め、撃った発の数を返す（sim/frame/shooter.ts の stepShooter の、狙えるフレーム） */
function stepSlot(x: Slot): i32 {
  x.idleFrames += 1.0;
  if (x.ammo > x.maxAmmo) x.ammo = x.maxAmmo;
  if (x.infinite && !x.changed && x.phase === RELOADING) {
    x.ammo = x.maxAmmo;
    x.reloadLead = false;
    x.lastShotReload = false;
    x.hasReloadEnd = false;
    x.phase = PRIMING;
    x.wait = Math.max(0.0, reloadFirstShotWait(x) - 1.0);
    return 0;
  }
  if (x.hasCharge) {
    x.chargeElapsed += 1.0;
    const wait = chargeWait(x);
    if (x.hasReloadEnd) x.reloadEndWait += wait - x.wait;
    x.wait = wait;
  }
  const gated = x.downCharge && x.phase === READY && x.shotsInMagazine > 0.0;
  if (gated) x.acc += rateAfter(x, x.shotsInMagazine, 1.0) / MAX_RPM;
  if (x.wait > 0.0) {
    if (gated) x.acc = Math.min(x.acc, 1.0);
    x.wait -= 1.0;
    return 0;
  }
  if (x.phase === RELOADING && !loadChunks(x)) return 0;
  if (x.phase === PRIMING) restartSpin(x);
  if (x.shotsInMagazine > 0.0 && !x.charge) {
    x.acc += rateAfter(x, x.spunShots, x.rateScale) / MAX_RPM;
    if (x.acc < 1.0 - EPSILON) return 0;
    const before = uncappedRate(x, x.spunShots, x.rateScale);
    let shots: i32 = 0;
    do {
      x.acc -= 1.0;
      fireShot(x);
      shots += 1;
    } while (x.acc >= 1.0 - EPSILON && x.phase === READY);
    if (x.phase === READY) {
      const after = uncappedRate(x, x.spunShots, x.rateScale);
      if (before > 0.0 && after !== before) x.acc = (x.acc * after) / before;
    }
    return shots;
  }
  if (gated) {
    if (x.acc < 1.0 - EPSILON) return 0;
    x.acc -= 1.0;
  }
  fireShot(x);
  return 1;
}

function shotMean(a: f64, b: f64, n: f64): f64 {
  return a === b ? b : (a * n + b) / (n + 1.0);
}
/** 枠のこのフレームの発が、回数 kind に足す量（sim/effects/triggers.ts の shotCountWeight。kind の並びは watch.ts の COUNT_KINDS） */
function countWeight(x: Slot, kind: i32): f64 {
  if (kind === 0) return x.shots;
  if (kind === 1) return x.eventHits * x.shots;
  if (kind === 2) return x.eventCoreHits * x.shots;
  if (kind === 3) return Math.max(0.0, x.eventHits - x.eventCoreHits) * x.shots;
  if (kind === 4) return x.eventCritHits * x.shots;
  if (kind === 5) return x.eventCritPellets * x.shots;
  if (kind === 6) return x.fullCharge ? x.shots : 0.0;
  if (kind === 7) return x.shots > 0.0 && x.eventLastBullet ? 1.0 : 0.0;
  if (kind === 8) return x.shots > 0.0 && x.eventLastShot ? 1.0 : 0.0;
  if (kind === 9) return x.eventPellets * x.shots;
  if (kind === 10) return x.changed ? x.shots : 0.0;
  return 0.0;
}
/** 回数の行がこのフレームに数える量 */
function rowWeight(row: i32): f64 {
  const slot = COUNTS[row + COUNT_SLOT]!;
  if (slot >= 0) return countWeight(SLOT_LIST[i32(slot)]!, i32(COUNTS[row + COUNT_KIND]!));
  let sum: f64 = 0.0;
  for (let i: i32 = 0; i < SLOTS; i++) {
    const x = SLOT_LIST[i]!;
    if (slot === COUNT_TEAM_SHOTS || !x.infinite) sum += x.shots;
  }
  return sum;
}
/** このフレームの発を数える。止まる行があれば true（数は NEXT に置き、止まらないと決まったら commitCounts で入れる） */
function countShots(counts: i32): boolean {
  for (let c: i32 = 0; c < counts; c++) {
    const row = c * COUNT_SIZE;
    const mode = COUNTS[row + COUNT_MODE]!;
    if (mode === MODE_OFF) continue;
    const weight = rowWeight(row);
    const n = COUNTS[row + COUNT_N]!;
    COUNTS[row + COUNT_NEXT] = n;
    if (weight <= 0.0) continue;
    if (mode === MODE_STOP) return true;
    const every = COUNTS[row + COUNT_EVERY]!;
    if (Math.floor((n + weight) / every + EPSILON) > Math.floor(n / every + EPSILON)) return true;
    COUNTS[row + COUNT_NEXT] = n + weight;
  }
  return false;
}
function commitCounts(counts: i32): void {
  for (let c: i32 = 0; c < counts; c++) {
    const row = c * COUNT_SIZE;
    if (COUNTS[row + COUNT_MODE]! !== MODE_OFF) COUNTS[row + COUNT_N] = COUNTS[row + COUNT_NEXT]!;
  }
}

/** 枠 i のフレーム f の発 1 つを記録し、このフレームに着いたゲージを返す。later は同じフレームの後に続く発の数 */
function recordShot(x: Slot, i: i32, f: i32, later: f64, record: i32, frames: i32, allies: i32): f64 {
  const lastShot = x.lastShot && later === 0.0;
  let weight: f64 = 1.0;
  if (x.weights > 0) {
    const k = i32(x.shotsInMagazine - 1.0 - later);
    weight = WEIGHTS[i * MAX_WEIGHTS + (k < x.weights ? k : x.weights - 1)]!;
  }
  const hits = x.hits * weight;
  const coreHits = x.coreHits * weight;
  const pellets = x.pellets < 0.0 ? hits : x.pellets;
  const critHits = hits * x.critRate;
  const critPellets = x.critPellets < 0.0 ? x.critRate * pellets : x.critPellets;
  const lastBullet = x.bullets > 1.0 ? lastShot || (!x.infinite && x.ammo + later < x.bullets) : lastShot;
  const energy = x.energyDivisor !== 0.0 ? (x.energy * weight) / x.energyDivisor : x.energy * weight;
  const at = f + x.flight;
  const r = record * RECORD_SIZE;
  RECORDS[r] = f64(i);
  RECORDS[r + 1] = f64(f);
  RECORDS[r + 2] = hits;
  RECORDS[r + 3] = coreHits;
  RECORDS[r + 4] = critHits;
  RECORDS[r + 5] = critPellets;
  RECORDS[r + 6] = pellets;
  RECORDS[r + 7] = weight;
  RECORDS[r + 8] = f64(lastShot) + 2.0 * f64(lastBullet);
  RECORDS[r + 9] = energy;
  RECORDS[r + 10] = f64(at);
  if (x.shots === 0.0) {
    x.eventHits = hits;
    x.eventCoreHits = coreHits;
    x.eventCritHits = critHits;
    x.eventCritPellets = critPellets;
    x.eventPellets = pellets;
  } else {
    x.eventHits = shotMean(x.eventHits, hits, x.shots);
    x.eventCoreHits = shotMean(x.eventCoreHits, coreHits, x.shots);
    x.eventCritHits = shotMean(x.eventCritHits, critHits, x.shots);
    x.eventCritPellets = shotMean(x.eventCritPellets, critPellets, x.shots);
    x.eventPellets = shotMean(x.eventPellets, pellets, x.shots);
  }
  x.shots += 1.0;
  x.eventLastShot = lastShot;
  x.eventLastBullet = lastBullet;
  if (allies > 0) {
    for (let k: i32 = 0; k < allies; k++) {
      const a = k * ALLY_SIZE;
      if (ALLIES[a]! === f64(i) && (ALLIES[a + 4]! < 0.0 || f64(at) < ALLIES[a + 4]!)) ALLIES[a + 4] = f64(at);
    }
    const count = x.allyUnit > 0.0 ? (x.allyEnergy * weight) / x.allyUnit : 0.0;
    if (count > 0.0 && at < frames && x.allyReceives) ALLY_HITS[at * SLOTS + i] = ALLY_HITS[at * SLOTS + i]! + count;
  }
  if (at === f) return energy;
  if (at < frames) GAUGES[at] = GAUGES[at]! + energy;
  return 0.0;
}

/** フレーム f に着いたゲージの回数ぶんの、味方のゲージを記録する（sim/frame/firstPass/gaugeEffects/landing.ts の addAllyGauge）。足した後の記録の数を返す */
function recordAllyGauge(f: i32, allies: i32, record: i32): i32 {
  const row = f * SLOTS;
  let n = record;
  for (let k: i32 = 0; k < allies; k++) {
    const a = k * ALLY_SIZE;
    if (ALLIES[a + 1]! === 0.0) continue;
    const amount = ALLIES[a + 4]! >= 0.0 && f64(f) >= ALLIES[a + 4]! ? ALLIES[a + 3]! : ALLIES[a + 2]!;
    for (let i: i32 = 0; i < SLOTS; i++) {
      const count = ALLY_HITS[row + i]!;
      if (f64(i) === ALLIES[a]! || count === 0.0) continue;
      const r = n * RECORD_SIZE;
      RECORDS[r] = f64(RECORD_ALLY * SLOTS + i);
      RECORDS[r + 1] = f64(f);
      RECORDS[r + 2] = ALLIES[a]!;
      RECORDS[r + 3] = count * amount;
      n += 1;
    }
  }
  return n;
}

/**
 * フレーム from から進める。end か MARK_BEFORE のフレームの手前で止まるか（RESULT の STOPPED は 0）、eventFrame 以降・MARK_AFTER・発火・ゲージの
 * 満タンのフレームで、射手まで進めて止まる（STOPPED は 1。そのフレームの残りの手順は呼ぶ側が行う）。止まったフレームを返す。
 * counts は回数の行の数、allies は味方のゲージの行の数、charging はゲージを溜めている間か、gaugeMax は満タンの量
 */
export function run(
  from: i32,
  end: i32,
  eventFrame: i32,
  frames: i32,
  counts: i32,
  allies: i32,
  charging: boolean,
  gaugeMax: f64,
): i32 {
  chargeRelease = MODEL[0]!;
  reloadFirst = MODEL[1]!;
  reloadExtra = MODEL[2]!;
  reloadToShot = MODEL[3]!;
  upChargeStart = MODEL[4]!;
  aimOut = MODEL[5]!;
  aimIn = MODEL[6]!;
  fullToShot = MODEL[7]!;
  srShorter = MODEL[8]!;
  boxLonger = MODEL[9]!;
  for (let i: i32 = 0; i < SLOTS; i++) loadState(i);
  let f = from;
  let n: i32 = 0;
  let stored = RESULT[OUT_STORED]!;
  let stopped = false;
  for (; f < end; f++) {
    // 1 フレームの記録は多くて数十なので、残りが少なければ手前で止まる
    if (f > from && (MARKS[f]! === MARK_BEFORE || n > MAX_RECORDS - 256)) break;
    let stop = MARKS[f]! !== 0.0 || f >= eventFrame;
    let fired = false;
    let gauge = GAUGES[f]!;
    for (let i: i32 = 0; i < SLOTS; i++) {
      const x = SLOT_LIST[i]!;
      x.shots = 0.0;
      if (!x.on || x.paused) continue;
      const wasReloading = x.phase === RELOADING;
      const shots = stepSlot(x);
      if (x.reloadEnds && x.phase !== RELOADING && (wasReloading || (shots > 0 && x.lastShot))) {
        RECORDS[n * RECORD_SIZE] = f64(RECORD_RELOAD * SLOTS + i);
        RECORDS[n * RECORD_SIZE + 1] = f64(f);
        n += 1;
        if (f + 1 < frames) MARKS[f + 1] = MARK_BEFORE;
      }
      if (shots === 0) continue;
      fired = true;
      if (x.stopOnShot || (x.changed && x.lastShot)) stop = true;
      for (let k: i32 = 0; k < shots; k++) {
        gauge += recordShot(x, i, f, f64(shots - 1 - k), n, frames, allies);
        n += 1;
      }
    }
    if (fired && !stop) stop = countShots(counts);
    if (!stop) {
      const shotRecords = n;
      let total = gauge;
      if (allies > 0) {
        n = recordAllyGauge(f, allies, n);
        for (let r = shotRecords; r < n; r++) total += RECORDS[r * RECORD_SIZE + 3]!;
      }
      const next = Math.min(gaugeMax, stored + total);
      if (charging && next >= gaugeMax) {
        // 満タンのフレームの味方のゲージは、呼ぶ側が足し直す
        n = shotRecords;
        stop = true;
      } else if (charging) stored = next;
    }
    if (stop) {
      RESULT[OUT_GAUGE] = gauge;
      stopped = true;
      break;
    }
    if (fired) commitCounts(counts);
    if (allies > 0) for (let i: i32 = 0; i < SLOTS; i++) ALLY_HITS[f * SLOTS + i] = 0.0;
  }
  for (let i: i32 = 0; i < SLOTS; i++) saveState(i);
  RESULT[OUT_STOPPED] = f64(stopped);
  RESULT[OUT_RECORDS] = f64(n);
  RESULT[OUT_STORED] = stored;
  return f;
}
