// トリガーの発火の列と、発火のフレームから件を作る関数（弾数・次の終わりまで・和集合）。区間は sim/effects/timeline.ts が作る。
import { type BurstSchedule, effectFrameOf } from '../burst/schedule.ts';
import { type ShotLog, lowerBound } from '../frame/shots.ts';
import { framesToGameSeconds, gameSecondsToFirstFrame } from '../../time.ts';
import {
  type ResolvedTrigger,
  isResolvedTimer,
  type ResolvedShotCountTrigger,
  isResolvedShotCount,
  type ResolvedPeriodShorten,
} from '../../skills/resolve.ts';
import type { TimerTrigger } from '../../skills/types.ts';
import { type StackItem, refreshAll } from './stacks.ts';
import {
  type HealRecord,
  type FrameEvents,
  replayEvents,
  type ShotCountEveryAt,
  type TriggerFire,
  trackTriggerFires,
  chanceQ,
  shotsOf,
  type HeldStartOf,
  createStateWindowTracker,
  fireCount,
} from './triggers.ts';
import type { NamedStateId } from '../../skills/states.ts';

/**
 * 同じ射撃の列・時刻表で何度も呼ばれる（効果ごと）ので、直前の出来事の列を使い回す。
 * 回復の記録（heals）も鍵に入れる（回復の無い列と有る列は別物）。どれも参照の一致で見る
 */
let replayCache: {
  schedule: BurstSchedule | null;
  shots: readonly (ShotLog | null)[];
  frames: number;
  heals: readonly HealRecord[];
  events: FrameEvents[];
} | null = null;

const NO_HEALS: readonly HealRecord[] = Object.freeze([]);

function eventsOf(
  schedule: BurstSchedule | null,
  shots: readonly (ShotLog | null)[],
  frames: number,
  heals: readonly HealRecord[] = NO_HEALS,
): FrameEvents[] {
  const c = replayCache;
  if (c !== null && c.schedule === schedule && c.shots === shots && c.frames === frames && c.heals === heals) {
    return c.events;
  }
  const events = replayEvents(schedule, shots, frames, heals);
  replayCache = { schedule, shots, frames, heals, events };
  return events;
}

/**
 * トリガーが起きたフレーム列（昇順）。1 フレームに何回も発火したら、同じフレームを回数だけ並べる（1 発で何回も発火する critPelletHit。
 * plan/design-k.md 2.2 節。倍率ダメージにだけ書け、フレームごとに 1 回の前提の蓄積・バーストごとのヒットとは、きっかけの決まりで組めない。
 * と、同じフレームの発（ShotEvent.shots）の回数のきっかけ。plan/design-mg-two-shots-frame.md 3 節）。schedule が null（バーストなし）なら battleStart と射撃の回数だけ発火する。
 * burstUse はその枠が実際に撃った発動のフレーム（動的サイクルでは段階ごとに別フレーム、同じ段階の 2 体は交互になりうる）。
 * 射撃の回数は shots[slotIndex] の every・2 × every…番目の射撃のフレーム。件の始まりは sim/effects/holders/items.ts の startOfFire が 1 つ後ろにずらす。
 * 判定は sim/effects/triggers.ts の TriggerTracker（1 パス目のフレームループと共通）に出来事の列を流し直して行う。
 */
export function triggerFrames(
  trigger: ResolvedTrigger,
  schedule: BurstSchedule | null,
  slotIndex: number,
  frames: number,
  shots: readonly (ShotLog | null)[] = [],
  heals: readonly HealRecord[] = NO_HEALS,
  /** 射撃の回数のきっかけの間隔の変更（sim/effects/triggers.ts の everyAtOf） */
  everyAt?: ShotCountEveryAt,
): number[] {
  return triggerFires(trigger, schedule, slotIndex, frames, shots, heals, everyAt).map((f) => f.frame);
}

