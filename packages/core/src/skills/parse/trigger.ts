// スキル定義の読み込みの検査のうち、きっかけ（trigger）の読み込み。型は ../types/trigger.ts
import { COUNTER_IDS } from '../counters.ts';
import { SUMMON_IDS } from '../summons.ts';
import {
  type AppliedTrigger,
  BUFF_STATS,
  type BuffAppliedTrigger,
  BUFF_TRIGGERS,
  CHANCE_COUNT_KINDS,
  type ChargeFullTrigger,
  type ChargeHeldTrigger,
  type ChargeTickTrigger,
  type CounterFullTrigger,
  type StateStacksTrigger,
  type CoverHealedTrigger,
  type SkillFiredTrigger,
  type EffectTrigger,
  type EndedTrigger,
  type StateEndUntil,
  EVENT_COUNT_KINDS,
  type EventCountKind,
  type EventCountTrigger,
  FIRING_WINDOWS,
  isChanceTrigger,
  isShotCountTrigger,
  isStateCountWindow,
  noBuffStateReason,
  isLastShotCount,
  isTimerTrigger,
  type SelfHpAtMostTrigger,
  type AdjacentHpAtMostTrigger,
  type AdjacentHpFullTrigger,
  SHOT_COUNT_KINDS,
  SHOT_COUNT_RESETS,
  SHOT_COUNT_WINDOWS,
  type ShotCountKind,
  type ShotCountTrigger,
  type SummonAttackTrigger,
  type TimerTrigger,
} from '../types.ts';
import {
  assertPositiveFinite,
  fail,
  isRecord,
  type Json,
  objectUntil,
  oneOf,
  parseNamedStateId,
  parsePositiveInt,
  parseRef,
  parseTrue,
  rejectUnknownKeys,
} from './common.ts';

/**
 * timed・heal の delayFrames（plan/design-shot-count-trigger-frame.md 6 節）。射撃の回数のきっかけ
 * （確率のきっかけを除く）だけに書ける
 */
export function parseShotCountDelay(v: Json, trigger: EffectTrigger, path: string): number {
  if (!isShotCountTrigger(trigger) || isChanceTrigger(trigger)) {
    fail(path, 'delayFrames needs a shot count trigger ({ count }) without a chance');
  }
  return parsePositiveInt(v, path);
}

/** 時間の周期のきっかけの発動から効果までのフレーム（delayFrames。coverHeal・removeDebuff）。書かなければ undefined */
export function parseTimerDelayFrames(v: Json, trigger: EffectTrigger, path: string): number | undefined {
  if (v === undefined) return undefined;
  if (!isTimerTrigger(trigger)) fail(path, 'delayFrames needs a timer trigger ({ everySeconds })');
  return parsePositiveInt(v, path);
}

/** parseTrigger に、効果の種類ごとに書けるきっかけを伝える（省いた形は書けない） */
export type TriggerOptions = {
  /** 時間の周期（{ everySeconds }。damage・dot・autoAttack・burstGaugeHit・timed・heal など）。'withStart' なら atStart も */
  timer?: boolean | 'withStart';
  /**
   * 回数のきっかけの数える窓（during）と発火の窓（firesDuring）。'withState' なら自分の状態の窓
   * （during: { state }）も書ける（状態の付与・damage・弾丸チャージ。plan/design-grave.md 2.4 節・plan/design-elegg-bs.md 2.2 節・
   * plan/design-privaty-um-s2-full-burst.md 2.2 節）。'stateOnly' なら自分の状態の窓だけ（カウンタの増減・解除。plan/design-elegg-bs.md 2.2 節）
   */
  during?: boolean | 'withState' | 'stateOnly';
  /** 確率のきっかけ（chance・chanceRef） */
  chance?: boolean;
  /** フルスタックの消費（{ fullStack }） */
  fullStack?: boolean;
  /** 使用武器の変更の終わり（{ weaponChangeEnd }） */
  weaponChangeEnd?: boolean;
  /** リロードの込め終わり（{ reloadEnd }） */
  reloadEnd?: boolean;
  /** 当たったペレットのクリティカル（{ count: "critPelletHit" }。damage だけ。plan/design-k.md 2.2 節） */
  critPelletHit?: boolean;
  /** 味方が消費した弾の合計（{ count: "teamAmmo" }。burstGauge と damage だけ。plan/design-cinderella-cw.md 2.3 節・plan/design-little-mermaid.md 2.1 節） */
  teamAmmo?: boolean;
  /** カウンタが上がった時（{ counterUp }。ammoRefill・heal・timed だけ。plan/design-guillotine-ws.md 2.2 節） */
  counterUp?: boolean;
  /** 1 発の当たったペレットの数のしきい値（minPellets・minPelletsRef。timed だけ。plan/design-privaty-um-s2.md 2.1 節） */
  minPellets?: boolean;
  /** フルチャージではない通常攻撃（{ count: "partialChargeShot" }。timed・状態の付与・removeDebuff だけ。plan/design-crust.md 2.1 節） */
  partialChargeShot?: boolean;
};

