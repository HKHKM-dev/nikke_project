import { describe, expect, it } from 'vitest';
import type { BurstNextStep, BurstStep } from '../../../types.ts';
import {
  BURST_GAUGE_MAX,
  DEFAULT_BURST_TIMING,
  finishSchedule,
  initialBurstController,
  reserveFullBurstExtension,
  resolveNextStep,
  stepBurstController,
  type BurstOrder,
  type BurstTiming,
  type BurstUnit,
} from '../controller.ts';
import type { BurstSchedule } from '../schedule.ts';
import { gameSecondsToFrames } from '../../../time.ts';

const NEXT: Record<BurstStep, BurstNextStep> = {
  Step1: 'Step2',
  Step2: 'Step3',
  Step3: 'StepFull',
  AllStep: 'NextStep',
};

function unit(burstStep: BurstStep, cooldownFrames: number, nextStep: BurstNextStep = NEXT[burstStep]): BurstUnit {
  return { burstStep, nextStep, cooldownFrames };
}

/**
 * 状態機械の論理だけを見るため、フルバーストとチェーンの打ち切りを 600f、段の間隔を 20f、III の発動からフルバーストの開始までを 0f に
 * 固定した timing（Stage 21-B までの既定）で回す。既定値（ゲーム内の 10 秒・段の 28f・開始の 6f）は下の 'uses …' で確かめる
 */
const TIMING_600: BurstTiming = {
  ...DEFAULT_BURST_TIMING,
  readyDelayFrames: 20,
  step1ToStep2Frames: 20,
  step2ToStep3Frames: 20,
  fullBurstStartDelayFrames: 0,
  fullBurstFrames: 600,
  chainTimeoutFrames: 600,
};

/** 毎フレーム gaugePerFrame を入れて frames フレーム回す */
function run(
  units: readonly BurstUnit[],
  frames: number,
  gaugePerFrame: number,
  timing: BurstTiming = TIMING_600,
): BurstSchedule {
  const state = initialBurstController(units, timing);
  for (let f = 0; f < frames; f++) stepBurstController(state, f, gaugePerFrame);
  return finishSchedule(state, frames);
}

const FAST = BURST_GAUGE_MAX; // 1 フレームで満タン
const starts = (s: BurstSchedule): number[] => s.fullBurstWindows.map((w) => w.start);
const summary = (s: BurstSchedule): string[] => s.activations.map((a) => `${a.frame}:${a.step}:${a.slotIndex}`);