/** triggerFrames の文脈つき版（対象 burstUsers の判定に使う）。heals は healed の出来事（1 パス目の履歴の heals） */
export function triggerFires(
  trigger: ResolvedTrigger,
  schedule: BurstSchedule | null,
  slotIndex: number,
  frames: number,
  shots: readonly (ShotLog | null)[] = [],
  heals: readonly HealRecord[] = NO_HEALS,
  everyAt?: ShotCountEveryAt,
): TriggerFire[] {
  // 時間の周期のトリガーは、出来事の列を使わずに戦闘開始から k × N 秒のフレームを並べる
  // atStart なら戦闘開始時（フレーム 0）にも発火する
  if (isResolvedTimer(trigger)) {
    const timer = timerFramesOf(trigger, frames);
    const all = 'atStart' in trigger && trigger.atStart === true && frames > 0 ? [0, ...timer] : timer;
    return all.map((frame) => ({ frame, context: null }));
  }
  return trackTriggerFires(trigger, slotIndex, schedule, eventsOf(schedule, shots, frames, heals), everyAt);
}

/**
 * 確率のきっかけの発火の機会（plan/design-chance-dot-damage.md 3.1 節）。triggerFrames と同じ発火のフレーム（回数の量が正の自分の射撃）と、
 * その発で付く確率 min(1, 確率 × 回数の量)（sim/effects/holders/fire.ts の pushChanceOpportunity と同じ量。同じフレームの発は発の数だけ並べる）
 */
export function chanceFires(
  trigger: ResolvedShotCountTrigger & { chance: number },
  schedule: BurstSchedule | null,
  slotIndex: number,
  frames: number,
  shots: readonly (ShotLog | null)[],
): { frame: number; q: number }[] {
  const out: { frame: number; q: number }[] = [];
  for (const ev of eventsOf(schedule, shots, frames)) {
    const shot = ev.shots[slotIndex];
    if (!shot) continue;
    const q = chanceQ(trigger, shot);
    if (q > 0) for (let k = shotsOf(shot); k > 0; k--) out.push({ frame: ev.frame, q });
  }
  return out;
}

/**
 * 自分の状態の間だけ数える回数のきっかけ（during: { state }）の発火フレーム（倍率ダメージの発動。plan/design-elegg-bs.md 2.2 節）。
 * 出来事の列を、件の一覧と同じ数え方（createStateWindowTracker）に流し直す。startOfHeld は 1 パス目の履歴の件から読む
 */
export function stateWindowTriggerFrames(
  trigger: ResolvedShotCountTrigger,
  state: NamedStateId,
  slotIndex: number,
  schedule: BurstSchedule | null,
  frames: number,
  shots: readonly (ShotLog | null)[],
  startOfHeld: HeldStartOf,
): number[] {
  const fires = createStateWindowTracker(trigger, slotIndex, state, startOfHeld);
  const out: number[] = [];
  // 同じフレームに何回も発火したら、回数だけ並べる（triggerFrames と同じ）
  for (const ev of eventsOf(schedule, shots, frames)) for (let k = fireCount(fires(ev)); k > 0; k--) out.push(ev.frame);
  return out;
}

/**
 * 時間の周期のトリガーの発火フレーム。戦闘開始から k × ceil(N ÷ 0.017) フレーム（k = 1, 2, …）で、
 * 戦闘の終わり（frames）より前だけ（plan/design-nihilister.md 8.1 節。C-0091）。発動のたびに N 秒に達した最初のフレームを数え直し、
 * 端数を持ち越さない（C-0502。plan/design-timer-ceil.md）。
 * carry なら端数を持ち越し、k 回目を k × N 秒に達した最初の
 * フレーム（ceil(k × N ÷ 0.017)）にする（マリアン：クイーンの S1 の槍。V-0538。plan/design-new-chars-1029.md 10.2 節の a）
 */