/**
 * 文字列なら BuffTrigger、オブジェクトなら回数・周期などのトリガー。書ける形は options で決まる。damage の { applied } や、timed の
 * { chargeTick } のように、効果の種類だけが読む形は、呼ぶ側が先に読む（ここでは書けない所として落とす）
 */
export function parseTrigger(v: Json, path: string, options: TriggerOptions = {}): EffectTrigger {
  if (typeof v === 'string') return oneOf(BUFF_TRIGGERS, v, path);
  if (!isRecord(v)) fail(path, 'expected a trigger name or a count trigger object');
  // 効果名のトリガー（{ applied }）は、受ける種類が parseAppliedTrigger で先に読む。ここ（parseTrigger）では受けない
  if (v.applied !== undefined) {
    fail(
      path,
      'an applied trigger ({ applied }) is only allowed in damage, timed, state grants, cooldownReduction and heal',
    );
  }
  // 状態の終わりのきっかけは counterChange・ammoDecrease・状態の付与・damage・timed・敵の状態の消去だけ（parseEndedTrigger で
  // 先に読む。plan/design-grave.md 2.1 節・plan/design-asuka-wille.md 2.1 節）
  if (v.ended !== undefined) {
    fail(
      path,
      'an ended trigger ({ ended }) is only allowed in counterChange, ammoDecrease, state grants, damage, timed and cancelState on the enemy',
    );
  }
  // フルスタックの消費のきっかけは heal・weaponChange・ammoRefill・timed・状態の付与・removeState・damage だけ
  // （plan/design-skill-stage3.md 1.3 節、plan/design-skill-stage11.md 2.1 節、plan/design-diesel.md 2.1 節、plan/design-phantom.md 2.2 節）
  if (v.fullStack !== undefined) {
    if (!options.fullStack)
      fail(
        path,
        'a full-stack trigger ({ fullStack }) is only allowed in heal, weaponChange, ammoRefill, timed, state grants, removeState and damage',
      );
    rejectUnknownKeys(v, ['fullStack'], path);
    return { fullStack: parseNamedStateId(v.fullStack, `${path}.fullStack`, 'ally') };
  }
  // 溜めのきっかけは timed・付与だけ（parseChargeTrigger で先に読む。plan/design-skill-stage14.md 2.1・2.6 節）
  if (v.chargeTick !== undefined || v.chargeFull !== undefined) {
    fail(path, 'a charge trigger ({ chargeTick } / { chargeFull }) is only allowed in timed and state grants');
  }
  // フルチャージを保った時のきっかけは付与だけ（parseChargeHeldTrigger で先に読む）
  if (v.chargeHeld !== undefined) fail(path, 'a { chargeHeld } trigger is only allowed in state grants');
  // 使用武器の変更の終わりのきっかけは ammoDecrease だけ（plan/design-skill-stage11.md 2.2.1 節）
  if (v.weaponChangeEnd !== undefined) {
    if (!options.weaponChangeEnd)
      fail(path, 'a weapon change end trigger ({ weaponChangeEnd }) is only allowed in ammoDecrease');
    return parseTrueOnlyTrigger(v, 'weaponChangeEnd', path);
  }
  // 遮蔽物 HP 回復を受けた時のきっかけは timed だけ（parseCoverHealedTrigger で先に読む）
  if (v.coverHealed !== undefined) fail(path, 'a { coverHealed } trigger is only allowed in timed');
  // 自分の〈スロット〉を発動した時のきっかけも timed だけ（parseSkillFiredTrigger で先に読む）
  if (v.skillFired !== undefined) fail(path, 'a { skillFired } trigger is only allowed in timed');
  // リロードの込め終わりのきっかけは removeState だけ（plan/design-skill-stage16.md 2.2 節）
  if (v.reloadEnd !== undefined) {
    if (!options.reloadEnd)
      fail(path, 'a reload end trigger ({ reloadEnd }) is only allowed in removeState, timed and state grants');
    return parseTrueOnlyTrigger(v, 'reloadEnd', path);
  }
  // カウンタが上がった時（plan/design-guillotine-ws.md 2.2 節）
  if (v.counterUp !== undefined) {
    if (!options.counterUp) fail(path, 'a { counterUp } trigger is only allowed in ammoRefill, heal and timed');
    rejectUnknownKeys(v, ['counterUp'], path);
    return { counterUp: oneOf(COUNTER_IDS, v.counterUp, `${path}.counterUp`) };
  }
  // 状態のスタック数のきっかけは counterChange だけ（parseStateStacksTrigger で先に読む）
  if (v.stateStacks !== undefined) fail(path, 'a { stateStacks } trigger is only allowed in counterChange');
  if (v.everySeconds !== undefined) return parseTimerTrigger(v, path, options.timer ?? false);
  if ((SHOT_COUNT_KINDS as readonly string[]).includes(v.count as string))
    return parseShotCountTrigger(v, path, options);
  if ((EVENT_COUNT_KINDS as readonly string[]).includes(v.count as string)) return parseEventCountTrigger(v, path);
  fail(
    `${path}.count`,
    `expected one of ${[...SHOT_COUNT_KINDS, ...EVENT_COUNT_KINDS].join(', ')}, got ${JSON.stringify(v.count)}`,
  );
}

