// 静かなフレームの早送り（plan/design-wasm-sim.md 3.5・10 節）の、1 パス目と核（kernel.ts）の受け渡し: 核に任せられるフレームかを決め、枠の入力を
// 組み、核が進めた分を射手の状態と射撃の記録に戻す。核に任せないフレームと、核が止まったフレームの残りの手順は、../firstPass.ts の今の計算が行う。
import { effectFrameOf } from '../../burst/schedule.ts';
import { hasSpinUp, isChargeWeapon, lastBulletShotsOf } from '../../../weapons.ts';
import type { ShotParams } from '../../../types.ts';
import { addSameFrameShot, shotEventOf } from '../../effects/triggers.ts';
import type { FirstPassBase } from '../firstPass/base.ts';
import type { BurstScheduleLayer } from '../firstPass/burst.ts';
import type { Gauge } from '../firstPass/gauge.ts';
import type { GaugeEffects } from '../firstPass/gaugeEffects.ts';
import type { Shooters, ShooterStates } from '../firstPass/shooters.ts';
import type { ShotLogs } from '../firstPass/shotLogs.ts';
import type { ShotPauses } from '../firstPass/shotPauses.ts';
import type { FiringParams } from '../firing.ts';
import type { ShooterState } from '../shooter.ts';
import * as K from './kernel.ts';

const PHASES = ['ready', 'reloading', 'priming'] as const;
/** 核の fireType（InstantBox だけ構えが長い） */
const FIRE_TYPES: Partial<Record<ShotParams['fireType'], number>> = { Instant: 0, InstantBox: 1 };

/** 枠の入力の、前に組んだもの（until まで・件の版が同じ間は使い回す） */
type SlotInput = { until: number; version: number; shotReaders: number; params: FiringParams; uncharged: boolean };

/** 区間の列 spans の、f より後の最初の境目を watch.until に入れる（spans は昇順で重ならない） */
function endAtSpanEdge(
  spans: readonly { start: number; end: number }[] | null | undefined,
  f: number,
  watch: { until: number },
): void {
  for (const s of spans ?? []) {
    if (s.end <= f) continue;
    watch.until = Math.min(watch.until, s.start > f ? s.start : s.end);
    return;
  }
}