describe('BurstController', () => {
  it('uses 10 game seconds for the default full burst and chain timeout (Stage 21-B: 588f)', () => {
    expect(DEFAULT_BURST_TIMING.fullBurstFrames).toBe(gameSecondsToFrames(10));
    expect(DEFAULT_BURST_TIMING.chainTimeoutFrames).toBe(gameSecondsToFrames(10));
    expect(gameSecondsToFrames(10)).toBe(588);
  });

  it('uses 23f for full → I, 28f for I → II → III and starts the full burst 6f after III (C-0285, C-0515, C-0512)', () => {
    expect(DEFAULT_BURST_TIMING.readyDelayFrames).toBe(23);
    expect(DEFAULT_BURST_TIMING.step1ToStep2Frames).toBe(28);
    expect(DEFAULT_BURST_TIMING.step2ToStep3Frames).toBe(28);
    expect(DEFAULT_BURST_TIMING.fullBurstStartDelayFrames).toBe(6);
  });

  it('opens the full burst window K frames after III and keeps the gauge from charging in between (plan/design-burst-hit-origin.md 8 節)', () => {
    const timing = { ...TIMING_600, fullBurstStartDelayFrames: 6 };
    const s = run([unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)], 1800, 5000, timing);
    // III の発動は 259 のまま、窓は 6f 後から 600f。2 回目の満タンは窓の終わり（865）から数え直す
    expect(summary(s).slice(0, 3)).toEqual(['219:Step1:0', '239:Step2:1', '259:Step3:2']);
    expect(s.fullBurstWindows[0]).toEqual({ start: 265, end: 865, burstUsers: [0, 1, 2] });
    expect(s.gaugeFullFrames).toEqual([199, 865 + 199]);
  });

  it('is gauge-bound when cooldowns are short: full → I → II → III with 20f steps, 600f full burst, then refill from 0', () => {
    const s = run([unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)], 1800, 5000); // 200f で満タン
    expect(s.gaugeFullFrames).toEqual([199, 1058]);
    expect(summary(s)).toEqual([
      '219:Step1:0',
      '239:Step2:1',
      '259:Step3:2',
      '1078:Step1:0',
      '1098:Step2:1',
      '1118:Step3:2',
    ]);
    expect(s.fullBurstWindows).toEqual([
      { start: 259, end: 859, burstUsers: [0, 1, 2] },
      { start: 1118, end: 1718, burstUsers: [0, 1, 2] },
    ]);
    // 3 回目の満タンは 1,718 + 199 = 1,917 で、1,800f の戦闘には入らない
    expect(s.activations.map((a) => a.startsFullBurst)).toEqual([false, false, true, false, false, true]);
    expect(s.fullBurstFramesTotal).toBe(1200);
    expect(s.model).toBe('dynamic');
  });

  it('does not charge during full burst', () => {
    // 満タンまで 200f。フルバースト終了（859）から数え直すので 2 回目の満タンは 859 + 199
    const s = run([unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)], 1100, 5000);
    expect(s.gaugeFullFrames[1]).toBe(859 + 199);
  });

  it('counts the gauge of a shot crossing the window end on its landing frame (C-0259)', () => {
    // 1 パス目は発のゲージを着弾のフレームに入れる。窓 [60, 660) の中に着いた分は捨て、終わりのフレーム以降に着いた分は溜める
    const units = [unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)];
    const gaugeAt = (landing: number): number => {
      const state = initialBurstController(units, TIMING_600);
      for (let f = 0; f <= landing; f++) stepBurstController(state, f, f === 0 ? FAST : f === landing ? 103880 : 0);
      return state.gauge;
    };
    expect(gaugeAt(659)).toBe(0);
    expect(gaugeAt(660)).toBe(103880);
    expect(gaugeAt(664)).toBe(103880);
  });

  it('is cooldown-bound with a single III of 40 s: full bursts exactly 2,400f apart, 5 in 180 s', () => {
    const s = run([unit('Step1', 2400), unit('Step2', 2400), unit('Step3', 2400)], 10800, FAST);
    expect(starts(s)).toEqual([60, 2460, 4860, 7260, 9660]);
    // 満タンのあと I の CT 明けを待つ間はタイムアウトしない
    expect(s.chainTimeouts).toEqual([]);
    expect(s.gaugeFullFrames[1]).toBe(660);
  });

  it('alternates two IIIs so that the cycle shrinks to the 20 s of I / II', () => {
    const s = run([unit('Step1', 1200), unit('Step2', 1200), unit('Step3', 2400), unit('Step3', 2400)], 5000, FAST);
    expect(starts(s)).toEqual([60, 1260, 2460, 3660, 4860]);
    expect(s.activations.filter((a) => a.step === 'Step3').map((a) => a.slotIndex)).toEqual([2, 3, 2, 3, 2]);
  });

  it('prefers the lowest ready slot among candidates of the same step', () => {
    const s = run([unit('Step3', 2400), unit('Step1', 0), unit('Step2', 0), unit('Step3', 2400)], 1000, FAST);
    expect(summary(s).slice(0, 3)).toEqual(['20:Step1:1', '40:Step2:2', '60:Step3:0']);
  });

  it('never full-bursts without a III: the chain times out 600f after II and the gauge resets', () => {
    const s = run([unit('Step1', 1200), unit('Step2', 1200)], 3000, FAST);
    expect(s.fullBurstWindows).toEqual([]);
    expect(s.chainTimeouts).toEqual([640, 1840]);
    // タイムアウトの次のフレームから溜め直す
    expect(s.gaugeFullFrames).toEqual([0, 641, 1841]);
    expect(summary(s)).toEqual([
      '20:Step1:0',
      '40:Step2:1',
      '1220:Step1:0',
      '1240:Step2:1',
      '2420:Step1:0',
      '2440:Step2:1',
    ]);
  });

  it('times out after I when II is still on cooldown (the second chain of recording 22)', () => {
    const s = run([unit('Step1', 1200), unit('Step2', 2400), unit('Step3', 2400)], 3000, FAST);
    // 1 回目は通る。2 回目は I（CT 20 秒）が 1,220f に撃つが II の CT 明けは 2,440f なので 600f 後に切れる
    expect(summary(s).slice(3)).toEqual(['1220:Step1:0', '2420:Step1:0', '2440:Step2:1', '2460:Step3:2']);
    expect(s.chainTimeouts).toEqual([1820]);
    expect(starts(s)).toEqual([60, 2460]);
  });

  it('times out a chain while the enemy cannot be aimed at, so II does not fire when the window ends (C-0908)', () => {
    // I は 20f に撃つ。II の CT 明けは 500f。狙えない窓 [400, 700) の中で I から 600f（620f）を迎えるので、窓の明けに II は撃たない
    const units = [unit('Step1', 1200), unit('Step2', 480), unit('Step3', 2400)];
    const state = initialBurstController(units, TIMING_600);
    state.cooldownEnd[1] = 500;
    for (let f = 0; f < 1000; f++) stepBurstController(state, f, f === 0 ? FAST : 0, f >= 400 && f < 700);
    const s = finishSchedule(state, 1000);
    expect(summary(s)).toEqual(['20:Step1:0']);
    expect(s.chainTimeouts).toEqual([620]);
    // 窓が I から 600f より前に明けるなら、明けたフレームに II・III を撃つ（いままでどおり）
    const early = initialBurstController(units, TIMING_600);
    early.cooldownEnd[1] = 500;
    for (let f = 0; f < 1000; f++) stepBurstController(early, f, f === 0 ? FAST : 0, f >= 400 && f < 600);
    expect(summary(finishSchedule(early, 1000))).toEqual(['20:Step1:0', '600:Step2:1', '620:Step3:2']);
  });

  it('handles re-entry (Step1 → Step1): two Is fire before II', () => {
    const s = run(
      [unit('Step1', 1200, 'Step1'), unit('Step1', 1200), unit('Step2', 1200), unit('Step3', 1200)],
      200,
      FAST,
    );
    expect(summary(s)).toEqual(['20:Step1:0', '40:Step1:1', '60:Step2:2', '80:Step3:3']);
  });

  it('fills a missing step with AllStep (NextStep)', () => {
    const s = run([unit('Step1', 1200), unit('AllStep', 2400), unit('Step3', 2400)], 200, FAST);
    expect(summary(s)).toEqual(['20:Step1:0', '40:Step2:1', '60:Step3:2']);
    expect(resolveNextStep('NextStep', 'Step3')).toBe('StepFull');
    expect(resolveNextStep('Step1', 'Step1')).toBe('Step1');
  });

  // レッドフード編（plan/design-red-hood.md 7.1 節の論点 12）: 専任と AllStep を分けず、撃てる候補のうち左の枠から
  it('picks the leftmost ready candidate, AllStep or dedicated', () => {
    const s = run([unit('AllStep', 2400), unit('Step1', 1200), unit('Step3', 2400)], 200, FAST);
    expect(summary(s)[0]).toBe('20:Step1:0');
  });

  // 同 論点 7: AllStep の枠は、CT が明けていれば同じチェーンでも撃ち直す
  it('lets an AllStep slot fire again in the same chain once its CT is over', () => {
    const s = run([unit('AllStep', 0)], 200, FAST);
    expect(summary(s).slice(0, 3)).toEqual(['20:Step1:0', '40:Step2:0', '60:Step3:0']);
  });

  it('clips the last full burst at the end of the battle', () => {
    const s = run([unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)], 500, 5000);
    expect(s.fullBurstWindows).toEqual([{ start: 259, end: 500, burstUsers: [0, 1, 2] }]);
    expect(s.fullBurstFramesTotal).toBe(241);
  });

  it('can fire several steps in one frame when intervals are 0', () => {
    const timing = { ...DEFAULT_BURST_TIMING, readyDelayFrames: 0, step1ToStep2Frames: 0, step2ToStep3Frames: 0 };
    const s = run([unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)], 10, FAST, timing);
    expect(summary(s)).toEqual(['0:Step1:0', '0:Step2:1', '0:Step3:2']);
  });

  it('does nothing with an empty team and rejects bad timing or cooldowns', () => {
    const empty = run([null, null], 1000, FAST);
    expect(empty.activations).toEqual([]);
    expect(empty.gaugeFullFrames).toEqual([0]);
    expect(() => initialBurstController([], { ...DEFAULT_BURST_TIMING, gaugeMax: 0 })).toThrow(RangeError);
    expect(() => initialBurstController([], { ...DEFAULT_BURST_TIMING, fullBurstFrames: 1.5 })).toThrow(RangeError);
    expect(() => initialBurstController([unit('Step1', -1)])).toThrow(RangeError);
  });
});