/** { weaponChangeEnd: true }・{ reloadEnd: true }・{ coverHealed: true }・{ chargeFull: true }: 欄はその 1 つで、値は true だけ */
function parseTrueOnlyTrigger<K extends string>(v: Record<string, Json>, key: K, path: string): Record<K, true> {
  rejectUnknownKeys(v, [key], path);
  parseTrue(v[key], `${path}.${key}`);
  return { [key]: true } as Record<K, true>;
}

/** 時間の周期のきっかけ { everySeconds }（印 atStart・carry・cooldown） */
function parseTimerTrigger(v: Record<string, Json>, path: string, allowTimer: boolean | 'withStart'): TimerTrigger {
  if (!allowTimer)
    fail(
      path,
      'a timer trigger ({ everySeconds }) is only allowed in damage, dot, autoAttack, burstGaugeHit, timed, heal and counterChange',
    );
  // クールタイムの印（cooldown。plan/design-arcana-magician.md 2.2 節）。書ける効果の種類と組み合わせは
  // parse/crossChecks.ts の validateCooldownTimers が見る
  const flags =
    allowTimer === 'withStart' ? (['atStart', 'carry', 'cooldown'] as const) : (['carry', 'cooldown'] as const);
  rejectUnknownKeys(v, ['everySeconds', ...flags], path);
  const seconds = v.everySeconds;
  assertPositiveFinite(seconds, `${path}.everySeconds`);
  const timer: TimerTrigger = { everySeconds: seconds };
  for (const flag of flags) {
    if (v[flag] === undefined) continue;
    timer[flag] = parseTrue(v[flag], `${path}.${flag}`);
  }
  return timer;
}

/** スタック・数える窓・発火の窓・確率の鍵（teamAmmo と critPelletHit は組まない） */
const WINDOW_AND_CHANCE_KEYS = ['stacksRef', 'during', 'reset', 'firesDuring', 'firesOutside', 'chance', 'chanceRef'];