/** 早送りを作る。早送りできない回（quiet が null か、核が知らない仕組みがある）は null */
export function createQuietFrames({
  activationsOf,
  activeWeapon,
  changedShooters,
  chargeGaugeOf,
  chargeWatches,
  controller,
  critPelletsOf,
  critRateAt,
  endChangedWeapon,
  flights,
  frames,
  gaugeUnitOf,
  hitsAt,
  hitWeightAt,
  hitWeightCountAt,
  holdCooldown,
  holdsUntilEffect,
  instants,
  lists,
  logs,
  model,
  options,
  paramsAt,
  pauseLeft,
  pelletsAt,
  quiet,
  shooters,
  shotEnergyOf,
  shotEvents,
  shotFlightAt,
  shotGauges,
  slots,
  untargetable,
  updateTimedGaugeSpeed,
  windowsOf,
  writesReloadEnds,
}: FirstPassBase & Gauge & GaugeEffects & ShotLogs & ShooterStates & BurstScheduleLayer & ShotPauses & Shooters) {
  if (quiet === null || controller === null) return null;
  quiet.unsupported(
    controller.manualBursts !== null ||
      controller.order !== null ||
      chargeWatches.some((w) => w !== null) ||
      [options.holdFire, options.obstacleBreaks, options.pelletHits].some((x) => x !== undefined && x.length > 0),
  );
  if (!quiet.isSupported()) return null;
  quiet.stateHeldAt = lists.stateHeldAt;
  quiet.holdsChangedWeapon = (i) => activeWeapon[i] !== null;
  for (const b of untargetable) for (let f = b.start; f <= b.end; f++) quiet.stopBefore(f);
  K.INPUTS.fill(0);
  for (let i = 0; i < K.SLOTS; i++) K.loadInput(i);
  K.MODEL.set([
    model.chargeReleaseFrames,
    model.reloadFirstShotFrames,
    model.reloadCompleteExtraFrames,
    model.reloadCompleteToShotFrames,
    model.upChargeReloadStartFrames,
    model.aimOutFrames,
    model.aimInFrames,
    model.chargeFullToShotFrames,
    model.srHideAimShorterFrames,
    model.instantBoxAimLongerFrames,
  ]);
  const { counts } = quiet;
  counts.forEach((c, k) => {
    K.COUNTS[k * K.COUNT_SIZE + K.COUNT_SLOT] = c.slotIndex;
    K.COUNTS[k * K.COUNT_SIZE + K.COUNT_KIND] = c.kind;
  });
  const inputs: (SlotInput | null)[] = slots.map(() => null);
  const stateOf = (i: number): ShooterState => (activeWeapon[i] !== null ? changedShooters[i]! : shooters[i]!);

  /**
   * 枠 i の入力の版: 件の版に、持ち主の射撃の記録とフルバーストの窓の数と、入力が読んだ射撃の列（shotReaders の枠）の発の数を足す
   * （どれも増えるだけなので、変われば和が変わる）
   */
  const versionOf = (i: number, shotReaders: number): number => {
    let version =
      quiet.versionOf(i) +
      (logs[i]!.reloadEnds?.length ?? 0) +
      (logs[i]!.weaponChangeEnds?.length ?? 0) +
      windowsOf().length;
    for (let j = 0; shotReaders >> j !== 0; j++) if ((shotReaders >> j) & 1) version += logs[j]!.frames.length;
    return version;
  };
  /** 枠 i のフレーム f の入力を組む */
  const buildInput = (i: number, f: number): SlotInput => {
    const slot = slots[i]!;
    quiet.until = Infinity;
    quiet.shotReaders = 0;
    quiet.building = true;
    updateTimedGaugeSpeed(f);
    const params = paramsAt(i, f);
    const { weapon } = params;
    const base = slot.character.shot;
    const shot = weapon?.shot ?? base;
    const rowKey = weapon?.targetRowKey;
    const { hits, coreHits } = hitsAt(i, f, rowKey);
    const critRate = critRateAt(i, slot, f);
    const counted = base.shotCount > 1;
    const pellets = pelletsAt(i, f, 0, hits);
    const uncharged = logs[i]!.fullCharge && !isChargeWeapon(shot);
    const { shotEnergy, gainEnergy } = shotEnergyOf(i, slot, f, uncharged, weapon, 1);
    // 基礎の武器の発は、割る前のゲージに命中の倍率を掛けてから割る（shotEnergyOf と同じ順。丸めをそろえる）
    const divides = weapon === null && uncharged;
    const weights = weapon === null ? hitWeightCountAt(i, f) : 0;
    // shortcut: 撃ち始めの外れの列（敵の startMissRatios）は 512 発まで, 長い表を入れるとき
    if (weights > K.MAX_WEIGHTS) throw new RangeError(`slot ${i}: ${weights} hit weights exceed ${K.MAX_WEIGHTS}`);
    for (let k = 0; k < weights; k++) K.WEIGHTS[i * K.MAX_WEIGHTS + k] = hitWeightAt(i, f, k);
    const a = i * K.INPUT_SIZE;
    K.INPUTS[a + K.IN_ON] = 1;
    K.INPUTS.set(
      [
        Number(isChargeWeapon(shot)),
        Number(shot.inputType === 'UP'),
        FIRE_TYPES[shot.fireType] ?? 2,
        shot.rateOfFire,
        shot.endRateOfFire,
        shot.rateOfFireChangePerShot,
        shot.rateOfFireResetTime,
        Number(hasSpinUp(shot)),
      ],
      a + K.IN_SHOT,
    );
    K.INPUTS.set(
      [
        params.maxAmmo,
        params.reloadChunkFrames,
        Number(params.splitReload),
        params.reloadBullet,
        params.chargeFrames,
        Number(params.stance !== null),
        params.stance?.frames ?? 0,
        params.stance?.holdFrames ?? 0,
        Number(params.downCharge),
        params.rateScale,
        params.spinUpScale,
        Number(params.infiniteAmmo),
        Number(weapon !== null),
        weapon?.chargeReleaseFrames ?? model.chargeReleaseFrames,
      ],
      a + K.IN_PARAMS,
    );
    K.INPUTS[a + K.IN_HITS] = hits;
    K.INPUTS[a + K.IN_CORE_HITS] = coreHits;
    K.INPUTS[a + K.IN_CRIT_RATE] = critRate;
    K.INPUTS[a + K.IN_PELLETS] = counted ? pellets : -1;
    K.INPUTS[a + K.IN_CRIT_PELLETS] = weapon === null ? -1 : critPelletsOf(i, slot, f, weapon, critRate, hits, pellets);
    K.INPUTS[a + K.IN_ENERGY] = divides ? shotEnergy : gainEnergy;
    K.INPUTS[a + K.IN_ENERGY_DIVISOR] = divides ? chargeGaugeOf(i) : 0;
    K.INPUTS[a + K.IN_FLIGHT] = shotFlightAt(i, f, rowKey);
    K.INPUTS[a + K.IN_FULL_CHARGE] = Number(logs[i]!.fullCharge && !uncharged);
    K.INPUTS[a + K.IN_BULLETS] = weapon === null ? lastBulletShotsOf(slot.character.weaponType, shot) : 1;
    K.INPUTS[a + K.IN_WEIGHTS] = weights;
    K.INPUTS[a + K.IN_RELOAD_ENDS] = Number(writesReloadEnds[i] && weapon === null);
    K.INPUTS[a + K.IN_ALLY_ENERGY] = shotEnergy;
    K.INPUTS[a + K.IN_ALLY_UNIT] = quiet.ally === null ? 0 : gaugeUnitOf(i);
    K.INPUTS[a + K.IN_ALLY_RECEIVES] = Number(quiet.ally?.receives[i] === true);
    quiet.building = false;
    K.loadInput(i);
    endAtSpanEdge(options.hitRates?.[i], f, quiet);
    endAtSpanEdge(flights[i]?.shot, f, quiet);
    if (rowKey !== undefined) endAtSpanEdge(flights[i]?.weaponChanges[rowKey], f, quiet);
    return {
      until: quiet.until,
      version: versionOf(i, quiet.shotReaders),
      shotReaders: quiet.shotReaders,
      params,
      uncharged,
    };
  };

  /**
   * 次のフレームも残りの手順を通すか: 即時効果を当てた（クールタイムが縮むと、バーストの候補が次のフレームに現れうる）か、件の境目を見る仕組みが
   * あって件が変わった。フレーム 0 は、戦闘開始時のきっかけが発火するので通す
   */
  let settling = true;
  let changesBefore = 0;
  let instantsBefore = 0;

  /** フレーム f から核に任せられるか（入力も組む） */
  const canAdvance = (f: number): boolean => {
    // 進めないと分かっているフレームは、入力を組まずに今の計算で進める
    if (settling || K.MARKS[f] !== 0) return false;
    if (untargetable.some((b) => b.start <= f && f <= b.end)) return false;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === null) continue;
      // 止まりが明けるフレームは構え直す
      if (pauseLeft[i] === 1) return false;
      const state = stateOf(i);
      if (state.hideReload !== undefined || state.hidePending !== undefined || state.keptAmmo !== undefined)
        return false;
      // 持ち替えの空き（効果の発火まで撃たない）のある枠
      if (holdsUntilEffect[i] !== undefined && activationsOf().some((a) => a.slotIndex === i && effectFrameOf(a) >= f))
        return false;
      let input = inputs[i]!;
      if (input === null || f >= input.until || input.version !== versionOf(i, input.shotReaders))
        input = inputs[i] = buildInput(i, f);
      if (activeWeapon[i] !== (input.params.weapon?.id ?? null)) {
        // 持ち替えるフレームは今の計算で進め、持ち替えた後に組み直す
        inputs[i] = null;
        return false;
      }
    }
    return true;
  };

  /** バーストの状態機械が何かするかもしれない、f 以降の最初のフレーム */
  const nextBurstFrame = (f: number): number => {
    let next = frames;
    const at = (x: number | undefined): void => {
      if (x !== undefined && x >= f && x < next) next = x;
    };
    if (controller.phase === 'fullBurst') at(Math.max(f, controller.fullBurstEnd));
    else if (controller.phase !== 'charging') {
      if (controller.nextAllowedFrame >= f) at(controller.nextAllowedFrame);
      else {
        for (let i = 0; i < slots.length; i++) {
          at(controller.cooldownEnd[i]);
        }
        if (controller.phase === 'chain')
          at(Math.max(f, controller.lastUseFrame + controller.timing.chainTimeoutFrames));
      }
    }
    for (const w of windowsOf().slice(-2)) {
      at(w.start);
      at(w.end);
    }
    return next;
  };

  const loadStates = (): void => {
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === null) continue;
      const s = stateOf(i);
      const b = i * K.STATE_SIZE;
      K.STATES[b] = PHASES.indexOf(s.phase);
      K.STATES[b + 1] = s.ammo;
      K.STATES[b + 2] = s.shotsInMagazine;
      K.STATES[b + 3] = s.spunShots;
      K.STATES[b + 4] = s.idleFrames;
      K.STATES[b + 5] = s.wait;
      K.STATES[b + 6] = s.acc;
      K.STATES[b + 7] = Number(s.lastShot);
      K.STATES[b + 8] = Number(s.lastShotReload === true);
      K.STATES[b + 9] = Number(s.reloadEndWait !== undefined);
      K.STATES[b + 10] = s.reloadEndWait ?? 0;
      K.STATES[b + 11] = Number(s.reloadLead === true);
      K.STATES[b + 12] = Number(s.chargeElapsed !== undefined);
      K.STATES[b + 13] = s.chargeElapsed ?? 0;
    }
  };
  const saveStates = (): void => {
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] === null) continue;
      const s = stateOf(i);
      const b = i * K.STATE_SIZE;
      s.phase = PHASES[K.STATES[b]!]!;
      s.ammo = K.STATES[b + 1]!;
      s.shotsInMagazine = K.STATES[b + 2]!;
      s.spunShots = K.STATES[b + 3]!;
      s.idleFrames = K.STATES[b + 4]!;
      s.wait = K.STATES[b + 5]!;
      s.acc = K.STATES[b + 6]!;
      s.lastShot = K.STATES[b + 7] !== 0;
      s.lastShotReload = K.STATES[b + 8] !== 0 ? true : undefined;
      s.reloadEndWait = K.STATES[b + 9] !== 0 ? K.STATES[b + 10] : undefined;
      s.reloadLead = K.STATES[b + 11] !== 0 ? true : undefined;
      s.chargeElapsed = K.STATES[b + 12] !== 0 ? K.STATES[b + 13] : undefined;
    }
  };

  /** 核が書いた発 1 つを、射撃の記録と、止まったフレームなら出来事に入れる（firstPass/shooters.ts の recordShot と同じ欄） */
  const restoreShot = (r: number, stoppedAt: number | null): void => {
    const i = K.RECORDS[r]!;
    const f = K.RECORDS[r + 1]!;
    const hits = K.RECORDS[r + 2]!;
    const coreHits = K.RECORDS[r + 3]!;
    const critHits = K.RECORDS[r + 4]!;
    const critPellets = K.RECORDS[r + 5]!;
    const pellets = K.RECORDS[r + 6]!;
    const weight = K.RECORDS[r + 7]!;
    const lasts = K.RECORDS[r + 8]!;
    const energy = K.RECORDS[r + 9]!;
    const at = K.RECORDS[r + 10]!;
    const { params, uncharged } = inputs[i]!;
    const log = logs[i]!;
    const lastShot = (lasts & 1) !== 0;
    log.frames.push(f);
    if (lastShot) log.lastShotFrames!.push(f);
    if (params.weapon !== null) {
      (log.weaponChangeShotFrames ??= []).push(f);
      if (lastShot) {
        holdCooldown(i, stateOf(i), params, f);
        endChangedWeapon(i, stateOf(i), params, params.weapon, f);
      }
    }
    if (uncharged) (log.unchargedShotFrames ??= []).push(f);
    if (weight !== 1 || log.hitWeights !== undefined) {
      log.hitWeights ??= log.frames.slice(1).map(() => 1);
      log.hitWeights.push(weight);
    }
    log.hits!.push(hits);
    log.coreHits!.push(coreHits);
    log.critHits!.push(critHits);
    log.critPellets!.push(critPellets);
    log.pelletHits!.push(pellets);
    const a = i * K.INPUT_SIZE;
    let lastBullet: boolean | undefined;
    if (K.INPUTS[a + K.IN_BULLETS]! > 1) {
      lastBullet = (lasts & 2) !== 0;
      log.lastBulletFrames ??= [];
      if (lastBullet) log.lastBulletFrames.push(f);
    }
    if (params.infiniteAmmo) (log.infiniteAmmoShotFrames ??= []).push(f);
    if (energy > 0 && at < frames) shotGauges.push({ slotIndex: i, shotFrame: f, frame: at, energy });
    if (f !== stoppedAt) return;
    const event = shotEventOf(
      lastShot,
      lastBullet,
      K.INPUTS[a + K.IN_FULL_CHARGE] !== 0,
      false,
      hits,
      coreHits,
      critHits,
      critPellets,
      pellets,
      params.weapon !== null,
      params.infiniteAmmo,
    );
    const prev = shotEvents[i];
    shotEvents[i] = prev ? addSameFrameShot(prev, event) : event;
  };
  const restoreRecords = (stoppedAt: number | null): void => {
    for (let r = 0, n = K.RESULT[K.OUT_RECORDS]! * K.RECORD_SIZE; r < n; r += K.RECORD_SIZE) {
      const kind = Math.floor(K.RECORDS[r]! / K.SLOTS);
      const i = K.RECORDS[r]! % K.SLOTS;
      const frame = K.RECORDS[r + 1]!;
      if (kind === K.RECORD_SHOT) restoreShot(r, stoppedAt);
      else if (kind === K.RECORD_RELOAD) {
        (logs[i]!.reloadEnds ??= []).push(frame + 1);
        quiet.changedOutside();
      } else
        quiet.ally!.gauges.push({ slotIndex: i, holderIndex: K.RECORDS[r + 2]!, frame, energy: K.RECORDS[r + 3]! });
    }
  };

  return {
    canAdvance,
    /**
     * フレーム f から核で進める。止まったフレームと、そのフレームの射手の後のゲージを返す（gauge が null なら、そのフレームはまだ進めて
     * いない）
     */
    advance: (f: number): { frame: number; gauge: number | null } => {
      let end = frames;
      let shotReaders = 0;
      for (let i = 0; i < slots.length; i++) {
        const input = inputs[i];
        if (!input) continue;
        end = Math.min(end, input.until);
        shotReaders |= input.shotReaders;
        K.INPUTS[i * K.INPUT_SIZE + K.IN_PAUSED] = Number(pauseLeft[i]! > 0);
        if (pauseLeft[i]! > 0) end = Math.min(end, f + pauseLeft[i]! - 1);
      }
      for (let i = 0; i < slots.length; i++)
        K.INPUTS[i * K.INPUT_SIZE + K.IN_STOP_ON_SHOT] = Number((shotReaders & (1 << i)) !== 0);
      loadStates();
      counts.forEach((c, k) => {
        const row = k * K.COUNT_SIZE;
        const rule = c.rule(f);
        K.COUNTS[row + K.COUNT_N] = c.cell.n;
        K.COUNTS[row + K.COUNT_EVERY] = typeof rule === 'number' ? rule : 1;
        K.COUNTS[row + K.COUNT_MODE] = rule === 'off' ? K.MODE_OFF : rule === 'stop' ? K.MODE_STOP : K.MODE_COUNT;
      });
      const adders = quiet.ally?.adders ?? [];
      adders.forEach((a, k) => {
        const adds = a.whileState === null || lists.selfStateAt(a.slotIndex, a.whileState, f);
        const row = k * K.ALLY_SIZE;
        K.ALLIES[row] = a.slotIndex;
        K.ALLIES[row + 1] = Number(adds);
        K.ALLIES[row + 2] = a.before;
        K.ALLIES[row + 3] = a.after;
        K.ALLIES[row + 4] = a.landing ?? -1;
      });
      const charging = controller.phase === 'charging';
      K.RESULT[K.OUT_STORED] = controller.gauge;
      const next = nextBurstFrame(f);
      const frame = K.run(f, end, next, frames, counts.length, adders.length, charging, controller.timing.gaugeMax);
      const stopped = K.RESULT[K.OUT_STOPPED] !== 0;
      if (charging) controller.gauge = K.RESULT[K.OUT_STORED]!;
      saveStates();
      counts.forEach((c, k) => (c.cell.n = K.COUNTS[k * K.COUNT_SIZE + K.COUNT_N]!));
      adders.forEach((a, k) => {
        const landing = K.ALLIES[k * K.ALLY_SIZE + 4]!;
        a.landing = landing < 0 ? null : landing;
      });
      const advanced = frame - f + Number(stopped);
      for (let i = 0; i < slots.length; i++) {
        shotEvents[i] = null;
        if (pauseLeft[i]! > 0) pauseLeft[i]! -= advanced;
      }
      restoreRecords(stopped ? frame : null);
      return { frame, gauge: stopped ? K.RESULT[K.OUT_GAUGE]! : null };
    },
    /** フレームの残りの手順の前と後に呼ぶ */
    beforeRest: (): void => {
      changesBefore = quiet.edgeChanges;
      instantsBefore = instants.length;
    },
    afterRest: (): void => {
      settling = instants.length !== instantsBefore || (quiet.itemEdges && quiet.edgeChanges !== changesBefore);
    },
  };
}