export function timerFrames(everySeconds: number, frames: number, carry = false): number[] {
  const fires: number[] = [];
  // V-0086: 戦闘の最後のフレーム（180 秒の戦闘では 179.996 秒）より後の時刻（180 秒ちょうどの発火など）は、戦闘の終わりで起きない
  const lastFrameSeconds = framesToGameSeconds(frames - 1) + 1e-9;
  for (let k = 1; ; k++) {
    const seconds = k * everySeconds;
    const frame = carry ? gameSecondsToFirstFrame(seconds) : k * gameSecondsToFirstFrame(everySeconds);
    if (frame >= frames || seconds > lastFrameSeconds) return fires;
    fires.push(frame);
  }
}

/** 時間の周期のトリガーの発火フレーム（carry を見る timerFrames） */
export function timerFramesOf(trigger: TimerTrigger, frames: number): number[] {
  return timerFrames(trigger.everySeconds, frames, trigger.carry === true);
}

/**
 * 状態の間だけ縮む周期の発火フレーム（plan/design-new-chars-1029.md 5.3 節・10.2 節の f）。前の発動
 * （初めは戦闘開始）のフレームで shortened(frame) なら次の発動までを everySeconds − shortenSeconds 秒にする。ただし縮めた次の発動の
 * フレームでもう shortened でなければ（縮めた周期の間に状態が切れた）、縮めない周期に戻す（V-0538）。どちらも timerFrames と
 * 同じく N 秒に達した最初のフレームを数え直し（carry なら端数を持ち越して秒で足す）、縮めない間は timerFrames と同じ列になる
 */
export function shortenedTimerFrames(
  trigger: TimerTrigger,
  shortenSeconds: number,
  frames: number,
  shortened: (frame: number) => boolean,
  nextOnly = false,
): number[] {
  return firesIn(shortenedTimer(trigger, shortenSeconds, frames, shortened, nextOnly), frames);
}

/**
 * V-0545（plan/design-new-chars-1029.md 11.2 節の b）: shortenedTimerFrames の規則を、フレームの順に決める形にしたもの。返す関数は
 * 0 から frames − 1 まで順に呼び、そのフレームに発動すれば true。shortened は戦闘開始・発動のフレームと、縮めた次の発動のフレームに
 * だけ、そのフレームで呼ぶ。1 パス目（sim/frame/firstPass.ts）が、そのフレームまでに分かった状態で周期のゲージを追うのに使う。
 * nextOnly なら、前の発動のフレームは見ず、縮めた次の発動のフレームで shortened なら縮める（名前の無い
 * 窓の periodShorten。エイダの閃光手榴弾投擲は、窓が始まると次の発動が前の発動から縮めた周期の所に来る。V-0569）
 */
export function shortenedTimer(
  trigger: TimerTrigger,
  shortenSeconds: number,
  frames: number,
  shortened: (frame: number) => boolean,
  nextOnly = false,
): (frame: number) => boolean {
  const { everySeconds } = trigger;
  const short = everySeconds - shortenSeconds;
  const lastFrameSeconds = framesToGameSeconds(frames - 1) + 1e-9;
  let frame = 0;
  let seconds = 0;
  let shortFrame: number | undefined;
  let longFrame = 0;
  const after = (period: number) =>
    trigger.carry === true ? gameSecondsToFirstFrame(seconds + period) : frame + gameSecondsToFirstFrame(period);
  const plan = () => {
    shortFrame = nextOnly || shortened(frame) ? after(short) : undefined;
    longFrame = after(everySeconds);
  };
  plan();
  return (f) => {
    // 縮めた次の発動のフレームでもう状態でなければ、縮めない周期の発動を待つ。秒が戦闘の終わりを越えた発動は出さず、その後は
    // 予定のフレームがどれも過ぎているので発動しない
    const period = shortFrame === f && shortened(f) ? short : longFrame === f ? everySeconds : undefined;
    if (period === undefined || seconds + period > lastFrameSeconds) return false;
    seconds += period;
    frame = f;
    plan();
    return true;
  };
}