/** 射撃の回数のきっかけ { count }（毎 N 回・スタック・数える窓・発火の窓・確率） */
function parseShotCountTrigger(v: Record<string, Json>, path: string, options: TriggerOptions): ShotCountTrigger {
  rejectUnknownKeys(
    v,
    [
      'count',
      'every',
      'everyRef',
      'phase',
      'stacksRef',
      'during',
      'reset',
      'firesDuring',
      'firesOutside',
      'chance',
      'chanceRef',
      'minPellets',
      'minPelletsRef',
    ],
    path,
  );
  if (v.every !== undefined && v.everyRef !== undefined) fail(path, 'at most one of every and everyRef');
  // 1 発で複数のペレットを数えるので、毎回（1）は書けない（plan/design-pellet-hit.md 2 節）
  if (v.count === 'pelletHit' && v.every === undefined && v.everyRef === undefined) {
    fail(path, 'pelletHit needs every or everyRef');
  }
  // 味方が消費した弾の合計は、編成の全員の発を数える即時効果（burstGauge）と倍率ダメージ（damage）だけ。数える窓・発火の窓・スタック・
  // 確率とは組まない（plan/design-cinderella-cw.md 2.3 節・plan/design-little-mermaid.md 2.1 節）
  if (v.count === 'teamAmmo') {
    if (!options.teamAmmo) fail(`${path}.count`, 'a teamAmmo count is only allowed in burstGauge and damage');
    if (v.every === undefined && v.everyRef === undefined) fail(path, 'teamAmmo needs every or everyRef');
    for (const key of WINDOW_AND_CHANCE_KEYS)
      if (v[key] !== undefined) fail(`${path}.${key}`, `${key} cannot be used with teamAmmo`);
  }
  // 当たったペレットのクリティカルは 1 発で何回も発火する倍率ダメージだけ（plan/design-k.md 2.2 節）。窓・スタック・確率とは組まない
  if (v.count === 'critPelletHit') {
    if (!options.critPelletHit) fail(`${path}.count`, 'a critPelletHit count is only allowed in damage');
    if (v.every === undefined && v.everyRef === undefined) fail(path, 'critPelletHit needs every or everyRef');
    for (const key of WINDOW_AND_CHANCE_KEYS)
      if (v[key] !== undefined) fail(`${path}.${key}`, `${key} cannot be used with critPelletHit`);
  }
  // フルチャージではない通常攻撃は、timed・状態の付与・デバフ解除だけ。窓・スタック・確率とは組まない（plan/design-crust.md 2.1 節）
  if (v.count === 'partialChargeShot') {
    if (!options.partialChargeShot)
      fail(`${path}.count`, 'a partialChargeShot count is only allowed in timed, state grants and removeDebuff');
    for (const key of WINDOW_AND_CHANCE_KEYS)
      if (v[key] !== undefined) fail(`${path}.${key}`, `${key} cannot be used with partialChargeShot`);
  }
  const trigger: ShotCountTrigger = { count: v.count as ShotCountKind };
  if (v.every !== undefined) trigger.every = parsePositiveInt(v.every, `${path}.every`);
  if (v.everyRef !== undefined) trigger.everyRef = parseRef(v.everyRef, `${path}.everyRef`);
  if (v.stacksRef !== undefined) trigger.stacksRef = parseRef(v.stacksRef, `${path}.stacksRef`);
  parseCountingWindow(v, trigger, path, options);
  // 味方全体の命中は、自分の状態の窓で数えるときだけ（plan/design-elegg-bs.md 2.1 節）
  if (trigger.count === 'teamHit' && !isStateCountWindow(trigger.during))
    fail(`${path}.count`, 'a teamHit count needs a counting window of a state (during: { state })');
  parsePhase(v, trigger, path);
  parseFiringWindow(v, trigger, path, options);
  parseChance(v, trigger, path, options);
  parseMinPellets(v, trigger, path, options);
  return trigger;
}

/**
 * 「通常攻撃 1 回でペレットが N 個以上命中した時」の N（plan/design-privaty-um-s2.md 2.1 節）。count は normalShot、timed だけ。
 * 数える窓・発火の窓・スタック・確率とは組まない
 */
function parseMinPellets(
  v: Record<string, Json>,
  trigger: ShotCountTrigger,
  path: string,
  options: TriggerOptions,
): void {
  if (v.minPellets === undefined && v.minPelletsRef === undefined) return;
  if (!options.minPellets) fail(`${path}.minPellets`, 'minPellets is only allowed in timed');
  if (v.minPellets !== undefined && v.minPelletsRef !== undefined)
    fail(path, 'at most one of minPellets and minPelletsRef');
  if (trigger.count !== 'normalShot') fail(`${path}.count`, 'minPellets needs count "normalShot"');
  for (const key of WINDOW_AND_CHANCE_KEYS)
    if (v[key] !== undefined) fail(`${path}.${key}`, `${key} cannot be used with minPellets`);
  if (v.minPellets !== undefined) trigger.minPellets = parsePositiveInt(v.minPellets, `${path}.minPellets`);
  if (v.minPelletsRef !== undefined) trigger.minPelletsRef = parseRef(v.minPelletsRef, `${path}.minPelletsRef`);
}