describe('フルバーストタイムの延長（2 段目の段 21）', () => {
  const team = (): BurstUnit[] => [
    unit('Step1', 2000),
    unit('Step2', 2000),
    {
      burstStep: 'Step3',
      nextStep: 'StepFull',
      cooldownFrames: 2000,
      fullBurstFrames: gameSecondsToFrames(10),
      fullBurstSeconds: 10,
    },
  ];
  const timing: BurstTiming = { ...TIMING_600, fullBurstFrames: gameSecondsToFrames(10) };

  it('予約した延長は次に作る窓に足し（burst_duration の秒に足してからフレームにする）、窓を作ったら空にする', () => {
    const state = initialBurstController(team(), timing);
    stepBurstController(state, 0, FAST);
    reserveFullBurstExtension(state, 2);
    reserveFullBurstExtension(state, 3);
    for (let f = 1; f < 3000; f++) stepBurstController(state, f, FAST);
    const [w] = finishSchedule(state, 3000).fullBurstWindows;
    expect(w!.end - w!.start).toBe(gameSecondsToFrames(15));
    expect(gameSecondsToFrames(15)).not.toBe(gameSecondsToFrames(10) + gameSecondsToFrames(2) + gameSecondsToFrames(3));
    expect(state.fullBurstExtensionSeconds).toBe(0);
  });

  it('発動の枠の延長（extensionAtActivation）は発動のたびに聞き、窓を作る発動の分はその窓に、作らない発動の分は次の窓に足す', () => {
    const state = initialBurstController(team(), timing);
    const asked: number[] = [];
    state.extensionAtActivation = (slotIndex) => {
      asked.push(slotIndex);
      return slotIndex === 2 ? 5.04 : slotIndex === 0 ? 1 : 0;
    };
    for (let f = 0; f < 1500; f++) stepBurstController(state, f, FAST);
    const [w] = finishSchedule(state, 1500).fullBurstWindows;
    expect(w!.end - w!.start).toBe(gameSecondsToFrames(16.04));
    expect(asked).toEqual([0, 1, 2]);
  });

  it('窓を作らずにチェーンが切れたら、予約を捨てる', () => {
    const state = initialBurstController([unit('Step1', 2000), unit('Step2', 2000), null], timing);
    reserveFullBurstExtension(state, 2);
    for (let f = 0; f < 1500; f++) stepBurstController(state, f, FAST);
    expect(state.chainTimeouts.length).toBeGreaterThan(0);
    expect(state.fullBurstExtensionSeconds).toBe(0);
  });
});