/**
 * 周期のきっかけの倍率ダメージの発火のフレーム（2 パス目。sim/skillHits.ts。plan/design-skill-stage15.md 2.3 節。V-0569）。
 * 周期の短縮（periodShorten）があれば縮めた周期で並べる。state は自分の状態（selfState）、窓は自分のバースト使用（バーストの効果が付く
 * フレーム。burstUse のきっかけと同じ）から durationFrames の間で、縮めた次の発動のフレームだけで見る
 */
export function timerDamageFrames(
  trigger: TimerTrigger,
  shorten: ResolvedPeriodShorten | undefined,
  frames: number,
  schedule: BurstSchedule | null,
  slotIndex: number,
  selfState: (state: NamedStateId, frame: number) => boolean,
): number[] {
  if (shorten === undefined) return timerFramesOf(trigger, frames);
  const starts = (schedule?.activations ?? []).filter((a) => a.slotIndex === slotIndex).map(effectFrameOf);
  return firesIn(
    timerDamageTimer(trigger, shorten, frames, () => starts, selfState),
    frames,
  );
}

/**
 * timerDamageFrames の規則を、フレームの順に決める形にしたもの（0 から順に呼ぶ）。windowStarts は、そのフレームまでの自分のバーストの
 * 効果のフレーム。1 パス目の吸収回復（sim/frame/firstPass/lifesteal.ts）が使う
 */
export function timerDamageTimer(
  trigger: TimerTrigger,
  shorten: ResolvedPeriodShorten | undefined,
  frames: number,
  windowStarts: () => readonly number[],
  selfState: (state: NamedStateId, frame: number) => boolean,
): (frame: number) => boolean {
  if (shorten === undefined) {
    const at = new Set(timerFramesOf(trigger, frames));
    return (f) => at.has(f);
  }
  const { state, window, seconds } = shorten;
  if (window === undefined) return shortenedTimer(trigger, seconds, frames, (f) => selfState(state, f));
  if (window.elapsed === true) return elapsedShortenedTimer(trigger, seconds, windowStarts, window.durationFrames);
  const inWindow = (f: number) => windowStarts().some((s) => s <= f && f < s + window.durationFrames);
  return shortenedTimer(trigger, seconds, frames, inWindow, true);
}

/** フレームの順に決める発火（0 から順に呼ぶ）を、戦闘の終わりまで並べる */
function firesIn(fires: (frame: number) => boolean, frames: number): number[] {
  const out: number[] = [];
  for (let f = 0; f < frames; f++) if (fires(f)) out.push(f);
  return out;
}

/**
 * クールタイムを縮める窓の周期の発火フレーム（ドロシーの発現。plan/design-skill-stage18.md 2.2 節。V-0612）。
 * 発動のフレーム f（初めは戦闘開始の 0）の次の発動は、f が窓の中なら f + 縮めた周期、外なら f + 縮めない周期。窓が始まったフレーム s では、
 * 次の発動を s + 縮めた周期に早める（もっと早い予定ならそのまま）。周期はどれも gameSecondsToFirstFrame（端数は持ち越さない）。窓の終わりを
 * 越えた発動も、窓の中の発動から縮めた周期で来る（V-0612。窓の 5 回目）
 */
export function elapsedShortenedTimerFrames(
  trigger: TimerTrigger,
  shortenSeconds: number,
  frames: number,
  windowStarts: readonly number[],
  durationFrames: number,
): number[] {
  return firesIn(
    elapsedShortenedTimer(trigger, shortenSeconds, () => windowStarts, durationFrames),
    frames,
  );
}

/** elapsedShortenedTimerFrames の規則を、フレームの順に決める形にしたもの */
function elapsedShortenedTimer(
  trigger: TimerTrigger,
  shortenSeconds: number,
  windowStarts: () => readonly number[],
  durationFrames: number,
): (frame: number) => boolean {
  const short = gameSecondsToFirstFrame(trigger.everySeconds - shortenSeconds);
  const tick = cooldownTimer(gameSecondsToFirstFrame(trigger.everySeconds));
  return (f) => {
    const starts = windowStarts();
    const inWindow = () => (starts.some((s) => s <= f && f < s + durationFrames) ? short : undefined);
    return f > 0 && tick(f, starts.includes(f) ? short : undefined, inWindow);
  };
}