/** フルバースト中だけ数える回数トリガー（plan/design-kurumi-s2.md 2.1 節）。数える窓 during と、数え直す reset */
function parseCountingWindow(
  v: Record<string, Json>,
  trigger: ShotCountTrigger,
  path: string,
  options: TriggerOptions,
): void {
  if (v.during === undefined && v.reset === undefined) return;
  const allowDuring = options.during ?? false;
  if (!allowDuring)
    fail(
      `${path}.during`,
      'a counting window (during) is only allowed in damage, timed, ammoRefill, counterChange and removeState',
    );
  if (v.during === undefined) fail(`${path}.reset`, 'reset needs during');
  if (isRecord(v.during)) {
    // 自分の状態の間だけ数え、状態が付くたびに数え直す（reset は書かない。plan/design-grave.md 2.4 節）
    if (allowDuring !== 'withState' && allowDuring !== 'stateOnly')
      fail(
        `${path}.during`,
        'a counting window of a state (during: { state }) is only allowed in state grants, ammoRefill, counterChange, damage and removeState',
      );
    rejectUnknownKeys(v.during, ['state'], `${path}.during`);
    trigger.during = { state: parseNamedStateId(v.during.state, `${path}.during.state`, 'ally') };
    if (v.reset !== undefined)
      fail(`${path}.reset`, 'a counting window of a state starts over when the state is applied (write no reset)');
  } else {
    if (allowDuring === 'stateOnly')
      fail(`${path}.during`, 'only a counting window of a state (during: { state }) is allowed here');
    trigger.during = oneOf(SHOT_COUNT_WINDOWS, v.during, `${path}.during`);
    if (v.reset === undefined) fail(`${path}.reset`, 'during needs reset (fullBurstStart or never)');
    trigger.reset = oneOf(SHOT_COUNT_RESETS, v.reset, `${path}.reset`);
  }
  rejectWindowCombos(trigger, 'during', path);
}

/**
 * 周期の中の位置（plan/design-fortune-mate.md 2.1 節）。1 以上で、即値の every より小さい整数。数える窓が自分の状態のときだけ。
 * everyRef とは組まない（Lv で every が変わると、ある Lv だけ every 以上になりうるため）
 */
function parsePhase(v: Record<string, Json>, trigger: ShotCountTrigger, path: string): void {
  if (v.phase === undefined) return;
  if (!isStateCountWindow(trigger.during))
    fail(`${path}.phase`, 'phase needs a counting window of a state (during: { state })');
  if (trigger.every === undefined) fail(`${path}.phase`, 'phase needs an immediate every (not everyRef)');
  const phase = parsePositiveInt(v.phase, `${path}.phase`);
  if (phase >= trigger.every) fail(`${path}.phase`, `phase must be less than every (${trigger.every}), got ${phase}`);
  trigger.phase = phase;
}

/** 数える窓（during）と発火の窓（firesDuring）は、スタック・最後の発・使用武器の変更の発と組まない */
function rejectWindowCombos(trigger: ShotCountTrigger, key: 'during' | 'firesDuring', path: string): void {
  if (trigger.stacksRef !== undefined) fail(`${path}.${key}`, `${key} cannot be used with stacksRef`);
  if (isLastShotCount(trigger.count)) fail(`${path}.${key}`, `${key} cannot be used with ${trigger.count}`);
  if (trigger.count === 'weaponChangeShot') fail(`${path}.${key}`, `${key} cannot be used with weaponChangeShot`);
}

/**
 * ソーダ：トゥインクルバニー S1 の数え方（V-0443）: 戦闘中ずっと数え、発火だけフルバーストの窓の中に限る（firesDuring）。
 * 使用武器の変更の外でだけ発火する（firesOutside。plan/design-new-chars-1029.md 5.7 節）
 */
function parseFiringWindow(
  v: Record<string, Json>,
  trigger: ShotCountTrigger,
  path: string,
  options: TriggerOptions,
): void {
  if (v.firesDuring !== undefined) {
    if (!options.during || options.during === 'stateOnly') {
      fail(`${path}.firesDuring`, 'a firing window (firesDuring) is only allowed in damage, timed and ammoRefill');
    }
    if (v.during !== undefined) fail(`${path}.firesDuring`, 'firesDuring cannot be used with during');
    trigger.firesDuring = oneOf(FIRING_WINDOWS, v.firesDuring, `${path}.firesDuring`);
    rejectWindowCombos(trigger, 'firesDuring', path);
  }
  if (v.firesOutside !== undefined) {
    if (v.firesOutside !== 'weaponChange') {
      fail(`${path}.firesOutside`, `expected "weaponChange", got ${JSON.stringify(v.firesOutside)}`);
    }
    for (const key of ['during', 'firesDuring', 'stacksRef', 'chance', 'chanceRef'] as const) {
      if (v[key] !== undefined) fail(`${path}.firesOutside`, `firesOutside cannot be used with ${key}`);
    }
    if (trigger.count === 'weaponChangeShot') {
      fail(`${path}.firesOutside`, 'firesOutside cannot be used with weaponChangeShot');
    }
    trigger.firesOutside = 'weaponChange';
  }
}