describe('burst order (plan/design-burst-order.md 3 節)', () => {
  const runOrder = (units: readonly BurstUnit[], order: BurstOrder | null, frames: number) => {
    const state = initialBurstController(units, TIMING_600, null, null, order);
    for (let f = 0; f < frames; f++) stepBurstController(state, f, FAST);
    return finishSchedule(state, frames);
  };
  const slotsAt = (s: BurstSchedule, step: string) =>
    s.activations.filter((a) => a.step === step).map((a) => a.slotIndex);
  // II が 2 人（枠 1・2）。フルバーストの間隔は約 660f
  const team = (cooldown: number) => [
    unit('Step1', 0),
    unit('Step2', cooldown),
    unit('Step2', cooldown),
    unit('Step3', 0),
  ];

  it('fires in the given order, and starts again from the top', () => {
    expect(slotsAt(runOrder(team(0), null, 4600), 'Step2')).toEqual([1, 1, 1, 1, 1, 1, 1]);
    const s = runOrder(team(0), { Step2: [2, 2, 1] }, 4600);
    expect(slotsAt(s, 'Step2')).toEqual([2, 2, 1, 2, 2, 1, 2]);
    expect(s.orderWaitFrames).toBe(0);
    // 空の並びは、指定なしと同じ
    expect(slotsAt(runOrder(team(0), { Step2: [] }, 4600), 'Step2')).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('waits for the next slot instead of firing another ready slot', () => {
    // 発動から 900f の CT。2 回目の II（オートなら約 700f）は、枠 1 の CT 明けまで待つ
    const auto = runOrder(team(900), null, 1600).activations.filter((a) => a.step === 'Step2');
    const s = runOrder(team(900), { Step2: [1] }, 1600);
    const seconds = s.activations.filter((a) => a.step === 'Step2');
    expect(auto.map((a) => a.slotIndex)).toEqual([1, 2, 1]);
    expect(seconds.map((a) => a.slotIndex)).toEqual([1, 1]);
    expect(seconds[1]!.frame).toBe(seconds[0]!.frame + 900);
    expect(s.orderWaitFrames).toBe(seconds[1]!.frame - auto[1]!.frame);
  });

  it('keeps its place when the chain times out before the step fires', () => {
    // 枠 1 は 2 回目のチェーンで間に合わず時間切れ。次のチェーンも枠 1 から
    const s = runOrder(team(1600), { Step1: [0], Step2: [1, 1, 2] }, 3000);
    expect(s.chainTimeouts).toHaveLength(1);
    expect(slotsAt(s, 'Step2')).toEqual([1, 1, 2]);
  });

  it('skips the slots that already fired in the chain when a step is entered again, and falls back to auto when none is left', () => {
    // 枠 0 は I を撃つともう 1 度 I に入る（再突入）
    const reentry = [unit('Step1', 0, 'Step1'), unit('Step1', 0), unit('Step2', 0), unit('Step3', 0)];
    const chains = (order: BurstOrder) => slotsAt(runOrder(reentry, order, 1300), 'Step1');
    expect(chains({ Step1: [0, 0, 1] })).toEqual([0, 1, 0, 1]);
    expect(chains({ Step1: [0] })).toEqual([0, 1, 0, 1]);
    expect(chains({ Step1: [1, 0] })).toEqual([1, 0, 1]);
  });

  it('takes an AllStep slot at any step, and rejects slots that cannot fire at the step', () => {
    const units = [unit('Step1', 0), unit('AllStep', 0), unit('Step2', 0), unit('Step3', 0), null];
    expect(slotsAt(runOrder(units, { Step2: [2, 1] }, 1300), 'Step2')).toEqual([2, 1]);
    for (const slot of [0, 3, 4, 5, -1])
      expect(() => initialBurstController(units, TIMING_600, null, null, { Step2: [slot] })).toThrow(
        /burstOrder.Step2/,
      );
    expect(() => initialBurstController(units, TIMING_600, [0], [3], { Step3: [3] })).toThrow(/manualStep3Slots/);
  });
});