/**
 * クールタイムを縮める窓の規則（ドロシーの発現の elapsed・魔術師のカードの skillCooldownDown。plan/design-arcana-magician.md 2.1・2.3 節）を、
 * フレームの順に決める形にしたもの。返す関数は 1 から順にフレームごとに呼び、そのフレームに発動すれば true。started はそのフレームに
 * 窓が始まった（縮める状態が付いた）ならその縮めた周期のフレーム数、held はそのフレームが窓の中ならその縮めた周期のフレーム数（発動の
 * フレームでだけ呼ぶ。どちらも無ければ undefined）。次の発動（初めは long）を、窓が始まったフレーム s で s + started に早め（もっと早い
 * 予定ならそのまま）、発動のフレーム f の次は f + held（窓の外なら f + long）。
 * 同じフレームは始まりを先に見る。窓の終わりを越えた発動も、窓の中の発動から縮めた周期で
 * 来る（T4 の「終わっても残りは戻らず」。C-0848・C-1055）。
 * keep はそのフレームに残り（次の発動 − f）に掛ける割合（即時の「スキル N のクールタイム X%▼」の 1 − X / 100。plan/design-centi.md 2.1 節）。
 * hold が true のフレームは発動しない（予定は残り、明けた最初のフレームに発動する。使用武器の変更の撃ち切りの後の待ち。
 * plan/design-snow-white.md 8.3 節の論点 7）。
 * そのフレームの発動の後に当てる。残りは端数を持ち、発動は次の発動の時刻に達した最初のフレーム
 */
export function cooldownTimer(
  long: number,
): (f: number, started: number | undefined, held: () => number | undefined, keep?: number, hold?: boolean) => boolean {
  let next = long;
  return (f, started, held, keep, hold) => {
    if (started !== undefined) next = Math.min(next, f + started);
    const fired = hold !== true && f >= next;
    if (fired) next = f + (held() ?? long);
    if (keep !== undefined) next = f + (next - f) * keep;
    return fired;
  };
}

/**
 * 使用武器の変更の窓の頭を何フレーム削るか。バースト系の発火（f）で付く窓 [f, f + d) を、射手が持ち替えるフレーム
 * （f + 1。sim/frame/firstPass.ts の射手が見る窓の規則）から始める。発火のフレームの射撃は基礎の武器で撃たれるので、その 1 発を
 * 変更後の武器のダメージで数えないため。終わりは変えない（同じ発動の装弾数無限と同じフレームに切れる。
 * delayFrames のある変更は、その分だけ後に切れる）。
 * 射撃の回数トリガー（窓がもともと f + 1 から）と戦闘開始時（ループの前に登録）は削らない
 */
export function weaponStartTrim(trigger: ResolvedTrigger): number {
  return trigger !== 'battleStart' && !isResolvedShotCount(trigger) ? 1 : 0;
}

/** 始まり s から数えた持ち主の N 発目の射撃のフレーム + 1（N 発目にも効く）。N 発を撃つ前に戦闘が終われば frames */
function nthShotEnd(s: number, shotFrames: readonly number[], shots: number, frames: number): number {
  const nth = shotFrames[lowerBound(shotFrames, s) + shots - 1];
  return nth === undefined ? frames : Math.min(nth + 1, frames);
}

/**
 * 「N 発間維持」の件。始まり s から、s 以降の N 発目の射撃のフレーム + 1 まで（nthShotEnd）。
 * 維持中にまた付いたら、そこから数え直す（和集合。秒の維持の上書き延長に合わせる）
 */