/** 確率のきっかけ（chance か chanceRef のちょうど片方。plan/design-soldier-eg.md 3.1 節） */
function parseChance(v: Record<string, Json>, trigger: ShotCountTrigger, path: string, options: TriggerOptions): void {
  if (v.chance === undefined && v.chanceRef === undefined) return;
  if (!options.chance)
    fail(
      `${path}.chance`,
      'a chance trigger (chance / chanceRef) is only allowed in timed, state grants, dot and damage',
    );
  if (v.chance !== undefined && v.chanceRef !== undefined) fail(path, 'at most one of chance and chanceRef');
  if (!(CHANCE_COUNT_KINDS as readonly string[]).includes(trigger.count)) {
    fail(`${path}.count`, `a chance trigger needs count ${CHANCE_COUNT_KINDS.join(' or ')}, got "${trigger.count}"`);
  }
  for (const key of ['every', 'everyRef', 'stacksRef', 'during', 'firesDuring'] as const) {
    if (v[key] !== undefined) fail(`${path}.${key}`, `a chance trigger cannot be combined with ${key}`);
  }
  if (v.chance !== undefined) {
    const chance = v.chance;
    if (typeof chance !== 'number' || !Number.isFinite(chance) || chance <= 0 || chance > 100) {
      fail(`${path}.chance`, `expected a percentage in (0, 100], got ${JSON.stringify(chance)}`);
    }
    trigger.chance = chance;
  } else {
    trigger.chanceRef = parseRef(v.chanceRef, `${path}.chanceRef`);
  }
}

/** 出来事の回数のきっかけ { count, atLeast }（何回目まで atMost・数え直す resetAfterSeconds） */
function parseEventCountTrigger(v: Record<string, Json>, path: string): EventCountTrigger {
  rejectUnknownKeys(v, ['count', 'atLeast', 'atMost', 'resetAfterSeconds'], path);
  const trigger: EventCountTrigger = {
    count: v.count as EventCountKind,
    atLeast: parsePositiveInt(v.atLeast, `${path}.atLeast`),
  };
  // 何回目まで（atLeast 以上。plan/design-diesel-ws.md 2.1 節）
  if (v.atMost !== undefined) {
    const atMost = parsePositiveInt(v.atMost, `${path}.atMost`);
    if (atMost < trigger.atLeast)
      fail(`${path}.atMost`, `expected at least atLeast (${trigger.atLeast}), got ${atMost}`);
    trigger.atMost = atMost;
  }
  if (v.resetAfterSeconds !== undefined) {
    const at = `${path}.resetAfterSeconds`;
    if (trigger.count !== 'burstUse') fail(at, 'resetAfterSeconds needs count burstUse');
    if (typeof v.resetAfterSeconds !== 'number' || !(v.resetAfterSeconds > 0)) fail(at, 'expected a positive number');
    trigger.resetAfterSeconds = v.resetAfterSeconds;
  }
  return trigger;
}

/**
 * 「〈状態〉が終了した時」{ ended: 状態 }（plan/design-grave.md 2.1 節）。それ以外の形なら undefined。
 * counterChange・ammoDecrease・状態の付与が読む
 */
export function parseEndedTrigger(v: Json, path: string): EndedTrigger | undefined {
  if (!isRecord(v) || v.ended === undefined) return undefined;
  rejectUnknownKeys(v, ['ended'], path);
  return { ended: parseNamedStateId(v.ended, `${path}.ended`, 'ally') };
}

/**
 * 維持の { stateEnd: 状態 }（〈状態〉解除まで）。dot と状態の付与が読む。key は durationUntil の位置、
 * expected は形の違うときの文言
 */
export function parseStateEndUntil(v: Json, key: string, expected: string): StateEndUntil {
  return { stateEnd: parseNamedStateId(objectUntil(v, 'stateEnd', key, expected), `${key}.stateEnd`, 'ally') };
}

/**
 * 「〈stat〉増加効果が適用された時」（{ buffApplied }。plan/design-bready.md 2.1 節）。{ buffApplied } でなければ undefined。
 * 書けるのは状態の付与だけ（呼ぶ側が決める）。見る stat は増加状態のある stat（フラグ・敵が持つ受けるダメージ▲・掛け合わせの倍率は
 * 条件 selfBuffed と同じく除く）
 */
export function parseBuffAppliedTrigger(v: Json, path: string): BuffAppliedTrigger | undefined {
  if (!isRecord(v) || v.buffApplied === undefined) return undefined;
  rejectUnknownKeys(v, ['buffApplied'], path);
  const stat = oneOf(BUFF_STATS, v.buffApplied, `${path}.buffApplied`);
  const reason = noBuffStateReason(stat);
  if (reason !== undefined) fail(`${path}.buffApplied`, reason);
  return { buffApplied: stat };
}

/**
 * { applied } を damage のほかで読む（plan/design-skill-stage4.md 1.1 節）。{ applied } でなければ undefined
 * （ほかのトリガーは呼ぶ側の parseTrigger が読む）
 */
export function parseAppliedTrigger(v: Json, path: string): AppliedTrigger | undefined {
  if (!isRecord(v) || v.applied === undefined) return undefined;
  rejectUnknownKeys(v, ['applied'], path);
  return { applied: parseNamedStateId(v.applied, `${path}.applied`, 'ally') };
}

/**
 * 状態の付いた時から数える周期 { everySeconds, since: { applied } }（plan/design-skill-stage19.md 2.1 節。論点 2）。
 * since の無い形なら undefined（呼ぶ側の parseTrigger が読む）。counterChange と
 * currentHpDown（plan/design-hp-down-interval.md 2.1 節）が読む。allowStart なら atStart（付いたフレームにも発火する。currentHpDown だけ）も書ける
 */
export function parseSinceTimerTrigger(v: Json, path: string, allowStart = false): TimerTrigger | undefined {
  if (!isRecord(v) || v.since === undefined) return undefined;
  const { since, ...rest } = v;
  const timer = parseTrigger(rest, path, { timer: allowStart ? 'withStart' : true });
  if (!isTimerTrigger(timer)) fail(`${path}.since`, 'since needs a timer trigger ({ everySeconds })');
  const from = parseAppliedTrigger(since, `${path}.since`);
  if (from === undefined) fail(`${path}.since`, 'expected { applied }');
  return { ...timer, since: from };
}

/**
 * { adjacentHpAtMostRef: N } と { adjacentHpFull: true }（plan/design-adjacent-allies.md 2.3・2.4 節）。それ以外の形なら undefined
 * （timed と状態の付与が読む）
 */
export function parseAdjacentHpTrigger(
  v: Json,
  path: string,
): AdjacentHpAtMostTrigger | AdjacentHpFullTrigger | undefined {
  if (!isRecord(v)) return undefined;
  if (v.adjacentHpAtMostRef !== undefined) {
    rejectUnknownKeys(v, ['adjacentHpAtMostRef'], path);
    return { adjacentHpAtMostRef: parseRef(v.adjacentHpAtMostRef, `${path}.adjacentHpAtMostRef`) };
  }
  if (v.adjacentHpFull !== undefined) {
    rejectUnknownKeys(v, ['adjacentHpFull'], path);
    if (v.adjacentHpFull !== true) fail(`${path}.adjacentHpFull`, 'must be true');
    return { adjacentHpFull: true };
  }
  return undefined;
}

/** { selfHpAtMostRef: N }（plan/design-mast.md 8 節）。それ以外の形なら undefined（timed だけが読む） */
export function parseSelfHpAtMostTrigger(v: Json, path: string): SelfHpAtMostTrigger | undefined {
  if (!isRecord(v) || v.selfHpAtMostRef === undefined) return undefined;
  rejectUnknownKeys(v, ['selfHpAtMostRef'], path);
  return { selfHpAtMostRef: parseRef(v.selfHpAtMostRef, `${path}.selfHpAtMostRef`) };
}

/**
 * { skillFired: 'skill1' | 'skill2' }（plan/design-centi.md 2.2 節）。それ以外の形なら undefined（timed だけが読む。相手のスロットに
 * 印のある周期が要ることは parse/crossChecks.ts の validateCooldownTimers が見る）
 */
export function parseSkillFiredTrigger(v: Json, path: string): SkillFiredTrigger | undefined {
  if (!isRecord(v) || v.skillFired === undefined) return undefined;
  rejectUnknownKeys(v, ['skillFired'], path);
  return { skillFired: oneOf(['skill1', 'skill2'] as const, v.skillFired, `${path}.skillFired`) };
}

/** { coverHealed: true }。ほかのきっかけなら undefined（状態の付与では読まず、parseTrigger が落とす） */
export function parseCoverHealedTrigger(v: Json, path: string): CoverHealedTrigger | undefined {
  if (!isRecord(v) || v.coverHealed === undefined) return undefined;
  return parseTrueOnlyTrigger(v, 'coverHealed', path);
}

/**
 * { chargeTick: { everySeconds } } か { chargeFull: true }（plan/design-skill-stage14.md 2.1・2.6 節）。それ以外の形なら
 * undefined（timed と状態の付与の parseTimedFields だけが読む）
 */