export function shotCountItems(
  starts: readonly number[],
  shotFrames: readonly number[],
  shots: number,
  frames: number,
): [number, number][] {
  const merged: [number, number][] = [];
  for (const s of [...starts].sort((a, b) => a - b)) {
    if (s >= frames) continue;
    const end = nthShotEnd(s, shotFrames, shots, frames);
    const last = merged[merged.length - 1];
    if (last !== undefined && s <= last[1]) {
      if (end > last[1]) last[1] = end;
      continue;
    }
    merged.push([s, end]);
  }
  return merged;
}

/**
 * スタックする「N 発間維持」の件（plan/design-zwei.md 2.3 節の L1。V-0718）。秒の維持のスタックと同じ規則（refreshAll）で、
 * 件の終わりを持ち主の N 発目 + 1 にする。前の件の終わり（持ち主の N 発目の次のフレーム）以降に付いたものは、段 1 から数え直す
 */
export function shotCountStackItems(
  starts: readonly number[],
  shotFrames: readonly number[],
  shots: number,
  frames: number,
  maxStacks: number,
): StackItem[] {
  const sorted = starts.filter((s) => s < frames).sort((a, b) => a - b);
  return refreshAll(sorted, (s) => nthShotEnd(s, shotFrames, shots, frames), frames, maxStacks, [], true);
}

/**
 * 「命中させた味方に」の件の始まり（plan/design-killer-wife.md 2.2 節）。発火 s ごとに、[s, s + withinFrames) の持ち主の
 * 最初の射撃 f の次のフレーム（f 自身には乗らない）。無ければ付かない。件は秒の維持の件（grantItems）と同じに作るので、その後の
 * 射撃では付き直さない
 */
export function holderHitStarts(
  starts: readonly number[],
  shotFrames: readonly number[],
  withinFrames: number,
): number[] {
  return starts.flatMap((s) => {
    const hit = shotFrames[lowerBound(shotFrames, s)];
    return hit !== undefined && hit < s + withinFrames ? [hit + 1] : [];
  });
}

/**
 * 出来事で終わる件。始まり s から、s より後の最初の終わり（ends。昇順）まで（無ければ frames まで）。維持中にまた付いたら和集合。
 * 撃ち切りで終わる使用武器の変更（ends は 1 パス目の
 * ShotLog.weaponChangeEnds。1 パス目は開いている件に重ねて付いても撃ち切りまで変えない。plan/design-true-damage-element.md 9 節）。
 * 「解除条件：フルバーストタイムが終了した時」（ends はフルバーストの終わり）
 */
export function untilNextEndItems(
  starts: readonly number[],
  ends: readonly number[],
  frames: number,
): [number, number][] {
  const merged: [number, number][] = [];
  for (const s of [...starts].sort((a, b) => a - b)) {
    if (s >= frames) continue;
    const end = Math.min(ends.find((e) => e > s) ?? frames, frames);
    const last = merged[merged.length - 1];
    if (last !== undefined && s <= last[1]) {
      if (end > last[1]) last[1] = end;
      continue;
    }
    merged.push([s, end]);
  }
  return merged;
}

/**
 * 同一効果の件を和集合にする（上書き延長。重ねない）。frames が上限。durations は始まり → 維持のフレーム数（無い始まりは
 * durationFrames。同じ状態の維持の違う付与。付いている間に短い付与が付いても窓は短くならない。plan/design-rosanna.md 2 節）
 */
export function unionItems(
  fireFrames: readonly number[],
  durationFrames: number,
  frames: number,
  durations?: ReadonlyMap<number, number>,
): [number, number][] {
  const merged: [number, number][] = [];
  for (const f of [...fireFrames].sort((a, b) => a - b)) {
    const d = durations?.get(f) ?? durationFrames;
    if (f >= frames || d <= 0) continue;
    const end = Math.min(f + d, frames);
    const last = merged[merged.length - 1];
    if (last !== undefined && f <= last[1]) {
      if (end > last[1]) last[1] = end;
      continue;
    }
    merged.push([f, end]);
  }
  return merged;
}