export function parseChargeTrigger(v: Json, path: string): ChargeTickTrigger | ChargeFullTrigger | undefined {
  if (!isRecord(v)) return undefined;
  if (v.chargeFull !== undefined) {
    return parseTrueOnlyTrigger(v, 'chargeFull', path);
  }
  if (v.chargeTick === undefined) return undefined;
  rejectUnknownKeys(v, ['chargeTick'], path);
  const tick = v.chargeTick;
  if (!isRecord(tick)) fail(`${path}.chargeTick`, 'expected { everySeconds }');
  rejectUnknownKeys(tick, ['everySeconds'], `${path}.chargeTick`);
  const seconds = tick.everySeconds;
  assertPositiveFinite(seconds, `${path}.chargeTick.everySeconds`);
  return { chargeTick: { everySeconds: seconds } };
}

/** { chargeHeld: { seconds, unless } }（plan/design-manual-operation.md 7.3 節）。それ以外の形なら undefined（状態の付与だけが読む） */
export function parseChargeHeldTrigger(v: Json, path: string): ChargeHeldTrigger | undefined {
  if (!isRecord(v) || v.chargeHeld === undefined) return undefined;
  rejectUnknownKeys(v, ['chargeHeld'], path);
  const held = v.chargeHeld;
  const at = `${path}.chargeHeld`;
  if (!isRecord(held)) fail(at, 'expected { seconds, unless }');
  rejectUnknownKeys(held, ['seconds', 'unless'], at);
  const { seconds, unless } = held;
  assertPositiveFinite(seconds, `${at}.seconds`);
  if (!Array.isArray(unless) || unless.length === 0) fail(`${at}.unless`, 'expected a non-empty list of states');
  return {
    chargeHeld: { seconds, unless: unless.map((s, i) => parseNamedStateId(s, `${at}.unless[${i}]`, 'ally')) },
  };
}

/**
 * damage のトリガー。{ applied: 状態 }（目録の id）のほかは parseTrigger と同じ。
 * { counterFull: カウンタ } も（dot も同じ）
 */
export function parseDamageTrigger(v: Json, path: string): EffectTrigger {
  return (
    parseSummonAttackTrigger(v, path) ??
    parseCounterFullTrigger(v, path) ??
    parseAppliedTrigger(v, path) ??
    parseTrigger(v, path, {
      timer: true,
      during: 'withState',
      teamAmmo: true,
      critPelletHit: true,
      fullStack: true,
      chance: true,
    })
  );
}

/** { summon, intervalSeconds, startDelaySeconds }。それ以外の形なら undefined */
function parseSummonAttackTrigger(v: Json, path: string): SummonAttackTrigger | undefined {
  if (!isRecord(v) || v.summon === undefined) return undefined;
  rejectUnknownKeys(v, ['summon', 'intervalSeconds', 'startDelaySeconds'], path);
  const summon = oneOf(SUMMON_IDS, v.summon, `${path}.summon`);
  const table = v.intervalSeconds;
  if (!isRecord(table) || Object.keys(table).length === 0)
    fail(`${path}.intervalSeconds`, 'expected a non-empty object');
  const intervalSeconds: Record<number, number> = {};
  for (const [key, seconds] of Object.entries(table)) {
    const count = parsePositiveInt(Number(key), `${path}.intervalSeconds.${key}`);
    if (typeof seconds !== 'number' || !(seconds > 0))
      fail(`${path}.intervalSeconds.${key}`, `expected a positive number, got ${JSON.stringify(seconds)}`);
    intervalSeconds[count] = seconds;
  }
  const delay = v.startDelaySeconds;
  if (typeof delay !== 'number' || !(delay >= 0))
    fail(`${path}.startDelaySeconds`, `expected a non-negative number, got ${JSON.stringify(delay)}`);
  return { summon, intervalSeconds, startDelaySeconds: delay };
}

/** { stateStacks, everyRef }（「〈状態〉N スタックごとに」。plan/design-guillotine-ws.md 2.2 節）。それ以外の形なら undefined */
export function parseStateStacksTrigger(v: Json, path: string): StateStacksTrigger | undefined {
  if (!isRecord(v) || v.stateStacks === undefined) return undefined;
  rejectUnknownKeys(v, ['stateStacks', 'everyRef'], path);
  return {
    stateStacks: parseNamedStateId(v.stateStacks, `${path}.stateStacks`, 'ally'),
    everyRef: parseRef(v.everyRef, `${path}.everyRef`),
  };
}

/** { counterFull: カウンタ }。それ以外の形なら undefined */
export function parseCounterFullTrigger(v: Json, path: string): CounterFullTrigger | undefined {
  if (!isRecord(v) || v.counterFull === undefined) return undefined;
  rejectUnknownKeys(v, ['counterFull'], path);
  return { counterFull: oneOf(COUNTER_IDS, v.counterFull, `${path}.counterFull`) };
}
